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
        if (!container.account.isSignedIn) return
        PushPermission.ensureChannel(this, container.strings.of(container.appLang).notifyChannel)
        PushNotifier.show(this, message)
    }
}
