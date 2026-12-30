package live.opengames.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.Log;
import java.io.BufferedInputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Finds other phones that search at the same time, and opens a line to one of them. Bluetooth Low Energy only, so it
 * works in airplane mode and phones need not be paired first. app/shell/nearby.js has the list of commands and events.
 *
 * <p>A phone announces SERVICE, and in the answer to a scan: a version, the number of its channel, its id and its name.
 * The line is an L2CAP channel. Each side first sends MAGIC and its id, then texts with their length in front.
 *
 * <p>Everything here runs on the main thread, except the three loops that wait for Bluetooth.
 */
@SuppressLint("MissingPermission")   // needs() is asked first, and a permission taken away later ends in fail()
final class Nearby {
  private static final String TAG = "OpenGames";
  private static final ParcelUuid SERVICE = new ParcelUuid(UUID.fromString("6f70656e-6761-6d65-732d-6e6561726279"));
  private static final int NO_COMPANY = 0xFFFF, VERSION = 1, MAX_NAME = 20, MAX_TEXT = 64 * 1024, MAX_QUEUE = 512, TRIES = 2;
  private static final byte[] MAGIC = { 'O', 'G', 'N', VERSION };
  private static final long GONE_MS = 8000, TICK_MS = 1000, CONNECT_MS = 15_000, HELLO_MS = 6000, FLUSH_MS = 400, AGAIN_MS = 6000;

  private static final class Phone { BluetoothDevice device; int channel; String name; long seen; }

  private final Context context;
  private final Consumer<JSONObject> out;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final BluetoothAdapter adapter;
  private final String id;
  private final Map<String, Phone> phones = new TreeMap<>();
  private String name = "Player", told = "", toldState = "";
  private boolean isWanted, isShown = true, hasLinked;
  private Search search;
  private Call calling;
  private Link link;

  Nearby(Context context, Consumer<JSONObject> out) {
    this.context = context;
    this.out = out;
    BluetoothManager manager = context.getSystemService(BluetoothManager.class);
    adapter = manager == null ? null : manager.getAdapter();
    id = String.format("%08x", new SecureRandom().nextInt());
  }

  static String[] permissions() {
    return Build.VERSION.SDK_INT >= 31
        ? new String[] { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT }
        : new String[] { Manifest.permission.ACCESS_FINE_LOCATION };
  }

