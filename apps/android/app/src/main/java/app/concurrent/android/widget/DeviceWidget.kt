package app.concurrent.android.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontFamily
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider as GlanceColor
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.LauncherActivity
import app.concurrent.android.R
import app.concurrent.android.data.ApiResult
import app.concurrent.android.data.DeviceApiClient
import app.concurrent.android.data.DeviceStateSnapshot
import app.concurrent.android.data.WidgetKeyEntry
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** The widget goes with the system, as the launcher around it does. The same colours as apps/web/src/styles.css. */
private val PaperColor = ColorProvider(day = Color(0xFFF6F0E2), night = Color(0xFF1C1418))
private val PlateColor = ColorProvider(day = Color(0xFFEEE3CF), night = Color(0xFF261B21))
private val InkColor = ColorProvider(day = Color(0xFF421D37), night = Color(0xFFDCCDBD))
private val MutedColor = ColorProvider(day = Color(0xFF6A535C), night = Color(0xFFA99799))
private val BadColor = ColorProvider(day = Color(0xFF8F1049), night = Color(0xFFF58FB2))

/** The ink of a vibration or a sound, and the one that is only of Electro: `--live` and `--hot` in styles.css. */
private class Inks(val live: GlanceColor, val hot: GlanceColor)
private val Normal = Inks(InkColor, ColorProvider(day = Color(0xFFA84423), night = Color(0xFFE0805C)))
private val Cvd = Inks(ColorProvider(day = Color(0xFF1E2254), night = Color(0xFFA9CFF8)), ColorProvider(day = Color(0xFFB93000), night = Color(0xFFEE7220)))
private val Achroma = Inks(ColorProvider(day = Color(0xFF0B0305), night = Color(0xFFFEF8EA)), ColorProvider(day = Color(0xFF7B622D), night = Color(0xFFB07A5C)))
private fun inksOf(colours: String) = when (colours) {
    "cvd" -> Cvd
    "achroma" -> Achroma
    else -> Normal
}

private val WIDE = 270.dp
private val TALL = 136.dp

/** From this length on, there is time to stop it. */
private const val LONG_MS = 3_000

private fun MutablePreferences.putShot(shot: WidgetShot?) {
    if (shot != null) this[WidgetStateKeys.SHOT] = shot.toJson().toString() else remove(WidgetStateKeys.SHOT)
}

object WidgetStateKeys {
    val CONFIGURED = booleanPreferencesKey("configured")
    val DEVICE_NAME = stringPreferencesKey("device_name")
    val STATUS_LINE = stringPreferencesKey("status_line")
    val FEEDBACK_KIND = stringPreferencesKey("feedback_kind")
    val FEEDBACK_TEXT = stringPreferencesKey("feedback_text")
    val SHOT = stringPreferencesKey("shot")
    val WAITING = booleanPreferencesKey("waiting")
    val RUNNING_UNTIL = longPreferencesKey("running_until")
}

class DeviceWidget : GlanceAppWidget() {
    override val stateDefinition = PreferencesGlanceStateDefinition

