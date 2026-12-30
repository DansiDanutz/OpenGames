import CoreBluetooth
import Foundation

/// What a phone says about itself: a version, the number of its channel, its id and its name.
struct Card: Equatable {
  let channel: UInt16, id: String, name: String
  static let maxName = 20

  init(channel: UInt16, id: String, name: String) { (self.channel, self.id, self.name) = (channel, id, name) }
  init?(_ data: Data) {
    let all = [UInt8](data)
    guard all.count >= 7, all[0] == Line.version else { return nil }
    channel = UInt16(all[1]) << 8 | UInt16(all[2])
    id = all[3 ..< 7].map { String(format: "%02x", $0) }.joined()
    name = String(decoding: all[7...], as: UTF8.self)
  }
  var data: Data {
    var shown = name
    while shown.utf8.count > Card.maxName { shown.unicodeScalars.removeLast() }
    return Data([Line.version, UInt8(channel >> 8), UInt8(channel & 0xFF)]) + Line.bytes(UInt32(id, radix: 16) ?? 0) + Data(shown.utf8)
  }
}

/// Finds other phones that search at the same time, and opens a line to one of them, as Nearby.java does on Android.
///
/// An Android phone puts its card into what it announces. An iPhone may announce only the service, so its card is a value
/// that others read. The app for Android does not read it yet: there the iPhone has to be the one that calls.
final class Nearby: NSObject {
  private static let service = CBUUID(string: "6f70656e-6761-6d65-732d-6e6561726279")
  private static let cardValue = CBUUID(string: "6f70656e-6761-6d65-732d-6e6561726264")
  private static let noCompany: UInt16 = 0xFFFF, gone = 8.0, tick = 1.0, connect = 15.0, helloTime = 6.0, sightings = 3

  private final class Phone {
    let device: CBPeripheral
    var card: Card?, seen = Date(), sightings = 0, isAndroid = false
    init(_ device: CBPeripheral) { self.device = device }
  }
  /// This phone reads the card of another one, or calls it.
  private final class Visit {
    let phone: Phone, to: String?
    var line: Line?, timer: Timer?
    init(_ phone: Phone, to: String?) { (self.phone, self.to) = (phone, to) }
  }

  var onEvent: ([String: Any]) -> Void = { _ in }
  private let id = String(format: "%08x", UInt32.random(in: 0 ... .max))
  private var name = "Player", isWanted = false, isShown = true
  private var central: CBCentralManager?, peripheral: CBPeripheralManager?
  private var channel: CBL2CAPPSM?, hasAskedForChannel = false, isSearching = false
  private var phones: [UUID: Phone] = [:], told = "", toldState = "", ticker: Timer?
  private var visit: Visit?, answers: [ObjectIdentifier: (Line, Timer)] = [:]
  private var line: Line?, lineDevice: CBPeripheral?

  /// What is missing before phones can be found, or nil.
  var needs: String? {
    switch CBManager.authorization {
    case .denied, .restricted: return "permission"
    default: break
    }
    guard let central, let peripheral else { return nil }
    let states = [central.state, peripheral.state]
    if states.contains(.unauthorized) { return "permission" }
    if states.contains(.unsupported) { return "unsupported" }
    return states.contains(.poweredOff) ? "bluetooth" : nil
  }
  private var isReady: Bool { central?.state == .poweredOn && peripheral?.state == .poweredOn }

