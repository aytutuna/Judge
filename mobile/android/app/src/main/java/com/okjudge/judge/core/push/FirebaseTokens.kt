package com.okjudge.judge.core.push

import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

class FirebaseTokens : PushTokens {
    // Null where Firebase did not start (unit tests, a build without the config).
    private val messaging get() = runCatching { FirebaseMessaging.getInstance() }.getOrNull()

    override suspend fun fetch(): String? {
        val messaging = messaging ?: return null
        messaging.isAutoInitEnabled = true
        return suspendCancellableCoroutine { cont ->
            messaging.token.addOnCompleteListener { cont.resume(if (it.isSuccessful) it.result else null) }
        }
    }

    override suspend fun release() {
        val messaging = messaging ?: return
        messaging.isAutoInitEnabled = false
        suspendCancellableCoroutine { cont ->
            messaging.deleteToken().addOnCompleteListener { cont.resume(Unit) }
        }
    }
}
