package app.concurrent.android.worn

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.core.app.NotificationCompat
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.LauncherActivity
import app.concurrent.android.R
import app.concurrent.android.data.ApiResult
import app.concurrent.android.widget.WidgetFormatting
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.Date

enum class WornTap { PAUSE, RESUME, TAKE_OFF, DISMISS }

/** The notification that stays while a device is worn. The server decides what it says. */
object WornNotice {
    const val ID = 1
    private const val CHANNEL = "worn"
    private const val BREAK_MS = 10 * 60_000L
    private const val EXTRA_UNTIL = "until"
    private const val EXTRA_SAYS = "says"

    /** False when the server could not be reached, and nothing changed on the screen. */
    suspend fun refresh(context: Context, key: WornKey): Boolean = show(context, key, WornApi.read(key))

    suspend fun tap(context: Context, key: WornKey, tap: WornTap, intent: Intent) {
        val until = intent.getLongExtra(EXTRA_UNTIL, 0)
        val result = when (tap) {
            WornTap.PAUSE -> WornApi.pause(key, maxOf(until, System.currentTimeMillis()) + BREAK_MS)
            WornTap.RESUME -> WornApi.resume(key)
            WornTap.TAKE_OFF -> WornApi.takeOff(key)
            WornTap.DISMISS -> return WornKeyStore(context).dismiss(key.deviceId, intent.getStringExtra(EXTRA_SAYS))
        }
        if (show(context, key, result)) return
        // As it was, and saying that the tap did nothing.
        val says = intent.getStringExtra(EXTRA_SAYS).orEmpty()
        val paused = says != SAYS_WORN
        draw(context, key, WornState(intent.getStringExtra(EXTRA_NAME).orEmpty(), true, paused, until.takeIf { it > 0 }), failed = true)
    }

    private fun show(context: Context, key: WornKey, result: ApiResult<WornState>): Boolean = when (result) {
        is ApiResult.Ok -> true.also { draw(context, key, result.value) }
        is ApiResult.Refused -> (result.statusCode == 401 || result.statusCode == 404).also { gone ->
            // The key was taken back, or the device is no more.
            if (gone && WornKeyStore(context).remove(key)) manager(context).cancel(key.deviceId, ID)
        }
        ApiResult.NetworkError -> false
    }

    private const val EXTRA_NAME = "name"
    private const val SAYS_WORN = "worn"

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

    private fun draw(context: Context, key: WornKey, state: WornState, failed: Boolean = false) {
        val store = WornKeyStore(context)
        // The key may be gone since the answer left the server.
        if (store.get(key.deviceId) != key) return
        val manager = manager(context)
        val words = context.inAppLanguage()
        if (!state.worn) {
            store.dismiss(key.deviceId, null)
            return manager.cancel(key.deviceId, ID)
        }
        val until = state.pausedUntil?.takeIf { state.paused && it > System.currentTimeMillis() }
        val paused = state.paused && (state.pausedUntil == null || until != null)
        val says = if (paused) "paused:${until ?: ""}" else SAYS_WORN
        if (until != null) WornWorker.runAt(context, key.deviceId, until)
        if (store.dismissed(key.deviceId) == says && !failed) return
        store.dismiss(key.deviceId, null)

        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, words.getString(R.string.worn_channel), NotificationManager.IMPORTANCE_DEFAULT).apply {
                setSound(null, null)
                enableVibration(false)
            },
        )
        fun intent(tap: WornTap): PendingIntent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, WornTapReceiver::class.java)
                .setAction(tap.name)
                // Intents that differ only in their extras are the same one to the system.
                .setData(Uri.fromParts("worn", key.deviceId, null))
                .putExtra(EXTRA_UNTIL, until ?: 0L)
                .putExtra(EXTRA_SAYS, says)
                .putExtra(EXTRA_NAME, state.name)
                .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_fingerprint)
            .setSubText(state.name)
            .setContentTitle(
                when {
                    until != null -> words.getString(R.string.worn_paused_until, DateFormat.getTimeFormat(words).format(Date(until)))
                    paused -> words.getString(R.string.worn_paused)
                    else -> words.getString(R.string.worn_on)
                },
            )
            .setContentText(if (failed) words.getString(R.string.worn_failed) else state.lastUse?.let { lastUseText(words, it) })
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setRequestPromotedOngoing(true)
            .setDeleteIntent(intent(WornTap.DISMISS))
            .setContentIntent(PendingIntent.getActivity(context, 0, Intent(context, LauncherActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
        if (until != null) {
            builder.setWhen(until).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        } else {
            builder.setShowWhen(false).setShortCriticalText(words.getString(if (paused) R.string.worn_paused else R.string.worn_on))
        }
        fun button(text: Int, tap: WornTap) = builder.addAction(0, words.getString(text), intent(tap))
        if (!paused) button(R.string.worn_pause, WornTap.PAUSE)
        if (until != null) button(R.string.worn_more, WornTap.PAUSE)
        if (paused) button(R.string.worn_resume, WornTap.RESUME)
        button(R.string.worn_take_off, WornTap.TAKE_OFF)
        manager.notify(key.deviceId, ID, builder.build())
    }

    /** Who sent the last thing, what, how strong and when. */
    private fun lastUseText(words: Context, use: LastUse): String {
        val person = when (use.who) {
            "owner" -> words.getString(R.string.who_owner)
            "guest" -> use.name ?: words.getString(R.string.who_guest)
            "key" -> use.name ?: words.getString(R.string.who_key)
            else -> use.name ?: words.getString(R.string.who_unnamed)
        }
        val who = if (use.app == null) person else words.getString(R.string.who_with_app, person, use.app)
        val at = if (DateUtils.isToday(use.at)) DateFormat.getTimeFormat(words) else DateFormat.getDateFormat(words)
        return "$who · ${WidgetFormatting.modeLabel(words, use.mode)} ${words.getString(R.string.level, use.intensity)} · ${at.format(Date(use.at))}"
    }

    /** Outlives the component that asked, for as long as the system lets it. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
}

/** The buttons. A broadcast, so that they also work on a locked phone. */
class WornTapReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val tap = WornTap.entries.find { it.name == intent.action } ?: return
        val key = intent.data?.schemeSpecificPart?.let { WornKeyStore(context).get(it) } ?: return
        val pending = goAsync()
        WornNotice.scope.launch {
            try {
                WornNotice.tap(context.applicationContext, key, tap, intent)
            } finally {
                pending?.finish()
            }
        }
    }
}
