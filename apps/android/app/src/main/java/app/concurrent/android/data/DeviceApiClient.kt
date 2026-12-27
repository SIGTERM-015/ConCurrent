package app.concurrent.android.data

import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class DeviceStateSnapshot(
    val mode: String?,
    val requestedLevel: Int,
    val acknowledgedLevel: Int,
    val stopUnconfirmed: Boolean,
    val simulated: Boolean,
    /** Someone else is using it. */
    val busy: Boolean = false,
)

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Refused(val statusCode: Int, val errorCode: String) : ApiResult<Nothing>
    data object NetworkError : ApiResult<Nothing>
}

/**
 * HTTP client used by the widget.
 *
 * Safety invariant:
 * - [sendStop] retries on transient network / 5xx errors so an emergency stop gets through.
 * - [sendShot] NEVER retries (OkHttp `retryOnConnectionFailure(false)` and no manual loop):
 *   one tap produces at most one HTTP request, and an offline/timed-out tap fails immediately.
 */
class DeviceApiClient(
    private val stopClient: OkHttpClient = defaultClient(retryOnConnectionFailure = true),
    private val singleShotClient: OkHttpClient = defaultClient(retryOnConnectionFailure = false),
    private val stopRetryDelaysMs: List<Long> = listOf(200L, 500L),
) {
    suspend fun fetchState(entry: WidgetKeyEntry): ApiResult<DeviceStateSnapshot> = withContext(Dispatchers.IO) {
        val url = deviceUrl(entry.serverOrigin, entry.deviceId, "state")
        val request = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer ${entry.secret}")
            .header("Accept", "application/json")
            .get()
            .build()
        execute(singleShotClient, request)
    }

    suspend fun sendStop(entry: WidgetKeyEntry): ApiResult<DeviceStateSnapshot> = withContext(Dispatchers.IO) {
        val url = deviceUrl(entry.serverOrigin, entry.deviceId, "stop")
        val emptyBody = "".toRequestBody(JSON_MEDIA_TYPE)
        val request = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer ${entry.secret}")
            .header("Accept", "application/json")
            .post(emptyBody)
            .build()

        var lastResult = execute(stopClient, request)
        for (backoffMs in stopRetryDelaysMs) {
            if (lastResult is ApiResult.Ok) return@withContext lastResult
            if (lastResult is ApiResult.Refused && lastResult.statusCode in 400..499) {
                return@withContext lastResult
            }
            delay(backoffMs)
            lastResult = execute(stopClient, request)
        }
        lastResult
    }

    suspend fun sendShot(entry: WidgetKeyEntry, shot: WidgetShot): ApiResult<DeviceStateSnapshot> =
        withContext(Dispatchers.IO) {
            val url = deviceUrl(entry.serverOrigin, entry.deviceId, "commands")
            val payload = JSONObject()
                .put("mode", shot.mode)
                .put("intensity", shot.intensity)
                .put("durationMs", shot.durationMs)
                .toString()
                .toRequestBody(JSON_MEDIA_TYPE)
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer ${entry.secret}")
                .header("Accept", "application/json")
                .post(payload)
                .build()
            execute(singleShotClient, request)
        }

    /** Takes the key of a widget back, with the key itself. Doing it twice does no harm. */
    suspend fun revoke(entry: WidgetKeyEntry): ApiResult<Unit> = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(deviceUrl(entry.serverOrigin, entry.deviceId, "keys/self"))
            .header("Authorization", "Bearer ${entry.secret}")
            .delete()
            .build()
        call(stopClient, request) {}
    }

    private fun execute(client: OkHttpClient, request: Request): ApiResult<DeviceStateSnapshot> = call(client, request) { raw ->
        val json = JSONObject(raw)
        DeviceStateSnapshot(
            mode = if (json.isNull("mode")) null else json.optString("mode", "").ifEmpty { null },
            requestedLevel = json.optInt("requestedLevel", 0),
            acknowledgedLevel = json.optInt("acknowledgedLevel", 0),
            stopUnconfirmed = json.optBoolean("stopUnconfirmed", false),
            simulated = json.optBoolean("simulated", false),
            busy = json.optBoolean("busy", false),
        )
    }

    private fun <T> call(client: OkHttpClient, request: Request, read: (String) -> T): ApiResult<T> {
        return try {
            client.newCall(request).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                if (response.isSuccessful) {
                    ApiResult.Ok(read(raw))
                } else {
                    val errorCode = parseErrorCode(raw, response.code)
                    ApiResult.Refused(response.code, errorCode)
                }
            }
        } catch (_: IOException) {
            ApiResult.NetworkError
        } catch (_: Exception) {
            ApiResult.NetworkError
        }
    }

    private fun parseErrorCode(raw: String, statusCode: Int): String {
        return try {
            JSONObject(raw).optString("error", "").ifEmpty { "http_$statusCode" }
        } catch (_: Exception) {
            "http_$statusCode"
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        fun deviceUrl(serverOrigin: String, deviceId: String, suffix: String): String {
            val encodedId = Uri.encode(deviceId)
            return "${serverOrigin.trimEnd('/')}/api/v1/devices/$encodedId/$suffix"
        }

        fun defaultClient(retryOnConnectionFailure: Boolean): OkHttpClient =
            OkHttpClient.Builder()
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
                .writeTimeout(5, TimeUnit.SECONDS)
                .retryOnConnectionFailure(retryOnConnectionFailure)
                .build()

        @Volatile
        private var testClientOverride: DeviceApiClient? = null

        fun setTestClientOverride(client: DeviceApiClient?) {
            testClientOverride = client
        }

        fun create(): DeviceApiClient = testClientOverride ?: DeviceApiClient()
    }
}