    /** Narrow or wide, and with or without room for the modes. */
    override val sizeMode = SizeMode.Responsive(
        setOf(DpSize(180.dp, 90.dp), DpSize(WIDE, 90.dp), DpSize(180.dp, TALL), DpSize(WIDE, TALL)),
    )

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val manager = GlanceAppWidgetManager(context)
        val appWidgetId = runCatching { manager.getAppWidgetId(id) }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)
        val entry = if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
            WidgetKeyStore.create(context).getForWidget(appWidgetId)
        } else {
            null
        }

        provideContent {
            val prefs = currentState<Preferences>()
            // Read again each time: the widget outlives a change of language.
            val words = context.inAppLanguage()
            val display = readDisplayState(words, appWidgetId, prefs, entry)
            CompositionLocalProvider(LocalContext provides words) { DeviceWidgetContent(display = display) }
        }
    }

    companion object {
        fun readDisplayState(
            context: Context,
            appWidgetId: Int,
            prefs: Preferences,
            entry: WidgetKeyEntry?,
        ): WidgetDisplayState {
            val configured = entry != null || (prefs[WidgetStateKeys.CONFIGURED] ?: false)
            val shot = prefs[WidgetStateKeys.SHOT]?.let { WidgetShot.fromJson(JSONObject(it)) } ?: entry?.shot
            val feedbackKind = runCatching {
                prefs[WidgetStateKeys.FEEDBACK_KIND]?.let { WidgetFeedbackKind.valueOf(it) }
            }.getOrNull() ?: WidgetFeedbackKind.NONE
            return WidgetDisplayState(
                appWidgetId = appWidgetId,
                configured = configured,
                deviceName = prefs[WidgetStateKeys.DEVICE_NAME]
                    ?: entry?.deviceName
                    ?: context.getString(R.string.app_name),
                statusLine = prefs[WidgetStateKeys.STATUS_LINE]
                    ?: if (!configured) {
                        context.getString(R.string.state_unconfigured)
                    } else {
                        context.getString(R.string.state_idle)
                    },
                shot = shot,
                feedbackKind = feedbackKind,
                feedbackText = prefs[WidgetStateKeys.FEEDBACK_TEXT],
                waiting = prefs[WidgetStateKeys.WAITING] ?: false,
                colours = AppColours.of(context),
                running = feedbackKind == WidgetFeedbackKind.STOP_UNCONFIRMED ||
                    (prefs[WidgetStateKeys.RUNNING_UNTIL] ?: 0) > System.currentTimeMillis(),
            )
        }

        suspend fun syncEntryToWidget(
            context: Context,
            glanceId: GlanceId,
            entry: WidgetKeyEntry,
        ) {
            updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
                prefs.toMutablePreferences().apply {
                    this[WidgetStateKeys.CONFIGURED] = true
                    this[WidgetStateKeys.DEVICE_NAME] = entry.deviceName
                    remove(WidgetStateKeys.FEEDBACK_KIND)
                    remove(WidgetStateKeys.FEEDBACK_TEXT)
                    putShot(entry.shot)
                }
            }
            DeviceWidget().update(context, glanceId)
        }

        suspend fun refreshWidget(
            context: Context,
            glanceId: GlanceId,
            entry: WidgetKeyEntry,
            api: DeviceApiClient = DeviceApiClient(),
        ) {
            val result = api.fetchState(entry)
            applyStateResult(context, glanceId, entry, result)
        }

        suspend fun applyStateResult(
            context: Context,
            glanceId: GlanceId,
            entry: WidgetKeyEntry,
            result: ApiResult<DeviceStateSnapshot>,
        ) {
            val statusLine = when (result) {
                is ApiResult.Ok -> formatStatusLine(context, result.value)
                is ApiResult.Refused -> when (result.statusCode) {
                    401, 403, 404 -> context.getString(R.string.state_revoked)
                    else -> context.getString(R.string.state_offline)
                }
                ApiResult.NetworkError -> context.getString(R.string.state_offline)
            }
            updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
                prefs.toMutablePreferences().apply {
                    this[WidgetStateKeys.CONFIGURED] = true
                    this[WidgetStateKeys.DEVICE_NAME] = entry.deviceName
                    this[WidgetStateKeys.STATUS_LINE] = statusLine
                    // A shot of ours that still plays can still be stopped.
                    if (result is ApiResult.Ok && result.value.mode == null) remove(WidgetStateKeys.RUNNING_UNTIL)
                    // What the last tap did is old news once there is a newer state.
                    remove(WidgetStateKeys.FEEDBACK_KIND)
                    remove(WidgetStateKeys.FEEDBACK_TEXT)
                    putShot(entry.shot)
                }
            }
            DeviceWidget().update(context, glanceId)
        }

        fun formatStatusLine(context: Context, state: DeviceStateSnapshot): String {
            if (state.stopUnconfirmed) return context.getString(R.string.state_unconfirmed)
            if (state.busy) return context.getString(R.string.refused_busy)
            val level = maxOf(state.acknowledgedLevel, state.requestedLevel)
            return if (state.mode != null && level > 0) {
                context.getString(R.string.state_running, level)
            } else {
                context.getString(R.string.state_idle)
            }
        }
    }
}

