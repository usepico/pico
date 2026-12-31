import Foundation
import Security

// The list of hosts, as one keychain item, which every change replaces in one step. The item of the phone's single
// pairing from before several hosts is a different one, and nothing reads it.
struct KeychainStorage: HostStorage {
    struct Failure: LocalizedError {
        let status: OSStatus

        var errorDescription: String? {
            let text = SecCopyErrorMessageString(status, nil) as String? ?? "keychain error"
            return "\(text) (\(status))"
        }
    }

    private let item: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "com.usepico.pico.hosts",
        kSecAttrAccount: "list"
    ]

    func read() throws -> String? {
        let query = item.merging([kSecReturnData: true]) { $1 }
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = found as? Data else { throw Failure(status: status) }
        return String(decoding: data, as: UTF8.self)
    }

    func write(_ text: String) throws {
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
