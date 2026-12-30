package app.concurrent.android

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.WidgetConfigureActivity
import app.concurrent.android.widget.WidgetFormatting
import app.concurrent.android.widget.WidgetReturnActivity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "es")
class WidgetConfigAndRoutingTest {
    private lateinit var context: Context
    private lateinit var store: WidgetKeyStore
    private val validSecret = "ck_" + "a".repeat(43)

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        WidgetKeyStore.setTestCipherOverride(XorCipher)
        store = WidgetKeyStore.create(context)
        store.clearAll()
    }

    @After
    fun tearDown() {
        store.clearAll()
        WidgetKeyStore.setTestCipherOverride(null)
    }

    @Test
    fun launcherResolvesRootAndGuestLinksForBuiltInHostOnly() {
        val root = LauncherActivity.resolveLaunchUri(Intent(Intent.ACTION_MAIN), "concurrent.sigterm.vodka", 0, "es", "cvd", cable = false) { "a-word" }
        assertEquals("https://concurrent.sigterm.vodka/?android=0&version=${BuildConfig.VERSION_NAME}&revision=0&language=es&colours=cvd&word=a-word", root.toString())

        val guestIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://concurrent.sigterm.vodka/g/abc123"))
        assertEquals(
            "https://concurrent.sigterm.vodka/g/abc123",
            LauncherActivity.resolveLaunchUri(guestIntent, "concurrent.sigterm.vodka", 0, "es", "cvd", cable = false) { "a-word" }.toString(),
        )

        val otherHost = Intent(Intent.ACTION_VIEW, Uri.parse("https://evil.example/g/abc123"))
        assertEquals(
            "https://concurrent.sigterm.vodka/?android=0&version=${BuildConfig.VERSION_NAME}&revision=0&language=es&colours=cvd&word=a-word",
            LauncherActivity.resolveLaunchUri(otherHost, "concurrent.sigterm.vodka", 0, "es", "cvd", cable = false) { "a-word" }.toString(),
        )

        val demo = Intent(Intent.ACTION_VIEW, Uri.parse("https://concurrent.sigterm.vodka/?demo"))
        assertEquals("https://concurrent.sigterm.vodka/?demo&android=2&version=${BuildConfig.VERSION_NAME}&revision=0&language=es&colours=cvd&word=a-word", LauncherActivity.resolveLaunchUri(demo, "concurrent.sigterm.vodka", 2, "es", "cvd", cable = false) { "a-word" }.toString())

        val nonGuestPath = Intent(Intent.ACTION_VIEW, Uri.parse("https://concurrent.sigterm.vodka/other"))
        assertEquals(
            "https://concurrent.sigterm.vodka/?android=0&version=${BuildConfig.VERSION_NAME}&revision=0&language=es&colours=cvd&word=a-word",
            LauncherActivity.resolveLaunchUri(nonGuestPath, "concurrent.sigterm.vodka", 0, "es", "cvd", cable = false) { "a-word" }.toString(),
        )
    }

    @Test
    fun validateServerOriginAcceptsOnlyBuiltInHostInRelease() {
        assertEquals(
            "https://concurrent.sigterm.vodka",
            WidgetKeyStore.validateServerOrigin("https://concurrent.sigterm.vodka/", "concurrent.sigterm.vodka", false),
        )
        assertNull(WidgetKeyStore.validateServerOrigin("http://concurrent.sigterm.vodka", "concurrent.sigterm.vodka", false))
        assertNull(WidgetKeyStore.validateServerOrigin("https://other.example", "concurrent.sigterm.vodka", false))
        assertNull(WidgetKeyStore.validateServerOrigin("http://127.0.0.1:8080", "concurrent.sigterm.vodka", false))
        assertEquals(
            "http://127.0.0.1:8080",
            WidgetKeyStore.validateServerOrigin("http://127.0.0.1:8080", "concurrent.sigterm.vodka", true),
        )
    }

    @Test
    fun keyStoreEncryptsSecretsAndSupportsMultipleWidgetsWithDifferentShots() {
        val shotA = WidgetShot(mode = "shock", intensity = 30, durationMs = 1000)
        val shotB = WidgetShot(mode = "vibrate", intensity = 15, durationMs = 2500)
        store.saveForWidget(11, "https://concurrent.sigterm.vodka", "dev-1", "Collar", validSecret, shotA)
        store.saveForWidget(12, "https://concurrent.sigterm.vodka", "dev-1", "Collar", "ck_" + "b".repeat(43), shotB)
        store.saveForWidget(13, "https://concurrent.sigterm.vodka", "dev-2", "Segundo", "ck_" + "c".repeat(43), null)

        val file = File(context.noBackupFilesDir, "widget_keys.enc")
        assertTrue(file.exists())
        assertFalse(file.readText().contains(validSecret))

        val changed = WidgetShot("shock", 45, 1000, maxIntensity = 80, modes = listOf("shock", "sound"), start = 20)
        store.changeShot(11) { changed }
        assertEquals(changed, store.getForWidget(11)?.shot)
        store.changeShot(11) { shotA }
        assertEquals(shotA, store.getForWidget(11)?.shot)
        assertEquals(shotB, store.getForWidget(12)?.shot)
        assertNull(store.getForWidget(13)?.shot)
        assertEquals(3, store.listEntries().size)

        store.removeWidget(12)
        assertNull(store.getForWidget(12))
        assertEquals(2, store.listEntries().size)
    }

    @Test
    fun readsTheFileThatAnInstalledAppHas() {
        val origin = """"serverOrigin":"https://concurrent.sigterm.vodka","deviceId":"dev-1","deviceName":"Collar""""
        val shot = """{"mode":"vibrate","intensity":25,"durationMs":1000,"maxIntensity":30,"modes":"vibrate,shock","start":20}"""
        val json = """{"7":{$origin,"secret":"$validSecret","shot":$shot},"8":{$origin,"secret":"b","shot":{"mode":"shock","intensity":30,"durationMs":1000}},"gone":[{$origin,"secret":"c","widget":9}]}"""
        File(context.noBackupFilesDir, "widget_keys.enc").writeText(Base64.encodeToString(XorCipher.encrypt(json.toByteArray()), Base64.NO_WRAP))
        assertEquals(WidgetShot("vibrate", 25, 1000, maxIntensity = 30, modes = listOf("vibrate", "shock"), start = 20), store.getForWidget(7)?.shot)
        assertEquals(validSecret, store.getForWidget(7)?.secret)
        // From before the level could be changed.
        assertEquals(WidgetShot("shock", 30, 1000), store.getForWidget(8)?.shot)
        assertEquals(listOf(9 to "c"), store.gone().map { it.appWidgetId to it.secret })
    }

    // A file that cannot be read

    private val fickle = FickleCipher()
    private fun saved(widget: Int, secret: String) = WidgetKeyStore(context, fickle).saveForWidget(widget, "https://concurrent.sigterm.vodka", "dev-$widget", "Collar", secret, WidgetShot("vibrate", 20, 1000, maxIntensity = 30))
    private fun widgets() = WidgetKeyStore(context, fickle).listEntries().map { it.appWidgetId }.sorted()

    @Test
    fun aKeystoreThatFailsForAMomentCostsNoKeys() {
        saved(7, "a")
        saved(7, "b")
        saved(8, "c")
        fickle.blinks = 1
        saved(9, "d")
        assertEquals(listOf(7, 8, 9), widgets())
        val flickering = WidgetKeyStore(context, fickle)
        val gone = flickering.gone().single()
        val file = File(context.noBackupFilesDir, "widget_keys.enc")
        val before = file.readText()
        // For longer, and only for reading: nothing that is already there may be written then.
        for (what in listOf<WidgetKeyStore.() -> Unit>({ forget(gone) }, { removeWidget(7) }, { changeShot(7) { it.stepped(5) } })) {
            fickle.blinks = 100
            flickering.what()
            assertEquals(before, file.readText())
        }
        fickle.blinks = 0
        fickle.away = true
        assertTrue(runCatching { saved(10, "e") }.isFailure)
        assertNull(flickering.getForWidget(7))
        fickle.away = false
        assertEquals(listOf(7, 8, 9), widgets())
        fickle.blinks = 1
        flickering.removeWidget(7)
        assertEquals(listOf(8, 9), widgets())
        assertEquals(listOf("a", "b"), flickering.gone().map { it.secret })
    }

    @Test
    fun aPhoneThatLostTheKeyOfItsKeystoreCanSetItsWidgetsUpAgain() {
        saved(7, "a")
        fickle.loseKey()
        assertEquals(emptyList<Int>(), widgets())
        saved(7, "b")
        assertEquals(listOf(7), widgets())
        // The key is there, and cannot be used any more.
        fickle.broken = true
        assertEquals(emptyList<Int>(), widgets())
        saved(7, "c")
        saved(8, "d")
        assertEquals(listOf(7, 8), widgets())
    }

    /** Each tap makes a store of its own, and so do the workers. */
    @Test
    fun whatTwoStoresChangeAtOnceAllCounts() {
        val site = "https://concurrent.sigterm.vodka"
        store.saveForWidget(1, site, "dev-1", "Collar", validSecret, WidgetShot("vibrate", 1, 1000, maxIntensity = 100))
        val start = CountDownLatch(1)
        val tap = thread { start.await(); repeat(90) { WidgetKeyStore.create(context).changeShot(1) { it.copy(intensity = it.intensity + 1) } } }
        val setUp = thread { start.await(); repeat(30) { WidgetKeyStore.create(context).saveForWidget(100 + it, site, "dev-2", "Otro", "key-$it", null) } }
        start.countDown()
        listOf(tap, setUp).forEach { it.join() }
        assertEquals(91, store.getForWidget(1)?.shot?.intensity)
        assertEquals((100..129).toSet() + 1, store.listEntries().map { it.appWidgetId }.toSet())
    }

    @Test
    fun configureActivityAcceptsOnlyMatchingPendingNonceAndStoresKeyWithoutPrompt() {
        // An unsolicited return intent without a pending configuration is ignored.
        val unsolicited = Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://widget")).apply {
            putExtra("widget", "42")
            putExtra("state", "forged-nonce")
            putExtra("server", "https://concurrent.sigterm.vodka")
            putExtra("device", "dev-42")
            putExtra("name", "Collar")
            putExtra("key", validSecret)
        }
        val unsolicitedController = Robolectric.buildActivity(WidgetReturnActivity::class.java, unsolicited).create()
        assertTrue(unsolicitedController.get().isFinishing)
        assertNull(store.getForWidget(42))

        // Start a real configuration for widget 42, record its nonce, and deliver the matching return intent.
        val nonce = store.beginPendingConfig(42)
        val validReturn = Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://widget")).apply {
            putExtra("widget", "42")
            putExtra("state", nonce)
            putExtra("server", "https://concurrent.sigterm.vodka")
            putExtra("device", "dev-42")
            putExtra("name", "Collar")
            putExtra("key", validSecret)
            putExtra("mode", "shock")
            putExtra("intensity", 30)
            putExtra("max", 80)
            putExtra("modes", "shock,vibrate")
            putExtra("durationMs", 1000)
        }
        assertFalse(store.wasAnswered(42, nonce))
        val returned = Robolectric.buildActivity(WidgetReturnActivity::class.java, validReturn).create()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(returned.get().isFinishing)
        assertTrue(store.wasAnswered(42, nonce))
        val saved = store.getForWidget(42)
        assertNotNull(saved)
        assertEquals("dev-42", saved!!.deviceId)
        assertEquals("Collar", saved.deviceName)
        assertEquals(WidgetShot("shock", 30, 1000, maxIntensity = 80, modes = listOf("shock", "vibrate")), saved.shot)

        // Replaying the same nonce is ignored.
        val replay = Intent(validReturn).apply { putExtra("name", "Replay") }
        Robolectric.buildActivity(WidgetReturnActivity::class.java, replay).create()
        assertEquals("Collar", store.getForWidget(42)?.deviceName)
    }

    /** The launcher keeps the widget only when this says OK. */
    private fun resultAfterClosingBrowser(answered: Boolean): Int {
        val ask = Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 42)
        val configure = Robolectric.buildActivity(WidgetConfigureActivity::class.java, ask).setup().pause().stop()
        if (answered) {
            val nonce = context.getSharedPreferences("concurrent_widget_pending", Context.MODE_PRIVATE).getString("nonce_42", null)
            assertTrue(store.consumePendingConfig(42, nonce))
        }
        configure.restart().start().resume()
        assertTrue(configure.get().isFinishing)
        return shadowOf(configure.get()).resultCode
    }

    @Test
    fun configureKeepsTheWidgetOnlyWhenThePageAnswered() {
        assertEquals(Activity.RESULT_OK, resultAfterClosingBrowser(answered = true))
        assertEquals(Activity.RESULT_CANCELED, resultAfterClosingBrowser(answered = false))
    }

    @Test
    fun parseReturnIntentValidatesShotAndBuildsConfigUrl() {
        val uri = WidgetConfigureActivity.buildConfigUri("concurrent.sigterm.vodka", 7, "nonce-xyz")
        assertEquals("https://concurrent.sigterm.vodka/?widget=7&state=nonce-xyz", uri.toString())

        val badShot = Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://widget")).apply {
            putExtra("widget", "7")
            putExtra("state", "nonce-xyz")
            putExtra("server", "https://concurrent.sigterm.vodka")
            putExtra("device", "d")
            putExtra("name", "N")
            putExtra("key", validSecret)
            putExtra("mode", "shock")
            putExtra("intensity", 150) // out of 1..100
            putExtra("durationMs", 1000)
        }
        assertNull(WidgetFormatting.parseReturnIntent(badShot))

        val label = WidgetFormatting.shotLabel(context, WidgetShot("shock", 30, 1000))
        assertEquals("Electro 30 % · 1 s", label)
        val fractional = WidgetFormatting.shotLabel(context, WidgetShot("vibrate", 15, 1500))
        assertEquals("Vibración 15 % · 1,5 s", fractional)
    }

    @Test
    @Config(qualifiers = "en")
    fun labelsAreInEnglishOnAPhoneInEnglish() {
        assertEquals("Shock 30% · 1 s", WidgetFormatting.shotLabel(context, WidgetShot("shock", 30, 1000)))
        assertEquals("Vibration 15% · 1.5 s", WidgetFormatting.shotLabel(context, WidgetShot("vibrate", 15, 1500)))
    }
}
