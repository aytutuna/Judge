package com.okjudge.judge.core.push

import com.okjudge.judge.core.api.ApiResult
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Where the phone's push token comes from; Firebase in the app, a stand-in in tests. */
interface PushTokens {
    /** Switches token making on and returns the token, or null when none can be had. */
    suspend fun fetch(): String?

    /** Drops the token and switches token making off again. */
    suspend fun release()
}

/**
 * Keeps this phone's push token on the server for the signed-in account. Inert unless the server's
 * push switch is on, the person is signed in and notifications are allowed; until then no token is made.
 */
class PushClient(
    private val tokens: PushTokens,
    private val active: () -> Boolean,
    private val allowed: () -> Boolean,
    private val register: suspend (token: String, locale: String) -> ApiResult<Unit>,
    private val locale: () -> String,
) {
    private val lock = Mutex()
    private var sent: String? = null

    /** On launch, on coming to the front, on a new account state and after the permission answer. */
    suspend fun sync() {
        lock.withLock {
            if (!active() || !allowed()) return
            val token = tokens.fetch() ?: return
            send(token)
        }
    }

    /** Firebase made a new token. */
    suspend fun onNewToken(token: String) {
        lock.withLock {
            if (!active() || !allowed()) return
            send(token)
        }
    }

    /** The account is gone from this phone: the token goes and the next sign-in registers again. */
    suspend fun forget() {
        lock.withLock {
            sent = null
            tokens.release()
        }
    }

    private suspend fun send(token: String) {
        val lang = locale()
        val key = "$token|$lang"
        if (sent == key) return
        if (register(token, lang) is ApiResult.Ok) sent = key
    }
}
