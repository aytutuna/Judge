package com.okjudge.judge.core.auth

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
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

/** Opens [startUrl] in the browser and waits for the app's return link. [host] must be an Activity context. */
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
 * Carries what happens to the activity while the browser is open: the return
 * link (https App Link on the server's return path) and the activity coming
 * back to the front. MainActivity feeds it; [CustomTabApple] reads it.
 */
class AppleReturns {
    private sealed interface Event {
        data class Link(val uri: Uri) : Event
        data object Back : Event
    }

    private val events = Channel<Event>(Channel.UNLIMITED)

    @Volatile
    private var waiting = false

    /** True when [uri] is the Apple return link (whether or not a sign-in is waiting for it). */
    fun link(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != "https" || uri.path != RETURN_PATH) return false
        if (waiting) events.trySend(Event.Link(uri))
        return true
    }

    /** The activity is in front again (the browser was closed, or handed back through the link). */
    fun back() {
        if (waiting) events.trySend(Event.Back)
    }

    internal fun begin() {
        while (events.tryReceive().isSuccess) Unit
        waiting = true
    }

    internal fun end() {
        waiting = false
    }

    internal suspend fun await(): AppleWebResult {
        while (true) {
            when (val e = events.receive()) {
                is Event.Link -> return resultOf(e.uri)
                // The link arrives before the activity does; if it has not by now, the tab was closed.
                Event.Back -> return withTimeoutOrNull(BACK_GRACE_MS) { nextLink() } ?: AppleWebResult.Cancelled
            }
        }
    }

    private suspend fun nextLink(): AppleWebResult {
        while (true) {
            val e = events.receive()
            if (e is Event.Link) return resultOf(e.uri)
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
    }
}

/** Apple's web sign-in in a Custom Tab, finished by the return link. */
class CustomTabApple(private val returns: AppleReturns) : AppleWebSource {
    override suspend fun run(host: Context, startUrl: String): AppleWebResult {
        returns.begin()
        try {
            CustomTabsIntent.Builder().build().launchUrl(host, Uri.parse(startUrl))
            return returns.await()
        } catch (_: ActivityNotFoundException) {
            return AppleWebResult.Unavailable
        } finally {
            returns.end()
        }
    }
}
