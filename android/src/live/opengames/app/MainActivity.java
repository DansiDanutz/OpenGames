package live.opengames.app;

import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Insets;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONException;
import org.json.JSONObject;

/** One window with the pages of OpenGames, which are inside the app, and a line from the page to Bluetooth. */
public final class MainActivity extends Activity {
  private static final int ASK_PERMISSION = 1, ASK_BLUETOOTH = 2;
  private Site site;
  private WebView web;
  private FrameLayout frame;
  private Nearby nearby;
  private WebMessagePort port;
  private boolean isLined, wasRefused;
  private volatile boolean isLiveOnline;

  private final BroadcastReceiver bluetoothChanged = new BroadcastReceiver() {
    @Override public void onReceive(Context context, Intent intent) { nearby.refresh(); }
  };

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    site = new Site(getAssets());
    nearby = new Nearby(this, this::toPage);
    frame = new FrameLayout(this);
    frame.setBackgroundColor(getColor(R.color.ground));
    frame.setOnApplyWindowInsetsListener((view, insets) -> {
      if (Build.VERSION.SDK_INT >= 30) {
        Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        return WindowInsets.CONSUMED;
      }
      return view.onApplyWindowInsets(insets);
    });
    setContentView(frame);
    // The pages are in the app already. A worker would put the ones of the website in their place.
    ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) { return Site.missing(); }
    });
    registerReceiver(bluetoothChanged, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
    openPage();
  }

  private void openPage() {
    web = new WebView(this);
    web.setBackgroundColor(getColor(R.color.ground));
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setTextZoom(100);
    web.setWebChromeClient(new WebChromeClient());
    web.setWebViewClient(new Pages());
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    frame.addView(web);
    web.loadUrl(home());
  }

  private String home() { return "https://" + site.host + "/play"; }

  private boolean isOnline() {
    ConnectivityManager net = getSystemService(ConnectivityManager.class);
    NetworkCapabilities has = net.getNetworkCapabilities(net.getActiveNetwork());
    return has != null && has.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
  }

  private final class Pages extends WebViewClient {
    private boolean isOwn(Uri url) { return "https".equals(url.getScheme()) && site.host.equals(url.getAuthority()); }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri url = request.getUrl();
      String path = url.getPath();
      if (!isOwn(url) || path == null || !"GET".equals(request.getMethod())) return null;
      if (path.equals("/sw.js")) return Site.missing();
      // Rooms for a group need the server, and then its own newest page. Without internet there is the one in the app.
      if (Site.isLive(path)) isLiveOnline = isOnline();
      if (path.startsWith("/live") && isLiveOnline) return null;
      return site.answer(path);
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      Uri url = request.getUrl();
      if (!request.isForMainFrame()) return !isOwn(url);
      if (!isOwn(url)) { openOutside(url); return true; }
      String path = String.valueOf(url.getPath());
      if (path.isEmpty() || path.equals("/")) { view.loadUrl(home()); return true; }
      if (path.matches("/games/[a-z0-9-]+")) { view.loadUrl(home() + path.substring("/games".length())); return true; }
      return false;
    }

    @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
      isLined = false;
      if (port != null) port.close();
      port = null;
      nearby.stop();
    }

    @Override public void onPageFinished(WebView view, String url) {
      Uri at = Uri.parse(url);
      if (isLined || !isOwn(at) || !String.valueOf(at.getPath()).startsWith("/play")) return;
      isLined = true;
      // Only the page itself gets the port: not a game's frame, and not a page of another address.
      WebMessagePort[] ends = view.createWebMessageChannel();
      port = ends[0];
      port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
        @Override public void onMessage(WebMessagePort from, WebMessage message) { fromPage(message.getData()); }
      });
      view.postWebMessage(new WebMessage("opengames-line", new WebMessagePort[] { ends[1] }), Uri.parse("https://" + site.host));
    }

    @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      nearby.stop();
      port = null;
      isLined = false;
      frame.removeView(view);
      view.destroy();
      openPage();
      return true;
    }
  }

  private void openOutside(Uri url) {
    if (!"https".equals(url.getScheme()) && !"mailto".equals(url.getScheme())) return;
    try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { /* no app for it */ }
  }

  private void toPage(JSONObject event) { if (port != null) port.postMessage(new WebMessage(event.toString())); }

  private void fromPage(String text) {
    try {
      JSONObject command = new JSONObject(text);
      switch (command.getString("t")) {
        case "look":
          getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          boolean isFirst = !nearby.isWanted();
          nearby.look(command.optString("name", "Player"));
          if (isFirst && !nearby.hasLinkedBefore() && nearby.needs() != null && !wasRefused) fix();
          break;
        case "rest": nearby.rest(); break;
        case "call": nearby.call(command.getString("id")); break;
        case "text": nearby.send(command.getString("data")); break;
        case "hang":
          getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          nearby.hang();
          break;
        case "fix": fix(); break;
        default: break;
      }
    } catch (JSONException e) { /* not a command */ }
  }

  /** Asks the person for what is missing. */
  private void fix() {
    String needs = nearby.needs();
    if ("permission".equals(needs)) {
      String[] wanted = Nearby.permissions();
      if (wasRefused && !shouldShowRequestPermissionRationale(wanted[0])) {
        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
      } else requestPermissions(wanted, ASK_PERMISSION);
    } else if ("bluetooth".equals(needs)) startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ASK_BLUETOOTH);
    else if ("location".equals(needs)) startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
  }

  @Override public void onRequestPermissionsResult(int request, String[] names, int[] answers) {
    if (request != ASK_PERMISSION) return;
    wasRefused = "permission".equals(nearby.needs());
    nearby.refresh();
    if ("bluetooth".equals(nearby.needs())) fix();
  }

  @Override protected void onActivityResult(int request, int result, Intent data) { nearby.refresh(); }
  @Override protected void onStart() { super.onStart(); nearby.show(true); }
  @Override protected void onStop() { nearby.show(false); super.onStop(); }

  @Override public void onBackPressed() {
    if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
  }

  @Override protected void onDestroy() {
    unregisterReceiver(bluetoothChanged);
    nearby.stop();
    web.destroy();
    super.onDestroy();
  }
}
