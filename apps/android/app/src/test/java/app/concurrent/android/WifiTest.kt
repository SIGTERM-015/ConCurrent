package app.concurrent.android

import android.app.Activity
import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.webkit.ConsoleMessage
import android.webkit.WebView
import androidx.core.view.get
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableService
import app.concurrent.android.cable.OpenShock
import app.concurrent.android.cable.PlugActivity
import app.concurrent.android.cable.Relay
import app.concurrent.android.cable.WifiActivity
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowToast
import org.robolectric.shadows.ShadowUsbManager
import java.time.Duration

/** The page that sets up a hub: who may open it, the port that it gets, and where it leaves. Also the set-up of USB by a tap. */
@Config(shadows = [WifiTest.Pages::class, WifiTest.Features::class, WifiTest.Usb::class], instrumentedPackages = ["androidx.webkit"])
class WifiTest : SimulatedCable() {
    /** There is no WebView here that can talk to its page. */
    @Implements(WebViewCompat::class)
    class Pages {
        companion object {
            val channels = mutableMapOf<String, WebViewCompat.WebMessageListener>()
            val scripts = mutableListOf<String>()

            @JvmStatic @Implementation fun getCurrentWebViewPackage(context: Context): PackageInfo? = PackageInfo()
            @JvmStatic @Implementation fun addWebMessageListener(view: WebView, name: String, origins: Set<String>, listener: WebViewCompat.WebMessageListener) {
                assertEquals(setOf("https://appassets.androidplatform.net"), origins)
                channels[name] = listener
            }
            @JvmStatic @Implementation fun addDocumentStartJavaScript(view: WebView, script: String, origins: Set<String>): ScriptHandler {
                scripts += script
                return ScriptHandler { scripts -= script }
            }
        }
    }

    @Implements(WebViewFeature::class)
    class Features {
        companion object {
            @JvmStatic @Implementation fun isFeatureSupported(name: String) = true
        }
    }

    /** Android asks, and somebody answers later. */
    @Implements(UsbManager::class)
    class Usb : ShadowUsbManager() {
        companion object {
            var question: PendingIntent? = null
        }
        @Implementation fun requestPermission(device: UsbDevice, answer: PendingIntent) { question = answer }
    }

    private val app = context as Application
    private val site = "https://concurrent.sigterm.vodka"
    private val hub = "0b9f7c1e-2d3a-4b5c-8d6e-7f8091a2b3c4"
    private val secret = "ch_" + "s".repeat(43)
    private val to = "/devices/add/openshock/hub/$hub"
    /** What the page heard. */
    private val heard = mutableListOf<JSONObject>()
    private val proxy = object : JavaScriptReplyProxy() {
        override fun postMessage(message: String) { heard += JSONObject(message) }
        override fun postMessage(message: ByteArray) = throw AssertionError()
    }
    private var page: ActivityController<WifiActivity>? = null

    /** The service is only bound to, as when no hub was plugged in yet. */
    @Before
    fun bind() {
        shadowOf(app).setComponentNameAndServiceForBindService(ComponentName(context, CableService::class.java), create().onBind(null))
    }

    @After
    fun leaveNothing() {
        page?.takeUnless { it.get().isDestroyed }?.destroy()
        Pages.channels.clear()
        Pages.scripts.clear()
        Usb.question = null
    }

    private fun request(word: String? = LaunchWord.next(context), change: Intent.() -> Unit = {}) = Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://wifi"))
        .putExtra("word", word).putExtra("server", site).putExtra("hub", hub).putExtra("secret", secret).putExtra("to", to)
        .putExtra("language", "es").putExtra("theme", "dark").putExtra("vision", "cvd").apply(change)
    private fun open(intent: Intent = request()): WifiActivity {
        page = Robolectric.buildActivity(WifiActivity::class.java, intent).setup()
        work()
        return page!!.get()
    }
    private fun work(ms: Long = 20) {
        shadowOf(Looper.getMainLooper()).idle()
        shadowOf(looper()).idleFor(Duration.ofMillis(ms))
        shadowOf(Looper.getMainLooper()).idle()
    }
    private fun wait(what: String, true_: () -> Boolean) = until(what) { shadowOf(Looper.getMainLooper()).idle(); true_() }
    private fun say(message: JSONObject, mainFrame: Boolean = true) =
        Pages.channels.getValue("concurrentCable").onPostMessage(WebView(context), WebMessageCompat(message.toString()), Uri.parse("https://appassets.androidplatform.net"), mainFrame, proxy)
    private fun say(name: String, value: Any = true) = say(JSONObject().put(name, value))
    private fun hello(): JSONObject {
        say("hello")
        return heard.last()
    }
    private fun WifiActivity.web() = (findViewById<ViewGroup>(android.R.id.content)[0] as ViewGroup)[0] as WebView
    private fun key(n: Int, model: String?) = CableKey("dev-$n", 12345 + n, "ck_" + "$n".repeat(43), "http://127.0.0.1:9", """{"id":"dev-$n","name":"Collar $n","worn":true}""", model = model)

