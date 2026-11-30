package ai.antre.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives the relay's data-only FCM messages: the end-to-end encrypted
 * payload is in `p` (docs/src/push-notifications.md). Google only sees the
 * ciphertext.
 */
class AntreMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val encoded = message.data["p"] ?: return
    val payload = try {
      val keys = PushStore.load(this) ?: throw PushCryptoException("no push keys")
      PushPayload.parse(PushCrypto.decrypt(encoded.fromBase64Url(), keys.pair, keys.auth))
    } catch (error: Exception) {
      null
    }
    PushNotifications.show(this, payload)
  }

  // Nothing to do here: the app sends the current token with its device
  // registration on every daemon page load.
  override fun onNewToken(token: String) {}
}
