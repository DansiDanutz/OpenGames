import SafariServices
import UIKit
import WebKit

/// One window with the pages of OpenGames, which are inside the app, and a line from the page to Bluetooth.
final class PageController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  /// Our own small script lives apart from the page. Only the page itself gets the line to the app: not a game's frame.
  private static let world = WKContentWorld.world(name: "opengames-app")
  private static let bridge = """
    let port = null;
    const app = webkit.messageHandlers.line;
    addEventListener('opengames-ready', () => {
      if (port) return;
      const { port1, port2 } = new MessageChannel();
      port = port1;
      port.onmessage = ({ data }) => { if (typeof data === 'string') app.postMessage(data); };
      postMessage('opengames-line', '*', [port2]);
    });
    globalThis.toPage = (text) => port?.postMessage(text);
    """
  let site: Site
  let nearby: Nearby
  private(set) var web: WKWebView!
  private var first: URL?
  private let store: WKWebsiteDataStore

  init(link: URL? = nil, site: Site = Site(), store: WKWebsiteDataStore = .default()) {
    self.site = site
    self.store = store
    nearby = Nearby()
    first = link.flatMap(site.page)
    super.init(nibName: nil, bundle: nil)
    nearby.onEvent = { [weak self] in self?.toPage($0) }
  }
  @available(*, unavailable) required init?(coder: NSCoder) { fatalError("not used") }

  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(named: "Ground")
    let settings = WKWebViewConfiguration()
    settings.websiteDataStore = store
    settings.setURLSchemeHandler(site, forURLScheme: Site.scheme)
    settings.allowsInlineMediaPlayback = true
    settings.mediaTypesRequiringUserActionForPlayback = []
    settings.dataDetectorTypes = []
    settings.userContentController.add(Weak(self), contentWorld: Self.world, name: "line")
    settings.userContentController.addUserScript(WKUserScript(source: Self.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.world))
    // A page of the website itself, such as the rooms for a group, has to know too that it is in the app.
    settings.userContentController.addUserScript(WKUserScript(source: "Object.assign(document.documentElement.dataset, { app: 'ios', site: '\(site.origin.absoluteString)' })", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: .zero, configuration: settings)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.isOpaque = false
    web.backgroundColor = view.backgroundColor
    web.scrollView.backgroundColor = view.backgroundColor
    web.scrollView.bounces = false
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.allowsLinkPreview = false
    #if DEBUG
    web.isInspectable = true
    #endif
    web.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(web)
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
    ])
    web.load(URLRequest(url: first ?? site.home))
    first = nil
  }

  /// An invite: https://<the website>/play/<game>#...
  func open(link: URL) {
    guard let page = site.page(for: link) else { openOutside(link); return }
    if isViewLoaded { web.load(URLRequest(url: page)) } else { first = page }
  }

  // MARK: Where a page may go

  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { decisionHandler(.cancel); return }
    guard let frame = action.targetFrame else { decisionHandler(.allow); return }     // a new window: see below
    if !frame.isMainFrame { decisionHandler(site.isOwn(url) || url.scheme == "about" ? .allow : .cancel); return }
    guard let page = site.page(for: url) else { decisionHandler(.cancel); openOutside(url); return }
    if page == url { decisionHandler(.allow); return }
    decisionHandler(.cancel)
    view.load(URLRequest(url: page))
  }
  func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if action.sourceFrame.isMainFrame, let url = action.request.url { openOutside(url) }
    return nil
  }
  /// WhatsApp and pages of others open outside. A page of our own website, such as the one about privacy, opens on top.
  private func openOutside(_ url: URL) {
    if site.isOwn(url), var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
      parts.scheme = "https"
      if let there = parts.url { present(SFSafariViewController(url: there), animated: true) }
    } else if url.scheme == "https" || url.scheme == "mailto" { UIApplication.shared.open(url) }
  }
  func webView(_ view: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { quiet() }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { quiet(); view.load(URLRequest(url: site.home)) }
  private func quiet() {
    nearby.stop()
    UIApplication.shared.isIdleTimerDisabled = false
  }

  // MARK: Questions of a page

  func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    ask(message, isQuestion: false) { _ in completionHandler() }
  }
  func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    guard frame.isMainFrame else { completionHandler(false); return }
    ask(message, isQuestion: true, then: completionHandler)
  }
  private func ask(_ message: String, isQuestion: Bool, then: @escaping (Bool) -> Void) {
    guard presentedViewController == nil, view.window != nil else { then(false); return }
    let box = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    if isQuestion { box.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in then(false) }) }
    box.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in then(true) })
    present(box, animated: true)
  }

  // MARK: The line between the page and Bluetooth. app/shell/nearby.js has the list of commands and events.

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let text = message.body as? String,
          let command = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any], let type = command["t"] as? String else { return }
    switch type {
    case "look":
      UIApplication.shared.isIdleTimerDisabled = true
      nearby.look(command["name"] as? String ?? "Player")
    case "rest": nearby.rest()
    case "call": nearby.call(command["id"] as? String ?? "")
    case "text": nearby.send(command["data"] as? String ?? "")
    case "hang":
      UIApplication.shared.isIdleTimerDisabled = false
      nearby.hang()
    case "fix":
      if nearby.needs == "permission", let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) } else { nearby.askForBluetooth() }
    default: break
    }
  }
  private func toPage(_ event: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: event), let text = String(data: data, encoding: .utf8) else { return }
    web.callAsyncJavaScript("toPage(text)", arguments: ["text": text], in: nil, in: Self.world)
  }

  /// WebKit holds on to whoever listens to a page.
  private final class Weak: NSObject, WKScriptMessageHandler {
    private weak var to: PageController?
    init(_ to: PageController) { self.to = to }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { to?.userContentController(controller, didReceive: message) }
  }
}
