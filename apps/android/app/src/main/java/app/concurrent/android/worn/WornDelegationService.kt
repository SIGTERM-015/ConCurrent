package app.concurrent.android.worn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.R
import app.concurrent.android.widget.WidgetRefreshWorker
import com.google.androidbrowserhelper.trusted.DelegationService
import kotlinx.coroutines.launch

/**
 * The browser hands the web notifications of our own server over to this app. Four of them are never shown: the one
 * that brings the key that the page made for this phone, the one that says that a worn device changed, and the ones that
 * tell the language and the colours chosen in the page.
 */
class WornDelegationService : DelegationService() {
    override fun onNotifyNotificationWithChannel(platformTag: String, platformId: Int, notification: Notification, channelName: String): Boolean {
        val key = keyIn(platformTag)
        val language = languageIn(platformTag)
        val colours = coloursIn(platformTag)
        if (key == null && language == null && colours == null && !platformTag.endsWith(CHANGED)) return showMessage(this, platformTag, platformId, notification)
        val context = applicationContext
        val store = WornKeyStore(context)
        key?.let {
            store.save(it)
            store.dismiss(it.deviceId, null)
            WornWorker.schedule(context)
        }
        AppLanguage.choose(context, language)
        AppColours.choose(context, colours)
        if (language != null || colours != null) WidgetRefreshWorker.runNow(context)
        WornNotice.scope.launch {
            // Without a network now, as soon as there is one.
            if (store.all().any { !WornNotice.refresh(context, it) }) WornWorker.runNow(context)
        }
        return true
    }

    companion object {
        private const val MESSAGES = "messages"

        /**
         * Somebody put their device on. The browser draws it with its own icon and the address of the site, so the app
         * draws it again. Tag, id and intents stay, because the browser uses them to close it and to open the page.
         */
        internal fun showMessage(context: Context, tag: String, id: Int, from: Notification): Boolean {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
            val manager = context.getSystemService(NotificationManager::class.java)
            val name = context.inAppLanguage().getString(R.string.messages_channel)
            manager.createNotificationChannel(NotificationChannel(MESSAGES, name, NotificationManager.IMPORTANCE_DEFAULT))
            val message = NotificationCompat.Builder(context, MESSAGES)
                .setSmallIcon(R.drawable.ic_fingerprint)
                .setContentTitle(NotificationCompat.getContentTitle(from))
                .setContentText(NotificationCompat.getContentText(from))
                .setWhen(from.`when`)
                .setShowWhen(true)
                .setCategory(NotificationCompat.CATEGORY_SOCIAL)
                .setContentIntent(from.contentIntent)
                .setDeleteIntent(from.deleteIntent)
                .setAutoCancel(true)
            manager.notify(tag, id, message.build())
            return true
        }

        /** The tag in `sw.js`. */
        private const val CHANGED = "worn-changed"
        private val KEY = Regex("worn-key~([\\w-]{1,64})~(ck_[\\w-]{32,125})$")

        private val LANGUAGE = Regex("app-language~(es|en)$")
        private val COLOURS = Regex("app-colours~(normal|cvd|achroma)$")

        /** The browser puts more in front of the tag that the page gave. */
        fun keyIn(tag: String): WornKey? = KEY.find(tag)?.destructured?.let { (device, secret) -> WornKey(device, secret) }

        fun languageIn(tag: String): String? = LANGUAGE.find(tag)?.groupValues?.get(1)

        fun coloursIn(tag: String): String? = COLOURS.find(tag)?.groupValues?.get(1)
    }
}
