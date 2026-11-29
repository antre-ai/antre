// Web Push message decryption (RFC 8291 over RFC 8188 `aes128gcm`), the
// scheme the daemon uses for every transport. Compiled into the plugin and
// the Notification Service Extension; tested by
// apps/tauri/plugins/push/ios/Tests/run.sh against the RFC 8291 example.

import CryptoKit
import Foundation

enum PushCryptoError: Error, Equatable {
    case truncated
    case unsupportedRecordSize
    case badPadding
}

enum PushCrypto {
    private static let keyIdLength = 65
    private static let tagLength = 16

    /// Decrypt one `aes128gcm` message for the holder of `privateKey`/`auth`.
    static func decrypt(_ message: Data, privateKey: P256.KeyAgreement.PrivateKey, auth: Data) throws -> Data {
        let bytes = [UInt8](message)
        // salt(16) | rs(4) | idlen(1) | keyid(idlen) | ciphertext
        guard bytes.count > 21 else { throw PushCryptoError.truncated }
        let salt = Data(bytes[0..<16])
        let recordSize = bytes[16..<20].reduce(0) { $0 << 8 | Int($1) }
        let idLength = Int(bytes[20])
        guard idLength == keyIdLength, bytes.count > 21 + idLength + tagLength else {
            throw PushCryptoError.truncated
        }
        let senderKey = Data(bytes[21..<(21 + idLength)])
        let ciphertext = Data(bytes[(21 + idLength)...])
        // The daemon sends one record: its plaintext budget is far below
        // the default 4096-byte record size.
        guard recordSize >= ciphertext.count else { throw PushCryptoError.unsupportedRecordSize }

        let sender = try P256.KeyAgreement.PublicKey(x963Representation: senderKey)
        let shared = try privateKey.sharedSecretFromKeyAgreement(with: sender)
        var keyInfo = Data("WebPush: info".utf8) + Data([0])
        keyInfo += privateKey.publicKey.x963Representation + senderKey
        let ikm = shared.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: auth, sharedInfo: keyInfo, outputByteCount: 32)
        let cek = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: ikm, salt: salt,
            info: Data("Content-Encoding: aes128gcm".utf8) + Data([0]), outputByteCount: 16)
        let nonce = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: ikm, salt: salt,
            info: Data("Content-Encoding: nonce".utf8) + Data([0]), outputByteCount: 12)

        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: nonce.withUnsafeBytes { Data($0) }),
            ciphertext: ciphertext.dropLast(tagLength),
            tag: ciphertext.suffix(tagLength))
        let padded = try AES.GCM.open(box, using: cek)
        // The last record ends with 0x02 followed by zero padding.
        guard let end = padded.lastIndex(where: { $0 != 0 }), padded[end] == 2 else {
            throw PushCryptoError.badPadding
        }
        return padded[padded.startIndex..<end]
    }
}

/// The decrypted notification (docs/src/push-notifications.md).
struct PushPayload: Decodable {
    let title: String
    let body: String
    let url: String?
    let sessionKey: String?
    let notificationId: String?
}
