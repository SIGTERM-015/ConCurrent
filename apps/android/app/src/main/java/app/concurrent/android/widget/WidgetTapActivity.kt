package app.concurrent.android.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.glance.GlanceId
import androidx.glance.appwidget.GlanceAppWidgetManager
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.data.DeviceApiClient
import app.concurrent.android.data.WidgetKeyEntry
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

enum class WidgetTap { STOP, SEND, REFRESH, LESS, MORE, VIBRATE, SOUND, SHOCK }

private const val STEP = 5

/**
 * Does what a widget button says, and shows nothing.
 *
 * It is an activity and not a broadcast because some phones do not let a broadcast start an app that is not
 * running, and then a tap does nothing at all. Opening an activity counts as the person opening the app, which also
 * gives it the network.
 */
class WidgetTapActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val tap = WidgetTap.entries.find { it.name == intent.action }
        // Made again by the system, for example on a rotation: that is not another tap.
        if (savedInstanceState != null || tap == null || widgetId <= 0) return finish()
        val entry = WidgetKeyStore.create(this).getForWidget(widgetId)
        if (entry == null) {
            startActivity(configureIntent(this, widgetId))
            return finish()
        }
        val app = applicationContext.inAppLanguage()
        val work = scope.launch {
            runCatching { perform(app, widgetId, entry, tap) }.onFailure { Log.e("ConCurrent", "Widget tap failed", it) }
        }
        // What only changes the widget lets the next tap through at once.
        if (tap !in REQUESTS) return finish()
        // Meanwhile the home screen takes no touches, so a slow answer goes on without this activity.
        scope.launch(Dispatchers.Main) {
            withTimeoutOrNull(LONGEST_MS) { work.join() }
            finish()
        }
    }

    private suspend fun perform(context: Context, widgetId: Int, entry: WidgetKeyEntry, tap: WidgetTap) {
        val glanceId = GlanceAppWidgetManager(context).getGlanceIdBy(widgetId)
        val api = DeviceApiClient.create()
        when (tap) {
            WidgetTap.STOP -> executeStop(context, glanceId, entry, api)
            WidgetTap.SEND -> entry.shot?.let { executeSend(context, glanceId, entry, it, api) }
            WidgetTap.REFRESH -> DeviceWidget.refreshWidget(context, glanceId, entry, api)
            WidgetTap.LESS -> change(context, widgetId, glanceId) { it.stepped(-STEP) }
            WidgetTap.MORE -> change(context, widgetId, glanceId) { it.stepped(STEP) }
            WidgetTap.VIBRATE, WidgetTap.SOUND, WidgetTap.SHOCK ->
                change(context, widgetId, glanceId) { it.withMode(tap.name.lowercase()) }
        }
    }

    /** Only on this phone: nothing is sent. */
    private suspend fun change(context: Context, widgetId: Int, glanceId: GlanceId, change: (WidgetShot) -> WidgetShot) {
        val entry = WidgetKeyStore.create(context).changeShot(widgetId, change) ?: return
        DeviceWidget.syncEntryToWidget(context, glanceId, entry)
    }

    companion object {
        private const val LONGEST_MS = 1_500L
        private val REQUESTS = setOf(WidgetTap.STOP, WidgetTap.SEND, WidgetTap.REFRESH)

        /** Outlives the activity: leaving it must not cut a stop short. */
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

        fun intent(context: Context, widgetId: Int, tap: WidgetTap): Intent =
            Intent(context, WidgetTapActivity::class.java)
                .setAction(tap.name)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                .addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION,
                )

        fun configureIntent(context: Context, widgetId: Int): Intent =
            Intent(context, WidgetConfigureActivity::class.java)
                .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