    /** The address that the browser opens in the end. */
    private fun browser(): String {
        val launch = shadowOf(app).nextStartedActivity
        assertEquals(ComponentName(context, LauncherActivity::class.java), launch.component)
        return shadowOf(Robolectric.buildActivity(LauncherActivity::class.java, launch).create().get()).nextStartedActivity.dataString!!
    }
    private val word get() = context.getSharedPreferences("concurrent_word", Context.MODE_PRIVATE).getString("word", null)

    // Who may open it

    @Test
    fun `the last word that the web app got is good, as often as it comes`() {
        val first = LaunchWord.next(context)
        assertTrue(first, Regex("[\\w-]{16,128}").matches(first))
        repeat(2) { assertTrue(LaunchWord.isGood(context, first)) }
        val second = LaunchWord.next(context)
        assertNotEquals(first, second)
        assertTrue(LaunchWord.isGood(context, second))
        for (wrong in listOf(first, "", second.dropLast(1), second + "a")) assertFalse(wrong, LaunchWord.isGood(context, wrong))
    }

    @Test
    fun `each launch of the web app gets a new word, and a public link gets none and changes nothing`() {
        assertFalse(LaunchWord.isGood(context, ""))
        fun launch(intent: Intent) = shadowOf(Robolectric.buildActivity(LauncherActivity::class.java, intent).create().get()).nextStartedActivity.data!!
        val first = launch(Intent(Intent.ACTION_MAIN)).getQueryParameter("word")!!
        assertTrue(LaunchWord.isGood(context, first))
        assertNull(launch(Intent(Intent.ACTION_VIEW, Uri.parse("$site/g/abc"))).getQueryParameter("word"))
        assertTrue(LaunchWord.isGood(context, first))
        assertNotEquals(first, launch(Intent(Intent.ACTION_MAIN)).getQueryParameter("word"))
        assertFalse(LaunchWord.isGood(context, first))
    }

    @Test
    fun `without the word nothing is shown, and the web app opens where it was with the word of now`() {
        val old = LaunchWord.next(context)
        LaunchWord.next(context)
        val usual = "android=0&version=${BuildConfig.VERSION_NAME}&revision=0&language=en&colours=normal"
        for (wrong in listOf(null, "", old)) {
            assertTrue(open(request(wrong)).isFinishing)
            val address = browser()
            assertEquals("$site/?$usual&word=$word#$to", address)
        }
        for (bad in listOf(null, "//evil.example", "/a?b", "devices", "/" + "a".repeat(201))) {
            assertTrue(open(request(old) { putExtra("to", bad) }).isFinishing)
            val address = browser()
            assertEquals("$site/?$usual&word=$word", address)
        }
        assertEquals(emptyMap<String, Any>(), Pages.channels)
        assertEquals(0, shadowOf(app).boundServiceConnections.size)
        assertFalse(CableService.lent)
    }

    @Test
    fun `with something in it that the page does not write it is ignored`() {
        val wrong = listOf(
            "server" to null, "server" to "https://evil.example", "server" to "http://concurrent.sigterm.vodka", "server" to "$site/path",
            "hub" to null, "hub" to "", "hub" to "$hub&here=dev-9", "hub" to hub.dropLast(1),
            "secret" to null, "secret" to "", "secret" to "ch_short", "secret" to "ck_" + "s".repeat(43), "secret" to "$secret\"", "secret" to "ch_" + "s".repeat(126),
            "to" to null, "to" to "https://evil.example", "to" to "/", "to" to "$to?x", "to" to "/" + "a".repeat(201),
        )
        for ((name, value) in wrong) {
            assertTrue("$name $value", open(request { putExtra(name, value) }).isFinishing)
            assertNull("$name $value", shadowOf(app).nextStartedActivity)
        }
        assertTrue(open(request { putExtra("secret", 7) }).isFinishing)
        assertEquals(emptyMap<String, Any>(), Pages.channels)
        assertEquals(0, shadowOf(app).boundServiceConnections.size)
    }