  func look(_ who: String) {
    if name != who { endSearch() }
    name = who
    isWanted = true
    phones = [:]
    (told, toldState) = ("", "")
    if central == nil {                                    // the first time iOS asks the person here
      central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: false])
      peripheral = CBPeripheralManager(delegate: self, queue: .main, options: [CBPeripheralManagerOptionShowPowerAlertKey: false])
    }
    refresh()
  }
  func rest() { isWanted = false; endSearch() }
  /// The app is in front, or not. A line that is open stays.
  func show(_ isNow: Bool) { isShown = isNow; refresh() }
  func stop() { rest(); endVisit(); drop(); dropAnswers() }
  /// iOS shows its own question with a way to the settings.
  func askForBluetooth() {
    guard central != nil else { return }
    endSearch()
    central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: true])
  }

  /// Starts or stops the search as it should be now.
  func refresh() {
    if !isWanted || !isShown || !isReady || line != nil { endSearch() } else if !isSearching { startSearch() }
    if isWanted { sayState() }
  }
  private func sayState() {
    let isOn = isSearching && peripheral?.isAdvertising == true, needs = needs, now = "\(isOn) \(needs ?? "")"
    if now == toldState { return }
    toldState = now
    onEvent(["t": "state", "isOn": isOn, "needs": needs ?? NSNull()])
  }
  private func startSearch() {
    guard let central, let peripheral else { return }
    guard let channel else {
      if !hasAskedForChannel { hasAskedForChannel = true; peripheral.publishL2CAPChannel(withEncryption: false) }
      return                                               // goes on when the channel is there
    }
    isSearching = true
    let service = CBMutableService(type: Self.service, primary: true)
    service.characteristics = [CBMutableCharacteristic(type: Self.cardValue, properties: .read, value: Card(channel: channel, id: id, name: name).data, permissions: .readable)]
    peripheral.removeAllServices()
    peripheral.add(service)                                // announced when it is in place
    central.scanForPeripherals(withServices: [Self.service], options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
    ticker = Timer.scheduledTimer(withTimeInterval: Self.tick, repeats: true) { [weak self] _ in self?.sayPhones() }
  }
  private func endSearch() {
    ticker?.invalidate()
    ticker = nil
    if visit?.to == nil { endVisit() }
    guard isSearching else { return }
    isSearching = false
    if peripheral?.state == .poweredOn { peripheral?.stopAdvertising(); peripheral?.removeAllServices() }
    if central?.state == .poweredOn { central?.stopScan() }
  }
  private func sayPhones() {
    let old = Date(timeIntervalSinceNow: -Self.gone)
    phones = phones.filter { $0.value.seen > old || $0.value === visit?.phone }
    // A phone that changed its address is there twice for a moment.
    let all = Dictionary(phones.values.sorted { $0.seen < $1.seen }.compactMap(\.card).map { ($0.id, $0.name) }, uniquingKeysWith: { $1 }).sorted { $0.key < $1.key }
    let now = all.map { "\($0.key) \($0.value)" }.joined(separator: "\n")
    if now == told { return }
    told = now
    onEvent(["t": "phones", "phones": all.map { ["id": $0.key, "name": $0.value] }])
  }

  // MARK: Calling

  func call(_ to: String) {
    guard visit?.to == nil, line == nil else { return }    // the page asks again while it waits
    guard let phone = phones.values.filter({ $0.card?.id == to }).max(by: { $0.seen < $1.seen }) else { onEvent(["t": "failed"]); return }
    endVisit()
    begin(Visit(phone, to: to))
  }
  private func begin(_ new: Visit) {
    visit = new
    new.phone.device.delegate = self
    new.timer = Timer.scheduledTimer(withTimeInterval: Self.connect, repeats: false) { [weak self] _ in self?.fail(new) }
    central?.connect(new.phone.device)
  }
  private func fail(_ failed: Visit) {
    guard visit === failed else { return }
    endVisit()
    if failed.to == nil { failed.phone.sightings = 0 } else { onEvent(["t": "failed"]) }
  }
  private func endVisit(keepsDevice: Bool = false) {
    guard let old = visit else { return }
    visit = nil
    old.timer?.invalidate()
    if keepsDevice { return }
    old.line?.close()
    if central?.state == .poweredOn { central?.cancelPeripheralConnection(old.phone.device) }
  }

  // MARK: The open line

  private func open(_ new: Line, with who: String, isMine: Bool, device: CBPeripheral?) {
    line = new
    lineDevice = device
    new.onHello = nil
    new.onText = { [weak self] in self?.onEvent(["t": "text", "data": $0]) }
    new.onEnd = { [weak self, weak new] in if let new { self?.lost(new) } }
    endSearch()
    onEvent(["t": "open", "id": who, "isMine": isMine])
  }
  func send(_ text: String) { line?.send(text) }
  func hang() {
    if visit?.to != nil { endVisit() }
    guard let old = line else { return }
    let device = lineDevice
    (line, lineDevice) = (nil, nil)
    old.finish()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.release(device) }
    refresh()
  }
  private func lost(_ old: Line) {
    guard line === old else { return }
    drop()
    onEvent(["t": "gone"])
    refresh()
  }
  private func drop() {
    let device = lineDevice
    line?.close()
    (line, lineDevice) = (nil, nil)
    release(device)
  }
  private func release(_ device: CBPeripheral?) {
    guard let device, device !== lineDevice, device !== visit?.phone.device, central?.state == .poweredOn else { return }
    central?.cancelPeripheralConnection(device)
  }

  /// Another phone calls this one.
  private func answer(_ new: Line) {
    let key = ObjectIdentifier(new)
    let timer = Timer.scheduledTimer(withTimeInterval: Self.helloTime, repeats: false) { [weak self] _ in self?.forget(key)?.close() }
    answers[key] = (new, timer)
    new.onEnd = { [weak self] in _ = self?.forget(key) }
    new.onHello = { [weak self, weak new] who in
      guard let self, let new, forget(key) != nil else { return }
      // When two phones call each other, the call of the one with the lower id counts, on both.
      let isCalling = visit?.to != nil, isBoth = visit?.to == who && who < id
      guard line == nil, isWanted, !isCalling || isBoth else { new.close(); return }
      endVisit()
      new.hello(id)
      open(new, with: who, isMine: false, device: nil)
    }
  }
  @discardableResult private func forget(_ key: ObjectIdentifier) -> Line? {
    let old = answers.removeValue(forKey: key)
    old?.1.invalidate()
    return old?.0
  }
  private func dropAnswers() { for key in answers.keys { forget(key)?.close() } }
}

