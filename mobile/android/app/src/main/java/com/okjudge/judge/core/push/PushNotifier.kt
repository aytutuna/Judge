package com.okjudge.judge.core.push

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.RemoteMessage
import com.okjudge.judge.MainActivity
import com.okjudge.judge.R
import com.okjudge.judge.ui.DeepLinks
import com.okjudge.judge.ui.PushLink

/** Shows a push the system did not show itself (app open, or a data-only message), with only the texts the server sent. */
object PushNotifier {
    /** The okjudge.com address of an allow-listed push path; null for anything else. */
    fun uri(path: String?): Uri? = path?.takeIf { PushLink.parse(it) != null }?.let { Uri.parse("https://${DeepLinks.HOST}$it") }

    fun show(context: Context, message: RemoteMessage) {
        val note = message.notification
        show(
            context,
            title = note?.title ?: message.data["title"],
            body = note?.body ?: message.data["body"],
            path = message.data["p"],
            tag = note?.tag,
            count = note?.notificationCount,
        )
    }

    fun show(context: Context, title: String?, body: String?, path: String?, tag: String?, count: Int? = null) {
        if (title.isNullOrBlank() && body.isNullOrBlank()) return
        if (!PushPermission.enabled(context)) return
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            uri(path)?.let { data = it }
        }
        val tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, PushPermission.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .apply { if (count != null) setNumber(count) }
            .build()
        runCatching { NotificationManagerCompat.from(context).notify(tag, 0, notification) }
    }
}
