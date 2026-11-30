package ai.antre.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** The device's Web Push keys (RFC 8291) and its push device id. */
class PushKeys(val id: String, val pair: RawKeyPair, val auth: ByteArray) {
  companion object {
    fun generate() = PushKeys("android-" + randomToken(12), PushCrypto.generate(), randomBytes(16))
  }
}

fun ByteArray.base64Url(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(this)

fun String.fromBase64Url(): ByteArray = Base64.getUrlDecoder().decode(this)

private fun randomBytes(count: Int) = ByteArray(count).also { SecureRandom().nextBytes(it) }

private fun randomToken(byteCount: Int) = randomBytes(byteCount).base64Url()

/**
 * Keeps [PushKeys] in the app's private preferences, encrypted with an AES key
 * that never leaves the Android Keystore: a copied preferences file (a backup
 * restored elsewhere) cannot be decrypted, and the app then makes new keys.
 */
object PushStore {
  private const val PREFERENCES = "ai.antre.mobile.push"
  private const val ENTRY = "device"
  private const val KEYSTORE = "AndroidKeyStore"
  private const val KEY_ALIAS = "ai.antre.mobile.push"
  private const val TAG_BITS = 128

  @Synchronized
  fun load(context: Context): PushKeys? {
    val stored = preferences(context).getString(ENTRY, null) ?: return null
    return try {
      val sealed = stored.fromBase64Url()
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, existingKey() ?: return null, GCMParameterSpec(TAG_BITS, sealed.copyOfRange(0, 12)))
      val json = JSONObject(String(cipher.doFinal(sealed.copyOfRange(12, sealed.size))))
      PushKeys(
        id = json.getString("id"),
        pair = RawKeyPair(json.getString("privateKey").fromBase64Url(), json.getString("publicKey").fromBase64Url()),
        auth = json.getString("auth").fromBase64Url(),
      )
    } catch (error: Exception) {
      null
    }
  }

  @Synchronized
  fun loadOrCreate(context: Context): PushKeys {
    load(context)?.let { return it }
    val keys = PushKeys.generate()
    val json = JSONObject()
      .put("id", keys.id)
      .put("privateKey", keys.pair.privateKey.base64Url())
      .put("publicKey", keys.pair.publicKey.base64Url())
      .put("auth", keys.auth.base64Url())
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: newKey())
    val sealed = cipher.iv + cipher.doFinal(json.toString().toByteArray())
    if (!preferences(context).edit().putString(ENTRY, sealed.base64Url()).commit()) {
      throw IllegalStateException("could not write the push keys")
    }
    return keys
  }

  @Synchronized
  fun delete(context: Context) {
    preferences(context).edit().remove(ENTRY).commit()
    KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(KEY_ALIAS)
  }

  private fun preferences(context: Context) =
    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  private fun existingKey(): SecretKey? =
    KeyStore.getInstance(KEYSTORE).apply { load(null) }.getKey(KEY_ALIAS, null) as SecretKey?

  private fun newKey(): SecretKey {
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }
}
