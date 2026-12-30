package app.concurrent.android.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import app.concurrent.android.AppColours
import app.concurrent.android.R
import app.concurrent.android.data.WidgetShot
import java.text.NumberFormat

data class WidgetReturnPayload(
    val appWidgetId: Int,
    val state: String,
    val server: String,
    val deviceId: String,
    val deviceName: String,
    val secret: String,
    val shot: WidgetShot?,
)

enum class WidgetFeedbackKind {
    NONE,
    STOPPED,
    STOP_UNCONFIRMED,
    SENT,
    REFUSED,
}

data class WidgetDisplayState(
    val appWidgetId: Int,
    val configured: Boolean,
    val deviceName: String,
    val statusLine: String,
    val shot: WidgetShot?,
    val feedbackKind: WidgetFeedbackKind = WidgetFeedbackKind.NONE,
    val feedbackText: String? = null,
    /** A shot is on its way or a long one is playing, so the button stops it. */
    val running: Boolean = false,
    /** A stop is on its way. */
    val stopping: Boolean = false,
    /** Those of [AppColours]. */
    val colours: String = AppColours.NORMAL,
)

object WidgetFormatting {
    fun modeLabel(context: Context, mode: String): String = when (mode) {
        "shock" -> context.getString(R.string.mode_shock)
        "sound" -> context.getString(R.string.mode_sound)
        else -> context.getString(R.string.mode_vibrate)
    }

    fun shotLabel(context: Context, shot: WidgetShot): String = "${modeLabel(context, shot.mode)} ${levelAndTime(context, shot)}"

    fun levelAndTime(context: Context, shot: WidgetShot): String {
        val seconds = NumberFormat.getInstance(context.resources.configuration.locales[0]).format(shot.durationMs / 1000.0)
        return "${context.getString(R.string.level, shot.intensity)} · $seconds s"
    }

    fun formatRefusal(context: Context, errorCode: String): String = when (errorCode) {
        "mode_denied" -> context.getString(R.string.refused_mode_denied)
        "cooldown" -> context.getString(R.string.refused_cooldown)
        "outside_schedule" -> context.getString(R.string.refused_outside_schedule)
        "expired" -> context.getString(R.string.refused_expired)
        "not_worn" -> context.getString(R.string.refused_not_worn)
        "paused" -> context.getString(R.string.refused_paused)
        "busy" -> context.getString(R.string.refused_busy)
        "shot_mismatch" -> context.getString(R.string.refused_shot_mismatch)
        "device_not_found" -> context.getString(R.string.refused_device_not_found)
        "unauthorized" -> context.getString(R.string.refused_unauthorized)
        "send_failed" -> context.getString(R.string.refused_send_failed)
        else -> context.getString(R.string.refused_generic)
    }

    fun parseReturnIntent(intent: Intent?): WidgetReturnPayload? {
        if (intent == null) return null
        val widgetId = intent.getStringExtra("widget")?.trim()?.toIntOrNull()
            ?: intent.getIntExtra("widget", AppWidgetManager.INVALID_APPWIDGET_ID)
        val state = intent.getStringExtra("state")?.trim().orEmpty()
        val server = intent.getStringExtra("server")?.trim().orEmpty()
        val device = intent.getStringExtra("device")?.trim().orEmpty()
        val name = intent.getStringExtra("name")?.trim().orEmpty()
        val key = intent.getStringExtra("key")?.trim().orEmpty()
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID ||
            widgetId <= 0 ||
            state.isEmpty() ||
            server.isEmpty() ||
            device.isEmpty() ||
            name.isEmpty() ||
            !key.startsWith("ck_") ||
            key.length < 35
        ) {
            return null
        }

        val hasMode = intent.hasExtra("mode")
        val hasIntensity = intent.hasExtra("intensity")
        val hasDuration = intent.hasExtra("durationMs")
        val shot = if (hasMode || hasIntensity || hasDuration) {
            val mode = intent.getStringExtra("mode")?.trim()
            val intensity = if (hasIntensity) intent.getIntExtra("intensity", -1) else null
            val durationMs = if (hasDuration) intent.getIntExtra("durationMs", -1) else null
            val max = if (intent.hasExtra("max")) intent.getIntExtra("max", -1) else null
            WidgetShot.validated(mode, intensity, durationMs, max, intent.getStringExtra("modes")) ?: return null
        } else {
            null
        }

        return WidgetReturnPayload(
            appWidgetId = widgetId,
            state = state,
            server = server,
            deviceId = device,
            deviceName = name,
            secret = key,
            shot = shot,
        )
    }
}
