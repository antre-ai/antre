import ObjectiveC
import Tauri
import UIKit
import UserNotifications
import WebKit

private struct ListenArgs: Decodable {
    let channel: Channel
}

/// APNS registration and notification taps for the Antre app.
///
/// Tauri's app delegate does not forward the APNS callbacks to plugins, so
/// the plugin adds them to the delegate's class at load time.
final class PushPlugin: Plugin, UNUserNotificationCenterDelegate {
    private static let tokenTimeout: TimeInterval = 15

    private var waiting: [Invoke] = []
    private var timeout: DispatchWorkItem?
    private var openedChannel: Channel?
    private var pendingOpen: [String: Any]?

    override func load(webview: WKWebView) {
        UNUserNotificationCenter.current().delegate = self
        installDelegateMethods()
    }

    @objc func registration(_ invoke: Invoke) {
        let keys: PushKeys
        do {
            keys = try PushKeys.loadOrCreate()
        } catch {
            invoke.reject("could not store the push keys: \(error.localizedDescription)")
            return
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async {
                guard granted else {
                    invoke.resolve(Self.response(keys, permission: "denied", token: nil, error: nil))
                    return
                }
                self.waiting.append(invoke)
                self.armTimeout(keys)
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    @objc func forget(_ invoke: Invoke) {
        PushKeys.delete()
        DispatchQueue.main.async { UIApplication.shared.unregisterForRemoteNotifications() }
        invoke.resolve()
    }

    @objc func listenOpened(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ListenArgs.self)
        openedChannel = args.channel
        if let pending = pendingOpen {
            pendingOpen = nil
            try? args.channel.send(pending)
        }
        invoke.resolve()
    }

    // MARK: APNS callbacks

    fileprivate func tokenArrived(_ token: Data) {
        finish(token: token.map { String(format: "%02x", $0) }.joined(), error: nil)
    }

    fileprivate func tokenFailed(_ error: Error) {
        finish(token: nil, error: error.localizedDescription)
    }

    private func armTimeout(_ keys: PushKeys) {
        timeout?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.finish(token: nil, error: "APNS did not answer in time")
        }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.tokenTimeout, execute: work)
    }

    private func finish(token: String?, error: String?) {
        timeout?.cancel()
        timeout = nil
        let invokes = waiting
        waiting = []
        guard !invokes.isEmpty, let keys = PushKeys.load() else { return }
        let response = Self.response(keys, permission: "granted", token: token, error: error)
        invokes.forEach { $0.resolve(response) }
    }

    private static func response(_ keys: PushKeys, permission: String, token: String?, error: String?) -> [String: Any] {
        var response: [String: Any] = [
            "id": keys.id,
            "p256dh": (try? keys.publicKey.base64URLEncoded()) ?? "",
            "auth": keys.auth.base64URLEncoded(),
            "permission": permission,
            "apnsSandbox": isSandbox,
        ]
        if let token { response["apnsToken"] = token }
        if let error { response["error"] = error }
        return response
    }

    /// Debug builds are signed with the development APNS environment.
    private static var isSandbox: Bool {
        #if DEBUG
            return true
        #else
            return false
        #endif
    }

    // MARK: UNUserNotificationCenterDelegate

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        var opened: [String: Any] = [:]
        if let url = response.notification.request.content.userInfo["url"] as? String {
            opened["url"] = url
        }
        if let channel = openedChannel {
            try? channel.send(opened)
        } else {
            pendingOpen = opened
        }
        completionHandler()
    }

    // MARK: delegate methods

    private func installDelegateMethods() {
        guard let delegate = UIApplication.shared.delegate else { return }
        let target: AnyClass = type(of: delegate)
        let registered: @convention(block) (AnyObject, UIApplication, Data) -> Void = { [weak self] _, _, token in
            self?.tokenArrived(token)
        }
        let failed: @convention(block) (AnyObject, UIApplication, NSError) -> Void = { [weak self] _, _, error in
            self?.tokenFailed(error)
        }
        class_addMethod(
            target,
            #selector(UIApplicationDelegate.application(_:didRegisterForRemoteNotificationsWithDeviceToken:)),
            imp_implementationWithBlock(registered), "v@:@@")
        class_addMethod(
            target,
            #selector(UIApplicationDelegate.application(_:didFailToRegisterForRemoteNotificationsWithError:)),
            imp_implementationWithBlock(failed), "v@:@@")
    }
}

@_cdecl("init_plugin_antre_push")
public func initPlugin() -> Plugin {
    return PushPlugin()
}
