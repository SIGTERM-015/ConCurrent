package app.concurrent.android.worn

import android.app.Notification
import app.concurrent.android.AppLanguage
import app.concurrent.android.widget.WidgetRefreshWorker
import com.google.androidbrowserhelper.trusted.DelegationService
import kotlinx.coroutines.launch

/**
 * The browser hands the web notifications of our own server over to this app. Three of them are never shown: the one
 * that brings the key that the page made for this phone, the one that says that a worn device changed, and the one that
 * tells the language chosen in the page.
 */
class WornDelegationService : DelegationService() {
    override fun onNotifyNotificationWithChannel(platformTag: String, platformId: Int, notification: Notification, channelName: String): Boolean {
        val key = keyIn(platformTag)
        val language = languageIn(platformTag)
        if (key == null && language == null && !platformTag.endsWith(CHANGED)) return super.onNotifyNotificationWithChannel(platformTag, platformId, notification, channelName)
        val context = applicationContext
        val store = WornKeyStore(context)
        key?.let {
            store.save(it)
            store.dismiss(it.deviceId, null)
            WornWorker.schedule(context)
        }
        if (language != null) {
            AppLanguage.choose(context, language)
            WidgetRefreshWorker.runNow(context)
        }
        WornNotice.scope.launch {
            // Without a network now, as soon as there is one.
            if (store.all().any { !WornNotice.refresh(context, it) }) WornWorker.runNow(context)
        }
        return true
    }

    companion object {
        /** The tag in `sw.js`. */
        private const val CHANGED = "worn-changed"
        private val KEY = Regex("worn-key~([\\w-]{1,64})~(ck_[\\w-]{32,125})$")

        private val LANGUAGE = Regex("app-language~(es|en)$")

        /** The browser puts more in front of the tag that the page gave. */
        fun keyIn(tag: String): WornKey? = KEY.find(tag)?.destructured?.let { (device, secret) -> WornKey(device, secret) }

        fun languageIn(tag: String): String? = LANGUAGE.find(tag)?.groupValues?.get(1)
    }
}
