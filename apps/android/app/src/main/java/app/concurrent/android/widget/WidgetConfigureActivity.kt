package app.concurrent.android.widget

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import app.concurrent.android.BrowserLauncher
import app.concurrent.android.BuildConfig
import app.concurrent.android.data.WidgetKeyStore
import com.google.androidbrowserhelper.trusted.TwaLauncher
import java.lang.ref.WeakReference

/**
 * Widget configuration and reconfiguration (`android:configure`). The launcher waits for its result, and takes
 * the widget away when that is a cancel.
 *
 * It opens `https://<concurrentHost>/?widget=<appWidgetId>&state=<nonce>` in the app's browser session and stays
 * under it. The page answers to [WidgetReturnActivity], often in another task, which saves the key and calls
 * [bringBack]. Whenever this activity is in front again, the store tells whether the page answered.
 */
class WidgetConfigureActivity : AppCompatActivity() {
    private var twaLauncher: TwaLauncher? = null
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private var state: String? = null
    private var cameBack = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        waiting = WeakReference(this)
        val opened = savedInstanceState?.getString(KEY_STATE)
        if (opened != null) {
            // The system took this activity away while the browser was in front. Its page is still the one to answer.
            widgetId = savedInstanceState.getInt(KEY_WIDGET)
            state = opened
            cameBack = true
        } else {
            open(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_BACK) {
            cameBack = true
        } else {
            setIntent(intent)
            cameBack = false
            open(intent)
        }
    }

    override fun onRestart() {
        super.onRestart()
        cameBack = true
    }

    // Not in onRestart: a new intent for a stopped activity arrives between the two.
    override fun onResume() {
        super.onResume()
        if (cameBack) close()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(KEY_WIDGET, widgetId)
        outState.putString(KEY_STATE, state)
    }

    override fun onDestroy() {
        twaLauncher?.destroy()
        twaLauncher = null
        if (waiting?.get() === this) waiting = null
        super.onDestroy()
    }

    private fun open(request: Intent) {
        widgetId = request.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        if (widgetId <= 0) {
            finish()
            return
        }
        val nonce = WidgetKeyStore.create(this).beginPendingConfig(widgetId)
        state = nonce
        val uri = buildConfigUri(BuildConfig.CONCURRENT_HOST, widgetId, nonce)
        twaLauncher?.destroy()
        twaLauncher = BrowserLauncher.launch(this, uri) { close() }
    }

    /** The widget stays if the page answered, and otherwise nothing happened. */
    private fun close() {
        val store = WidgetKeyStore.create(this)
        if (store.wasAnswered(widgetId, state)) {
            setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        } else {
            store.clearPendingConfig(widgetId)
        }
        finish()
    }

    companion object {
        private const val KEY_WIDGET = "widget"
        private const val KEY_STATE = "state"
        private const val ACTION_BACK = "app.concurrent.android.WIDGET_ANSWERED"
        private var waiting: WeakReference<WidgetConfigureActivity>? = null

        /** Closes the browser over the activity that opened it, from its own task: only there it can be cleared. */
        fun bringBack() {
            val activity = waiting?.get() ?: return
            activity.startActivity(
                Intent(activity, WidgetConfigureActivity::class.java)
                    .setAction(ACTION_BACK)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }

        fun buildConfigUri(host: String, appWidgetId: Int, state: String): Uri =
            Uri.Builder().scheme("https").authority(host).path("/")
                .appendQueryParameter("widget", appWidgetId.toString())
                .appendQueryParameter("state", state)
                .apply { if (BuildConfig.NIGHTLY) appendQueryParameter("app", "nightly") }
                .build()
    }
}
