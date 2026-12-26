package app.concurrent.android.widget

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.glance.appwidget.GlanceAppWidgetManager
import app.concurrent.android.BrowserLauncher
import app.concurrent.android.BuildConfig
import app.concurrent.android.data.WidgetKeyStore
import com.google.androidbrowserhelper.trusted.TwaLauncher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Widget configuration and reconfiguration activity (`android:configure`).
 *
 * 1. When started by the launcher (`APPWIDGET_CONFIGURE`, or tapping an unconfigured widget),
 *    records a one-time `state` nonce for `appWidgetId` and opens
 *    `https://<concurrentHost>/?widget=<appWidgetId>&state=<nonce>` in the app's browser session.
 * 2. When the web page returns via `intent://widget#Intent;scheme=concurrent;...;end`,
 *    validates that the server matches the built-in host and `S.state` matches the pending nonce
 *    for `S.widget`, stores the encrypted key, updates the widget, and finishes with `RESULT_OK`.
 * 3. Any return intent without a matching pending configuration is silently ignored.
 */
class WidgetConfigureActivity : AppCompatActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var twaLauncher: TwaLauncher? = null
    private var activeWidgetId: Int = AppWidgetManager.INVALID_APPWIDGET_ID
    private var awaitingBrowserReturn = false
    private var completed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onRestart() {
        super.onRestart()
        // If the user closed the browser without picking a device, finish cancelled.
        if (awaitingBrowserReturn && !completed) {
            if (activeWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                WidgetKeyStore.create(this).clearPendingConfig(activeWidgetId)
            }
            setResult(RESULT_CANCELED)
            finish()
        }
    }

    override fun onDestroy() {
        twaLauncher?.destroy()
        twaLauncher = null
        scope.cancel()
        super.onDestroy()
    }

    private fun handleIncomingIntent(incoming: Intent?) {
        if (incoming == null) {
            finish()
            return
        }

        if (isReturnIntent(incoming)) {
            handleReturnIntent(incoming)
            return
        }

        val widgetId = incoming.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID || widgetId <= 0) {
            finish()
            return
        }

        activeWidgetId = widgetId
        val nonce = WidgetKeyStore.create(this).beginPendingConfig(widgetId)
        val uri = buildConfigUri(
            host = BuildConfig.CONCURRENT_HOST,
            appWidgetId = widgetId,
            state = nonce,
            overrideOrigin = if (BuildConfig.ALLOW_DEBUG_OVERRIDES) {
                incoming.getStringExtra(EXTRA_DEBUG_SERVER_ORIGIN)
            } else {
                null
            },
        )
        awaitingBrowserReturn = true
        twaLauncher?.destroy()
        twaLauncher = BrowserLauncher.launch(this, uri) {
            WidgetKeyStore.create(this).clearPendingConfig(widgetId)
            setResult(RESULT_CANCELED)
            finish()
        }
    }

    private fun handleReturnIntent(incoming: Intent) {
        val payload = WidgetFormatting.parseReturnIntent(incoming)
        if (payload == null) {
            finish()
            return
        }

        val serverOrigin = WidgetKeyStore.validateServerOrigin(payload.server)
        if (serverOrigin == null) {
            finish()
            return
        }

        val store = WidgetKeyStore.create(this)
        if (!store.consumePendingConfig(payload.appWidgetId, payload.state)) {
            // Unsolicited or expired intent: ignore without storing anything.
            finish()
            return
        }

        completed = true
        awaitingBrowserReturn = false
        val entry = store.saveForWidget(
            appWidgetId = payload.appWidgetId,
            serverOrigin = serverOrigin,
            deviceId = payload.deviceId,
            deviceName = payload.deviceName,
            secret = payload.secret,
            shot = payload.shot,
        )
        WidgetRefreshWorker.schedule(this)

        val resultIntent = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, payload.appWidgetId)
        setResult(RESULT_OK, resultIntent)

        scope.launch {
            val manager = GlanceAppWidgetManager(this@WidgetConfigureActivity)
            val glanceId = runCatching { manager.getGlanceIdBy(payload.appWidgetId) }.getOrNull()
            if (glanceId != null) {
                DeviceWidget.syncEntryToWidget(this@WidgetConfigureActivity, glanceId, entry)
                DeviceWidget.refreshWidget(this@WidgetConfigureActivity, glanceId, entry)
            }
            finish()
        }
    }

    companion object {
        const val EXTRA_DEBUG_SERVER_ORIGIN = "app.concurrent.android.DEBUG_SERVER_ORIGIN"

        fun isReturnIntent(intent: Intent): Boolean =
            intent.action == Intent.ACTION_VIEW &&
                intent.data?.scheme.equals("concurrent", ignoreCase = true) &&
                intent.data?.host.equals("widget", ignoreCase = true)

        fun buildConfigUri(
            host: String,
            appWidgetId: Int,
            state: String,
            overrideOrigin: String? = null,
        ): Uri {
            val base = if (!overrideOrigin.isNullOrBlank()) {
                Uri.parse(overrideOrigin.trimEnd('/') + "/")
            } else {
                Uri.Builder().scheme("https").authority(host).path("/").build()
            }
            return base.buildUpon()
                .appendQueryParameter("widget", appWidgetId.toString())
                .appendQueryParameter("state", state)
                .build()
        }
    }
}
