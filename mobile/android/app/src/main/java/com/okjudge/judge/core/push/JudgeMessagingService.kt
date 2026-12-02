package com.okjudge.judge.core.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.okjudge.judge.JudgeApp
import kotlinx.coroutines.launch

class JudgeMessagingService : FirebaseMessagingService() {
    private val container get() = (application as JudgeApp).container

    override fun onNewToken(token: String) {
        container.appScope.launch { container.push.onNewToken(token) }
    }

    /** Called with the app open, and for data-only messages. A message with a notification block is shown by the system when the app is closed. */
    override fun onMessageReceived(message: RemoteMessage) {
        PushPermission.ensureChannel(this, container.strings.of(container.appLang).notifyChannel)
        val note = message.notification
        PushNotifier.show(
            this,
            title = note?.title ?: message.data["title"],
            body = note?.body ?: message.data["body"],
            path = message.data["p"],
            tag = note?.tag,
        )
    }
}
