package app.concurrent.android.worn

import android.net.Uri
import app.concurrent.android.data.ApiResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.time.OffsetDateTime
import java.util.concurrent.TimeUnit

data class WornState(val name: String, val worn: Boolean, val paused: Boolean, val pausedUntil: Long?, val lastUse: LastUse? = null)

/** The last thing that reached the device. `who` is `owner`, `member`, `guest` or `key`, and `app` the integration it came through. */
data class LastUse(val who: String, val name: String?, val app: String?, val mode: String, val intensity: Int, val at: Long)

object WornApi {
    /** Twice this fits in the ten seconds that a tap on a notification may take. */
    private val client = OkHttpClient.Builder().callTimeout(4, TimeUnit.SECONDS).build()

    suspend fun read(key: WornKey): ApiResult<WornState> = send(key, null)

    /** Each says how things should be, so sending one twice does no harm. */
    suspend fun pause(key: WornKey, until: Long) = send(key, JSONObject().put("pausedUntil", Instant.ofEpochMilli(until).toString()))

    suspend fun resume(key: WornKey) = send(key, JSONObject().put("paused", false))

    suspend fun takeOff(key: WornKey) = send(key, JSONObject().put("worn", false))

    private suspend fun send(key: WornKey, change: JSONObject?): ApiResult<WornState> = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url("${key.server}/api/v1/devices/${Uri.encode(key.deviceId)}")
            .header("Authorization", "Bearer ${key.secret}")
            .apply { if (change != null) patch(change.toString().toRequestBody("application/json".toMediaType())) }
            .build()
        val first = once(request)
        if (first is ApiResult.Ok || first is ApiResult.Refused && first.statusCode < 500) first else once(request)
    }

    private fun once(request: Request): ApiResult<WornState> = try {
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return ApiResult.Refused(response.code, "http_${response.code}")
            val json = JSONObject(response.body!!.string())
            val until = json.textOrNull("pausedUntil")?.let(::millis)
            ApiResult.Ok(WornState(json.getString("name"), json.getBoolean("worn"), json.getBoolean("paused"), until, json.optJSONObject("lastUse")?.let(::lastUse)))
        }
    } catch (_: IOException) {
        ApiResult.NetworkError
    } catch (_: org.json.JSONException) {
        // Not our server, for example the page of a Wi-Fi that wants a sign-in.
        ApiResult.NetworkError
    }

    private fun lastUse(json: JSONObject) =
        LastUse(json.getString("who"), json.textOrNull("name"), json.textOrNull("app"), json.getString("mode"), json.getInt("intensity"), millis(json.getString("at")))

    private fun millis(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()
    private fun JSONObject.textOrNull(key: String): String? = if (isNull(key)) null else getString(key)
}
