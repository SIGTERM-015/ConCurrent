package app.concurrent.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.OfflineActivity
import app.concurrent.android.cable.WifiActivity
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.URL
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** The web app that is in this app, in the WebView of the phone. There is no hub, so its device and the port are out of reach. */
@RunWith(AndroidJUnit4::class)
class OfflineInstrumentedTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val store = CableKeyStore(context)
    private val server = MockWebServer()
    private val view = """{"id":"dev-1","name":"Collar azul","kind":"pishock","spaceId":"s","owner":true,"ownerName":"Ada","linked":true,"ways":[{"way":"usb","online":true},{"way":"wifi","online":true}],"shocker":420,
        "grant":{"view":true,"vibrate":true,"sound":true,"shock":true,"maxIntensity":100,"maxDuration":null,"cooldown":0,"games":true,"webhooks":true},
        "paused":false,"pausedUntil":null,"worn":true,"warn":null,"told":false,"takes":null,"online":true,"lastUse":null}"""

    @Before
    fun setUp() {
        server.start()
        // Nobody listens there, so the panel stays open.
        store.save(listOf(CableKey("dev-1", 420, "ck_" + "o".repeat(43), "http://127.0.0.1:9", view)))
    }

    @After
    fun tearDown() {
        store.all().forEach(store::forget)
        server.shutdown()
    }

    private fun open(language: String, theme: String): ActivityScenario<OfflineActivity> = ActivityScenario.launch<OfflineActivity>(
        Intent(context, OfflineActivity::class.java).putExtra("language", language).putExtra("theme", theme),
    ).also { it.until("the panel") { "document.querySelector('button.touch') !== null" } }

    private fun webIn(from: View): WebView? = from as? WebView ?: (from as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { webIn(group.getChildAt(it)) } }

    /** What the page makes of it, as JSON. */
    private fun <A : Activity> ActivityScenario<A>.js(code: String): String {
        val answer = CompletableFuture<String>()
        onActivity { webIn(it.window.decorView)!!.evaluateJavascript(code) { value -> answer.complete(value) } }
        return answer.get(10, TimeUnit.SECONDS)
    }

    private fun <A : Activity> ActivityScenario<A>.until(what: String, code: () -> String) {
        repeat(100) {
            if (js(code()) == "true") return
            Thread.sleep(100)
        }
        throw AssertionError("$what: not in 10 s. The page: ${js("document.documentElement.outerHTML.slice(-1500)")}")
    }

    /** Of what is really on the screen: the texts are there before they are drawn. */
    private fun ActivityScenario<OfflineActivity>.saveScreenshot(name: String) {
        val drawn = CompletableFuture<Unit>()
        onActivity {
            webIn(it.window.decorView)!!.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) { drawn.complete(Unit) }
            })
        }
        drawn.get(10, TimeUnit.SECONDS)
        // The frame that has it.
        Thread.sleep(500)
        val dir = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")?.let(::File) ?: context.cacheDir
        dir.mkdirs()
        UiDevice.getInstance(InstrumentationRegistry.getInstrumentation()).takeScreenshot(File(dir, "$name.png"))
        val shot = BitmapFactory.decodeFile(File(dir, "$name.png").path)
        val colours = (0 until shot.height step 8).flatMap { y -> (0 until shot.width step 8).map { x -> shot.getPixel(x, y) } }.toSet().size
        assertTrue("The page is drawn, in $colours colours", colours > 50)
    }

    @Test
    fun loadsFromTheAppInTheLanguageAndThemeOfTheWebApp() {
        open("es", "dark").use { panel ->
            assertEquals("\"https://appassets.androidplatform.net/\"", panel.js("location.href"))
            assertEquals("\"es dark\"", panel.js("document.documentElement.lang + ' ' + document.documentElement.dataset.theme"))
            panel.until("the notice and the device") { "document.body.innerText.includes('Modo offline') && document.body.innerText.includes('Collar azul')" }
            panel.saveScreenshot("offline-dark")
            // Chosen in the panel, so it stays while the web app says the same.
            panel.js("localStorage.setItem('concurrent-theme', 'light')")
        }
        open("es", "dark").use { assertEquals("\"light\"", it.js("document.documentElement.dataset.theme")) }
        open("en", "dark").use { panel ->
            assertEquals("\"en dark\"", panel.js("document.documentElement.lang + ' ' + document.documentElement.dataset.theme"))
            panel.until("the notice") { "document.body.innerText.includes('Offline mode')" }
        }
        open("en", "light").use {
            assertEquals("\"light\"", it.js("document.documentElement.dataset.theme"))
            it.saveScreenshot("offline-light")
        }
    }

    @Test
    fun theChannelWorksBothWays() {
        open("es", "auto").use { panel ->
            panel.js("window.heard = []; const was = concurrentHub.onmessage; concurrentHub.onmessage = (e) => { heard.push(e.data); was(e); }")
            panel.js("""concurrentHub.postMessage('{"hello":true}')""")
            panel.until("the devices") { "heard.length === 1" }
            val devices = JSONObject(JSONArray(panel.js("heard")).getString(0)).getJSONArray("devices")
            assertEquals("Collar azul", devices.getJSONObject(0).getString("name"))
            assertEquals(false, devices.getJSONObject(0).getBoolean("online"))
            panel.js("""concurrentHub.postMessage('{"device":"dev-1","order":{"type":"stop","n":7}}')""")
            panel.until("the answer") { "heard.length === 2" }
            assertEquals("""{"device":"dev-1","answer":{"n":7,"ok":false}}""", JSONArray(panel.js("heard")).getString(1))
            panel.js("""concurrentHub.postMessage('{"device":"dev-1","change":{"worn":false}}')""")
            panel.until("the page hears of its change") { "heard.length === 3 && !JSON.parse(heard[2]).devices[0].worn" }
            val before = JSONObject(devices.getJSONObject(0).toString()).put("worn", true)
            assertEquals("""{"worn":false}""", store.all().single().toTell(before).toString())
        }
    }

    @Test
    fun reachesNoOtherAddress() {
        val there = server.url("/").toString()
        // It is there for the rest of the app.
        server.enqueue(MockResponse().setBody("here"))
        assertEquals("here", URL(there).readText())
        repeat(20) { server.enqueue(MockResponse().setBody("there")) }
        open("es", "auto").use { panel ->
            panel.js(
                """window.tried = {};
                const note = (name) => (how) => () => (tried[name] = how);
                const load = (tag, name, to = '$there' + name) => { const el = document.createElement(tag); const n = note(name); el.onload = n('loaded'); el.onerror = n('failed'); if (tag === 'link') { el.rel = 'stylesheet'; el.href = to; } else el.src = to; document.body.append(el); };
                load('img', 'img'); load('script', 'script'); load('link', 'link');
                load('img', 'file', 'file:///android_asset/web/icon-192.png'); load('img', 'missing', '/nothing.png');
                fetch('$there' + 'fetch').then(note('fetch')('loaded'), note('fetch')('failed'));
                try { const ws = new WebSocket('$there'.replace('http', 'ws') + 'socket'); ws.onopen = note('socket')('loaded'); ws.onerror = note('socket')('failed'); } catch { tried.socket = 'failed'; }
                navigator.sendBeacon('$there' + 'beacon', 'x');""",
            )
            panel.until("all of them") { "Object.keys(tried).length === 7" }
            assertEquals(List(7) { "failed" }, JSONObject(panel.js("tried")).let { tried -> tried.keys().asSequence().map(tried::getString).toList() })
            for (to in listOf(there, "https://example.com/", "intent://cable#Intent;scheme=concurrent;end")) {
                panel.js("location.href = '$to'")
                panel.js("window.open('$to')")
            }
            panel.js("const f = document.createElement('form'); f.action = '$there'; f.method = 'post'; document.body.append(f); f.submit()")
            Thread.sleep(1_000)
            assertEquals("\"https://appassets.androidplatform.net/\"", panel.js("location.href"))
            assertEquals("true", panel.js("document.body.innerText.includes('Modo offline')"))
            assertTrue(panel.state.isAtLeast(Lifecycle.State.RESUMED))
        }
        assertEquals("Only the one of this test", 1, server.requestCount)
    }

    @Test
    fun thePageThatSetsUpAHubHasAChannelOfItsOwn() {
        val secret = "ch_" + "s".repeat(43)
        val request = Intent(context, WifiActivity::class.java).putExtra("word", LaunchWord.next(context)).putExtra("server", "https://${BuildConfig.CONCURRENT_HOST}")
            .putExtra("hub", "0b9f7c1e-2d3a-4b5c-8d6e-7f8091a2b3c4").putExtra("secret", secret).putExtra("to", "/devices").putExtra("language", "es").putExtra("theme", "dark")
        ActivityScenario.launch<WifiActivity>(request).use { page ->
            page.until("the page") { "typeof concurrentCable === 'object' && document.readyState === 'complete'" }
            assertEquals("\"undefined\"", page.js("typeof concurrentHub"))
            assertEquals("\"es dark\"", page.js("document.documentElement.lang + ' ' + document.documentElement.dataset.theme"))
            page.js("""window.heard = []; concurrentCable.onmessage = (e) => heard.push(e.data); concurrentCable.postMessage('{"hello":true}')""")
            page.until("the job") { "heard.some((m) => 'job' in JSON.parse(m))" }
            assertEquals("""{"job":{"domain":"${BuildConfig.CONCURRENT_HOST}","secret":"$secret"},"plugged":false}""", JSONArray(page.js("heard.filter((m) => 'job' in JSON.parse(m))")).getString(0))
            // Later, so that this has its answer before the page is gone.
            page.js("""setTimeout(() => concurrentCable.postMessage('{"leave":true}'), 300)""")
            repeat(50) { if (page.state != Lifecycle.State.DESTROYED) Thread.sleep(100) }
            assertEquals(Lifecycle.State.DESTROYED, page.state)
        }
    }

    @Test
    fun theBackButtonLeaves() {
        open("es", "auto").use { panel ->
            UiDevice.getInstance(InstrumentationRegistry.getInstrumentation()).pressBack()
            repeat(50) { if (panel.state != Lifecycle.State.DESTROYED) Thread.sleep(100) }
            assertEquals(Lifecycle.State.DESTROYED, panel.state)
        }
    }
}