  /** What is missing before phones can be found, or null. */
  String needs() {
    if (adapter == null || !context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) return "unsupported";
    for (String p : permissions()) if (context.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return "permission";
    if (!adapter.isEnabled()) return "bluetooth";
    if (Build.VERSION.SDK_INT < 31 && !context.getSystemService(LocationManager.class).isLocationEnabled()) return "location";
    return adapter.isMultipleAdvertisementSupported() ? null : "unsupported";
  }

  boolean isWanted() { return isWanted; }
  boolean hasLinkedBefore() { return hasLinked; }

  void look(String who) {
    if (!name.equals(who)) endSearch();
    name = who;
    isWanted = true;
    phones.clear();
    told = toldState = "";
    refresh();
  }
  void rest() { isWanted = false; endSearch(); }
  /** The app is in front, or not. A line that is open stays. */
  void show(boolean isNow) { isShown = isNow; refresh(); }
  void stop() { rest(); endCall(); if (link != null) { Link old = link; link = null; old.close(); } hasLinked = false; }

  /** Starts or stops the search as it should be now. */
  void refresh() {
    String needs = needs();
    if (!isWanted || !isShown || needs != null || link != null) endSearch();
    else if (search == null) { search = new Search(); search.start(); }
    if (isWanted) sayState(needs);
  }
  private void sayState(String needs) {
    boolean isOn = search != null && search.isOn;
    String now = isOn + " " + needs;
    if (now.equals(toldState)) return;
    toldState = now;
    say("state", "isOn", isOn, "needs", needs == null ? JSONObject.NULL : needs);
  }
  private void endSearch() { if (search != null) { Search old = search; search = null; old.end(); } }

  private void say(String type, Object... pairs) {
    try {
      JSONObject event = new JSONObject().put("t", type);
      for (int i = 0; i < pairs.length; i += 2) event.put((String) pairs[i], pairs[i + 1]);
      out.accept(event);
    } catch (JSONException e) { throw new IllegalStateException(e); }
  }
  private void sayPhones() {
    long now = SystemClock.elapsedRealtime();
    phones.values().removeIf(p -> now - p.seen > GONE_MS);
    try {
      JSONArray all = new JSONArray();
      for (Map.Entry<String, Phone> p : phones.entrySet()) all.put(new JSONObject().put("id", p.getKey()).put("name", p.getValue().name));
      if (all.toString().equals(told)) return;
      told = all.toString();
      say("phones", "phones", all);
    } catch (JSONException e) { throw new IllegalStateException(e); }
  }

  /** Being visible, listening for a call and scanning, which start and stop together. */
  private final class Search {
    private boolean isOn, isEnded;
    private BluetoothServerSocket server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothLeScanner scanner;

    private final AdvertiseCallback announced = new AdvertiseCallback() {
      @Override public void onStartSuccess(AdvertiseSettings settings) { if (isEnded) return; isOn = true; sayState(null); }
      @Override public void onStartFailure(int error) { Log.w(TAG, "announce failed: " + error); fail(); }
    };
    private final ScanCallback scanned = new ScanCallback() {
      @Override public void onScanResult(int type, ScanResult result) { if (!isEnded) found(result); }
      @Override public void onBatchScanResults(List<ScanResult> results) { if (!isEnded) results.forEach(Nearby.this::found); }
      @Override public void onScanFailed(int error) { Log.w(TAG, "scan failed: " + error); fail(); }
    };
    private final Runnable tick = new Runnable() {
      @Override public void run() { if (isEnded) return; sayPhones(); main.postDelayed(this, TICK_MS); }
    };

    void start() {
      try {
        server = adapter.listenUsingInsecureL2capChannel();
        advertiser = adapter.getBluetoothLeAdvertiser();
        scanner = adapter.getBluetoothLeScanner();
        if (advertiser == null || scanner == null) throw new IOException("Bluetooth is going off");
        advertiser.startAdvertising(
            new AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH).setConnectable(true).build(),
            new AdvertiseData.Builder().addServiceUuid(SERVICE).build(),
            new AdvertiseData.Builder().addManufacturerData(NO_COMPANY, card(server.getPsm())).build(), announced);
        scanner.startScan(List.of(new ScanFilter.Builder().setServiceUuid(SERVICE).build()),
            new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanned);
      } catch (IOException | RuntimeException e) { Log.w(TAG, "the search did not start", e); fail(); return; }
      BluetoothServerSocket mine = server;
      new Thread(() -> {
        try { while (true) answer(mine.accept()); } catch (IOException e) { /* closed */ }
      }, "nearby-listen").start();
      main.post(tick);
    }
    void fail() {
      if (isEnded) return;
      endSearch();
      main.postDelayed(Nearby.this::refresh, AGAIN_MS);
    }
    void end() {
      if (isEnded) return;
      isEnded = true;
      isOn = false;
      main.removeCallbacks(tick);
      close(server);
      try {
        if (advertiser != null) advertiser.stopAdvertising(announced);
        if (scanner != null) scanner.stopScan(scanned);
      } catch (RuntimeException e) { /* Bluetooth went off */ }
    }
  }

  private byte[] card(int channel) {
    String shown = name;
    while (shown.getBytes(StandardCharsets.UTF_8).length > MAX_NAME) shown = shown.substring(0, shown.offsetByCodePoints(shown.length(), -1));
    byte[] text = shown.getBytes(StandardCharsets.UTF_8);
    return ByteBuffer.allocate(7 + text.length).put((byte) VERSION).putShort((short) channel).putInt(Integer.parseUnsignedInt(id, 16)).put(text).array();
  }
  private void found(ScanResult result) {
    ScanRecord record = result.getScanRecord();
    byte[] card = record == null ? null : record.getManufacturerSpecificData(NO_COMPANY);
    if (card == null || card.length < 7 || card[0] != VERSION) return;
    ByteBuffer in = ByteBuffer.wrap(card, 1, card.length - 1);
    int channel = in.getShort() & 0xFFFF;
    String who = String.format("%08x", in.getInt());
    if (who.equals(id)) return;
    Phone phone = phones.computeIfAbsent(who, k -> new Phone());
    phone.device = result.getDevice();
    phone.channel = channel;
    phone.name = new String(card, 7, card.length - 7, StandardCharsets.UTF_8);
    phone.seen = SystemClock.elapsedRealtime();
  }

  /** This phone calls another one. */
  private final class Call {
    final String to;
    private final Phone phone;
    private volatile boolean isEnded;
    private volatile BluetoothSocket socket;
    private final Runnable late = () -> { if (!isEnded) { Log.w(TAG, "the call took too long"); close(socket); } };

