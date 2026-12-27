package app.concurrent.android.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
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
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontFamily
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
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
import java.util.concurrent.TimeUnit

/** The widget goes with the system, as the launcher around it does. The same colours as apps/web/src/styles.css. */
private val PaperColor = ColorProvider(day = Color(0xFFF6F0E2), night = Color(0xFF1C1418))
private val PlateColor = ColorProvider(day = Color(0xFFEEE3CF), night = Color(0xFF261B21))
private val InkColor = ColorProvider(day = Color(0xFF421D37), night = Color(0xFFDCCDBD))
private val MutedColor = ColorProvider(day = Color(0xFF6A535C), night = Color(0xFFA99799))
private val AccentColor = ColorProvider(day = Color(0xFFA84423), night = Color(0xFFE0805C))

object WidgetStateKeys {
    val CONFIGURED = booleanPreferencesKey("configured")
    val DEVICE_NAME = stringPreferencesKey("device_name")
    val STATUS_LINE = stringPreferencesKey("status_line")
    val UPDATED_AT = longPreferencesKey("updated_at")
    val FEEDBACK_KIND = stringPreferencesKey("feedback_kind")
    val FEEDBACK_TEXT = stringPreferencesKey("feedback_text")
    val SHOT_MODE = stringPreferencesKey("shot_mode")
    val SHOT_INTENSITY = intPreferencesKey("shot_intensity")
    val SHOT_DURATION_MS = intPreferencesKey("shot_duration_ms")
    val BUSY_STOP = booleanPreferencesKey("busy_stop")
    val BUSY_SEND = booleanPreferencesKey("busy_send")
}