@Composable
fun DeviceWidgetContent(display: WidgetDisplayState) {
    val context = LocalContext.current
    val size = LocalSize.current
    val shot = display.shot
    val configure = actionStartActivity(WidgetTapActivity.configureIntent(context, display.appWidgetId))
    val openApp = actionStartActivity(
        Intent(context, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
    )
    fun on(tap: WidgetTap) = actionStartActivity(WidgetTapActivity.intent(context, display.appWidgetId, tap))

    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(PaperColor)
            .cornerRadius(18.dp)
            .padding(12.dp)
            .clickable(if (display.configured) openApp else configure),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Image(
                provider = ImageProvider(R.drawable.ic_fingerprint),
                contentDescription = context.getString(R.string.icon_fingerprint_desc),
                modifier = GlanceModifier.size(22.dp),
            )
            Spacer(modifier = GlanceModifier.width(8.dp))
            Text(
                text = display.deviceName,
                style = TextStyle(
                    color = InkColor,
                    fontSize = 18.sp,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Medium,
                ),
                maxLines = 1,
                modifier = GlanceModifier.defaultWeight(),
            )
            if (display.configured) {
                Text(
                    text = display.feedbackText?.takeIf { it.isNotBlank() } ?: display.statusLine,
                    style = TextStyle(
                        color = when (display.feedbackKind) {
                            WidgetFeedbackKind.STOP_UNCONFIRMED, WidgetFeedbackKind.REFUSED -> BadColor
                            WidgetFeedbackKind.STOPPED, WidgetFeedbackKind.SENT -> InkColor
                            WidgetFeedbackKind.NONE -> MutedColor
                        },
                        fontSize = 12.sp,
                        fontWeight = if (display.feedbackKind != WidgetFeedbackKind.NONE) FontWeight.Bold else FontWeight.Normal,
                    ),
                    maxLines = 1,
                    modifier = GlanceModifier.padding(start = 8.dp, top = 4.dp, bottom = 4.dp).clickable(on(WidgetTap.REFRESH)),
                )
            }
        }
        Spacer(modifier = GlanceModifier.defaultWeight())

        if (shot == null || !display.configured) {
            Pill(context.getString(R.string.state_unconfigured), InkColor, PaperColor, GlanceModifier.fillMaxWidth().height(44.dp).clickable(configure))
            return@Column
        }
        val inks = inksOf(display.colours)
        val tint = if (shot.mode == "shock") inks.hot else inks.live
        val switches = shot.modes.size > 1 && size.height >= TALL
        if (switches) {
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                shot.modes.forEachIndexed { i, mode ->
                    if (i > 0) Spacer(modifier = GlanceModifier.width(6.dp))
                    val chosen = mode == shot.mode
                    Pill(
                        WidgetFormatting.modeLabel(context, mode),
                        if (chosen) tint else PlateColor,
                        if (chosen) PaperColor else if (mode == "shock") inks.hot else MutedColor,
                        GlanceModifier.defaultWeight().height(36.dp).clickable(on(WidgetTap.valueOf(mode.uppercase()))),
                        small = size.width < WIDE,
                    )
                }
            }
            Spacer(modifier = GlanceModifier.defaultWeight())
        }
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Step("−", R.string.button_less, on(WidgetTap.LESS))
            Spacer(modifier = GlanceModifier.width(6.dp))
            Pill(
                when {
                    display.waiting -> context.getString(if (display.running) R.string.button_stopping else R.string.button_waiting)
                    display.running -> context.getString(R.string.button_stop)
                    size.width < WIDE -> context.getString(R.string.level, shot.intensity)
                    switches -> WidgetFormatting.levelAndTime(context, shot)
                    else -> WidgetFormatting.shotLabel(context, shot)
                },
                tint,
                PaperColor,
                GlanceModifier.defaultWeight().height(44.dp).clickable(on(if (display.running) WidgetTap.STOP else WidgetTap.SEND)),
                // Without the names of the modes, only the colour would say which one it is.
                mode = shot.mode.takeIf { size.width < WIDE && !display.waiting && !display.running },
            )
            Spacer(modifier = GlanceModifier.width(6.dp))
            Step("+", R.string.button_more, on(WidgetTap.MORE))
        }
    }
}

