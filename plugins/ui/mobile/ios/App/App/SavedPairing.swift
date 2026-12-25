import Foundation
import Security

// The text the page saves about the pico this phone is paired with, in one keychain item, which an
// update changes in one step.
enum SavedPairing {
    struct Failure: LocalizedError {
        let status: OSStatus

        var errorDescription: String? {
            let text = SecCopyErrorMessageString(status, nil) as String? ?? "keychain error"
            return "\(text) (\(status))"
        }
    }

    private static let item: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "com.usepico.pico.pairing",
        kSecAttrAccount: "pico"
    ]

    static func read() throws -> String? {
        let query = item.merging([kSecReturnData: true]) { $1 }
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = found as? Data else { throw Failure(status: status) }
        return String(decoding: data, as: UTF8.self)
    }

    static func write(_ text: String) throws {
        let value: [CFString: Any] = [
            kSecValueData: Data(text.utf8),
            kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var status = SecItemUpdate(item as CFDictionary, value as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging(value) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure(status: status) }
    }
}