class DeviceWidget : GlanceAppWidget() {
    override val stateDefinition = PreferencesGlanceStateDefinition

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
            val display = readDisplayState(context, appWidgetId, prefs, entry)
            DeviceWidgetContent(display = display)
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
            val shot = WidgetShot.validated(
                mode = prefs[WidgetStateKeys.SHOT_MODE] ?: entry?.shot?.mode,
                intensity = prefs[WidgetStateKeys.SHOT_INTENSITY] ?: entry?.shot?.intensity,
                durationMs = prefs[WidgetStateKeys.SHOT_DURATION_MS] ?: entry?.shot?.durationMs,
            )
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
                updatedAtMillis = prefs[WidgetStateKeys.UPDATED_AT],
                shot = shot,
                feedbackKind = feedbackKind,
                feedbackText = prefs[WidgetStateKeys.FEEDBACK_TEXT],
                busyStop = prefs[WidgetStateKeys.BUSY_STOP] ?: false,
                busySend = prefs[WidgetStateKeys.BUSY_SEND] ?: false,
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
                    if (entry.shot != null) {
                        this[WidgetStateKeys.SHOT_MODE] = entry.shot.mode
                        this[WidgetStateKeys.SHOT_INTENSITY] = entry.shot.intensity
                        this[WidgetStateKeys.SHOT_DURATION_MS] = entry.shot.durationMs
                    } else {
                        remove(WidgetStateKeys.SHOT_MODE)
                        remove(WidgetStateKeys.SHOT_INTENSITY)
                        remove(WidgetStateKeys.SHOT_DURATION_MS)
                    }
                }
            }
            DeviceWidget().update(context, glanceId)
        }

        suspend fun refreshWidget(
            context: Context,
            glanceId: GlanceId,
            entry: WidgetKeyEntry,
            api: DeviceApiClient = DeviceApiClient.create(),
            nowMillis: Long = System.currentTimeMillis(),
        ) {
            val result = api.fetchState(entry)
            applyStateResult(context, glanceId, entry, result, nowMillis)
        }

        suspend fun applyStateResult(
            context: Context,
            glanceId: GlanceId,
            entry: WidgetKeyEntry,
            result: ApiResult<DeviceStateSnapshot>,
            nowMillis: Long = System.currentTimeMillis(),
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
                    this[WidgetStateKeys.UPDATED_AT] = nowMillis
                    // What the last tap did is old news once there is a newer state.
                    remove(WidgetStateKeys.FEEDBACK_KIND)
                    remove(WidgetStateKeys.FEEDBACK_TEXT)
                    if (entry.shot != null) {
                        this[WidgetStateKeys.SHOT_MODE] = entry.shot.mode
                        this[WidgetStateKeys.SHOT_INTENSITY] = entry.shot.intensity
                        this[WidgetStateKeys.SHOT_DURATION_MS] = entry.shot.durationMs
                    } else {
                        remove(WidgetStateKeys.SHOT_MODE)
                        remove(WidgetStateKeys.SHOT_INTENSITY)
                        remove(WidgetStateKeys.SHOT_DURATION_MS)
                    }
                }
            }
            DeviceWidget().update(context, glanceId)
        }

        fun formatStatusLine(context: Context, state: DeviceStateSnapshot): String {
            if (state.stopUnconfirmed) return context.getString(R.string.state_unconfirmed)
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
    val cardIntent = if (display.configured) {
        Intent(context, LauncherActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
    } else {
        WidgetTapActivity.configureIntent(context, display.appWidgetId)
    }
    val cardAction = actionStartActivity(cardIntent)
    fun tapAction(tap: WidgetTap) = actionStartActivity(WidgetTapActivity.intent(context, display.appWidgetId, tap))

    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(PaperColor)
            .cornerRadius(18.dp)
            .padding(12.dp)
            .clickable(cardAction),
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
                Box(
                    modifier = GlanceModifier
                        .background(PlateColor)
                        .cornerRadius(12.dp)
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                        .clickable(tapAction(WidgetTap.REFRESH)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = WidgetFormatting.formatUpdatedAt(context, display.updatedAtMillis),
                        style = TextStyle(
                            color = MutedColor,
                            fontSize = 11.sp,
                        ),
                        maxLines = 1,
                    )
                }
            }
        }

        Spacer(modifier = GlanceModifier.height(4.dp))

        val secondaryLine = display.feedbackText?.takeIf { it.isNotBlank() } ?: display.statusLine
        val secondaryColor = when (display.feedbackKind) {
            WidgetFeedbackKind.STOP_UNCONFIRMED, WidgetFeedbackKind.REFUSED -> AccentColor
            WidgetFeedbackKind.STOPPED, WidgetFeedbackKind.SENT -> InkColor
            WidgetFeedbackKind.NONE -> MutedColor
        }
        Text(
            text = secondaryLine,
            style = TextStyle(
                color = secondaryColor,
                fontSize = 13.sp,
                fontWeight = if (display.feedbackKind != WidgetFeedbackKind.NONE) FontWeight.Bold else FontWeight.Normal,
            ),
            maxLines = 1,
        )

        Spacer(modifier = GlanceModifier.defaultWeight())

        if (display.configured) {
            Row(
                modifier = GlanceModifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val stopBg = if (display.feedbackKind == WidgetFeedbackKind.STOP_UNCONFIRMED) {
                    AccentColor
                } else {
                    InkColor
                }
                val stopLabel = if (display.busyStop) {
                    context.getString(R.string.button_stopping)
                } else {
                    context.getString(R.string.button_stop)
                }
                Box(
                    modifier = GlanceModifier
                        .defaultWeight()
                        .height(42.dp)
                        .background(stopBg)
                        .cornerRadius(21.dp)
                        .clickable(tapAction(WidgetTap.STOP)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = stopLabel,
                        style = TextStyle(
                            color = PaperColor,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                        ),
                        maxLines = 1,
                    )
                }

                val shot = display.shot
                if (shot != null) {
                    Spacer(modifier = GlanceModifier.width(8.dp))
                    val sendBg = if (shot.mode == "shock") AccentColor else InkColor
                    val sendLabel = if (display.busySend) {
                        context.getString(R.string.button_sending)
                    } else {
                        WidgetFormatting.shotLabel(context, shot)
                    }
                    Box(
                        modifier = GlanceModifier
                            .defaultWeight()
                            .height(42.dp)
                            .background(sendBg)
                            .cornerRadius(21.dp)
                            .clickable(tapAction(WidgetTap.SEND)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = sendLabel,
                            style = TextStyle(
                                color = PaperColor,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                            ),
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

/** Says that a tap is on its way. A slow or failed redraw must neither hold the request back nor cancel it. */
private suspend fun showBusy(context: Context, glanceId: GlanceId, key: Preferences.Key<Boolean>) {
    runCatching {
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply { this[key] = true }
        }
        DeviceWidget().update(context, glanceId)
    }.onFailure { Log.w("ConCurrent", "Widget redraw failed", it) }
}

suspend fun executeStop(
    context: Context,
    glanceId: GlanceId,
    entry: WidgetKeyEntry,
    api: DeviceApiClient,
    nowMillis: Long = System.currentTimeMillis(),
): ApiResult<DeviceStateSnapshot> = coroutineScope {
    val busy = launch { showBusy(context, glanceId, WidgetStateKeys.BUSY_STOP) }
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
    updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
        prefs.toMutablePreferences().apply {
            this[WidgetStateKeys.BUSY_STOP] = false
            this[WidgetStateKeys.CONFIGURED] = true
            this[WidgetStateKeys.DEVICE_NAME] = entry.deviceName
            this[WidgetStateKeys.STATUS_LINE] = statusLine
            this[WidgetStateKeys.UPDATED_AT] = nowMillis
            this[WidgetStateKeys.FEEDBACK_KIND] = feedbackKind.name
            this[WidgetStateKeys.FEEDBACK_TEXT] = feedbackText
        }
    }
    DeviceWidget().update(context, glanceId)
    result
}

suspend fun executeSend(
    context: Context,
    glanceId: GlanceId,
    entry: WidgetKeyEntry,
    shot: WidgetShot,
    api: DeviceApiClient,
    nowMillis: Long = System.currentTimeMillis(),
): ApiResult<DeviceStateSnapshot> = coroutineScope {
    val busy = launch { showBusy(context, glanceId, WidgetStateKeys.BUSY_SEND) }
    val result = api.sendShot(entry, shot)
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
    updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
        prefs.toMutablePreferences().apply {
            this[WidgetStateKeys.BUSY_SEND] = false
            this[WidgetStateKeys.CONFIGURED] = true
            this[WidgetStateKeys.DEVICE_NAME] = entry.deviceName
            this[WidgetStateKeys.STATUS_LINE] = statusLine
            this[WidgetStateKeys.UPDATED_AT] = nowMillis
            this[WidgetStateKeys.FEEDBACK_KIND] = feedbackKind.name
            this[WidgetStateKeys.FEEDBACK_TEXT] = feedbackText
        }
    }
    DeviceWidget().update(context, glanceId)
    result
}

class WidgetRefreshWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val manager = GlanceAppWidgetManager(applicationContext)
        val store = WidgetKeyStore.create(applicationContext)
        val api = DeviceApiClient.create()
        val ids = manager.getGlanceIds(DeviceWidget::class.java)
        for (glanceId in ids) {
            val appWidgetId = runCatching { manager.getAppWidgetId(glanceId) }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)
            if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) continue
            val entry = store.getForWidget(appWidgetId) ?: continue
            DeviceWidget.refreshWidget(applicationContext, glanceId, entry, api)
        }
        return Result.success()
    }

    companion object {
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
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        WidgetRefreshWorker.cancel(context)
    }
}
