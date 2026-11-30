// Compiled into both the plugin and the Notification Service Extension
// (gen/apple/project.yml), so both read the same Keychain item.

import CryptoKit
import Foundation
import Security

/// The device's Web Push keys (RFC 8291) and its push device id.
struct PushKeys: Codable {
    static let service = "ai.antre.mobile.push"
    static let account = "device"
    /// Must match `keychain-access-groups` in both entitlements files; the
    /// team prefix is read from the app's own entitlements at run time.
    static let groupSuffix = "ai.antre.mobile.shared"

    let id: String
    /// Raw P-256 private scalar (32 bytes).
    let privateKey: Data
    /// 16-byte auth secret.
    let auth: Data

    var agreementKey: P256.KeyAgreement.PrivateKey {
        get throws { try P256.KeyAgreement.PrivateKey(rawRepresentation: privateKey) }
    }

    /// Uncompressed public key, as the daemon expects it.
    var publicKey: Data {
        get throws { try agreementKey.publicKey.x963Representation }
    }

    static func generate() throws -> PushKeys {
        PushKeys(
            id: "ios-" + randomToken(byteCount: 12),
            privateKey: P256.KeyAgreement.PrivateKey().rawRepresentation,
            auth: try randomBytes(count: 16))
    }

    static func load() -> PushKeys? {
        for group in [accessGroup(), nil] {
            var query = baseQuery(group: group)
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var item: CFTypeRef?
            if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
               let data = item as? Data,
               let keys = try? JSONDecoder().decode(PushKeys.self, from: data)
            {
                return keys
            }
        }
        return nil
    }

    static func loadOrCreate() throws -> PushKeys {
        if let keys = load() { return keys }
        let keys = try generate()
        try keys.save()
        return keys
    }

    func save() throws {
        let data = try JSONEncoder().encode(self)
        var status = errSecMissingEntitlement
        // Unsigned simulator builds have no access group: fall back to the
        // app's default one (the extension then cannot decrypt, which only
        // matters on a signed device build).
        for group in [Self.accessGroup(), nil] {
            SecItemDelete(Self.baseQuery(group: group) as CFDictionary)
            var item = Self.baseQuery(group: group)
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(item as CFDictionary, nil)
            if status == errSecSuccess { return }
        }
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }

    static func delete() {
        for group in [accessGroup(), nil] {
            SecItemDelete(baseQuery(group: group) as CFDictionary)
        }
    }

    private static func baseQuery(group: String?) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { query[kSecAttrAccessGroup as String] = group }
        return query
    }

    /// `<TEAM>.ai.antre.mobile.shared`, with the team prefix from the
    /// `AppIdentifierPrefix` Info.plist key; nil when the build has none.
    private static func accessGroup() -> String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty, !prefix.hasPrefix("$")
        else { return nil }
        return prefix + groupSuffix
    }
}

func randomBytes(count: Int) throws -> Data {
    var bytes = Data(count: count)
    let status = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    return bytes
}

func randomToken(byteCount: Int) -> String {
    ((try? randomBytes(count: byteCount)) ?? Data(UUID().uuidString.utf8)).base64URLEncoded()
}

extension Data {
    func base64URLEncoded() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    init?(base64URLEncoded text: String) {
        var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        self.init(base64Encoded: base64)
    }
}