@Composable
private fun Pill(text: String, back: GlanceColor, ink: GlanceColor, modifier: GlanceModifier, small: Boolean = false, mode: String? = null) {
    val context = LocalContext.current
    Row(
        modifier = modifier.background(back).cornerRadius(22.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (mode != null) {
            Image(
                provider = ImageProvider(symbolOf(mode)),
                contentDescription = WidgetFormatting.modeLabel(context, mode),
                modifier = GlanceModifier.size(20.dp),
                colorFilter = ColorFilter.tint(ink),
            )
            Spacer(modifier = GlanceModifier.width(6.dp))
        }
        Text(text = text, style = TextStyle(color = ink, fontSize = if (small) 11.sp else 14.sp, fontWeight = FontWeight.Bold), maxLines = 1)
    }
}

private fun symbolOf(mode: String) = when (mode) {
    "shock" -> R.drawable.ic_mode_shock
    "sound" -> R.drawable.ic_mode_sound
    else -> R.drawable.ic_mode_vibrate
}

@Composable
private fun Step(sign: String, label: Int, tap: Action) {
    val description = LocalContext.current.getString(label)
    Box(
        modifier = GlanceModifier
            .size(44.dp)
            .background(PlateColor)
            .cornerRadius(22.dp)
            .clickable(tap)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Text(text = sign, style = TextStyle(color = InkColor, fontSize = 20.sp), maxLines = 1)
    }
}

/** Says that a tap is on its way. A slow or failed redraw must neither hold the request back nor cancel it. */
private suspend fun showWaiting(context: Context, glanceId: GlanceId) {
    runCatching {
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply { this[WidgetStateKeys.WAITING] = true }
        }
        DeviceWidget().update(context, glanceId)
    }.onFailure { Log.w("ConCurrent", "Widget redraw failed", it) }
}

/** What a tap did. [runsUntil] is for a shot that can still be stopped. */
private suspend fun showDone(context: Context, glanceId: GlanceId, entry: WidgetKeyEntry, statusLine: String, kind: WidgetFeedbackKind, text: String, runsUntil: Long? = null) {
    updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
        prefs.toMutablePreferences().apply {
            this[WidgetStateKeys.WAITING] = false
            if (runsUntil != null) this[WidgetStateKeys.RUNNING_UNTIL] = runsUntil else remove(WidgetStateKeys.RUNNING_UNTIL)
            this[WidgetStateKeys.CONFIGURED] = true
            this[WidgetStateKeys.DEVICE_NAME] = entry.deviceName
            this[WidgetStateKeys.STATUS_LINE] = statusLine
            this[WidgetStateKeys.FEEDBACK_KIND] = kind.name
            this[WidgetStateKeys.FEEDBACK_TEXT] = text
        }
    }
    DeviceWidget().update(context, glanceId)
}

suspend fun executeStop(
    context: Context,
    glanceId: GlanceId,
    entry: WidgetKeyEntry,
    api: DeviceApiClient,
): ApiResult<DeviceStateSnapshot> = coroutineScope {
    val busy = launch { showWaiting(context, glanceId) }
    val result = api.sendStop(entry)
    val confirmed = result is ApiResult.Ok && !result.value.stopUnconfirmed
    val statusLine = when (result) {
        is ApiResult.Ok -> DeviceWidget.formatStatusLine(context, result.value)
        is ApiResult.Refused -> when (result.statusCode) {
            401, 403, 404 -> context.getString(R.string.state_revoked)
            else -> context.getString(R.string.state_unconfirmed)
        }
        ApiResult.NetworkError -> context.getString(R.string.state_offline)
    }
    val feedbackKind = if (confirmed) WidgetFeedbackKind.STOPPED else WidgetFeedbackKind.STOP_UNCONFIRMED
    val feedbackText = if (confirmed) {
        context.getString(R.string.state_stopped)
    } else {
        context.getString(R.string.state_unconfirmed)
    }

    busy.join()
    showDone(context, glanceId, entry, statusLine, feedbackKind, feedbackText)
    result
}

