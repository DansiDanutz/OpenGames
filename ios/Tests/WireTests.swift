import XCTest
@testable import OpenGames

/// What two phones say to each other, without Bluetooth.
final class WireTests: XCTestCase {
  func testCardIsTheOneOfAndroid() throws {
    let card = Card(channel: 0x0085, id: "0a1b2c3d", name: "Ana")
    XCTAssertEqual([UInt8](card.data), [1, 0x00, 0x85, 0x0A, 0x1B, 0x2C, 0x3D] + Array("Ana".utf8))
    XCTAssertEqual(Card(card.data), card)
    XCTAssertNil(Card(Data([2, 0, 0x85, 1, 2, 3, 4])))
    XCTAssertNil(Card(Data([1, 0])))
    let long = try XCTUnwrap(Card(Card(channel: 200, id: "ffffffff", name: "Țțțțțțțțțțțțțțț").data))
    XCTAssertEqual(long.name, "Țțțțțțțțțț")               // 20 bytes, and no half letter
  }

  private func pair() -> (Line, Line) {
    var inA: InputStream?, outA: OutputStream?, inB: InputStream?, outB: OutputStream?
    Stream.getBoundStreams(withBufferSize: 512, inputStream: &inA, outputStream: &outB)
    Stream.getBoundStreams(withBufferSize: 512, inputStream: &inB, outputStream: &outA)
    return (Line(input: inA!, output: outA!), Line(input: inB!, output: outB!))
  }
  func testLineCarriesTextsWholeAndInOrder() {
    let (a, b) = pair(), done = expectation(description: "all arrived"), met = expectation(description: "hello"), gone = expectation(description: "gone")
    let texts = ["{}", String(repeating: "ț", count: 30_000), "", "last"]
    var got: [String] = []
    b.onHello = { XCTAssertEqual($0, "00c0ffee"); met.fulfill() }
    b.onText = { got.append($0); if got.count == texts.count { done.fulfill() } }
    b.onEnd = { gone.fulfill() }
    a.hello("00c0ffee")
    texts.forEach(a.send)
    a.finish()
    wait(for: [met, done, gone], timeout: 10, enforceOrder: true)
    XCTAssertEqual(got, texts)
  }
  func testLineEndsWhenTheOtherSideIsNotOurs() {
    var input: InputStream?, output: OutputStream?, back: InputStream?, away: OutputStream?
    Stream.getBoundStreams(withBufferSize: 512, inputStream: &input, outputStream: &output)
    Stream.getBoundStreams(withBufferSize: 512, inputStream: &back, outputStream: &away)
    let line = Line(input: input!, output: away!), ended = expectation(description: "ended")
    line.onHello = { _ in XCTFail("this was no hello") }
    line.onEnd = { ended.fulfill() }
    output!.open()
    _ = output!.write(Array("GET / HTTP/1.1\r\n".utf8), maxLength: 16)
    wait(for: [ended], timeout: 5)
  }
}
