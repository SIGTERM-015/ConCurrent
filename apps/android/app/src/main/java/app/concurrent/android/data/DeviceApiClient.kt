package app.concurrent.android.data

import android.net.Uri
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.net.InetAddress
import java.net.Socket
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory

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

/** Whether the last stop reached the device, in the answer to it. Somebody may have sent something since. */
val ApiResult<DeviceStateSnapshot>.isConfirmed get() = this is ApiResult.Ok && !value.stopUnconfirmed

/** Whether nothing is on, in a state that was read later. A stop that nobody confirmed does not matter any more then. */
val ApiResult<DeviceStateSnapshot>.isStill get() = isConfirmed && (this as ApiResult.Ok).value.mode == null

/** A request about one device with the key that this phone has for it. */
fun deviceRequest(server: String, device: String, secret: String, path: String = ""): Request.Builder =
    Request.Builder().url("$server/api/v1/devices/${Uri.encode(device)}$path").header("Authorization", "Bearer $secret")

/** A shot of a widget on this phone that has no answer yet. It is only in memory: when the process dies, its request does too. */
class Flight private constructor(internal val entry: WidgetKeyEntry) {
    /** A stop was tapped after it. That stop says how it ended. */
    var stopped = false
        get() = synchronized(open) { field }
        private set
    private var left = false
    /** Whether something of it may be playing. */
    private val landed = CompletableDeferred<Boolean>()

    /** The last moment before the request goes out. */
    internal fun leave() = synchronized(open) {
        if (stopped) throw IOException("Stopped")
        left = true
    }

    internal fun end(result: ApiResult<*>?): Unit = synchronized(open) {
        open -= this
        landed.complete(left && !(result is ApiResult.Refused && result.statusCode in 400..499))
    }

    internal val isOver get() = landed.isCompleted
    internal suspend fun mayHaveLanded() = landed.await()

    companion object {
        private val open = mutableSetOf<Flight>()

        /** Null while the last shot of this widget is on its way. [DeviceApiClient.sendShot] ends it. */
        fun begin(entry: WidgetKeyEntry): Flight? = synchronized(open) {
            if (open.any { it.entry.secret == entry.secret }) null else Flight(entry).also { open += it }
        }

        /** Those of a device, whatever widget they are from. The ones that did not leave yet never do. */
        internal fun stop(server: String, device: String): List<Flight> = synchronized(open) {
            open.filter { it.entry.serverOrigin == server && it.entry.deviceId == device }.onEach { it.stopped = true }
        }
    }
}

/**
 * HTTP client used by the widget, and by the notification of the cable for its stop.
 *
 * Safety invariant:
 * - [sendStop] retries on transient network / 5xx errors so an emergency stop gets through, and ends the shots of this
 *   phone that were on their way too.
 * - [sendShot] NEVER retries (OkHttp `retryOnConnectionFailure(false)` and no manual loop):
 *   one tap produces at most one HTTP request, and an offline/timed-out tap fails immediately. Once it failed, nothing of it
 *   leaves the phone any more.
 */
class DeviceApiClient(
    private val stopClient: OkHttpClient = defaultClient(retryOnConnectionFailure = true),
    private val singleShotClient: OkHttpClient = defaultClient(retryOnConnectionFailure = false),
    private val stopRetryDelaysMs: List<Long> = listOf(200L, 500L),
) {
    suspend fun fetchState(entry: WidgetKeyEntry) = fetchState(entry.serverOrigin, entry.deviceId, entry.secret)

    suspend fun fetchState(server: String, device: String, secret: String): ApiResult<DeviceStateSnapshot> = withContext(Dispatchers.IO) {
        execute(singleShotClient, deviceRequest(server, device, secret, "/state").build())
    }

    suspend fun sendStop(entry: WidgetKeyEntry) = sendStop(entry.serverOrigin, entry.deviceId, entry.secret)

    suspend fun sendStop(server: String, device: String, secret: String): ApiResult<DeviceStateSnapshot> {
        val shots = Flight.stop(server, device)
        val request = deviceRequest(server, device, secret, "/stop").post("".toRequestBody(JSON_MEDIA_TYPE)).build()
        while (true) {
            // One that is still on its way may get there after this stop, and then it takes another.
            val late = shots.filterNot { it.isOver }
            val result = retried(request)
            if (late.map { it.mayHaveLanded() }.none { it }) return result
        }
    }

    private suspend fun retried(request: Request): ApiResult<DeviceStateSnapshot> = withContext(Dispatchers.IO) {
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

    suspend fun sendShot(flight: Flight, shot: WidgetShot): ApiResult<DeviceStateSnapshot> {
        var result: ApiResult<DeviceStateSnapshot>? = null
        try {
            return withContext(Dispatchers.IO) {
                val payload = JSONObject()
                    .put("mode", shot.mode)
                    .put("intensity", shot.intensity)
                    .put("durationMs", shot.durationMs)
                    .toString()
                    .toRequestBody(JSON_MEDIA_TYPE)
                // It runs once there is a connection.
                val client = singleShotClient.newBuilder().addNetworkInterceptor { it.also { flight.leave() }.proceed(it.request()) }.build()
                execute(client, to(flight.entry, "/commands").post(payload).build())
            }.also { result = it }
        } finally {
            flight.end(result)
        }
    }

    /** Takes the key of a widget back, with the key itself. Doing it twice does no harm. */
    suspend fun revoke(entry: WidgetKeyEntry): ApiResult<Unit> = withContext(Dispatchers.IO) {
        call(stopClient, to(entry, "/keys/self").delete().build()) {}
    }

    private fun to(entry: WidgetKeyEntry, path: String) = deviceRequest(entry.serverOrigin, entry.deviceId, entry.secret, path)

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

        /** The longest that one request takes. */
        const val CALL_MS = 15_000L
        /** The longest that [sendStop] takes: three tries, and three more after a shot that was on its way. */
        const val STOP_MS = 6 * CALL_MS + 2_000L

        fun defaultClient(retryOnConnectionFailure: Boolean): OkHttpClient =
            OkHttpClient.Builder()
                .callTimeout(CALL_MS, TimeUnit.MILLISECONDS)
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
                .writeTimeout(5, TimeUnit.SECONDS)
                .retryOnConnectionFailure(retryOnConnectionFailure)
                // With HTTP/2 giving up a request leaves the connection open, and what is in it still goes out.
                .apply { if (!retryOnConnectionFailure) socketFactory(AbruptSockets).protocols(listOf(Protocol.HTTP_1_1)) }
                .build()
    }

    /** Closing one throws away what the phone has not delivered yet, instead of trying on for minutes. */
    private object AbruptSockets : SocketFactory() {
        override fun createSocket() = Socket().apply { setSoLinger(true, 0) }
        // OkHttp only uses the one above.
        override fun createSocket(host: String?, port: Int) = throw UnsupportedOperationException()
        override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int) = throw UnsupportedOperationException()
        override fun createSocket(host: InetAddress?, port: Int) = throw UnsupportedOperationException()
        override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int) = throw UnsupportedOperationException()
    }
}
