// Decrypts Antre pushes before iOS shows them. The relay sends a visible
// alert with a placeholder text and the end-to-end encrypted payload in `p`
// (docs/src/push-notifications.md). If decryption fails or runs out of
// time, iOS shows the placeholder.

import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        self.content = content
        if let payload = Self.decrypt(request.content.userInfo) {
            content.title = payload.title
            content.body = payload.body
            if let sessionKey = payload.sessionKey { content.threadIdentifier = sessionKey }
            var info = content.userInfo
            info.removeValue(forKey: "p")
            if let url = payload.url { info["url"] = url }
            content.userInfo = info
        }
        contentHandler(content)
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let content { contentHandler(content) }
    }

    private static func decrypt(_ userInfo: [AnyHashable: Any]) -> PushPayload? {
        guard let encoded = userInfo["p"] as? String,
              let message = Data(base64URLEncoded: encoded),
              let keys = PushKeys.load(),
              let key = try? keys.agreementKey,
              let plaintext = try? PushCrypto.decrypt(message, privateKey: key, auth: keys.auth)
        else { return nil }
        return try? JSONDecoder().decode(PushPayload.self, from: plaintext)
    }
}
