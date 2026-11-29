package com.okjudge.judge.core.auth

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import com.okjudge.judge.AppleAuthActivity
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withTimeoutOrNull
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** What Apple's web sign-in in the browser gave back. */
sealed interface AppleWebResult {
    /** The one-time code from the return link, to trade with the verifier. */
    data class Code(val code: String) : AppleWebResult
    /** The user closed the tab or pressed Cancel at Apple. */
    data object Cancelled : AppleWebResult
    /** No browser on this device, or the server has no Apple sign-in. */
    data object Unavailable : AppleWebResult
    data object RateLimited : AppleWebResult
    data object Failed : AppleWebResult
}

/** Opens [startUrl] in the browser and waits for the app's return link. [host] is the screen the sign-in was started from. */
fun interface AppleWebSource {
    suspend fun run(host: Context, startUrl: String): AppleWebResult
}

/** The random verifier the app keeps and the S256 challenge the server binds the code to. */
internal object Pkce {
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    fun verifier(): String = encoder.encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) })

    fun challenge(verifier: String): String =
        encoder.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
}

/**
 * Carries what happens while the browser is open: the return link (https App
 * Link on the server's return path), the tab being closed and no browser being
 * there. AppleAuthActivity feeds it; [CustomTabApple] reads it.
 */
class AppleReturns {
    private sealed interface Event {
        data class Link(val uri: Uri) : Event
        data object Back : Event
        data object Unavailable : Event
    }

    private val events = Channel<Event>(Channel.UNLIMITED)

    @Volatile
    private var waiting = false

    /** What the sign-in in progress opens in the browser; null when none is. */
    @Volatile
    var startUrl: String? = null
        private set

    val isWaiting: Boolean get() = waiting

    /** The Apple return link arrived. False when no sign-in is waiting or it is some other link. */
    fun link(uri: Uri?): Boolean {
        if (!waiting || uri == null || uri.scheme != "https" || uri.path != RETURN_PATH) return false
        events.trySend(Event.Link(uri))
        return true
    }

    /** The app is back in front without a link: the tab was closed or a chooser dismissed. */
    fun back() {
        if (waiting) events.trySend(Event.Back)
    }

    /** The browser could not be opened. */
    fun unavailable() {
        if (waiting) events.trySend(Event.Unavailable)
    }

    internal fun begin(url: String) {
        while (events.tryReceive().isSuccess) Unit
        startUrl = url
        waiting = true
    }

    internal fun end() {
        waiting = false
        startUrl = null
    }

    internal suspend fun await(): AppleWebResult {
        while (true) {
            when (val e = events.receive()) {
                is Event.Link -> return resultOf(e.uri)
                Event.Unavailable -> return AppleWebResult.Unavailable
                // The link arrives before the activity does; if it has not by now, the tab was closed.
                Event.Back -> return withTimeoutOrNull(BACK_GRACE_MS) { nextLink() } ?: AppleWebResult.Cancelled
            }
        }
    }

    private suspend fun nextLink(): AppleWebResult {
        while (true) {
            val e = events.receive()
            if (e is Event.Link) return resultOf(e.uri)
            if (e is Event.Unavailable) return AppleWebResult.Unavailable
        }
    }

    private fun resultOf(uri: Uri): AppleWebResult {
        uri.getQueryParameter("code")?.let { return AppleWebResult.Code(it) }
        return when (uri.getQueryParameter("error")) {
            "cancelled" -> AppleWebResult.Cancelled
            "rate_limited" -> AppleWebResult.RateLimited
            "unavailable" -> AppleWebResult.Unavailable
            else -> AppleWebResult.Failed
        }
    }

    companion object {
        const val RETURN_PATH = "/api/v1/auth/apple/android/return"
        private const val BACK_GRACE_MS = 1_000L

        /** A sign-in nobody finished: the server's hand-off is dead by then anyway. */
        const val WAIT_LIMIT_MS = 17 * 60 * 1000L
    }
}

/** Apple's web sign-in in a Custom Tab, opened by [AppleAuthActivity] and finished by the return link. */
class CustomTabApple(private val returns: AppleReturns) : AppleWebSource {
    override suspend fun run(host: Context, startUrl: String): AppleWebResult {
        returns.begin(startUrl)
        try {
            host.startActivity(Intent(host, AppleAuthActivity::class.java))
            return withTimeoutOrNull(AppleReturns.WAIT_LIMIT_MS) { returns.await() } ?: AppleWebResult.Cancelled
        } finally {
            returns.end()
        }
    }
}

/**
 * The verifier of the sign-in that is out in the browser, kept on disk so a
 * process the system took down meanwhile can still trade the return link's
 * code. Gone after use, and after [TTL_MS].
 */
interface ApplePendingStore {
    fun save(verifier: String, now: Long)

    /** The verifier if it is still fresh; either way it is forgotten. */
    fun take(now: Long): String?

    class Memory : ApplePendingStore {
        private var verifier: String? = null
        private var at = 0L

        override fun save(verifier: String, now: Long) {
            this.verifier = verifier
            at = now
        }

        override fun take(now: Long): String? = verifier?.takeIf { now - at in 0..TTL_MS }.also { verifier = null }
    }

    class Prefs(private val prefs: SharedPreferences) : ApplePendingStore {
        override fun save(verifier: String, now: Long) {
            prefs.edit().putString(VERIFIER, verifier).putLong(AT, now).apply()
        }

        override fun take(now: Long): String? {
            val v = prefs.getString(VERIFIER, null)
            val at = prefs.getLong(AT, 0)
            prefs.edit().clear().apply()
            return v?.takeIf { now - at in 0..TTL_MS }
        }
    }

    companion object {
        const val FILE = "apple_pending"
        private const val VERIFIER = "verifier"
        private const val AT = "at"

        /** The server's start mark lasts 15 minutes and the code 2 more. */
        const val TTL_MS = 17 * 60 * 1000L
    }
}
