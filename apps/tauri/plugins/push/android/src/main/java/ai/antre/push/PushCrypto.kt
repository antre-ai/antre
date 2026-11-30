// Web Push message decryption (RFC 8291 over RFC 8188 `aes128gcm`), the
// scheme the daemon uses for every transport. The Android twin of
// ios/Sources/AntrePush/PushCrypto.swift; PushCryptoTest checks it against
// the RFC 8291 example.

package ai.antre.push

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.PublicKey
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class PushCryptoException(message: String) : Exception(message)

/** A P-256 key pair in the daemon's encodings. */
class RawKeyPair(
  /** 32-byte private scalar. */
  val privateKey: ByteArray,
  /** 65-byte uncompressed public point. */
  val publicKey: ByteArray,
)

object PushCrypto {
  private const val SALT_LENGTH = 16
  private const val HEADER_LENGTH = 21
  private const val KEY_ID_LENGTH = 65
  private const val TAG_LENGTH = 16
  private const val COORDINATE_LENGTH = 32

  private val curve: ECParameterSpec by lazy {
    AlgorithmParameters.getInstance("EC")
      .apply { init(ECGenParameterSpec("secp256r1")) }
      .getParameterSpec(ECParameterSpec::class.java)
  }

  fun generate(): RawKeyPair {
    val generator = KeyPairGenerator.getInstance("EC")
    generator.initialize(ECGenParameterSpec("secp256r1"))
    val pair = generator.generateKeyPair()
    val point = (pair.public as ECPublicKey).w
    return RawKeyPair(
      privateKey = fixedLength((pair.private as ECPrivateKey).s),
      publicKey = byteArrayOf(4) + fixedLength(point.affineX) + fixedLength(point.affineY),
    )
  }

  /** Decrypt one `aes128gcm` message for the holder of `keys` and `auth`. */
  fun decrypt(message: ByteArray, keys: RawKeyPair, auth: ByteArray): ByteArray {
    // salt(16) | rs(4) | idlen(1) | keyid(idlen) | ciphertext
    if (message.size <= HEADER_LENGTH) throw PushCryptoException("truncated message")
    val salt = message.copyOfRange(0, SALT_LENGTH)
    val recordSize = (16 until 20).fold(0L) { size, index -> (size shl 8) or (message[index].toLong() and 0xff) }
    val idLength = message[20].toInt() and 0xff
    if (idLength != KEY_ID_LENGTH || message.size <= HEADER_LENGTH + idLength + TAG_LENGTH) {
      throw PushCryptoException("truncated message")
    }
    val senderKey = message.copyOfRange(HEADER_LENGTH, HEADER_LENGTH + idLength)
    val ciphertext = message.copyOfRange(HEADER_LENGTH + idLength, message.size)
    // The daemon sends one record: its plaintext budget is far below the
    // default 4096-byte record size.
    if (recordSize < ciphertext.size) throw PushCryptoException("unsupported record size")

    val agreement = KeyAgreement.getInstance("ECDH")
    agreement.init(privateKey(keys.privateKey))
    agreement.doPhase(publicKey(senderKey), true)
    val shared = agreement.generateSecret()
    val keyInfo = "WebPush: info".toByteArray() + byteArrayOf(0) + keys.publicKey + senderKey
    val ikm = hkdf(auth, shared, keyInfo, 32)
    val cek = hkdf(salt, ikm, "Content-Encoding: aes128gcm".toByteArray() + byteArrayOf(0), 16)
    val nonce = hkdf(salt, ikm, "Content-Encoding: nonce".toByteArray() + byteArrayOf(0), 12)

    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(TAG_LENGTH * 8, nonce))
    val padded = cipher.doFinal(ciphertext)
    // The last record ends with 0x02 followed by zero padding.
    val end = padded.indexOfLast { it != 0.toByte() }
    if (end < 0 || padded[end] != 2.toByte()) throw PushCryptoException("bad padding")
    return padded.copyOfRange(0, end)
  }

  private fun privateKey(raw: ByteArray): PrivateKey =
    KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, raw), curve))

  private fun publicKey(uncompressed: ByteArray): PublicKey {
    if (uncompressed.size != 1 + 2 * COORDINATE_LENGTH || uncompressed[0] != 4.toByte()) {
      throw PushCryptoException("bad sender key")
    }
    val x = BigInteger(1, uncompressed.copyOfRange(1, 1 + COORDINATE_LENGTH))
    val y = BigInteger(1, uncompressed.copyOfRange(1 + COORDINATE_LENGTH, uncompressed.size))
    return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), curve))
  }

  /** HKDF-SHA256 (RFC 5869) for outputs of one block at most. */
  private fun hkdf(salt: ByteArray, ikm: ByteArray, info: ByteArray, length: Int): ByteArray {
    val prk = hmac(salt, ikm)
    return hmac(prk, info + byteArrayOf(1)).copyOf(length)
  }

  private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }

  /** BigInteger drops leading zeros and may add a sign byte. */
  private fun fixedLength(value: BigInteger): ByteArray {
    val bytes = value.toByteArray()
    return when {
      bytes.size == COORDINATE_LENGTH -> bytes
      bytes.size > COORDINATE_LENGTH -> bytes.copyOfRange(bytes.size - COORDINATE_LENGTH, bytes.size)
      else -> ByteArray(COORDINATE_LENGTH - bytes.size) + bytes
    }
  }
}
