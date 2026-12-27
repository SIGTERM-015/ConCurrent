package app.concurrent.android.worn

import android.app.Notification
import com.google.androidbrowserhelper.trusted.DelegationService
import kotlinx.coroutines.launch

/**
 * The browser hands the web notifications of our own server over to this app. Two of them are never shown: the one that
 * brings the key that the page made for this phone, and the one that says that a worn device changed.
 */
class WornDelegationService : DelegationService() {
    override fun onNotifyNotificationWithChannel(platformTag: String, platformId: Int, notification: Notification, channelName: String): Boolean {
        val key = keyIn(platformTag)
        if (key == null && !platformTag.endsWith(CHANGED)) return super.onNotifyNotificationWithChannel(platformTag, platformId, notification, channelName)
        val context = applicationContext
        val store = WornKeyStore(context)
        key?.let {
            store.save(it)
            store.dismiss(it.deviceId, null)
            WornWorker.schedule(context)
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

        /** The browser puts more in front of the tag that the page gave. */
        fun keyIn(tag: String): WornKey? = KEY.find(tag)?.destructured?.let { (device, secret) -> WornKey(device, secret) }
    }
}
