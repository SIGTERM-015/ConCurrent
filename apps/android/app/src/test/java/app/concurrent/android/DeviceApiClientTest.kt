package app.concurrent.android

import app.concurrent.android.data.ApiResult
import app.concurrent.android.data.DeviceApiClient
import app.concurrent.android.data.WidgetKeyEntry
import app.concurrent.android.data.WidgetShot
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DeviceApiClientTest {
    private lateinit var server: MockWebServer
    private lateinit var entry: WidgetKeyEntry
    private val secret = "ck_" + "z".repeat(43)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        entry = WidgetKeyEntry(
            appWidgetId = 1,
            serverOrigin = server.url("/").toString().trimEnd('/'),
            deviceId = "dev-99",
            deviceName = "Collar",
            secret = secret,
            shot = WidgetShot(mode = "shock", intensity = 30, durationMs = 1000),
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun stopRetriesTransientErrorsAndSucceeds() = runTest {
        server.enqueue(MockResponse().setResponseCode(502).setBody("""{"error":"stop_failed"}"""))
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"type":"state","simulated":false,"mode":null,"requestedLevel":0,"acknowledgedLevel":0,"lastAckAt":1000,"stopUnconfirmed":false}""",
            ),
        )
        val client = DeviceApiClient(stopRetryDelaysMs = listOf(10L, 10L))
        val result = client.sendStop(entry)
        assertTrue(result is ApiResult.Ok)
        assertEquals(2, server.requestCount)
        val first = server.takeRequest()
        assertEquals("POST", first.method)
        assertEquals("/api/v1/devices/dev-99/stop", first.path)
        assertEquals("Bearer $secret", first.getHeader("Authorization"))
    }

    @Test
    fun sendShotMakesExactlyOneRequestOnSuccessAndRefusal() = runTest {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"type":"state","simulated":true,"mode":"shock","requestedLevel":30,"acknowledgedLevel":30,"lastAckAt":1000,"stopUnconfirmed":false}""",
            ),
        )
        val client = DeviceApiClient()
        val shot = entry.shot!!
        val ok = client.sendShot(entry, shot)
        assertTrue(ok is ApiResult.Ok)
        assertEquals(1, server.requestCount)
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/devices/dev-99/commands", req.path)
        assertEquals("Bearer $secret", req.getHeader("Authorization"))
        val payload = JSONObject(req.body.readUtf8())
        assertEquals("shock", payload.getString("mode"))
        assertEquals(30, payload.getInt("intensity"))
        assertEquals(1000, payload.getInt("durationMs"))

        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"error":"cooldown"}"""))
        val refused = client.sendShot(entry, shot)
        assertEquals(ApiResult.Refused(403, "cooldown"), refused)
        assertEquals(2, server.requestCount)
    }

    @Test
    fun sendShotNeverRetriesWhenServerTimesOut() = runTest {
        // Respond only after a delay longer than the client read timeout.
        server.enqueue(
            MockResponse()
                .setSocketPolicy(SocketPolicy.NO_RESPONSE),
        )
        val fastSingleShot = OkHttpClient.Builder()
            .connectTimeout(500, TimeUnit.MILLISECONDS)
            .readTimeout(250, TimeUnit.MILLISECONDS)
            .writeTimeout(500, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
            .build()
        val client = DeviceApiClient(singleShotClient = fastSingleShot)
        val result = client.sendShot(entry, entry.shot!!)
        assertEquals(ApiResult.NetworkError, result)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun fetchStateReadsRunningAndIdleStates() = runTest {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"type":"state","simulated":true,"mode":"vibrate","requestedLevel":20,"acknowledgedLevel":20,"lastAckAt":1000,"stopUnconfirmed":false}""",
            ),
        )
        val client = DeviceApiClient()
        val result = client.fetchState(entry)
        assertTrue(result is ApiResult.Ok)
        val snap = (result as ApiResult.Ok).value
        assertEquals("vibrate", snap.mode)
        assertEquals(20, snap.acknowledgedLevel)
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/v1/devices/dev-99/state", req.path)
    }
}
