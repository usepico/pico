import CryptoKit
import Foundation

// The hosts this phone keeps, in the order they show, and the one that is current. A host's pairing is the text its
// own page reads and writes, kept as it was written: only this file looks inside it, and only for who it names.
struct Host: Codable, Equatable {
    let hostId: String
    var hostName: String
    // What the phone calls the host: the host's own name unless the user renamed it, or another host has that name.
    var name: String
    var pairing: String
}

enum HostProblem: LocalizedError, Equatable {
    case notPaired
    case unsafeId
    case unknown
    case taken(String)
    case unreadable(String)

    var errorDescription: String? {
        switch self {
        case .notPaired: return "the pairing is not one that pico gave"
        case .unsafeId: return "the host id is not one pico gives"
        case .unknown: return "this phone has no such host"
        case .taken(let name): return "You already have a host named \(name)."
        case .unreadable(let problem): return "the phone could not read its hosts: \(problem)"
        }
    }
}

// What a pairing text says of the host it is for. A text is whole only when it is what the page keeps: a Paired record has
// every field of its type and at least one route of a kind the app knows, and an Unpaired one has its host id and nothing else.
struct PairingText {
    let paired: Bool
    let hostId: String
    let hostName: String?
    let token: String?
    let relays: [String]

    init?(_ text: String) {
        guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let hostId = object["hostId"] as? String else { return nil }
        self.hostId = hostId
        switch object["_tag"] as? String {
        case "Unpaired":
            guard object.count == 2 else { return nil }
            (paired, hostName, token, relays) = (false, nil, nil, [])
        case "Paired":
            guard let name = object["hostName"] as? String, let token = object["token"] as? String,
                  let key = object["hostKey"] as? String, Self.matches(key, #"[\w-]{43}"#), object["deviceId"] is String,
                  let routes = object["routes"] as? [[String: Any]] else { return nil }
            let relays = routes.compactMap { route in
                guard route["_tag"] as? String == "Relay", let id = route["serverId"] as? String,
                      Self.matches(id, #"[\w-]{1,64}"#), let relay = route["relay"] as? String,
                      Self.isRelayURL(relay) else { return nil as String? }
                return relay
            }
            guard !relays.isEmpty else { return nil }
            (paired, hostName, self.token, self.relays) = (true, name, token, relays)
        default:
            return nil
        }
    }
}

extension PairingText {
    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: "\\A\(pattern)\\z", options: .regularExpression) != nil
    }

