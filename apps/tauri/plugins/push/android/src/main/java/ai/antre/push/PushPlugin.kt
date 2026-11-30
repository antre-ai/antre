package ai.antre.push

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.core.app.NotificationManagerCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.atomic.AtomicBoolean

private const val NOTIFICATIONS = "notifications"
private const val TOKEN_TIMEOUT_MS = 15_000L

@InvokeArg
class ListenArgs {
  lateinit var channel: Channel
}

/** FCM registration and notification taps for the Antre app. */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = NOTIFICATIONS)])
class PushPlugin(private val activity: Activity) : Plugin(activity) {
  private val main = Handler(Looper.getMainLooper())
  private var openedChannel: Channel? = null
  private var pendingOpen: JSObject? = null

  override fun load(webView: WebView) {
    super.load(webView)
    takeOpened(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    takeOpened(intent)
  }

  @Command
  fun registration(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      getPermissionState(NOTIFICATIONS) != PermissionState.GRANTED
    ) {
      requestPermissionForAlias(NOTIFICATIONS, invoke, "afterPermission")
      return
    }
    afterPermission(invoke)
  }

  @PermissionCallback
  private fun afterPermission(invoke: Invoke) {
    val keys = try {
      PushStore.loadOrCreate(activity)
    } catch (error: Exception) {
      invoke.reject("could not store the push keys: ${error.message}")
      return
    }
    if (!NotificationManagerCompat.from(activity).areNotificationsEnabled()) {
      invoke.resolve(response(keys, "denied", null, null))
      return
    }
    if (FirebaseApp.getApps(activity).isEmpty()) {
      invoke.resolve(response(keys, "granted", null, "this build has no Firebase configuration (google-services.json)"))
      return
    }
    val answered = AtomicBoolean(false)
    main.postDelayed({
      if (answered.compareAndSet(false, true)) {
        invoke.resolve(response(keys, "granted", null, "FCM did not answer in time"))
      }
    }, TOKEN_TIMEOUT_MS)
    FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
      if (!answered.compareAndSet(false, true)) return@addOnCompleteListener
      if (task.isSuccessful) {
        invoke.resolve(response(keys, "granted", task.result, null))
      } else {
        invoke.resolve(response(keys, "granted", null, task.exception?.message ?: "no FCM token"))
      }
    }
  }

  @Command
  fun forget(invoke: Invoke) {
    PushStore.delete(activity)
    if (FirebaseApp.getApps(activity).isNotEmpty()) FirebaseMessaging.getInstance().deleteToken()
    invoke.resolve()
  }

  @Command
  fun listenOpened(invoke: Invoke) {
    val args = invoke.parseArgs(ListenArgs::class.java)
    openedChannel = args.channel
    pendingOpen?.let {
      pendingOpen = null
      args.channel.send(it)
    }
    invoke.resolve()
  }

  private fun takeOpened(intent: Intent?) {
    val url = intent?.getStringExtra(PushNotifications.EXTRA_URL) ?: return
    // Consumed once, so a configuration change does not reopen it.
    intent.removeExtra(PushNotifications.EXTRA_URL)
    val opened = JSObject().put("url", url)
    openedChannel?.send(opened) ?: run { pendingOpen = opened }
  }

  private fun response(keys: PushKeys, permission: String, token: String?, error: String?): JSObject {
    val response = JSObject()
      .put("id", keys.id)
      .put("p256dh", keys.pair.publicKey.base64Url())
      .put("auth", keys.auth.base64Url())
      .put("permission", permission)
    token?.let { response.put("fcmToken", it) }
    error?.let { response.put("error", it) }
    return response
  }
}