suspend fun executeSend(
    context: Context,
    glanceId: GlanceId,
    entry: WidgetKeyEntry,
    shot: WidgetShot,
    api: DeviceApiClient,
): ApiResult<DeviceStateSnapshot> = coroutineScope {
    val busy = launch { showWaiting(context, glanceId) }
    val result = api.sendShot(entry, shot)
    val sent = result is ApiResult.Ok
    val runsUntil = if (sent && shot.durationMs >= LONG_MS) System.currentTimeMillis() + shot.durationMs else null
    val (statusLine, feedbackKind, feedbackText) = when (result) {
        is ApiResult.Ok -> Triple(
            DeviceWidget.formatStatusLine(context, result.value),
            WidgetFeedbackKind.SENT,
            context.getString(R.string.state_sent),
        )
        is ApiResult.Refused -> Triple(
            if (result.statusCode == 401) {
                context.getString(R.string.state_revoked)
            } else {
                WidgetFormatting.formatRefusal(context, result.errorCode)
            },
            WidgetFeedbackKind.REFUSED,
            WidgetFormatting.formatRefusal(context, result.errorCode),
        )
        ApiResult.NetworkError -> Triple(
            context.getString(R.string.state_offline),
            WidgetFeedbackKind.REFUSED,
            context.getString(R.string.state_offline),
        )
    }

    busy.join()
    showDone(context, glanceId, entry, statusLine, feedbackKind, feedbackText, runsUntil)
    // When it is over the widget says so.
    if (sent) WidgetRefreshWorker.runAfter(context, shot.durationMs + 500L)
    result
}

class WidgetRefreshWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val manager = GlanceAppWidgetManager(applicationContext)
        val store = WidgetKeyStore.create(applicationContext)
        val api = DeviceApiClient()
        val ids = manager.getGlanceIds(DeviceWidget::class.java)
        for (glanceId in ids) {
            val appWidgetId = runCatching { manager.getAppWidgetId(glanceId) }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)
            if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) continue
            val entry = store.getForWidget(appWidgetId) ?: continue
            DeviceWidget.refreshWidget(applicationContext.inAppLanguage(), glanceId, entry, api)
        }
        return Result.success()
    }

    companion object {
        private const val AFTER_SEND = "concurrent_widget_after_send"
        private const val WORK_NAME = "concurrent_widget_periodic_refresh"

        fun schedule(context: Context) {
            runCatching {
                val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15, TimeUnit.MINUTES).build()
                WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                    WORK_NAME,
                    ExistingPeriodicWorkPolicy.KEEP,
                    request,
                )
            }
        }

        fun runNow(context: Context) {
            runCatching {
                WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<WidgetRefreshWorker>().build())
            }
        }

        fun runAfter(context: Context, ms: Long) {
            runCatching {
                WorkManager.getInstance(context).enqueueUniqueWork(
                    AFTER_SEND,
                    ExistingWorkPolicy.REPLACE,
                    OneTimeWorkRequestBuilder<WidgetRefreshWorker>().setInitialDelay(ms, TimeUnit.MILLISECONDS).build(),
                )
            }
        }

        fun cancel(context: Context) {
            runCatching {
                WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
            }
        }
    }
}

class DeviceWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = DeviceWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetRefreshWorker.schedule(context)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        val store = WidgetKeyStore.create(context)
        for (id in appWidgetIds) {
            store.removeWidget(id)
        }
        WidgetRevokeWorker.run(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        WidgetRefreshWorker.cancel(context)
    }
}