    // What the page's RelayUrl accepts: wss://, or ws:// to this machine, then a host and a port, and nothing after.
    private static func isRelayURL(_ text: String) -> Bool {
        guard matches(text, #"(?i)wss?://[^\s\\/?#@]+/?"#), let parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(), let host = parts.host?.lowercased() else { return false }
        if let port = parts.port, !(0...65535).contains(port) { return false }
        return scheme == "wss" || matches(host, #"localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1"#)
    }

    // Whether text says that pico no longer accepts the pairing of the host id. A page may say nothing else of the pairing.
    static func isUnpairing(_ text: String, host id: String) -> Bool {
        guard let said = PairingText(text) else { return false }
        return !said.paired && said.hostId == id
    }
}

struct Removed: Equatable {
    let host: Host
    let index: Int
    let wasCurrent: Bool
}

struct HostList: Codable, Equatable {
    static let longestName = 64
    var current: String?
    var hosts: [Host]

    static let empty = HostList(current: nil, hosts: [])

    // A host id names a folder and a data store, so it is one path component.
    static func isId(_ id: String) -> Bool {
        id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil
    }

    // True for a list that names every host once, whose pairings each read and name their own host, and a current host that
    // it has.
    var isWhole: Bool {
        Set(hosts.map(\.hostId)).count == hosts.count
            && hosts.allSatisfy { Self.isId($0.hostId) && PairingText($0.pairing)?.hostId == $0.hostId }
            && (current == nil || hosts.contains { $0.hostId == current })
    }

    private static func key(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    // The name as it is, or numbered when another host has it: the later host is "gpu-box 2".
    private func available(_ wanted: String, besides id: String?) -> String {
        let base = String(wanted.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.longestName))
        let taken = Set(hosts.filter { $0.hostId != id }.map { Self.key($0.name) })
        guard taken.contains(Self.key(base)) else { return base }
        var number = 2
        while taken.contains(Self.key("\(base) \(number)")) { number += 1 }
        return "\(base) \(number)"
    }

    // Adds the host a pairing is for, and makes it current. A host that is there already keeps its name and place and
    // takes the new pairing.
    @discardableResult
    mutating func add(pairing text: String) throws -> Host {
        guard let pairing = PairingText(text), pairing.paired, let hostName = pairing.hostName else {
            throw HostProblem.notPaired
        }
        guard Self.isId(pairing.hostId) else { throw HostProblem.unsafeId }
        current = pairing.hostId
        if let at = hosts.firstIndex(where: { $0.hostId == pairing.hostId }) {
            hosts[at].hostName = hostName
            hosts[at].pairing = text
            return hosts[at]
        }
        let host = Host(
            hostId: pairing.hostId,
            hostName: hostName,
            name: available(hostName.isEmpty ? "pico" : hostName, besides: nil),
            pairing: text)
        hosts.append(host)
        return host
    }

    // An empty name brings back the host's own name.
    mutating func rename(_ id: String, to wanted: String) throws {
        guard let at = hosts.firstIndex(where: { $0.hostId == id }) else { throw HostProblem.unknown }
        let name = String(wanted.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.longestName))
        if name.isEmpty {
            hosts[at].name = available(hosts[at].hostName, besides: id)
        } else if hosts.contains(where: { $0.hostId != id && Self.key($0.name) == Self.key(name) }) {
            throw HostProblem.taken(name)
        } else {
            hosts[at].name = name
        }
    }

    mutating func show(_ id: String) throws {
        guard hosts.contains(where: { $0.hostId == id }) else { throw HostProblem.unknown }
        current = id
    }

    // The first host becomes current when the current one goes.
    mutating func remove(_ id: String) throws -> Removed {
        guard let at = hosts.firstIndex(where: { $0.hostId == id }) else { throw HostProblem.unknown }
        let host = hosts.remove(at: at)
        let wasCurrent = current == id
        if wasCurrent { current = hosts.first?.hostId }
        return Removed(host: host, index: at, wasCurrent: wasCurrent)
    }

    // Puts a removed host back in its place, unless a pairing with it was made since. Another host may have its name
    // by now, and it is numbered then.
    @discardableResult
    mutating func restore(_ removed: Removed) -> Bool {
        guard !hosts.contains(where: { $0.hostId == removed.host.hostId }) else { return false }
        var host = removed.host
        host.name = available(host.name, besides: nil)
        hosts.insert(host, at: min(removed.index, hosts.count))
        if removed.wasCurrent { current = host.hostId }
        return true
    }

    // Records that pico no longer accepts the pairing whose token the page was started with. A newer pairing, and a
    // host that was removed, stay as they are.
    mutating func unpair(_ id: String, token: String?) {
        guard let at = hosts.firstIndex(where: { $0.hostId == id }),
              let kept = PairingText(hosts[at].pairing), kept.paired, kept.token == token else { return }
        hosts[at].pairing = #"{"_tag":"Unpaired","hostId":"\#(id)"}"#
    }
}

// Where the list is kept as one text.
protocol HostStorage {
    func read() throws -> String?
    func write(_ text: String) throws
}

// The only reader and writer of the list. A list that could not be read is not an empty list: nothing changes it until
// the user starts over.
final class HostStore: @unchecked Sendable {
    enum State: Equatable {
        case ready(HostList)
        case unreadable(String)
    }

    private let storage: HostStorage
    private let lock = NSLock()
    private var held: State

    init(_ storage: HostStorage) {
        self.storage = storage
        held = Self.read(storage)
    }

    private static func read(_ storage: HostStorage) -> State {
        do {
            guard let text = try storage.read() else { return .ready(.empty) }
            guard let list = try? JSONDecoder().decode(HostList.self, from: Data(text.utf8)), list.isWhole else {
                return .unreadable("it is damaged")
            }
            return .ready(list)
        } catch {
            return .unreadable(error.localizedDescription)
        }
    }

    var state: State { lock.withLock { held } }

    var list: HostList? {
        if case .ready(let list) = state { return list }
        return nil
    }

    func reload() {
        lock.withLock { held = Self.read(storage) }
    }

    private func write(_ list: HostList) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        try storage.write(String(decoding: try encoder.encode(list), as: UTF8.self))
        held = .ready(list)
    }

    // Applies edit to a copy of the list, writes the copy, and only then keeps it: a write that fails leaves the list as it was.
    @discardableResult
    func change<T>(_ edit: (inout HostList) throws -> T) throws -> T {
        try lock.withLock {
            guard case .ready(var list) = held else {
                if case .unreadable(let problem) = held { throw HostProblem.unreadable(problem) }
                throw HostProblem.unknown
            }
            let answer = try edit(&list)
            try write(list)
            return answer
        }
    }

    // Replaces a list that could not be read by an empty one.
    func startOver() throws {
        try lock.withLock { try write(.empty) }
    }
}

enum HostPaths {
    static let root = URL.libraryDirectory.appending(path: "hosts")

    static func dir(_ id: String) -> URL { root.appending(path: id) }

    // The data store of a host, named by the host id, so that no two hosts share cookies, storage or databases.
    static func dataStore(_ id: String) -> UUID {
        let bytes = Array(SHA256.hash(data: Data(("host:" + id).utf8)))
        return UUID(uuid: (
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
            bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
    }

    // The home file bun run mobile keeps names a home by where its server.json is, kept as a hash so that nothing the
    // app stores holds a path of the machine pico runs on.
    static func homeId(serverDir: String) -> String {
        "home-" + SHA256.hash(data: Data(("home:" + serverDir).utf8)).prefix(10)
            .map { String(format: "%02x", $0) }.joined()
    }
}