    Call(String to, Phone phone) { this.to = to; this.phone = phone; }
    void start() {
      main.postDelayed(late, CONNECT_MS);
      new Thread(() -> {
        for (int i = 0; i < TRIES && !isEnded; i++) {
          BluetoothSocket mine = null;
          try {
            socket = mine = phone.device.createInsecureL2capChannel(phone.channel);
            mine.connect();
            hello(mine);
            DataInputStream in = new DataInputStream(new BufferedInputStream(mine.getInputStream()));
            String who = readHello(in);
            if (!who.equals(to)) throw new IOException("another phone answered");
            BluetoothSocket open = mine;
            main.post(() -> { if (isEnded) { close(open); return; } endCall(); begin(open, in, who, true); });
            return;
          } catch (IOException | RuntimeException e) { Log.w(TAG, "call " + (i + 1) + " failed", e); close(mine); }
        }
        main.post(() -> { if (isEnded) return; endCall(); say("failed"); });
      }, "nearby-call").start();
    }
    void end() { isEnded = true; main.removeCallbacks(late); }
  }
  void call(String to) {
    if (calling != null || link != null) return;         // the page asks again while it waits
    Phone phone = phones.get(to);
    if (phone == null) { say("failed"); return; }
    calling = new Call(to, phone);
    calling.start();
  }
  private void endCall() { if (calling != null) { Call old = calling; calling = null; old.end(); } }

  /** Another phone calls this one. */
  private void answer(BluetoothSocket socket) {
    new Thread(() -> {
      Runnable late = () -> close(socket);
      main.postDelayed(late, HELLO_MS);
      try {
        DataInputStream in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
        String who = readHello(in);
        main.removeCallbacks(late);
        main.post(() -> {
          // When two phones call each other, the call of the one with the lower id counts, on both.
          boolean isBoth = calling != null && calling.to.equals(who) && who.compareTo(id) < 0;
          if (link != null || !isWanted || (calling != null && !isBoth)) { close(socket); return; }
          if (calling != null) { BluetoothSocket mine = calling.socket; endCall(); close(mine); }
          Link opened = begin(socket, in, who, false);
          opened.queue.add(helloBytes());
        });
      } catch (IOException e) { main.removeCallbacks(late); close(socket); }
    }, "nearby-answer").start();
  }
  private byte[] helloBytes() { return ByteBuffer.allocate(8).put(MAGIC).putInt(Integer.parseUnsignedInt(id, 16)).array(); }
  private void hello(BluetoothSocket socket) throws IOException { socket.getOutputStream().write(helloBytes()); }
  private static String readHello(DataInputStream in) throws IOException {
    byte[] magic = new byte[MAGIC.length];
    in.readFully(magic);
    if (!java.util.Arrays.equals(magic, MAGIC)) throw new IOException("not OpenGames");
    return String.format("%08x", in.readInt());
  }

  private Link begin(BluetoothSocket socket, DataInputStream in, String who, boolean isMine) {
    link = new Link(socket, in);
    hasLinked = true;
    link.start();
    say("open", "id", who, "isMine", isMine);
    return link;
  }
  void send(String text) { if (link != null) link.send(text); }
  void hang() {
    endCallNow();
    if (link == null) return;
    Link old = link;
    link = null;
    old.finish();
  }
  private void endCallNow() { if (calling != null) { BluetoothSocket mine = calling.socket; endCall(); close(mine); } }

  /** An open line. */
  private final class Link {
    private final byte[] end = new byte[0];
    private final BluetoothSocket socket;
    private final DataInputStream in;
    final LinkedBlockingQueue<byte[]> queue = new LinkedBlockingQueue<>(MAX_QUEUE);

    Link(BluetoothSocket socket, DataInputStream in) { this.socket = socket; this.in = in; }
    void start() {
      new Thread(() -> {
        try {
          OutputStream to = socket.getOutputStream();
          for (byte[] next = queue.take(); next != end; next = queue.take()) to.write(next);
          Thread.sleep(FLUSH_MS);                        // closing at once would lose the last words
        } catch (IOException | InterruptedException e) { Log.w(TAG, "the line ended while sending"); }
        lost();
      }, "nearby-send").start();
      new Thread(() -> {
        try {
          while (true) {
            int size = in.readInt();
            if (size < 0 || size > MAX_TEXT) throw new IOException("a text of " + size);
            byte[] data = new byte[size];
            in.readFully(data);
            String text = new String(data, StandardCharsets.UTF_8);
            main.post(() -> { if (link == this) say("text", "data", text); });
          }
        } catch (IOException e) { Log.i(TAG, "the line ended: " + e.getMessage()); }
        lost();
      }, "nearby-read").start();
    }
    void send(String text) {
      byte[] data = text.getBytes(StandardCharsets.UTF_8);
      if (data.length > MAX_TEXT || !queue.offer(ByteBuffer.allocate(4 + data.length).putInt(data.length).put(data).array())) lost();
    }
    void finish() { if (!queue.offer(end)) close(); }
    void close() { Nearby.close(socket); queue.clear(); queue.offer(end); }
    private void lost() {
      close();
      main.post(() -> { if (link != this) return; link = null; say("gone"); refresh(); });
    }
  }

  private static void close(Closeable what) { try { if (what != null) what.close(); } catch (IOException e) { /* closed already */ } }
}
