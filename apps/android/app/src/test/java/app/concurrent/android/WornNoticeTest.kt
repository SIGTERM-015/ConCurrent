package app.concurrent.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkInfo
import androidx.work.WorkManager
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.worn.WornDelegationService
import app.concurrent.android.worn.WornKey
import app.concurrent.android.worn.WornKeyStore
import app.concurrent.android.worn.WornNotice
import app.concurrent.android.worn.WornTap
import app.concurrent.android.worn.WornWorker
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class WornNoticeTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val server = MockWebServer()
    private lateinit var store: WornKeyStore
    private lateinit var key: WornKey

    @Before
    fun setUp() {
        prepareStores(context)
        server.start()
        store = WornKeyStore(context)
        key = WornKey("dev-1", "ck_" + "a".repeat(43), server.url("/").toString().trimEnd('/'))
        store.save(key)
    }

    @After
    fun tearDown() {
        store.all().forEach { store.remove(it) }
        context.getSharedPreferences("concurrent_app", Context.MODE_PRIVATE).edit().clear().commit()
        WidgetKeyStore.setTestCipherOverride(null)
        server.shutdown()
    }

    private fun use(who: String, name: String?, mode: String, intensity: Int, app: String? = null, at: Instant = Instant.now()) =
        JSONObject().put("id", 1).put("at", at.toString()).put("who", who).put("name", name ?: JSONObject.NULL).put("app", app ?: JSONObject.NULL)
            .put("mode", mode).put("intensity", intensity).put("durationMs", JSONObject.NULL)

    private fun answer(worn: Boolean = true, paused: Boolean = false, until: Long? = null, lastUse: JSONObject? = null) {
        val json = JSONObject().put("name", "Collar").put("worn", worn).put("paused", paused)
            .put("pausedUntil", until?.let { Instant.ofEpochMilli(it).toString() } ?: JSONObject.NULL)
            .put("lastUse", lastUse ?: JSONObject.NULL)
        server.enqueue(MockResponse().setBody(json.toString()))
    }

    private fun refresh() = runBlocking { WornNotice.refresh(context, key) }
    private fun shown(): Notification? = shadowOf(context.getSystemService(NotificationManager::class.java)).getNotification("dev-1", WornNotice.ID)
    private fun title() = shown()?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
    private fun text() = shown()?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()
    private fun buttons() = shown()?.actions.orEmpty().map { it.title.toString() }

    /** Sends what the button holds, as the system would. */
    private fun press(tap: WornTap, intent: Intent = shadowOf(shown()!!.actions.first { shadowOf(it.actionIntent).savedIntent.action == tap.name }.actionIntent).savedIntent) =
        runBlocking { WornNotice.tap(context, key, tap, intent) }

    @Test
    fun showsWhatTheServerSaysAndGoesWhenItIsTakenOff() {
        answer()
        assertTrue(refresh())
        assertEquals("Wearing", title())
        assertNull(text())
        assertEquals(listOf("Pause 10 min", "Take it off"), buttons())
        assertTrue(shown()!!.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals("Bearer ${key.secret}", server.takeRequest().getHeader("Authorization"))

        answer(paused = true)
        refresh()
        assertEquals("Paused", title())
        assertEquals(listOf("Resume", "Take it off"), buttons())

        answer(paused = true, until = System.currentTimeMillis() + 600_000)
        refresh()
        assertTrue(title()!!.startsWith("Paused until "))
        assertEquals(listOf("+10 min", "Resume", "Take it off"), buttons())

        answer(worn = false)
        refresh()
        assertNull(shown())
        assertEquals(key, store.get("dev-1"))
    }

    @Test
    fun saysWhoSentTheLastThingAndHowStrong() {
        fun textOf(use: JSONObject): String? {
            answer(lastUse = use)
            refresh()
            return text()
        }
        val vera = textOf(use("member", "Vera", "shock", 30))!!
        assertTrue(vera, vera.startsWith("Vera · Shock 30% · "))
        assertEquals("Wearing", title())
        assertTrue(textOf(use("owner", "Ada", "vibrate", 20))!!.startsWith("You · Vibration 20% · "))
        assertTrue(textOf(use("guest", null, "sound", 5))!!.startsWith("Public link · Sound 5% · "))
        assertTrue(textOf(use("key", null, "sound", 5))!!.startsWith("API key · Sound 5% · "))
        assertTrue(textOf(use("member", null, "sound", 5))!!.startsWith("No name · Sound 5% · "))
        assertTrue(textOf(use("member", "Vera", "shock", 30, app = "Games"))!!.startsWith("Vera with Games · Shock 30% · "))
        val old = Instant.parse("2026-01-31T12:00:00Z")
        assertEquals("Vera · Shock 30% · 1/31/26", textOf(use("member", "Vera", "shock", 30, at = old)))

        // Also during a pause, and in the language of the app.
        AppLanguage.choose(context, "es")
        answer(paused = true, lastUse = use("owner", null, "shock", 30))
        refresh()
        assertEquals("En pausa", title())
        assertTrue(text()!!.startsWith("Tú · Electro 30 % · "))
    }

    @Test
    fun swipedAwayItDoesNotComeBackWithEveryUse() {
        answer()
        refresh()
        val swipe = shadowOf(shown()!!.deleteIntent).savedIntent
        context.getSystemService(NotificationManager::class.java).cancel("dev-1", WornNotice.ID)
        press(WornTap.DISMISS, swipe)
        answer(lastUse = use("member", "Vera", "shock", 30))
        refresh()
        assertNull(shown())
    }

    @Test
    fun theButtonsPauseAddTenMinutesResumeAndTakeOff() {
        answer()
        refresh()
        server.takeRequest()
        val first = System.currentTimeMillis() + 600_000
        answer(paused = true, until = first)
        press(WornTap.PAUSE)
        val pause = server.takeRequest()
        assertEquals("PATCH /api/v1/devices/dev-1 HTTP/1.1", pause.requestLine)
        assertEquals(first.toDouble(), Instant.parse(JSONObject(pause.body.readUtf8()).getString("pausedUntil")).toEpochMilli().toDouble(), 5_000.0)

        answer(paused = true, until = first + 600_000)
        press(WornTap.PAUSE)
        assertEquals(first + 600_000, Instant.parse(JSONObject(server.takeRequest().body.readUtf8()).getString("pausedUntil")).toEpochMilli())

        answer()
        press(WornTap.RESUME)
        assertEquals("""{"paused":false}""", server.takeRequest().body.readUtf8())
        assertEquals("Wearing", title())

        answer(worn = false)
        press(WornTap.TAKE_OFF)
        assertEquals("""{"worn":false}""", server.takeRequest().body.readUtf8())
        assertNull(shown())
    }

    @Test
    fun eachPausedDeviceIsReadAgainAtTheEndOfItsOwnPause() {
        val other = WornKey("dev-2", "ck_" + "b".repeat(43), key.server).also(store::save)
        val works = WorkManager.getInstance(context)
        works.cancelAllWork().result.get()
        val now = System.currentTimeMillis()
        fun pause(which: WornKey, minutes: Int) {
            answer(paused = true, until = now + minutes * 60_000)
            runBlocking { WornNotice.refresh(context, which) }
        }
        fun ends() = works.getWorkInfosByTag(WornWorker::class.java.name).get().filter { it.state == WorkInfo.State.ENQUEUED }.map { it.initialDelayMillis / 60_000 }.sorted()
        pause(key, 10)
        pause(other, 30)
        assertEquals(listOf(10L, 30L), ends())
        // A longer pause takes the place of the one before, only for its device.
        pause(key, 20)
        assertEquals(listOf(20L, 30L), ends())
    }

    @Test
    fun aTapThatDoesNotArriveIsTriedTwiceAndSaysSo() {
        answer()
        refresh()
        server.takeRequest()
        repeat(2) { server.enqueue(MockResponse().setResponseCode(503)) }
        press(WornTap.TAKE_OFF)
        assertEquals("Wearing", title())
        assertEquals("That did not get through. Tap again.", text())
        assertEquals(3, server.requestCount)
        assertEquals(listOf("Pause 10 min", "Take it off"), buttons())
    }

    @Test
    fun swipedAwayItComesBackOnlyWithTheNextChange() {
        answer()
        refresh()
        val swipe = shadowOf(shown()!!.deleteIntent).savedIntent
        context.getSystemService(NotificationManager::class.java).cancel("dev-1", WornNotice.ID)
        press(WornTap.DISMISS, swipe)
        answer()
        refresh()
        assertNull(shown())
        answer(paused = true, until = System.currentTimeMillis() + 600_000)
        refresh()
        assertTrue(title()!!.startsWith("Paused until "))
    }

    @Test
    fun aRevokedKeyTakesTheNotificationAway() {
        answer()
        refresh()
        server.enqueue(MockResponse().setResponseCode(500))
        server.enqueue(MockResponse().setResponseCode(500))
        assertFalse(refresh())
        assertEquals("Wearing", title())
        server.enqueue(MockResponse().setResponseCode(401))
        refresh()
        assertNull(shown())
        assertNull(store.get("dev-1"))
    }

    @Test
    fun isInTheLanguageChosenInTheAppAndNotInTheOneOfThePhone() {
        assertEquals("en", AppLanguage.of(context))
        AppLanguage.choose(context, "es")
        AppLanguage.choose(context, "fr")
        AppLanguage.choose(context, null)
        assertEquals("es", AppLanguage.of(context))
        answer()
        refresh()
        assertEquals("Puesto", title())
        assertEquals(listOf("Pausar 10 min", "Quitármelo"), buttons())
        answer(paused = true)
        refresh()
        assertEquals("En pausa", title())
        AppLanguage.choose(context, "en")
        answer()
        refresh()
        assertEquals("Wearing", title())
    }

    @Test
    fun readsTheKeysThatAnInstalledAppHas() {
        File(context.noBackupFilesDir, "worn_keys.enc").writeText("""{"dev-7":{"secret":"ck_7","server":"https://concurrent.sigterm.vodka"}}""")
        assertEquals(listOf(WornKey("dev-7", "ck_7", "https://concurrent.sigterm.vodka")), WornKeyStore(context).all())
    }

    @Test
    fun aKeystoreThatFailsForAMomentCostsNoKeys() {
        val fickle = FickleCipher()
        val store = WornKeyStore(context, fickle)
        val (first, second) = listOf("dev-1", "dev-2").map { WornKey(it, "ck_$it") }
        // What the other cipher wrote is lost to this one.
        store.save(first)
        fickle.blinks = 1
        store.save(second)
        assertEquals(listOf(first, second), store.all())
        store.all().forEach(store::remove)
    }

    @Test
    fun readsTheChoicesThatAnInstalledAppHas() {
        context.getSharedPreferences("concurrent_app", Context.MODE_PRIVATE).edit().putString("language", "es").putString("colours", "cvd").commit()
        assertEquals("es" to "cvd", AppLanguage.of(context) to AppColours.of(context))
    }

    @Test
    fun takesTheLanguageFromTheTagOfThePage() {
        assertEquals("es", WornDelegationService.languageIn("p#https://concurrent.sigterm.vodka/#1app-language~es"))
        for (other in listOf("app-language~fr", "app-language~es2", "worn-changed")) assertNull(WornDelegationService.languageIn(other))
    }

    @Test
    fun takesTheColoursFromTheTagOfThePage() {
        assertEquals("achroma", WornDelegationService.coloursIn("p#https://concurrent.sigterm.vodka/#1app-colours~achroma"))
        for (other in listOf("app-colours~red", "app-colours~cvd2", "app-language~es")) assertNull(WornDelegationService.coloursIn(other))
        AppColours.choose(context, "cvd")
        AppColours.choose(context, "red")
        AppColours.choose(context, null)
        assertEquals("cvd", AppColours.of(context))
    }

    @Test
    fun takesAKeyOnlyFromTheTagOfThePage() {
        val secret = "ck_" + "b".repeat(43)
        val tag = "p#https://concurrent.sigterm.vodka/#1worn-key~dev-2~$secret"
        assertEquals(WornKey("dev-2", secret), WornDelegationService.keyIn(tag))
        assertEquals("https://${BuildConfig.CONCURRENT_HOST}", WornDelegationService.keyIn(tag)!!.server)
        for (other in listOf("p#https://concurrent.sigterm.vodka/#1worn-changed", "worn-key~dev-2~nope", "worn-key~../x~$secret")) assertNull(WornDelegationService.keyIn(other))
    }

    @Test
    fun `a message of the site looks like one of the app and still opens the page`() {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("site", "General", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(context, 1, Intent("open"), PendingIntent.FLAG_IMMUTABLE)
        val close = PendingIntent.getBroadcast(context, 2, Intent("close"), PendingIntent.FLAG_IMMUTABLE)
        val from = Notification.Builder(context, "site")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setSubText("concurrent.example")
            .setContentTitle("Ada put it on")
            .setContentText("Collar")
            .setContentIntent(open)
            .setDeleteIntent(close)
            .build()
        assertTrue(WornDelegationService.showMessage(context, "p#told", 7, from))
        val shown = shadowOf(manager).getNotification("p#told", 7)
        assertEquals(R.drawable.ic_fingerprint, shown.smallIcon.resId)
        assertEquals("Ada put it on", shown.extras.getCharSequence(Notification.EXTRA_TITLE))
        assertEquals("Collar", shown.extras.getCharSequence(Notification.EXTRA_TEXT))
        assertNull(shown.extras.getCharSequence(Notification.EXTRA_SUB_TEXT))
        assertEquals(open, shown.contentIntent)
        assertEquals(close, shown.deleteIntent)
        assertEquals("People", manager.getNotificationChannel(shown.channelId).name)
    }
}
