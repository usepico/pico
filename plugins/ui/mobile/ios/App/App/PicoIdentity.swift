import CryptoKit
import Foundation

enum Identity: Equatable {
    case pico(String)
    // Known to be paired with no pico.
    case none
    // A read failed, or a file that is there does not decode. The phone may well be paired.
    case unknown
}

// Which pico the app shows, by what the page chooses it from: the home file bun run mobile keeps, else the
// pairing in the keychain, which names the pico by its server id also after the pico unpaired the phone.
enum PicoIdentity {
    enum Read: Equatable {
        case absent
        case text(String)
        case failed
    }

    // Named by a hash, so what the app stores holds no path of the machine pico runs on.
    private static func hashed(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func object(_ text: String) -> [String: Any]? {
        try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
    }

    static func resolve(home: Read, pairing: Read) -> Identity {
        switch home {
        case .failed: return .unknown
        case .text(let text):
            guard let dir = object(text)?["serverDir"] as? String else { return .unknown }
            return .pico(hashed("home:" + dir))
        case .absent:
            switch pairing {
            case .failed: return .unknown
            case .absent: return .none
            case .text(let text):
                guard let id = object(text)?["serverId"] as? String else { return .unknown }
                return .pico(hashed("pico:" + id))
            }
        }
    }

    static func current() -> Identity {
        let file = URL.libraryDirectory.appending(path: "pico-home.json")
        let home: Read
        do {
            home = .text(try String(contentsOf: file, encoding: .utf8))
        } catch CocoaError.fileReadNoSuchFile {
            home = .absent
        } catch {
            home = .failed
        }
        let pairing: Read
        do {
            pairing = try SavedPairing.read().map(Read.text) ?? .absent
        } catch {
            pairing = .failed
        }
        return resolve(home: home, pairing: pairing)
    }
}
