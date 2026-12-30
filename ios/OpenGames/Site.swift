import Foundation
import Network
import WebKit

/// The pages inside the app, as the server would send them, with the same rules for what a page may do. They have an
/// address of their own, `opengames://<the website>/`, because WebKit does not let an app answer for `https`. What is
/// not in the app (accounts, ratings, rooms for a group) is asked from the website.
final class Site: NSObject, WKURLSchemeHandler {
  static let scheme = "opengames"

  private struct Index: Decodable {
    struct File: Decodable { let file: String, type: String, charset: String?, headers: [String: String] }
    let host: String, site: String, pages: [String: String?], files: [String: File]
  }
  private let folder: URL
  private let index: Index
  private let line = NWPathMonitor()
  private let session: URLSession
  private var running: [ObjectIdentifier: Task<Void, Never>] = [:]
  /// Whether the page of the rooms on the screen came from the website. Its files then have to come from there too.
  private var isLiveOnline = false

  /// The website, such as https://play.example.org.
  let origin: URL
  var home: URL { address("/play") }

  init(folder: URL = Bundle.main.bundleURL.appending(path: "site", directoryHint: .isDirectory)) {
    self.folder = folder
    do { index = try JSONDecoder().decode(Index.self, from: Data(contentsOf: folder.appending(path: "index.json"))) } catch { fatalError("the app is not complete: \(error)") }
    origin = URL(string: index.site)!
    let settings = URLSessionConfiguration.ephemeral       // no cookies and nothing kept on the phone
    settings.httpShouldSetCookies = false
    settings.requestCachePolicy = .reloadIgnoringLocalCacheData
    session = URLSession(configuration: settings)
    super.init()
    line.start(queue: .main)
  }
  deinit { line.cancel() }

  func address(_ path: String) -> URL { URL(string: "\(Site.scheme)://\(index.host)\(path)")! }
  func isOwn(_ url: URL) -> Bool { url.scheme == Site.scheme && url.absoluteString.hasPrefix("\(Site.scheme)://\(index.host)/") }

  /// The page of this app for an address of the website, or nil when it has none.
  func page(for link: URL) -> URL? {
    guard isOwn(link) || (link.scheme == origin.scheme && link.host() == origin.host() && link.port == origin.port) else { return nil }
    let path = link.path(), end = link.fragment(percentEncoded: true).map { "#\($0)" } ?? ""
    if path.isEmpty || path == "/" { return home }
    if path.wholeMatch(of: /\/games\/[a-z0-9-]+/) != nil { return address("/play" + path.dropFirst("/games".count)) }
    guard Site.isPlay(path) || Site.isLive(path) || path == "/quest" else { return nil }
    return address(path + (link.query(percentEncoded: true).map { "?\($0)" } ?? "") + end)
  }
  static func isPlay(_ path: String) -> Bool { path.wholeMatch(of: /\/play(\/[a-z0-9-]{1,40})?/) != nil }
  /// The page of the rooms for a group. The rest under /live/ are its files.
  static func isLive(_ path: String) -> Bool { path.wholeMatch(of: /\/live(\/[A-Za-z2-9]{6}(\/[a-z0-9-]{1,40})?)?/) != nil }

  // MARK: Answers

  private func file(for path: String) -> Index.File? {
    let page = Site.isPlay(path) ? "play" : Site.isLive(path) ? "live" : path == "/quest" ? "quest" : nil
    return index.files[page.flatMap { index.pages[$0] ?? nil } ?? path]
  }
  /// A game's frame has no origin, so its rules name the address its files come from.
  private func rules(_ text: String) -> String { text.replacingOccurrences(of: "https://\(index.host)", with: "\(Site.scheme)://\(index.host)") }

  func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url, isOwn(url) else { task.didFailWithError(URLError(.unsupportedURL)); return }
    let path = url.path(percentEncoded: false), isGet = task.request.httpMethod == "GET"
    if path == "/sw.js" { finish(task, 404, ["content-type": "text/plain"], Data()); return }
    let isRoom = Site.isLive(path)
    if isRoom { isLiveOnline = line.currentPath.status == .satisfied }
    // Rooms for a group need the server, and then its own newest page. Without internet there is the one in the app.
    let isInside = isGet && !(path.hasPrefix("/live") && isLiveOnline)
    if isInside, let found = file(for: path) { give(found, to: task); return }
    let id = ObjectIdentifier(task)
    running[id] = Task { @MainActor [weak self] in
      guard let self else { return }
      do {
        let begun = Date(); if path == "/health" { print("CONNECTED BY: app asks") }   // TEMPORARY
        let (data, response) = try await session.data(for: outside(task.request, url))
        if path == "/health" { print("CONNECTED BY: app heard", Date().timeIntervalSince(begun), running[id] != nil) }   // TEMPORARY
        guard running.removeValue(forKey: id) != nil, let response = response as? HTTPURLResponse else { return }
        finish(task, response.statusCode, kept(response), data)
      } catch {
        guard running.removeValue(forKey: id) != nil else { return }
        if isRoom, isGet, let found = file(for: path) { isLiveOnline = false; give(found, to: task) } else { task.didFailWithError(error) }
      }
    }
  }
  func webView(_ view: WKWebView, stop task: WKURLSchemeTask) { running.removeValue(forKey: ObjectIdentifier(task))?.cancel() }

  private func outside(_ request: URLRequest, _ url: URL) -> URLRequest {
    var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)!
    parts.scheme = origin.scheme
    parts.host = origin.host()
    parts.port = origin.port
    var out = URLRequest(url: parts.url!, timeoutInterval: 60)
    out.httpMethod = request.httpMethod
    out.httpBody = request.httpBody
    if let type = request.value(forHTTPHeaderField: "Content-Type") { out.setValue(type, forHTTPHeaderField: "Content-Type") }
    return out
  }
  private func kept(_ response: HTTPURLResponse) -> [String: String] {
    var headers: [String: String] = [:]
    for name in ["content-type", "cache-control", "content-security-policy", "access-control-allow-origin", "x-content-type-options", "referrer-policy"] {
      if let value = response.value(forHTTPHeaderField: name) { headers[name] = value }
    }
    return headers
  }
  private func give(_ found: Index.File, to task: WKURLSchemeTask) {
    guard let data = try? Data(contentsOf: folder.appending(path: found.file)) else { task.didFailWithError(URLError(.cannotOpenFile)); return }
    var headers = found.headers
    headers["content-type"] = found.type + (found.charset.map { "; charset=\($0)" } ?? "")
    finish(task, 200, headers, data)
  }
  private func finish(_ task: WKURLSchemeTask, _ status: Int, _ headers: [String: String], _ data: Data) {
    var all = headers
    all["content-security-policy"] = headers["content-security-policy"].map(rules)
    all["content-length"] = String(data.count)
    task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: all)!)
    task.didReceive(data)
    task.didFinish()
  }
}