    // The page

    @Test
    fun `the page is the one of the app, as the web app looks, and it alone gets the job`() {
        val activity = open()
        assertEquals("https://appassets.androidplatform.net/", shadowOf(activity.web()).lastLoadedUrl)
        assertEquals(setOf("concurrentCable", "concurrentLook"), Pages.channels.keys)
        for (chosen in listOf("'concurrent-language', 'es'", "'concurrent-theme', 'dark'", "'concurrent-vision', 'cvd'")) assertTrue(chosen, chosen in Pages.scripts.single())
        assertTrue(activity.window.attributes.flags and LayoutParams.FLAG_KEEP_SCREEN_ON != 0)
        // An error of the page does not go on to the log of the phone.
        assertTrue(shadowOf(activity.web()).webChromeClient!!.onConsoleMessage(ConsoleMessage("hunter2", "", 1, ConsoleMessage.MessageLevel.ERROR)))
        say(JSONObject().put("hello", true), mainFrame = false)
        assertEquals(0, heard.size)
        assertEquals("""{"job":{"domain":"concurrent.sigterm.vodka","secret":"$secret"},"plugged":false}""", hello().toString())
    }

    @Test
    fun `another request takes the place of the first, unless it has not the word`() {
        val activity = open()
        val first = page!!.get().web()
        say("saved")
        val other = "ch_" + "t".repeat(43)
        for (wrong in listOf(request("wrong") { putExtra("secret", other) }, request { putExtra("secret", other).putExtra("hub", "x") })) {
            page!!.newIntent(wrong)
            assertEquals(secret, hello().getJSONObject("job").getString("secret"))
        }
        assertNull(shadowOf(app).nextStartedActivity)
        assertFalse(activity.isFinishing)
        first.loadUrl("about:blank")
        page!!.newIntent(request { putExtra("secret", other).putExtra("language", "en") })
        assertEquals("https://appassets.androidplatform.net/", shadowOf(first).lastLoadedUrl)
        assertTrue("'concurrent-language', 'en'" in Pages.scripts.single())
        assertEquals(other, hello().getJSONObject("job").getString("secret"))
        // This one is not done yet.
        say("leave")
        assertNull(shadowOf(app).nextStartedActivity)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `when the hub has its settings the web app goes on with it, and otherwise the page under this is there again`() {
        fun leave(saved: Boolean, how: () -> Unit) {
            val activity = open()
            if (saved) say("saved")
            assertFalse(activity.isFinishing)
            how()
            assertTrue(activity.isFinishing)
        }
        val back = { page!!.get().onBackPressedDispatcher.onBackPressed() }
        for (how in listOf({ say("leave") }, back)) {
            leave(saved = false, how)
            assertNull(shadowOf(app).nextStartedActivity)
        }
        val usual = "version=${BuildConfig.VERSION_NAME}&revision=0&language=es&colours=cvd"
        for (how in listOf({ say("leave"); say("leave") }, back)) {
            leave(saved = true, how)
            val address = browser()
            assertEquals("$site/?hub=$hub&android=0&$usual&word=$word#$to", address)
            assertNull(shadowOf(app).nextStartedActivity)
        }
        // Those of a hub with OpenShock.
        store.save(listOf(key(1, "caixianlin"), key(2, null), key(3, "d80")))
        leave(saved = true) { say("leave") }
        val address = Uri.parse(shadowOf(app).nextStartedActivity.dataString)
        assertEquals(listOf(hub, "dev-1,dev-3", to), listOf(address.getQueryParameter("hub"), address.getQueryParameter("here"), address.fragment))
    }

    // The port

    private fun said() = heard.filter { it.has("data") }.joinToString("") { it.getString("data") }
    private fun plugged() = heard.filter { !it.has("job") && it.has("plugged") }.map { it.getBoolean("plugged") }
    private val every = ByteArray(256) { it.toByte() }

    @Test
    fun `every byte goes both ways as it is and in its order, and none is left in a log`() {
        val firmware = Firmware { null }
        plug(firmware)
        open()
        wait("the port") { hello().getBoolean("plugged") }
        // What the service asked before it gave the port away.
        firmware.pieces.clear()
        val letters = String(every, Charsets.ISO_8859_1)
        repeat(3) { for (piece in letters.chunked(96)) say("write", piece) }
        wait("what the page wrote") { firmware.pieces.sumOf { it.size } == 3 * 256 }
        assertEquals(letters + letters + letters, firmware.pieces.joinToString("") { String(it, Charsets.ISO_8859_1) })
        repeat(3) { firmware.say(every) }
        wait("what the hub said") { said().length == 3 * 256 }
        assertEquals(letters + letters + letters, said())
        say("write", "password hunter2\n")
        firmware.say("password hunter2\r\n")
        wait("the password") { "hunter2" in said() }
        val logged = ShadowLog.getLogs().joinToString { "${it.msg} ${it.throwable}" }
        for (word in listOf("hunter2", secret)) assertFalse(word, word in logged)
    }

    @Test
    fun `what was on is stopped first, and then nothing but the page talks to the hub`() {
        store.save(listOf(key(1, "caixianlin")))
        val firmware = openShock()
        plug(firmware)
        service.get().onStartCommand(Intent(), 0, 1)
        until("OpenShock") { CableService.hub == OpenShock("Next") }
        val panel = object : Relay.Panel {
            override fun post(message: String) {}
            override fun leave() {}
        }
        val local = service.get().onBind(null) as CableService.Local
        fun pulse() = local.heard(panel, """{"device":"dev-1","order":{"type":"pulse","n":1,"mode":"vibrate","intensity":30,"ms":1000}}""")
        local.show(panel, visible = true, front = true)
        pulse()
        until("the pulse") { firmware.got.last().contains("vibrate") }
        firmware.got.clear()

        open()
        wait("the port") { hello().getBoolean("plugged") }
        assertEquals(listOf("""${'$'}rftransmit {"model":"caixianlin","id":12346,"type":"stop","intensity":0,"durationMs":300}"""), firmware.got)
        assertNull(CableService.hub)
        firmware.got.clear()
        // What makes the service talk to the hub at any other time.
        firmware.say("rst:0xc (SW_CPU_RESET)\r\n    Board:  Pishock-2023\r\n")
        pulse()
        for (action in listOf("stop", null)) service.get().onStartCommand(Intent().setAction(action), 0, 2)
        work(10_000)
        assertEquals(emptyList<String>(), firmware.got)
        assertNull(CableService.hub)
        assertTrue("Board:" in said())
        say("write", "\$version\n")
        wait("the page asks") { firmware.got == listOf("\$version") }

        // Somebody looks up their password in another app.
        page!!.pause().stop()
        work(5_000)
        assertTrue(CableService.lent)
        assertEquals(listOf("\$version"), firmware.got)
        firmware.got.clear()
        page!!.destroy()
        until("the service asks again") { CableService.hub == OpenShock("Next") }
        assertEquals(listOf(info, "\$version"), firmware.got)
        assertFalse(CableService.lent)
        pulse()
        until("an order goes to the hub again") { firmware.got.last().contains("vibrate") }
    }

    @Test
    fun `the port opens whenever there is one, for as long as it takes, and the service stays without keys`() {
        // What ends it when there is nothing to do. Nobody makes it ring here.
        fun ends() = shadowOf(context.getSystemService(AlarmManager::class.java)).scheduledAlarms.size
        open()
        assertFalse(hello().getBoolean("plugged"))
        work(11 * 60_000)
        assertFalse(shadowOf(service.get()).isStoppedBySelf)
        val first = Firmware { null }
        plug(first)
        wait("plugged in") { plugged() == listOf(true) }
        // Nothing here knows what it is, and the page may take its time.
        work(11 * 60_000)
        assertEquals(listOf(true), plugged())
        first.fail()
        wait("open again after a failure") { plugged() == listOf(true, false, true) }
        unplug()
        wait("unplugged") { plugged() == listOf(true, false, true, false) }
        val second = Firmware { null }
        plug(second)
        wait("plugged in again") { plugged() == listOf(true, false, true, false, true) }
        say("write", "hello")
        wait("the second one") { second.pieces.isNotEmpty() }
        assertEquals("hello", String(second.pieces.single()))
        assertEquals(0, first.pieces.size)
        assertFalse(shadowOf(service.get()).isStoppedBySelf)
        assertEquals(0, ends())
        page!!.destroy()
        until("it may end again") { ends() == 1 }
    }

    @Test
    fun `Android asks whether the app may use the hub, and the port opens after a yes`() {
        attach(Firmware { null }, allowed = false)
        open()
        work(5_000)
        assertFalse(hello().getBoolean("plugged"))
        attach(Firmware { null }, allowed = true)
        Usb.question!!.send()
        wait("the port") { plugged() == listOf(true) }
    }

    // What is plugged in, or a tap in the web app

    private fun setUp(activity: Activity) = shadowOf(activity).nextStartedActivity?.action == LauncherActivity.SET_UP
    private fun plugActivity(action: String = Intent.ACTION_VIEW) = Robolectric.buildActivity(PlugActivity::class.java, Intent(action)).setup().get()
    private val noCable = "No cable"

    @Test
    fun `while the page has the port, a hub that is plugged in does not open the set-up`() {
        plug(openShock())
        until("OpenShock") { CableService.hub != null }
        plugActivity(UsbManager.ACTION_USB_DEVICE_ATTACHED).let { assertTrue(it.isFinishing); assertTrue(setUp(it)) }
        open()
        wait("the port") { hello().getBoolean("plugged") }
        for (action in listOf(UsbManager.ACTION_USB_DEVICE_ATTACHED, Intent.ACTION_VIEW)) plugActivity(action).let {
            assertTrue(it.isFinishing)
            assertFalse(setUp(it))
        }
        assertNull(ShadowToast.getLatestToast())
    }

    @Test
    fun `a tap opens the set-up of the hub that is plugged in, also with keys`() {
        store.save(listOf(key(1, "caixianlin")))
        plug(openShock())
        plugActivity(UsbManager.ACTION_USB_DEVICE_ATTACHED).let { assertTrue(it.isFinishing); assertFalse(setUp(it)) }
        val activity = plugActivity()
        until("OpenShock") { CableService.hub != null }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        assertTrue(activity.isFinishing)
        assertTrue(setUp(activity))
        assertNull(ShadowToast.getLatestToast())
    }

    @Test
    fun `a tap without a hub, or with something that is none, says so`() {
        val none = plugActivity()
        assertTrue(none.isFinishing)
        assertEquals(noCable, ShadowToast.getTextOfLatestToast())
        ShadowToast.reset()
        plug(Firmware { null })
        val other = plugActivity()
        work(9_000)
        assertFalse(other.isFinishing)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(11))
        assertTrue(other.isFinishing)
        assertEquals(noCable, ShadowToast.getTextOfLatestToast())
        for (activity in listOf(none, other)) assertFalse(setUp(activity))
        // What Android opened by itself says nothing.
        ShadowToast.reset()
        val silent = plugActivity(UsbManager.ACTION_USB_DEVICE_ATTACHED)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(11))
        assertTrue(silent.isFinishing)
        assertNull(ShadowToast.getLatestToast())
    }

    @Test
    fun `a tap asks for the permission, and goes by the answer`() {
        attach(openShock(), allowed = false)
        val no = plugActivity()
        work(15_000)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(15))
        assertFalse(no.isFinishing)
        Usb.question!!.send()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(no.isFinishing)
        assertFalse(setUp(no))
        assertEquals(noCable, ShadowToast.getTextOfLatestToast())

        val yes = plugActivity()
        attach(openShock(), allowed = true)
        Usb.question!!.send()
        shadowOf(Looper.getMainLooper()).idle()
        until("OpenShock") { CableService.hub != null }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        assertTrue(yes.isFinishing)
        assertTrue(setUp(yes))
    }

    @Test
    fun `the set-up opens after a yes also when the question covered what asked it`() {
        attach(openShock(), allowed = false)
        val asking = Robolectric.buildActivity(PlugActivity::class.java, Intent(Intent.ACTION_VIEW)).setup().pause().stop()
        assertFalse(asking.get().isFinishing)
        attach(openShock(), allowed = true)
        Usb.question!!.send()
        shadowOf(Looper.getMainLooper()).idle()
        asking.restart().start().resume()
        until("OpenShock") { CableService.hub != null }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        assertTrue(asking.get().isFinishing)
        assertTrue(setUp(asking.get()))
    }

    @Test
    fun `out of sight without a question it leaves`() {
        plug(Firmware { null })
        val waiting = Robolectric.buildActivity(PlugActivity::class.java, Intent(Intent.ACTION_VIEW)).setup()
        assertFalse(waiting.get().isFinishing)
        assertTrue(waiting.pause().stop().get().isFinishing)
    }
}
