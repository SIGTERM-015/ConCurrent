package app.concurrent.android

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidgetReceiver
import app.concurrent.android.widget.WidgetConfigureActivity
import app.concurrent.android.widget.WidgetRevokeWorker
import app.concurrent.android.widget.WidgetTap
import app.concurrent.android.widget.WidgetTapActivity
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.QueueDispatcher
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

private object PlainCipher : KeyCipher {
    override fun encrypt(plaintext: ByteArray) = plaintext
    override fun decrypt(ciphertext: ByteArray) = ciphertext
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WidgetTapTest {
    private lateinit var context: Context
    private lateinit var store: WidgetKeyStore
    private val server = MockWebServer()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        WidgetKeyStore.setTestCipherOverride(PlainCipher)
        store = WidgetKeyStore.create(context)
        store.clearAll()
        server.start()
        val info = AppWidgetProviderInfo().apply { provider = ComponentName(context, DeviceWidgetReceiver::class.java) }
        shadowOf(AppWidgetManager.getInstance(context)).addBoundWidget(7, info)
    }

    @After
    fun tearDown() {
        store.clearAll()
        WidgetKeyStore.setTestCipherOverride(null)
        server.shutdown()
    }

    private fun configure() {
        val origin = server.url("/").toString().trimEnd('/')
        store.saveForWidget(7, origin, "dev-1", "Collar", "ck_" + "a".repeat(43), WidgetShot("vibrate", 20, 1000, maxIntensity = 30, modes = listOf("vibrate", "shock")))
        server.enqueue(MockResponse().setBody("""{"mode":null,"requestedLevel":0,"acknowledgedLevel":0}"""))
    }

    private fun tap(tap: WidgetTap) =
        Robolectric.buildActivity(WidgetTapActivity::class.java, WidgetTapActivity.intent(context, 7, tap))

    @Test
    fun eachButtonSendsItsOneRequest() {
        for ((tap, line) in listOf(
            WidgetTap.SEND to "POST /api/v1/devices/dev-1/commands HTTP/1.1",
            WidgetTap.STOP to "POST /api/v1/devices/dev-1/stop HTTP/1.1",
            WidgetTap.REFRESH to "GET /api/v1/devices/dev-1/state HTTP/1.1",
        )) {
            configure()
            tap(tap).create()
            assertEquals(line, server.takeRequest(5, TimeUnit.SECONDS)?.requestLine)
        }
        assertNull(server.takeRequest(300, TimeUnit.MILLISECONDS))
    }

    @Test
    fun theLevelAndTheModeChangeWithoutSending() {
        configure()
        fun after(vararg taps: WidgetTap): Pair<String, Int> {
            taps.forEach { tap(it).create() }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(300)
            return store.getForWidget(7)!!.shot!!.let { it.mode to it.intensity }
        }
        assertEquals("vibrate" to 25, after(WidgetTap.MORE))
        assertEquals("vibrate" to 30, after(WidgetTap.MORE, WidgetTap.MORE))
        // No mode inherits the level of another.
        assertEquals("shock" to 20, after(WidgetTap.SHOCK))
        assertEquals("shock" to 15, after(WidgetTap.LESS))
        // Not one of this widget.
        assertEquals("shock" to 15, after(WidgetTap.SOUND))
        assertNull(server.takeRequest(300, TimeUnit.MILLISECONDS))
        server.enqueue(MockResponse().setBody("{}"))
        tap(WidgetTap.SEND).create()
        assertEquals(
            "{\"mode\":\"shock\",\"intensity\":15,\"durationMs\":1000}",
            server.takeRequest(5, TimeUnit.SECONDS)?.body?.readUtf8(),
        )
    }

    @Test
    fun theLevelMovesInFivesInsideItsLimits() {
        val shot = WidgetShot("vibrate", 12, 1000, maxIntensity = 18)
        assertEquals(listOf(15, 10), listOf(5, -5).map { shot.stepped(it).intensity })
        assertEquals(18, shot.copy(intensity = 15).stepped(5).intensity)
        assertEquals(1, shot.copy(intensity = 5).stepped(-5).intensity)
        assertEquals(5, shot.copy(intensity = 1).stepped(5).intensity)
    }

    private fun revoke() = runBlocking { WidgetRevokeWorker.revokeGone(context) }

    @Test
    fun aRemovedWidgetTakesItsKeyBackOnceTheServerAnswers() {
        configure()
        server.takeRequest(100, TimeUnit.MILLISECONDS)
        DeviceWidgetReceiver().onDeleted(context, intArrayOf(7))
        assertNull(store.getForWidget(7))

        server.dispatcher = QueueDispatcher().apply { enqueueResponse(MockResponse().setResponseCode(503)) }
        assertFalse(revoke())
        val asked = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("DELETE /api/v1/devices/dev-1/keys/self HTTP/1.1", asked.requestLine)
        assertEquals("Bearer ck_" + "a".repeat(43), asked.getHeader("Authorization"))

        server.enqueue(MockResponse().setResponseCode(204))
        assertTrue(revoke())
        assertEquals("DELETE", server.takeRequest(5, TimeUnit.SECONDS)?.method)
        assertTrue(revoke())
        assertNull(server.takeRequest(300, TimeUnit.MILLISECONDS))
    }

    @Test
    fun aWidgetSetUpAgainTakesBackOnlyTheKeyItHadBefore() {
        configure()
        val origin = server.url("/").toString().trimEnd('/')
        store.saveForWidget(7, origin, "dev-2", "Otro", "ck_" + "b".repeat(43), null)
        server.dispatcher = QueueDispatcher().apply { enqueueResponse(MockResponse().setResponseCode(401)) }
        assertTrue(revoke())
        val asked = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("DELETE /api/v1/devices/dev-1/keys/self HTTP/1.1", asked.requestLine)
        assertEquals("Bearer ck_" + "a".repeat(43), asked.getHeader("Authorization"))
        assertEquals("dev-2", store.getForWidget(7)?.deviceId)
        assertNull(server.takeRequest(300, TimeUnit.MILLISECONDS))
    }

    @Test
    fun aRecreatedActivityIsNotAnotherTap() {
        configure()
        val activity = tap(WidgetTap.SEND).create(Bundle()).get()
        assertTrue(activity.isFinishing)
        assertNull(server.takeRequest(300, TimeUnit.MILLISECONDS))
    }

    @Test
    fun aWidgetWithoutItsKeyAsksToBeConfigured() {
        val activity = tap(WidgetTap.SEND).create().get()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(activity.isFinishing)
        assertEquals(WidgetConfigureActivity::class.java.name, shadowOf(activity).nextStartedActivity.component?.className)
    }
}
