import Foundation

/// An open line to another phone: each side first sends MAGIC and its id, then texts with their length in front, as
/// android/src/live/opengames/app/Nearby.java does. Everything runs on the main thread.
final class Line: NSObject, StreamDelegate {
  static let version: UInt8 = 1, maxText = 64 * 1024, maxQueue = 512
  private static let magic = Data("OGN".utf8) + [version], helloSize = 8, flush = 0.4

  private let input: InputStream, output: OutputStream
  /// Whatever has to stay for the streams to live, such as the Bluetooth channel.
  private let holder: Any?
  private var got = Data(), queue: [Data] = [], sent = 0
  private var isEnding = false
  private(set) var isClosed = false
  private(set) var who: String?

  var onHello: ((String) -> Void)?, onText: ((String) -> Void)?, onEnd: (() -> Void)?

  init(input: InputStream, output: OutputStream, holder: Any? = nil) {
    self.input = input
    self.output = output
    self.holder = holder
    super.init()
    for stream in [input, output] as [Stream] {
      stream.delegate = self
      stream.schedule(in: .main, forMode: .common)
      stream.open()
    }
  }

  func hello(_ id: String) { push(Line.magic + Line.bytes(UInt32(id, radix: 16) ?? 0)) }
  func send(_ text: String) {
    let data = Data(text.utf8)
    guard data.count <= Line.maxText, queue.count < Line.maxQueue else { end(); return }
    push(Line.bytes(UInt32(data.count)) + data)
  }
  /// Closes when everything is sent, and a moment later: closing at once would lose the last words.
  func finish() {
    onHello = nil
    onText = nil
    onEnd = nil
    isEnding = true
    write()
  }
  func close() {
    guard !isClosed else { return }
    isClosed = true
    for stream in [input, output] as [Stream] {
      stream.delegate = nil
      stream.close()
      stream.remove(from: .main, forMode: .common)
    }
  }

  private func end() {
    guard !isClosed else { return }
    close()
    onEnd?()
  }
  private func push(_ data: Data) {
    guard !isClosed, !isEnding else { return }
    queue.append(data)
    write()
  }
  private func write() {
    while !isClosed, output.hasSpaceAvailable, let next = queue.first {
      let n = next.withUnsafeBytes { output.write($0.baseAddress!.assumingMemoryBound(to: UInt8.self) + sent, maxLength: next.count - sent) }
      if n < 0 { end(); return }
      if n == 0 { return }
      sent += n
      if sent == next.count { queue.removeFirst(); sent = 0 }
    }
    if isEnding, queue.isEmpty, !isClosed { DispatchQueue.main.asyncAfter(deadline: .now() + Line.flush) { self.close() } }
  }
  private func read() {
    var part = [UInt8](repeating: 0, count: 4096)
    while !isClosed, input.hasBytesAvailable {
      let n = input.read(&part, maxLength: part.count)
      if n <= 0 { if n < 0 { end() }; return }
      got.append(contentsOf: part[0 ..< n])
      if !take() { end(); return }
    }
  }
  /// Reads what has arrived in full. False when the other side does not speak as we do.
  private func take() -> Bool {
    if who == nil {
      guard got.count >= Line.helloSize else { return true }
      guard got.prefix(Line.magic.count) == Line.magic else { return false }
      let id = String(format: "%08x", Line.number(got.dropFirst(Line.magic.count)))
      got = Data(got.dropFirst(Line.helloSize))
      who = id
      onHello?(id)
    }
    while !isClosed, got.count >= 4 {
      let size = Int(Line.number(got))
      guard size <= Line.maxText else { return false }
      guard got.count >= 4 + size else { return true }
      let text = String(decoding: got.dropFirst(4).prefix(size), as: UTF8.self)
      got = Data(got.dropFirst(4 + size))
      onText?(text)
    }
    return true
  }
  static func bytes(_ n: UInt32) -> Data { withUnsafeBytes(of: n.bigEndian) { Data($0) } }
  static func number(_ data: Data) -> UInt32 { data.prefix(4).reduce(0) { $0 << 8 | UInt32($1) } }

  func stream(_ stream: Stream, handle event: Stream.Event) {
    switch event {
    case .hasBytesAvailable: read()
    case .hasSpaceAvailable: write()
    case .endEncountered, .errorOccurred:
      if stream === input { read() }                       // the last words
      end()
    default: break
    }
  }
}
