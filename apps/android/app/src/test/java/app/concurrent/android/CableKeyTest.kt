package app.concurrent.android

import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.CableTellWorker
import app.concurrent.android.cable.CableReturnActivity
import app.concurrent.android.data.WidgetKeyStore
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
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
import java.io.File
import java.time.Duration
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class CableKeyTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val secretA = "ck_" + "a".repeat(43)
    private val secretB = "ck_" + "b".repeat(43)
    private val site = "https://concurrent.sigterm.vodka"
    private lateinit var store: CableKeyStore

    @Before
    fun setUp() {
        prepareStores(context, XorCipher)
        store = CableKeyStore(context)
    }

    @After
    fun tearDown() = WidgetKeyStore.setTestCipherOverride(null)

    private fun view(worn: Boolean = true, paused: Boolean = false, until: String? = null) =
        JSONObject().put("id", "dev-1").put("name", "Collar").put("worn", worn).put("paused", paused).put("pausedUntil", until ?: JSONObject.NULL).toString()

    // The store

    @Test
    fun `keeps the keys encrypted and out of every backup`() {
        store.save(listOf(CableKey("dev-1", 420, secretA, site), CableKey("dev-2", 421, secretB, site)))
        assertEquals(listOf(420, 421), CableKeyStore(context).all().map { it.shocker })
        val file = File(context.noBackupFilesDir, "cable_keys.enc")
        assertTrue(file.exists())
        for (word in listOf(secretA, "dev-1", site)) assertFalse(file.readText(Charsets.ISO_8859_1).contains(word))
    }

    @Test
    fun `a second set-up takes the place of the first, and gives back its key and that of a device that lost its shocker`() {
        store.save(listOf(CableKey("dev-1", 420, secretA, site, view()), CableKey("dev-2", 421, secretB, site)))
        val again = "ck_" + "c".repeat(43)
        store.save(listOf(CableKey("dev-1", 421, again, site)))
        assertEquals(listOf(CableKey("dev-1", 421, again, site, view())), store.all())
        assertEquals(listOf(secretA, secretB), store.turnedOff().map { it.secret })
    }

    @Test
    fun `a keystore that fails for a moment costs no keys, and one that lost its key takes a new set-up`() {
        val fickle = FickleCipher()
        val store = CableKeyStore(context, fickle)
        store.save(listOf(CableKey("dev-1", 420, secretA, site)))
        fickle.blinks = 1
        store.save(listOf(CableKey("dev-2", 421, secretB, site)))
        assertEquals(listOf("dev-1", "dev-2"), store.all().map { it.device })
        fickle.blinks = 1
        store.refuse(listOf(CableKey("dev-3", 422, "ck_" + "c".repeat(43), site)))
        assertEquals(listOf("dev-1", "dev-2"), store.all().map { it.device })
        assertEquals(listOf("dev-3"), store.turnedOff().map { it.device })
        for (lose in listOf<() -> Unit>({ fickle.loseKey() }, { fickle.broken = true })) {
            lose()
            assertEquals(emptyList<CableKey>(), store.all())
            store.save(listOf(CableKey("dev-1", 420, secretB, site)))
            assertEquals(listOf(secretB), store.all().map { it.secret })
        }
    }

    @Test
    fun `the model of a shocker is kept, and what the released app stored has none`() {
        val file = File(context.noBackupFilesDir, "cable_keys.enc")
        file.writeBytes(XorCipher.encrypt("""{"keys":[{"device":"dev-1","shocker":420,"secret":"$secretA","server":"$site","unsent":"worn"}],"off":[]}""".toByteArray()))
        val old = CableKey("dev-1", 420, secretA, site, unsent = setOf("worn"))
        assertEquals(listOf(old), store.all())
        val new = CableKey("dev-2", 12345, secretB, site, model = "caixianlin")
        store.save(listOf(new))
        assertEquals(listOf(old, new), CableKeyStore(context).all())
    }

    @Test
    fun `a set-up with the other firmware leaves the keys of the first alone, also with the same number`() {
        store.save(listOf(CableKey("dev-1", 420, secretA, site)))
        store.save(listOf(CableKey("dev-2", 420, secretB, site, model = "caixianlin")))
        assertEquals(listOf("dev-1", "dev-2"), store.all().map { it.device })
        store.save(listOf(CableKey("dev-3", 420, "ck_" + "c".repeat(43), site, model = "caixianlin")))
        assertEquals(listOf("dev-1", "dev-3"), store.all().map { it.device })
        assertEquals(listOf("dev-2"), store.turnedOff().map { it.device })
    }

    @Test
    fun `turned off, a key is only kept to tell the server`() {
        store.save(listOf(CableKey("dev-1", 420, secretA, site), CableKey("dev-2", 421, secretB, site)))
        store.turnOff(store.all().filter { it.shocker == 420 })
        assertEquals(listOf("dev-2"), store.all().map { it.device })
        assertEquals(listOf("dev-1"), store.turnedOff().map { it.device })
        store.forget(store.turnedOff().single())
        assertEquals(emptyList<CableKey>(), store.turnedOff())
        assertEquals(listOf("dev-2"), store.all().map { it.device })
    }

    @Test
    fun `turned off offline and set up again, the server still hears that it was taken off`() {
        store.save(listOf(CableKey("dev-1", 420, secretA, site, view()).changed(JSONObject("""{"worn":false}"""))))
        store.turnOff(store.all())
        store.refuse(listOf(CableKey("dev-1", 420, "ck_" + "d".repeat(43), site)))
        store.save(listOf(CableKey("dev-1", 420, secretB, site)))
        assertEquals("""{"worn":false}""", store.all().single().toTell(JSONObject(view())).toString())
        // And once more, with the mode still on. Only the new key has something to tell.
        store.save(listOf(CableKey("dev-1", 420, "ck_" + "e".repeat(43), site)))
        assertEquals(setOf("worn"), store.all().single().unsent)
        assertEquals(emptySet<String>(), store.turnedOff().last { it.secret == secretB }.unsent)
    }

    @Test
    fun `a change made offline does to the device what the server does`() {
        val cases = JSONArray(File("../../../packages/core/test/cases/device-change.json").readText())
        for (case in List(cases.length(), cases::getJSONObject)) {
            fun viewOf(side: String) = case.getJSONObject(side).let { view(it.getBoolean("worn"), it.getBoolean("paused"), if (it.isNull("pausedUntil")) null else it.getString("pausedUntil")) }
            assertEquals(case.getString("name"), viewOf("after"), CableKey("dev-1", 420, secretA, site, viewOf("before")).changed(case.getJSONObject("change")).view)
        }
    }

    @Test
    fun `only what holds others back is told to the server`() {
        fun told(change: String, before: String = view(), server: String = before) =
            CableKey("dev-1", 420, secretA, site, before).changed(JSONObject(change)).toTell(JSONObject(server))?.toString()
        val (soon, later) = listOf(1L, 2L).map { Instant.now().plus(Duration.ofHours(it)).toString() }
        val past = Instant.now().minusSeconds(60).toString()

        assertNull(CableKey("dev-1", 420, secretA, site, view(worn = false)).toTell(JSONObject(view())))
        assertEquals("""{"worn":false}""", told("""{"worn":false}"""))
        assertNull(told("""{"worn":true}""", before = view(worn = false)))
        assertNull(told("""{"worn":false}""", server = view(worn = false)))
        assertEquals("""{"paused":true}""", told("""{"paused":true}"""))
        assertEquals("""{"pausedUntil":"$soon"}""", told("""{"pausedUntil":"$soon"}"""))
        assertNull(told("""{"paused":false}""", before = view(paused = true)))
        // One that is over by now.
        assertNull(told("""{"pausedUntil":"$past"}"""))
        assertNull(told("""{"pausedUntil":"$past"}""", server = view(paused = true)))
        // Somebody paused it on the server meanwhile: the longer one counts.
        assertNull(told("""{"pausedUntil":"$soon"}""", server = view(paused = true)))
        assertNull(told("""{"pausedUntil":"$soon"}""", server = view(paused = true, until = later)))
        assertEquals("""{"pausedUntil":"$later"}""", told("""{"pausedUntil":"$later"}""", server = view(paused = true, until = soon)))
        // Taking it off ends a pause that had an end, as in the server, and leaves one without.
        assertEquals("""{"worn":false}""", told("""{"worn":false}""", before = view(paused = true, until = soon)))
        val off = CableKey("dev-1", 420, secretA, site, view(paused = true, until = soon)).changed(JSONObject("""{"worn":false}"""))
        assertFalse(JSONObject(off.view!!).getBoolean("paused"))
        val held = CableKey("dev-1", 420, secretA, site, view()).changed(JSONObject("""{"paused":true}""")).changed(JSONObject("""{"worn":false}"""))
        assertEquals("""{"worn":false,"paused":true}""", held.toTell(JSONObject(view())).toString())
    }

    @Test
    fun `the server is told what changed, with or without the mode, and then that the mode is off`() {
        val server = MockWebServer().apply { start() }
        try {
            val origin = server.url("/").toString().trimEnd('/')
            val taken = JSONObject("""{"worn":false}""")
            store.save(listOf(CableKey("dev-1", 420, secretA, origin, view()).changed(taken), CableKey("dev-2", 421, secretB, origin)))
            // Nothing is there but the page of some Wi-Fi.
            server.enqueue(MockResponse().setBody("<html>"))
            assertFalse(runBlocking { CableTellWorker.tell(store) })
            server.enqueue(MockResponse().setBody(view()))
            server.enqueue(MockResponse().setBody(view(worn = false)))
            assertTrue(runBlocking { CableTellWorker.tell(store) })
            assertEquals(CableKey("dev-1", 420, secretA, origin, view(worn = false)), store.all().first())

            store.update(secretA) { it.copy(view = view()).changed(taken) }
            store.turnOff(store.all())
            // Out of reach for the first, and the second is already unknown.
            server.enqueue(MockResponse().setResponseCode(503))
            server.enqueue(MockResponse().setResponseCode(401))
            assertFalse(runBlocking { CableTellWorker.tell(store) })
            assertEquals(listOf("dev-1"), store.turnedOff().map { it.device })
            server.enqueue(MockResponse().setBody(view()))
            server.enqueue(MockResponse().setBody(view(worn = false)))
            server.enqueue(MockResponse().setResponseCode(204))
            assertTrue(runBlocking { CableTellWorker.tell(store) })
            assertEquals(emptyList<CableKey>(), store.turnedOff())
            val asked = List(server.requestCount) { server.takeRequest() }
            val one = "/api/v1/devices/dev-1"
            assertEquals(
                listOf("GET $one", "GET $one", "PATCH $one", "GET $one", "DELETE /api/v1/devices/dev-2/keys/self", "GET $one", "PATCH $one", "DELETE $one/keys/self"),
                asked.map { "${it.method} ${it.path}" },
            )
            assertEquals("""{"worn":false}""", asked[6].body.readUtf8())
            assertEquals("Bearer $secretA", asked[7].getHeader("Authorization"))
        } finally {
            server.shutdown()
        }
    }

    // The way back from the page

    private fun answer(state: String?, server: String? = site, keys: String? = """[{"device":"dev-1","shocker":420,"key":"$secretA"}]""") {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://cable")).putExtra("state", state).putExtra("server", server).putExtra("keys", keys)
            .putExtra("language", "es").putExtra("theme", "dark").putExtra("vision", "cvd")
        Robolectric.buildActivity(CableReturnActivity::class.java, intent).create()
    }
    /** What the app opened last. */
    private fun opened() = shadowOf(context as Application).nextStartedActivity?.action

    @Test
    fun `takes the keys of the set-up it asked for, once`() {
        val state = store.beginSetUp()
        assertTrue(state, Regex("[\\w-]{16,128}").matches(state))
        answer(state)
        assertEquals(listOf(CableKey("dev-1", 420, secretA, site)), store.all())
        assertEquals("es", AppLanguage.of(context))
        assertEquals("dark", store.theme)
        assertEquals("cvd", AppColours.of(context))
        // The way back was tapped twice.
        answer(state)
        assertEquals(emptyList<CableKey>(), store.turnedOff())
        answer(state, keys = """[{"device":"dev-1","shocker":420,"key":"$secretB"}]""")
        assertEquals(secretA, store.all().single().secret)
    }

    @Test
    fun `takes the keys for a hub with OpenShock, with the model of each shocker`() {
        // Two models may have the same number.
        answer(store.beginSetUp(), keys = """[{"device":"dev-1","shocker":65535,"key":"$secretA","model":"caixianlin"},{"device":"dev-2","shocker":65535,"key":"$secretB","model":"d80"}]""")
        assertEquals(listOf(CableKey("dev-1", 65535, secretA, site, model = "caixianlin"), CableKey("dev-2", 65535, secretB, site, model = "d80")), store.all())
        answer(store.beginSetUp(), keys = """[{"device":"dev-3","shocker":420,"key":"ck_${"c".repeat(43)}","model":null}]""")
        assertEquals(null, store.all().last().model)
    }

    @Test
    fun `gives back the keys of a set-up that is late or is not the last one, and opens it again`() {
        store.beginSetUp(System.currentTimeMillis() - 16 * 60_000).let(::answer)
        assertEquals(emptyList<CableKey>(), store.all())
        assertEquals(listOf(CableKey("dev-1", 420, secretA, site)), store.turnedOff())
        assertEquals(LauncherActivity.SET_UP, opened())
        val first = store.beginSetUp()
        store.beginSetUp()
        answer(first, keys = """[{"device":"dev-1","shocker":420,"key":"$secretB"}]""")
        assertEquals(listOf(secretA, secretB), store.turnedOff().map { it.secret })
        assertEquals(LauncherActivity.SET_UP, opened())
        // One from another server is not even kept.
        answer(first, server = "https://evil.example", keys = """[{"device":"dev-1","shocker":420,"key":"ck_${"e".repeat(43)}"}]""")
        assertEquals(2, store.turnedOff().size)
        assertNull(opened())
    }

    @Test
    fun `ignores an answer that nobody asked for, that is late or from another server`() {
        answer("a".repeat(32))
        val state = store.beginSetUp()
        for (wrong in listOf(null, "", state.dropLast(1), state + "a")) answer(wrong)
        for (wrong in listOf(null, "https://evil.example", "http://concurrent.sigterm.vodka", "$site/path", "https://concurrent.sigterm.vodka@evil.example")) answer(state, server = wrong)
        assertEquals(emptyList<CableKey>(), store.all())
        assertFalse(store.endSetUp(state, System.currentTimeMillis() + 16 * 60_000))
        // None of them used it up.
        answer(state)
        assertEquals(1, store.all().size)
    }

    @Test
    fun `ignores keys that are not what the page makes`() {
        val state = store.beginSetUp()
        val good = """{"device":"dev-1","shocker":420,"key":"$secretA"}"""
        val wrong = listOf(
            null, "", "{", "[]", "{}", "[1]", "[$good", """[{"device":"dev-1","shocker":420}]""",
            good.replace("dev-1", "../dev-1"), good.replace("420", "-1"), good.replace("420", "\"420\""), good.replace("420", "4.5"), good.replace("420", "99999999999"),
            good.replace("}", ""","model":"light\"}"}"""), good.replace("}", ""","model":""}"""), good.replace("}", ""","model":7}"""), good.replace("420", "65536").replace("}", ""","model":"d80"}"""),
            good.replace(secretA, "ck_short"), good.replace("ck_a", "ck_\\n"), good.replace("ck_a", "ck_ñ"),
        ).map { if (it != null && it.startsWith("{\"")) "[$it]" else it }
        for (keys in wrong + "[$good,$good]" + List(17) { good }.toString()) answer(state, keys = keys)
        assertEquals(emptyList<CableKey>(), store.all())
        answer(state)
        assertEquals(1, store.all().size)
    }
}
