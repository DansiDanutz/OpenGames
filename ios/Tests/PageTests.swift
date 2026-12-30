import WebKit
import XCTest
@testable import OpenGames

/// The app itself in the simulator, against a match server on this computer: tools/pack-ios.js --test.
@MainActor final class PageTests: XCTestCase {
  /// One app. Two of them share the screen in a match between two people.
  private final class Phone: NSObject, WKScriptMessageHandler {
    let page: PageController
    private(set) var frame: WKFrameInfo?
    init(link: URL? = nil) {
      page = PageController(link: link, store: .nonPersistent())
      super.init()
    }
    func watch() {
      page.web.configuration.userContentController.add(self, name: "probe")
      page.web.configuration.userContentController.addUserScript(WKUserScript(source: "addEventListener('load', () => webkit.messageHandlers.probe.postMessage(''))", injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { if !message.frameInfo.isMainFrame { frame = message.frameInfo } }
    @discardableResult func js(_ text: String, inGame: Bool = false) async throws -> Any? {
      if inGame && frame == nil { throw XCTSkip("no game yet") }
      return try await page.web.callAsyncJavaScript(text, arguments: [:], in: inGame ? frame : nil, contentWorld: .page)
    }
    func text(_ text: String) async throws -> String { try await js(text) as? String ?? "" }
    /// Two minutes, because the first page after a simulator starts took over 40 seconds on GitHub's Macs.
    func until(_ what: String, _ seconds: Double = 120, file: StaticString = #filePath, line: UInt = #line) async throws {
      let end = Date(timeIntervalSinceNow: seconds)
      while Date() < end {
        if (try? await js("return Boolean(\(what))")) as? Bool == true { return }
        try await Task.sleep(for: .milliseconds(150))
      }
      let now = (try? await text("return `${location.href} ${document.getElementById('status')?.textContent} / ${document.getElementById('notice')?.textContent} / [${document.body?.className}] ${document.body?.innerText.slice(0, 300)}`.replace(/\\s+/g, ' ')")) ?? "no page"
      XCTFail("waited for \(what): \(now)", file: file, line: line)
      throw CancellationError()
    }
    func status(_ words: String, file: StaticString = #filePath, line: UInt = #line) async throws { try await until("document.getElementById('status').textContent.includes('\(words)')", file: file, line: line) }
    func click(_ selector: String) async throws { try await js("document.querySelector(`\(selector)`).click()") }
    func gameIsThere() async throws {
      for _ in 0 ..< 100 { if frame != nil { return }; try await Task.sleep(for: .milliseconds(100)) }
      XCTFail("no game's frame")
    }
    func forgetGame() { frame = nil }
  }
  private var window: UIWindow!

  private func open(_ phones: Phone...) async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene), root = UIViewController()
    window = UIWindow(windowScene: scene)
    window.windowLevel = .normal + 1
    window.rootViewController = root
    window.makeKeyAndVisible()
    for (i, phone) in phones.enumerated() {
      root.addChild(phone.page)
      let part = root.view.bounds.height / CGFloat(phones.count)
      phone.page.view.frame = CGRect(x: 0, y: CGFloat(i) * part, width: root.view.bounds.width, height: part)
      phone.watch()
      root.view.addSubview(phone.page.view)
      phone.page.didMove(toParent: root)
    }
    for phone in phones { try await phone.until("document.querySelectorAll('#games li').length > 8 || location.pathname.startsWith('/live')") }
  }
  override func tearDown() { window?.isHidden = true; window = nil }

  /// tools/shots.sh takes the picture outside: only there the graphics of a game are in it.
  private func shot(_ name: String) async throws {
    guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    try await Task.sleep(for: .seconds(1.5))
    let wish = URL(filePath: folder).appending(path: "\(name).wish")
    try Data().write(to: wish)
    for _ in 0 ..< 600 where FileManager.default.fileExists(atPath: wish.path()) { try await Task.sleep(for: .milliseconds(100)) }
    try? FileManager.default.removeItem(at: wish)   // no picture is better than one of the next screen
  }

  func testLinks() {
    let site = Site(), web = site.origin.absoluteString
    func page(_ text: String) -> String? { site.page(for: URL(string: text)!)?.absoluteString.replacingOccurrences(of: site.home.absoluteString.dropLast("/play".count), with: "") }
    XCTAssertEqual(page("\(web)/play/checkers#code=ABC"), "/play/checkers#code=ABC")
    XCTAssertEqual(page("\(web)/live/ABC234/chestnuts"), "/live/ABC234/chestnuts")
    XCTAssertEqual(page("\(web)/games/checkers"), "/play/checkers")
    XCTAssertEqual(page("\(web)/"), "/play")
    XCTAssertNil(page("\(web)/privacy"))
    XCTAssertNil(page("https://example.org/play"))
    XCTAssertNil(page("https://accounts.google.com/"))
  }

  func testHomeAndNearby() async throws {
    let ann = Phone()
    try await open(ann)
    try await ann.until("!document.getElementById('nearbyOpen').hidden && document.getElementById('install').hidden && !document.getElementById('saved').hidden")
    let isSecure = try await ann.js("return isSecureContext && crypto.subtle !== undefined && document.documentElement.scrollWidth <= innerWidth") as? Bool
    XCTAssertEqual(isSecure, true)
    try await shot("1-home")
    try await ann.click("#nearbyOpen")
    // The simulator has no Bluetooth. That the page hears so shows that the line works in both directions.
    try await ann.until("/too old|may not look|Bluetooth is off|Looking/.test(document.getElementById('nearbyText').textContent)")
    try await shot("nearby")
  }

  func testEveryGameAloneAndNoWayOut() async throws {
    let ann = Phone()
    try await open(ann)
    let names = try await ann.js("return [...document.querySelectorAll('#games [aria-label^=\"Play \"]')].map((b) => b.getAttribute('aria-label'))") as? [String] ?? []
    XCTAssertGreaterThan(names.count, 8)
    for name in names {
      ann.forgetGame()
      try await ann.click("#games [aria-label=\"\(name)\"]")
      try await ann.until("!document.getElementById('room').hidden")
      try await ann.click("#solo")
      try await ann.status("Playing")
      try await ann.gameIsThere()
      let drawn = try await ann.js("await new Promise((done) => setTimeout(done, 1500)); const c = document.querySelector('canvas'); return c ? c.width > 50 : document.body.innerText.trim().length > 20", inGame: true) as? Bool
      XCTAssertEqual(drawn, true, "\(name) has no picture")
      try await shot("game-" + name.dropFirst(5).lowercased().filter { $0.isLetter || $0.isNumber })
      let out = try await ann.js("""
        const tried = {}, test = async (name, fn) => { try { tried[name] = await fn(); } catch { tried[name] = 'refused'; } };
        await test('fetch', async () => (await fetch('/web/games.json')).status);
        await test('outside', async () => (await fetch('https://example.org/')).status);
        await test('parent', () => parent.document.title);
        await test('storage', () => localStorage.length);
        await test('line', () => typeof webkit.messageHandlers.line?.postMessage);
        await test('origin', () => origin);
        return tried;
        """, inGame: true) as? [String: Any]
      for what in ["fetch", "outside", "parent", "storage"] { XCTAssertEqual(out?[what] as? String, "refused", "\(name): \(what)") }
      XCTAssertNotEqual(out?["line"] as? String, "function", name)
      XCTAssertEqual(out?["origin"] as? String, "null", name)
      try await ann.click("#leave")
      try await ann.status("You gave up")
      try await ann.click("#leave")
      try await ann.until("!document.getElementById('library').hidden || !document.getElementById('room').hidden")
      try await ann.js("if (document.getElementById('library').hidden) document.getElementById('roomBack').click()")
      try await ann.until("!document.getElementById('library').hidden")
    }
  }

  func testMatchOverTheInternet() async throws {
    let ann = Phone(), bob = Phone()
    try await open(ann, bob)
    try await ann.click("#games [aria-label=\"Play Checkers\"]")
    try await ann.until("document.getElementById('code').textContent.length > 3")
    let code = try await ann.text("return document.getElementById('code').textContent")
    try await bob.click("#games [aria-label=\"Play Checkers\"]")
    try await bob.js("document.getElementById('joinCode').value = '\(code)'; document.getElementById('joinForm').requestSubmit()")
    try await bob.until("!document.getElementById('terms').hidden")
    try await bob.click("#termsYes")
    try await ann.status("Playing")
    try await bob.status("Playing")
    print("CONNECTED BY:", try await ann.text("return document.getElementById('mode').textContent"))
    try await shot("match")
    try await bob.click("#leave")
    try await ann.status("You win")
  }

  func testRoomForAGroup() async throws {
   for i in 1 ... 5 {   // TEMPORARY, five times
    let ann = Phone(link: URL(string: Site().origin.absoluteString + "/live?game=chestnuts"))
    try await open(ann)
    try await ann.until("location.pathname === '/live' && document.querySelector('#picks input:checked')?.value === 'chestnuts'")
    try await shot("live")
    try await ann.js("""
      const log = window.health = [], real = window.fetch, t0 = performance.now(), say = (x) => log.push(Math.round(performance.now() - t0) + ':' + x);
      window.fetch = async (...a) => { if (a[0] !== '/health') return real(...a); say('ask online=' + navigator.onLine + ' hidden=' + document.hidden); a[1].signal.addEventListener('abort', () => say('abort'));
        try { const r = await real(...a); say('status ' + r.status + ' ok=' + r.ok); return r; } catch (e) { say('error ' + e); throw e; } };
      say('submit online=' + navigator.onLine);
      let last = performance.now(); setInterval(() => { const now = performance.now(); if (now - last > 700) say('stood still ' + Math.round(now - last)); last = now; }, 100);
      document.getElementById('enter').requestSubmit();
      """)
    try? await ann.until("document.getElementById('link')?.textContent.startsWith('http') || document.body.classList.contains('is-alone')", 40)
    print(Date(), "CONNECTED BY: log \(i)", (try? await ann.text("return window.health.join(' | ') + ' alone=' + document.body.classList.contains('is-alone')")) ?? "none")
    print("CONNECTED BY: room \(i)")
    try await shot("live-room")
    window.isHidden = true
   }
  }
}