extension Nearby: CBPeripheralManagerDelegate {
  func peripheralManagerDidUpdateState(_ manager: CBPeripheralManager) {
    if manager.state != .poweredOn { channel = nil; hasAskedForChannel = false }
    refresh()
  }
  func peripheralManager(_ manager: CBPeripheralManager, didPublishL2CAPChannel number: CBL2CAPPSM, error: Error?) {
    if error == nil { channel = number } else { hasAskedForChannel = false }
    if error == nil { refresh() }
  }
  func peripheralManager(_ manager: CBPeripheralManager, didAdd service: CBService, error: Error?) {
    if isSearching, error == nil { manager.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [Self.service]]) }
  }
  func peripheralManagerDidStartAdvertising(_ manager: CBPeripheralManager, error: Error?) { if isWanted { sayState() } }
  func peripheralManager(_ manager: CBPeripheralManager, didOpen channel: CBL2CAPChannel?, error: Error?) {
    guard let channel, let input = channel.inputStream, let output = channel.outputStream else { return }
    answer(Line(input: input, output: output, holder: channel))
  }
}

extension Nearby: CBCentralManagerDelegate, CBPeripheralDelegate {
  func centralManagerDidUpdateState(_ manager: CBCentralManager) { if manager === central { refresh() } }
  func centralManager(_ manager: CBCentralManager, didDiscover device: CBPeripheral, advertisementData data: [String: Any], rssi: NSNumber) {
    guard isSearching else { return }
    let phone = phones[device.identifier] ?? Phone(device)
    phones[device.identifier] = phone
    phone.seen = Date()
    phone.sightings += 1
    if let said = data[CBAdvertisementDataManufacturerDataKey] as? Data, said.count > 2, UInt16(said[said.startIndex]) | UInt16(said[said.startIndex + 1]) << 8 == Self.noCompany, let card = Card(Data(said.dropFirst(2))) {
      phone.card = card
      phone.isAndroid = true
    } else if phone.card == nil, phone.sightings >= Self.sightings, visit == nil { begin(Visit(phone, to: nil)) }
  }
  func centralManager(_ manager: CBCentralManager, didConnect device: CBPeripheral) {
    guard let visit, visit.phone.device === device else { return }
    if visit.to != nil, visit.phone.isAndroid, let card = visit.phone.card { device.openL2CAPChannel(card.channel) } else { device.discoverServices([Self.service]) }
  }
  func centralManager(_ manager: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?) { ended(device) }
  func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?) { ended(device) }
  private func ended(_ device: CBPeripheral) {
    if let visit, visit.phone.device === device { fail(visit) }
    if let line, lineDevice === device { lost(line) }
  }
  func peripheral(_ device: CBPeripheral, didDiscoverServices error: Error?) {
    guard let visit, visit.phone.device === device else { return }
    guard let service = device.services?.first(where: { $0.uuid == Self.service }) else { fail(visit); return }
    device.discoverCharacteristics([Self.cardValue], for: service)
  }
  func peripheral(_ device: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    guard let visit, visit.phone.device === device else { return }
    guard let value = service.characteristics?.first(where: { $0.uuid == Self.cardValue }) else { fail(visit); return }
    device.readValue(for: value)
  }
  func peripheral(_ device: CBPeripheral, didUpdateValueFor value: CBCharacteristic, error: Error?) {
    guard let visit, visit.phone.device === device else { return }
    guard let card = value.value.flatMap(Card.init) else { fail(visit); return }
    visit.phone.card = card
    visit.phone.seen = Date()
    if visit.to == nil { endVisit(); sayPhones() } else if visit.to == card.id { device.openL2CAPChannel(card.channel) } else { fail(visit) }
  }
  func peripheral(_ device: CBPeripheral, didOpen channel: CBL2CAPChannel?, error: Error?) {
    guard let visit, visit.phone.device === device, let to = visit.to else { return }
    guard let channel, let input = channel.inputStream, let output = channel.outputStream else { fail(visit); return }
    let new = Line(input: input, output: output, holder: channel)
    visit.line = new
    new.onEnd = { [weak self, weak visit] in if let visit { self?.fail(visit) } }
    new.onHello = { [weak self, weak visit, weak new] who in
      guard let self, let visit, let new, self.visit === visit else { return }
      guard who == to else { fail(visit); return }
      endVisit(keepsDevice: true)
      open(new, with: who, isMine: true, device: device)
    }
    new.hello(id)
  }
}
