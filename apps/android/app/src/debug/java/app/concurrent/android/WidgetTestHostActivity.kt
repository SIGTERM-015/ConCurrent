package app.concurrent.android

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.os.Bundle
import android.view.Gravity
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/** Debug-only activity used by instrumented tests to mount and tap a real AppWidgetHostView. */
class WidgetTestHostActivity : AppCompatActivity() {
    private lateinit var host: AppWidgetHost

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        )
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

    override fun onDestroy() {
        host.stopListening()
        super.onDestroy()
    }
}
