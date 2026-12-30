package app.concurrent.android

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.os.Looper
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.preferencesOf
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.getAppWidgetState
import androidx.glance.session.GlanceSessionManager
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidget
import app.concurrent.android.widget.DeviceWidgetReceiver
import app.concurrent.android.widget.WidgetConfigureActivity
import app.concurrent.android.widget.WidgetRevokeWorker
import app.concurrent.android.widget.WidgetStateKeys
import app.concurrent.android.widget.WidgetTap
import app.concurrent.android.widget.WidgetTapActivity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.QueueDispatcher
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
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
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class WidgetTapTest {
    private lateinit var context: Context
    private lateinit var store: WidgetKeyStore
    private val server = MockWebServer()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        prepareStores(context)
        store = WidgetKeyStore.create(context)
        store.clearAll()
        server.start()
        val info = AppWidgetProviderInfo().apply { provider = ComponentName(context, DeviceWidgetReceiver::class.java) }
        shadowOf(AppWidgetManager.getInstance(context)).addBoundWidget(7, info)
    }

    @After
    fun tearDown() {
        arrives.countDown()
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

    // A slow network

    private val stopped = MockResponse().setBody("""{"mode":null,"requestedLevel":0,"acknowledgedLevel":0,"stopUnconfirmed":false}""")
    private val playing = MockResponse().setBody("""{"mode":"vibrate","requestedLevel":20,"acknowledgedLevel":20}""")
    /** The network lets the answer to a shot through once this is open. */
    private val arrives = CountDownLatch(1)
    private fun later(answer: MockResponse) = answer.also { arrives.await() }

    /** A widget whose server answers each address as given. The requests are in [asked], without their common beginning. */
    private fun slow(answers: Map<String, () -> MockResponse>, durationMs: Int = 1000) {
        val origin = server.url("/").toString().trimEnd('/')
        store.saveForWidget(7, origin, "dev-1", "Collar", "ck_" + "a".repeat(43), WidgetShot("vibrate", 20, durationMs, maxIntensity = 30))
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val what = request.path!!.substringAfterLast('/')
                asked += what
                return answers.getValue(what)()
            }
        }
    }
    private val asked = CopyOnWriteArrayList<String>()
    private fun shown() = runBlocking {
        val id = GlanceAppWidgetManager(context).getGlanceIdBy(7)
        DeviceWidget.readDisplayState(context, 7, getAppWidgetState(context, PreferencesGlanceStateDefinition, id), store.getForWidget(7))
    }
    private fun until(what: String, true_: () -> Boolean) {
        repeat(500) {
            shadowOf(Looper.getMainLooper()).idle()
            if (true_()) return
            Thread.sleep(10)
        }
        throw AssertionError("$what: not in 5 s. Asked $asked, shown ${shown()}")
    }

    @Test
    fun aSecondTapWhileTheFirstIsOnItsWayIsNotAnotherShot() {
        slow(mapOf("commands" to { later(playing) }))
        tap(WidgetTap.SEND).create()
        until("the button stops") { asked.size == 1 && shown().running }
        assertEquals("Sending…", shown().statusLine)
        // From a home screen that did not draw the button again yet.
        val again = tap(WidgetTap.SEND).create().get()
        until("it leaves") { again.isFinishing }
        arrives.countDown()
        until("it can send again") { !shown().running }
        assertEquals("Sent", shown().feedbackText)
        assertEquals(listOf("commands"), asked)
        tap(WidgetTap.SEND).create()
        until("the next one") { asked.size == 2 }
        until("its answer") { !shown().running }
    }

    @Test
    fun aStopAlsoEndsAShotThatArrivesAfterIt() {
        slow(mapOf("commands" to { later(playing) }, "stop" to { stopped }), durationMs = 10_000)
        tap(WidgetTap.SEND).create()
        until("on its way") { asked == listOf("commands") && shown().running }
        tap(WidgetTap.STOP).create()
        until("the stop goes at once") { asked == listOf("commands", "stop") }
        assertTrue(shown().run { running || stopping })
        arrives.countDown()
        until("and again once the shot was there") { asked == listOf("commands", "stop", "stop") }
        until("stopped") { shown().feedbackText == "Stopped" }
        Thread.sleep(300)
        assertFalse(shown().running)
        assertFalse(shown().stopping)
        assertEquals("Stopped", shown().feedbackText)
        assertEquals(3, asked.size)
    }

    @Test
    fun aShotThatTheServerRefusedNeedsNoOtherStop() {
        slow(mapOf("commands" to { later(MockResponse().setResponseCode(403).setBody("""{"error":"cooldown"}""")) }, "stop" to { stopped }))
        tap(WidgetTap.SEND).create()
        until("on its way") { asked.size == 1 && shown().running }
        tap(WidgetTap.STOP).create()
        until("the stop goes at once") { asked == listOf("commands", "stop") }
        arrives.countDown()
        until("stopped") { shown().feedbackText == "Stopped" }
        assertEquals(listOf("commands", "stop"), asked)
    }

    @Test
    fun theButtonSendsAgainWhenNoAnswerCame() {
        slow(mapOf("commands" to { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }), durationMs = 10_000)
        tap(WidgetTap.SEND).create()
        until("over") { asked.size == 1 && shown().feedbackText == "Offline" }
        assertFalse(shown().running)
        assertEquals(1, asked.size)
    }

    /** The home screen is drawn by one worker for all widgets, which may be slow or never come. */
    @Test
    fun whatHappenedIsKeptAlsoWhenTheWidgetCannotBeDrawn() = runBlocking {
        val drawing = CompletableDeferred<Unit>()
        val stuck = launch(Dispatchers.Default) { GlanceSessionManager.runWithLock { drawing.complete(Unit); awaitCancellation() } }
        drawing.await()
        try {
            slow(mapOf("commands" to { playing }, "stop" to { stopped }), durationMs = 10_000)
            tap(WidgetTap.SEND).create()
            until("sent") { shown().feedbackText == "Sent" }
            tap(WidgetTap.STOP).create()
            until("stopped") { shown().feedbackText == "Stopped" }
            assertFalse(shown().running)
            assertFalse(shown().stopping)
        } finally {
            stuck.cancelAndJoin()
        }
    }

    /** What a process that died half way leaves behind counts only for as long as a request can take. */
    @Test
    fun aButtonWhoseProcessDiedGoesBackToSending() {
        slow(emptyMap())
        fun left(at: Long, key: Preferences.Key<Long>) =
            DeviceWidget.readDisplayState(context, 7, preferencesOf(key to System.currentTimeMillis() + at), store.getForWidget(7))
        assertTrue(left(10_000, WidgetStateKeys.SENDING_UNTIL).running)
        assertFalse(left(-1, WidgetStateKeys.SENDING_UNTIL).running)
        assertTrue(left(10_000, WidgetStateKeys.STOPPING_UNTIL).stopping)
        assertFalse(left(-1, WidgetStateKeys.STOPPING_UNTIL).stopping)
        // The clock of the phone was set back.
        assertFalse(left(3_600_000, WidgetStateKeys.SENDING_UNTIL).running)
    }

    @Test
    fun theLevelCanBeChangedWhileAShotIsOnItsWay() {
        slow(mapOf("commands" to { later(playing) }))
        tap(WidgetTap.SEND).create()
        until("on its way") { asked.size == 1 && shown().running }
        repeat(2) { tap(WidgetTap.MORE).create() }
        until("the level") { store.getForWidget(7)!!.shot!!.intensity == 30 }
        assertTrue(shown().running)
        arrives.countDown()
        until("the answer") { !shown().running }
        assertEquals(30, shown().shot!!.intensity)
        assertEquals(listOf("commands"), asked)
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
