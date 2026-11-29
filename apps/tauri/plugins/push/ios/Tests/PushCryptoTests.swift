// Run with ./run.sh (macOS, CryptoKit): checks PushCrypto against the
// example in RFC 8291 section 5.

import CryptoKit
import Foundation

func check(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
        exit(1)
    }
    print("ok - \(message)")
}

let receiverPrivate = Data(base64URLEncoded: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")!
let auth = Data(base64URLEncoded: "BTBZMqHH6r4Tts7J_aSIgg")!
let message = Data(base64URLEncoded:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")!
let key = try! P256.KeyAgreement.PrivateKey(rawRepresentation: receiverPrivate)

check(
    key.publicKey.x963Representation.base64URLEncoded()
        == "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    "the example receiver key matches its public key")

let plaintext = try! PushCrypto.decrypt(message, privateKey: key, auth: auth)
check(String(decoding: plaintext, as: UTF8.self) == "When I grow up, I want to be a watermelon",
      "the RFC 8291 example decrypts")

var tampered = message
tampered[tampered.count - 1] ^= 1
check((try? PushCrypto.decrypt(tampered, privateKey: key, auth: auth)) == nil, "a tampered message is refused")
check((try? PushCrypto.decrypt(message.prefix(40), privateKey: key, auth: auth)) == nil, "a truncated message is refused")
let otherAuth = try! randomBytes(count: 16)
check((try? PushCrypto.decrypt(message, privateKey: key, auth: otherAuth)) == nil, "the wrong auth secret is refused")

let keys = try! PushKeys.generate()
check(keys.id.hasPrefix("ios-") && keys.id.count <= 64, "device ids are short identifiers")
check(try! keys.publicKey.count == 65 && keys.auth.count == 16, "generated keys have the daemon's sizes")
