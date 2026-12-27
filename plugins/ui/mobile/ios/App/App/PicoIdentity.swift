import CryptoKit
import Foundation

// Which pico the app shows, by what the page chooses it from: the home file bun run mobile keeps, else the
// pairing in the keychain, which names the pico by its server id also after the pico unpaired the phone.
enum PicoIdentity {
    // Named by a hash, so what the app stores holds no path of the machine pico runs on.
    private static func hashed(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    static func current() -> String? {
        let home = URL.libraryDirectory.appending(path: "pico-home.json")
        if let data = try? Data(contentsOf: home) {
            let dir = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["serverDir"] as? String
            return hashed("home:" + (dir ?? ""))
        }
        guard let saved = try? SavedPairing.read(),
              let object = try? JSONSerialization.jsonObject(with: Data(saved.utf8)) as? [String: Any],
              let id = object["serverId"] as? String else { return nil }
        return hashed("pico:" + id)
    }
}
