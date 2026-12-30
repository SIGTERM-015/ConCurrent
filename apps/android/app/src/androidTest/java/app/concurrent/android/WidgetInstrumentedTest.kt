package app.concurrent.android

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import app.concurrent.android.data.AndroidKeystoreCipher
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidgetReceiver
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class WidgetInstrumentedTest {
    private lateinit var context: Context
    private lateinit var uiDevice: UiDevice
    private lateinit var server: MockWebServer
    private lateinit var store: WidgetKeyStore
    private val secret = "ck_" + "e".repeat(43)

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        uiDevice = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        store = WidgetKeyStore.create(context)
        store.clearAll()
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        store.clearAll()
        server.shutdown()
    }

    /** With the keystore of the phone, which the other tests do without. */
    @Test
    fun aKeyThatWorksIsNotReplaced() {
        val cipher = AndroidKeystoreCipher("concurrent_test")
        val kept = cipher.encrypt("a".toByteArray())
        cipher.renew()
        assertEquals("a", String(cipher.decrypt(kept)))
        assertEquals("b", String(AndroidKeystoreCipher("concurrent_test").decrypt(cipher.encrypt("b".toByteArray()))))
    }

    @Test
    fun readingMakesNoKey() {
        val sealed = AndroidKeystoreCipher("concurrent_test").encrypt("a".toByteArray())
        assertTrue(runCatching { AndroidKeystoreCipher("concurrent_test_missing").decrypt(sealed) }.isFailure)
        assertFalse(KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.containsAlias("concurrent_test_missing"))
    }

    private fun saveScreenshot(name: String) {
        // Gradle copies this folder to the computer before it uninstalls the app.
        val output = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")
        val dir = output?.let(::File) ?: context.cacheDir
        dir.mkdirs()
        uiDevice.takeScreenshot(File(dir, "$name.png"))
    }

    @Test
    fun launchActivityResolvesAndGuestLinkResolves() {
        val pm = context.packageManager
        val launchIntent = pm.getLaunchIntentForPackage(context.packageName)
        assertNotNull("Launcher intent must resolve", launchIntent)
        val resolved = pm.resolveActivity(launchIntent!!, 0)
        assertNotNull(resolved)
        assertEquals(LauncherActivity::class.java.name, resolved!!.activityInfo.name)

        val guestIntent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://${BuildConfig.CONCURRENT_HOST}/g/test-token"),
        ).setPackage(context.packageName)
        val resolvedGuest = pm.resolveActivity(guestIntent, 0)
        assertNotNull("Guest link must resolve to LauncherActivity", resolvedGuest)
        assertEquals(LauncherActivity::class.java.name, resolvedGuest!!.activityInfo.name)

        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launchIntent)
        uiDevice.waitForIdle(2_000)
        saveScreenshot("launch")
    }

    @Test
    fun configuresFromTheLauncherAndSendsInARealWidgetHost() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val host = AppWidgetHost(context, 4242)
        val appWidgetId = host.allocateAppWidgetId()
        val appWidgetManager = AppWidgetManager.getInstance(context)
        val provider = ComponentName(context, DeviceWidgetReceiver::class.java)

        // Grant bind permission on the emulator via shell so we can render the real Glance widget host view.
        // The command runs on its own: reading its output to the end is what waits for it.
        val granted = ParcelFileDescriptor.AutoCloseInputStream(
            instrumentation.uiAutomation.executeShellCommand(
                "appwidget grantbind --package ${context.packageName} --user 0",
            ),
        ).bufferedReader().use { it.readText() }
        val bound = appWidgetManager.bindAppWidgetIdIfAllowed(appWidgetId, provider)
        assertTrue("AppWidget should bind on emulator: $granted", bound)
        host.startListening()

        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            TestBrowserActivity.server = baseUrl
            TestBrowserActivity.key = secret
            BrowserLauncher.testBrowser = TestBrowserActivity::class.java

            // 1) Initial refresh after return intent
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"type":"state","simulated":true,"mode":null,"requestedLevel":0,"acknowledgedLevel":0,"lastAckAt":1000,"stopUnconfirmed":false}""",
                ),
            )
            // 2) Shot button tap
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"type":"state","simulated":true,"mode":"shock","requestedLevel":30,"acknowledgedLevel":30,"lastAckAt":3000,"stopUnconfirmed":false}""",
                ),
            )

            // As a launcher does it: start the configuration for a result, and keep the widget only on OK.
            context.startActivity(
                Intent(context, WidgetTestHostActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                    putExtra(WidgetTestHostActivity.EXTRA_CONFIGURE, true)
                },
            )

            val stateReq = server.takeRequest(10, TimeUnit.SECONDS)
            assertNotNull("Initial GET /state should fire after enrollment", stateReq)
            assertEquals("GET", stateReq!!.method)
            assertEquals("/api/v1/devices/dev-emu/state", stateReq.path)
            assertEquals("Bearer $secret", stateReq.getHeader("Authorization"))

            val saved = store.getForWidget(appWidgetId)
            assertNotNull(saved)
            assertEquals(WidgetShot("shock", 30, 1000, 100, listOf("vibrate", "sound", "shock")), saved!!.shot)

            // The browser is gone and the launcher is back in front, with nobody closing anything.
            val more = uiDevice.wait(Until.findObject(By.text("+")), 10_000)
            assertNotNull("Widget should let the level be raised", more)
            assertEquals(Activity.RESULT_OK, WidgetTestHostActivity.result)
            assertNotNull(uiDevice.findObject(By.text("Collar azul")))
            saveScreenshot("widget")
            more!!.click()

            val shotBtn = uiDevice.wait(Until.findObject(By.textContains("35")), 10_000)
            assertNotNull("The button should show the new level", shotBtn)
            shotBtn!!.click()

            val shotReq = server.takeRequest(10, TimeUnit.SECONDS)
            assertNotNull("Tapping shot button must send POST /commands", shotReq)
            assertEquals("POST", shotReq!!.method)
            assertEquals("/api/v1/devices/dev-emu/commands", shotReq.path)
            assertEquals("Bearer $secret", shotReq.getHeader("Authorization"))
            val body = JSONObject(shotReq.body.readUtf8())
            assertEquals("shock", body.getString("mode"))
            assertEquals(35, body.getInt("intensity"))
            assertEquals(1000, body.getInt("durationMs"))

            uiDevice.wait(Until.hasObject(By.text(context.getString(R.string.state_sent))), 5_000)
            saveScreenshot("widget-sent")
        } finally {
            BrowserLauncher.testBrowser = null
            host.stopListening()
            host.deleteAppWidgetId(appWidgetId)
        }
    }
}
