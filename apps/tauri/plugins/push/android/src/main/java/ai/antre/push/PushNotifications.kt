package ai.antre.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

/** The decrypted notification (docs/src/push-notifications.md). */
class PushPayload(
  val title: String,
  val body: String,
  val url: String?,
  val sessionKey: String?,
  val notificationId: String?,
) {
  companion object {
    fun parse(json: ByteArray): PushPayload {
      val fields = JSONObject(String(json))
      fun optional(name: String) = fields.optString(name).takeIf { fields.has(name) && !fields.isNull(name) && it.isNotEmpty() }
      return PushPayload(
        title = fields.getString("title"),
        body = fields.getString("body"),
        url = optional("url"),
        sessionKey = optional("sessionKey"),
        notificationId = optional("notificationId"),
      )
    }
  }
}

object PushNotifications {
  /** Intent extra carrying the daemon path a tapped notification opens. */
  const val EXTRA_URL = "ai.antre.push.url"
  private const val CHANNEL = "messages"

  /** Show `payload`, or the placeholder when the push could not be decrypted. */
  fun show(context: Context, payload: PushPayload?) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, context.getString(R.string.antre_push_channel), NotificationManager.IMPORTANCE_HIGH),
    )
    val tag = payload?.notificationId ?: System.nanoTime().toString()
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      payload?.url?.let { putExtra(EXTRA_URL, it) }
    }
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.antre_push_icon)
      .setContentTitle(payload?.title ?: context.applicationInfo.loadLabel(context.packageManager))
      .setContentText(payload?.body ?: context.getString(R.string.antre_push_placeholder))
      .setStyle(NotificationCompat.BigTextStyle().bigText(payload?.body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
    payload?.sessionKey?.let { builder.setGroup(it) }
    open?.let {
      builder.setContentIntent(
        PendingIntent.getActivity(context, tag.hashCode(), it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
      )
    }
    try {
      manager.notify(tag, 0, builder.build())
    } catch (error: SecurityException) {
      // Permission withdrawn between the check and the call.
    }
  }
}
