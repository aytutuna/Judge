package com.okjudge.judge.core.push

import com.okjudge.judge.core.api.ApiResult
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Where the phone's push token comes from; Firebase in the app, a stand-in in tests. */
interface PushTokens {
    /** Switches token making on and returns the token, or null when none can be had. */
    suspend fun fetch(): String?

    /** Drops the token and switches token making off again; false when the token could not be deleted. */
    suspend fun release(): Boolean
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
    private val prepare: () -> Unit = {},
    private val pending: ReleasePending = ReleasePending.Memory(),
) {
    private val lock = Mutex()
    @Volatile private var sent: String? = null
    private var wasSignedIn = false

    // The state collector can miss a quick sign-out and sign-in, so leaving clears what was sent.
    fun reset() {
        sent = null
    }

    /** The account state settled: a token is made while signed in, dropped when the account leaves, and a drop that failed earlier is retried. */
    suspend fun accountChanged(signedIn: Boolean) {
        if (signedIn) {
            wasSignedIn = true
            sync()
        } else if (wasSignedIn) {
            wasSignedIn = false
            forget()
        } else if (pending.value) {
            forget()
        }
    }

    /** On launch, on coming to the front, on a new account state and after the permission answer. */
    suspend fun sync() {
        lock.withLock {
            if (!active() || !allowed()) return
            prepare()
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
            pending.value = true
            if (tokens.release()) pending.value = false
        }
    }

    private suspend fun send(token: String) {
        val lang = locale()
        val key = "$token|$lang"
        if (sent == key) return
        if (register(token, lang) is ApiResult.Ok) sent = key
    }
}

/** Set while a token delete is still owed, so a failed or interrupted one is retried on the next start. */
interface ReleasePending {
    var value: Boolean

    class Memory : ReleasePending {
        override var value = false
    }

    class Prefs(private val prefs: android.content.SharedPreferences) : ReleasePending {
        override var value: Boolean
            get() = prefs.getBoolean(KEY, false)
            set(v) = prefs.edit().putBoolean(KEY, v).apply()
    }

    private companion object {
        const val KEY = "release_pending"
    }
}
