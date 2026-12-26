package app.concurrent.android

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.widget.FrameLayout
import androidx.core.content.ContextCompat
import app.concurrent.android.widget.WidgetConfigureActivity

/**
 * Debug-only activity used by instrumented tests to mount and tap a real AppWidgetHostView.
 *
 * A plain Activity, as in a launcher: AppCompat swaps in its own ImageView, which widgets may not use.
 */
class WidgetTestHostActivity : Activity() {
    private lateinit var host: AppWidgetHost

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        )
        if (intent.getBooleanExtra(EXTRA_CONFIGURE, false)) {
            result = null
            val configure = Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
                .setClass(this, WidgetConfigureActivity::class.java)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
            @Suppress("DEPRECATION")
            startActivityForResult(configure, 1)
        }
        val container = FrameLayout(this).apply {
            setBackgroundColor(ContextCompat.getColor(this@WidgetTestHostActivity, R.color.plate))
            val pad = (24 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
        }
        setContentView(container)

        host = AppWidgetHost(this, 4242)
        host.startListening()
        val info = AppWidgetManager.getInstance(this).getAppWidgetInfo(appWidgetId)
        if (info != null) {
            val view = host.createView(this, appWidgetId, info)
            view.setAppWidget(appWidgetId, info)
            val widthPx = (320 * resources.displayMetrics.density).toInt()
            val heightPx = (140 * resources.displayMetrics.density).toInt()
            container.addView(
                view,
                FrameLayout.LayoutParams(widthPx, heightPx, Gravity.CENTER),
            )
        }
    }

    @Deprecated("The launcher's own way to start a configuration")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        result = resultCode
    }

    override fun onDestroy() {
        host.stopListening()
        super.onDestroy()
    }

    companion object {
        /** Start the configuration first and wait for its result, as a launcher does. */
        const val EXTRA_CONFIGURE = "configure"

        @Volatile
        var result: Int? = null
    }
}
