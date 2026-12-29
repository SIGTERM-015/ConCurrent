package app.concurrent.android.widget

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.lifecycle.lifecycleScope
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage
import app.concurrent.android.data.WidgetKeyStore
import kotlinx.coroutines.launch

/**
 * Takes the answer of the web page, `intent://widget#Intent;scheme=concurrent;...;end`, and shows nothing.
 * It must come from the built-in server and carry the nonce that [WidgetConfigureActivity] gave for that widget.
 * Anything else is ignored.
 */
class WidgetReturnActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val answer = WidgetFormatting.parseReturnIntent(intent)
        val server = WidgetKeyStore.validateServerOrigin(answer?.server)
        val store = WidgetKeyStore.create(this)
        if (answer == null || server == null || !store.consumePendingConfig(answer.appWidgetId, answer.state)) {
            finish()
            return
        }
        AppLanguage.choose(this, intent.getStringExtra("language"))
        AppColours.choose(this, intent.getStringExtra("vision"))
        val entry = store.saveForWidget(
            appWidgetId = answer.appWidgetId,
            serverOrigin = server,
            deviceId = answer.deviceId,
            deviceName = answer.deviceName,
            secret = answer.secret,
            shot = answer.shot,
        )
        lifecycleScope.launch {
            runCatching {
                val id = GlanceAppWidgetManager(this@WidgetReturnActivity).getGlanceIdBy(answer.appWidgetId)
                DeviceWidget.syncEntryToWidget(this@WidgetReturnActivity, id, entry)
            }
            WidgetRefreshWorker.schedule(applicationContext)
            WidgetRefreshWorker.runNow(applicationContext)
            WidgetRevokeWorker.run(applicationContext)
            WidgetConfigureActivity.bringBack()
            finish()
        }
    }
}
