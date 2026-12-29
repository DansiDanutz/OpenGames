package live.opengames.app;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/** The pages inside the app, as the server would send them, with the same rules for what a page may do. */
final class Site {
  private final AssetManager assets;
  private final JSONObject files, pages;
  final String host;

  Site(AssetManager assets) {
    this.assets = assets;
    try (InputStream in = assets.open("site/index.json")) {
      JSONObject index = new JSONObject(new String(in.readAllBytes(), StandardCharsets.UTF_8));
      host = index.getString("host");
      files = index.getJSONObject("files");
      pages = index.getJSONObject("pages");
    } catch (IOException | JSONException e) { throw new IllegalStateException("the app is not complete", e); }
  }

  /** The file for an address, or null when it is not in the app. */
  WebResourceResponse answer(String path) {
    JSONObject file = files.optJSONObject(pageFor(path));
    if (file == null) return null;
    try {
      Map<String, String> headers = new HashMap<>();
      JSONObject given = file.getJSONObject("headers");
      for (Iterator<String> it = given.keys(); it.hasNext();) { String name = it.next(); headers.put(name, given.getString(name)); }
      String charset = file.isNull("charset") ? null : file.getString("charset");
      return new WebResourceResponse(file.getString("type"), charset, 200, "OK", headers, assets.open("site/" + file.getString("file")));
    } catch (IOException | JSONException e) { return missing(); }
  }

  private String pageFor(String path) {
    String page = path.equals("/play") || path.matches("/play/[a-z0-9-]{1,40}") ? "play" : isLive(path) ? "live" : path.equals("/quest") ? "quest" : null;
    return page == null ? path : pages.optString(page, path);
  }

  /** The page of the rooms for a group. The rest under /live/ are its files. */
  static boolean isLive(String path) { return path.matches("/live(/[A-Za-z2-9]{6}(/[a-z0-9-]{1,40})?)?"); }

  static WebResourceResponse missing() {
    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
  }
}
