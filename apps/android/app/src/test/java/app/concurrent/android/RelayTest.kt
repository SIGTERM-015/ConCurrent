package app.concurrent.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.cable.Address
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.Relay
import app.concurrent.android.data.KeyCipher
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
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
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList

/** The hub and the sockets together, against a server that is really there. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RelayTest {
    private object Plain : KeyCipher {
        override fun encrypt(plaintext: ByteArray) = plaintext
        override fun decrypt(ciphertext: ByteArray) = ciphertext
    }

    /** The server's end of a socket. */
    private class Phone(val device: String) : WebSocketListener() {
        lateinit var socket: WebSocket
        val said = CopyOnWriteArrayList<String>()
        @Volatile var closed: Int? = null

        override fun onMessage(webSocket: WebSocket, text: String) { said += text }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            closed = code
            webSocket.close(code, null)
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { closed = closed ?: 1006 }
    }

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val store = CableKeyStore(context, Plain)
    private val server = MockWebServer()
    private val asked = CopyOnWriteArrayList<String>()
    private val phones = CopyOnWriteArrayList<Phone>()
    /** What the server says instead, by the end of the address. */
    private val refusals = mutableMapOf<String, Int>()
    private val sent = mutableListOf<String>()
    /** The hub with OpenShock takes no order. */
    private var refuses = false
    /** How far the clock of the server is behind that of the phone. Null when it does not say its clock. */
    @Volatile private var behind: Long? = 0
    private lateinit var relay: Relay
    /** How the server has each device. */
    private val views = listOf("dev-1", "dev-2").associateWith {
        JSONObject().put("id", it).put("name", "Collar $it").put("worn", true).put("paused", false).put("pausedUntil", JSONObject.NULL)
    }
    private var unsent = 0

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!.removePrefix("/api/v1/devices/")
                val body = request.body.readUtf8()
                asked += "${request.method} $path $body".trim()
                if (request.getHeader("Authorization") != "Bearer " + secretOf(path.substringBefore('/'))) return MockResponse().setResponseCode(401)
                refusals[path]?.let { return MockResponse().setResponseCode(it) }
                if (!path.endsWith("/cable")) {
                    val view = views.getValue(path.substringBefore('/'))
                    if (request.method == "PATCH") JSONObject(body).let { change -> for (name in change.keys()) view.put(name, change.get(name)) }
                    return MockResponse().setBody(view.toString())
                }
                val phone = Phone(path.substringBefore('/'))
                return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        phone.socket = webSocket
                        behind?.let { webSocket.send(clock(it)) }
                        webSocket.send("""{"type":"access"}""")
                        phones += phone
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) = phone.onMessage(webSocket, text)
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = phone.onClosing(webSocket, code, reason)
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = phone.onFailure(webSocket, t, response)
                })
            }
        }
        server.start()
        val origin = server.url("/").toString().trimEnd('/')
        store.save(listOf(CableKey("dev-1", 420, secretOf("dev-1"), origin), CableKey("dev-2", 421, secretOf("dev-2"), origin)))
        val handler = Handler(Looper.getMainLooper())
        relay = Relay(store, handler, SystemClock::elapsedRealtime, { line ->
            sent += line
            // As each firmware does.
            handler.post { say(if (!line.startsWith("\$rftransmit ")) "Received JSON: $line" else if (refuses) "\$SYS\$|Error|Failed to send command" else "\$SYS\$|Success|Command sent") }
        }, {}) { unsent++ }
    }

    @After
    fun tearDown() {
        relay.close()
        server.shutdown()
    }

    private fun secretOf(device: String) = "ck_" + device.last().toString().repeat(43)
    private fun say(line: String) = relay.hub.heard((line + "\n").toByteArray())
    private fun plug(vararg shockers: Int, connected: Boolean = true) =
        say("""TERMINALINFO: {"version":"3.1.4","type":3,"connected":$connected,"shockers":[${shockers.joinToString { """{"id":$it,"paused":false}""" }}],"networks":[{"password":"hunter2"}],"otk":"pairing"}""")

    /** Lets the app work, with its clock as fast as the real one, until something is true. */
    private fun until(what: String, seconds: Int = 5, true_: () -> Boolean) {
        repeat(seconds * 100) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(10))
            if (true_()) return
            Thread.sleep(10)
        }
        throw AssertionError("$what: not in $seconds s. Asked $asked, sent $sent")
    }
    /** The same for what takes many seconds, with the clock of the app ten times as fast. */
    private fun untilLater(what: String, true_: () -> Boolean) {
        repeat(600) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            if (true_()) return
            Thread.sleep(10)
        }
        throw AssertionError("$what: not in a minute. Asked $asked, sent $sent")
    }
    private fun pass(ms: Long) {
        repeat((ms / 100).toInt()) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            Thread.sleep(2)
        }
    }
    /** Much time at once. */
    private fun leap(minutes: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(minutes))
    private fun phoneOf(device: String): Phone {
        until("the socket of $device") { phones.any { it.device == device && it.closed == null } }
        return phones.last { it.device == device }
    }
    private fun connected(vararg shockers: Int = intArrayOf(420, 421)) {
        plug(*shockers)
        // The device is read after the clock of the server came. A leap in time before that makes it late.
        until("connected") { relay.connected && shockers.all { "GET dev-${it - 419}" in asked } }
        sent.clear()
    }
    private fun cables() = asked.filter { it.endsWith("/cable") }
    private fun clock(behind: Long = 0) = """{"type":"clock","at":${SystemClock.elapsedRealtime() - behind}}"""
    private fun pulse(n: Int, level: Int, at: Long = SystemClock.elapsedRealtime(), ms: Int = 1000) = """{"type":"pulse","n":$n,"mode":"vibrate","intensity":$level,"ms":$ms,"at":$at}"""
    private fun vibrate(id: Int, level: Int) = """{"cmd":"operate","value":{"id":$id,"op":"vibrate","duration":1000,"intensity":$level}}"""
    private fun late(n: Int) = """{"n":$n,"ok":false,"why":"late"}"""
    private fun end(id: Int) = """{"cmd":"operate","value":{"id":$id,"op":"end","duration":0}}"""

    @Test
    fun `there is a socket only while the hub is ready, and only for the shockers that it has`() {
        relay.reload()
        pass(3_000)
        assertEquals(emptyList<String>(), cables())
        // It says what it has long before its radio is on.
        plug(420, connected = false)
        pass(3_000)
        assertEquals(emptyList<String>(), cables())
        assertEquals(listOf("dev-1"), relay.these.map { it.device })
        say("Transmitter task going sleepy sleep")
        until("connected") { relay.connected }
        pass(1_000)
        assertEquals(listOf("GET dev-1/cable"), cables())
        say("rst:0x1 (POWERON_RESET)")
        until("closed") { phones.single().closed == 1000 }
        assertFalse(relay.connected)
        plug(420, 421)
        until("connected again") { relay.connected }
        assertEquals(listOf("GET dev-1/cable", "GET dev-1/cable", "GET dev-2/cable"), cables().sorted())
    }

    @Test
    fun `an order goes to its shocker, and the answer says that the hub took it`() {
        connected()
        val phone = phoneOf("dev-2")
        phone.socket.send(pulse(1, 30))
        phone.socket.send("""{"type":"stop","n":2}""")
        until("answers") { phone.said.size == 2 }
        assertEquals(listOf(vibrate(421, 30), end(421)), sent)
        assertEquals(listOf("""{"n":1,"ok":true}""", """{"n":2,"ok":true}"""), phone.said)
        assertEquals(emptyList<String>(), phoneOf("dev-1").said)
    }

    @Test
    fun `a pulse that is not in the contract is refused`() {
        connected(420)
        val phone = phoneOf("dev-1")
        val now = SystemClock.elapsedRealtime()
        phone.socket.send(pulse(0, 30, now, ms = 15))
        phone.socket.send(pulse(1, 30, now, ms = 1001))
        phone.socket.send(pulse(2, 101, now))
        phone.socket.send(pulse(3, 30, now).replace("vibrate", "burn"))
        phone.socket.send(pulse(4, 30, now).replace("pulse", "play"))
        until("answers") { phone.said.size == 5 }
        assertEquals((0..4).map { """{"n":$it,"ok":false}""" }, phone.said)
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun `what comes down the socket is played or refused as in the web app`() {
        val cases = JSONArray(File("../../../packages/core/test/cases/cable-messages.json").readText())
        val key = store.all().first { it.device == "dev-1" }
        for (case in List(cases.length(), cases::getJSONObject)) {
            val name = case.getString("name")
            val piShock = case.getString("hub") == "pishock"
            relay.hub.quit()
            relay.hub.lost()
            // Another set-up, so that nothing is left of the shocker of the last case.
            store.forget(key)
            relay.reload()
            store.save(listOf(if (piShock) key else key.copy(shocker = 9, model = "caixianlin")))
            relay.reload()
            until("closed") { phones.all { it.closed != null } }
            if (piShock) plug(420) else say("    Board:  Pishock-2023")
            val phone = phoneOf("dev-1")
            until("connected") { relay.connected }
            sent.clear()
            val messages = case.getJSONArray("messages")
            var n = 0
            for (message in List(messages.length(), messages::getJSONObject)) {
                val answered = n
                if (message.getString("type") != "radio") message.put("n", ++n)
                if (message.has("at")) message.put("at", SystemClock.elapsedRealtime() - if (message.getString("at") == "late") 2_000 else 0)
                phone.socket.send(message.toString())
                // One after the other: a pulse waits for the one before, and a newer one would take its place.
                if (n > answered) until("$name: answer $n") { phone.said.size == n }
            }
            val answers = case.getJSONArray("answers")
            assertEquals(name, List(answers.length()) { if (answers.get(it) == "late") late(it + 1) else """{"n":${it + 1},"ok":${answers.getBoolean(it)}}""" }, phone.said)
            val expected = case.getJSONArray("sent")
            assertEquals(name, List(expected.length(), expected::getString), sent)
        }
    }

    @Test
    fun `a pulse that the network held back is dropped, whatever the clock of the server says`() {
        behind = 3_600_000
        connected(420)
        val phone = phoneOf("dev-1")
        phone.socket.send(pulse(1, 21, SystemClock.elapsedRealtime() - 3_600_000))
        until("the first") { phone.said.size == 1 }
        val now = SystemClock.elapsedRealtime() - 3_600_000
        phone.socket.send(pulse(2, 22, now - 1_000))
        until("the second") { phone.said.size == 2 }
        phone.socket.send(pulse(3, 23, now - 2_500))
        until("the third") { phone.said.size == 3 }
        assertEquals(listOf("""{"n":1,"ok":true}""", """{"n":2,"ok":true}""", late(3)), phone.said)
        assertEquals(listOf(vibrate(420, 21), vibrate(420, 22)), sent)
    }

    @Test
    fun `the first pulse on a socket can be too late as well`() {
        connected(420)
        val phone = phoneOf("dev-1")
        val ordered = SystemClock.elapsedRealtime()
        pass(12_000)
        phone.socket.send(pulse(1, 30, ordered))
        until("the answer") { phone.said.size == 1 }
        assertEquals(listOf(late(1)), phone.said)
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun `after a stop here a pulse that comes late is refused, so that it does not go over the other way`() {
        connected(420)
        val phone = phoneOf("dev-1")
        refusals["dev-1/stop"] = 502
        relay.stop()
        phone.socket.send(pulse(1, 30, SystemClock.elapsedRealtime() - 2_500))
        until("the answer") { phone.said.size == 1 }
        assertEquals(listOf("""{"n":1,"ok":false}"""), phone.said)
    }

    @Test
    fun `no pulse is taken before the server says its clock, and another socket opens when that is late`() {
        behind = null
        connected(420)
        val first = phoneOf("dev-1")
        first.socket.send(pulse(1, 30))
        until("the answer") { first.said.size == 1 }
        assertEquals(listOf(late(1)), first.said)
        val now = clock()
        pass(2_000)
        behind = 0
        first.socket.send(now)
        until("another one") { phones.size == 2 && relay.connected }
        until("the first closed") { first.closed == 1000 }
        phones.last().socket.send(pulse(1, 40))
        until("the pulse") { phones.last().said.size == 1 }
        assertEquals(vibrate(420, 40), sent.last())
        assertFalse(sent.contains(vibrate(420, 30)))
    }

    @Test
    fun `when a socket goes, its shocker is stopped and another socket opens`() {
        connected()
        val first = phoneOf("dev-1")
        first.socket.send(pulse(1, 30))
        until("the pulse") { first.said.size == 1 }
        first.socket.close(1011, null)
        until("the stop") { sent.last() == end(420) }
        until("another one") { phones.count { it.device == "dev-1" } == 2 && relay.connected }
        assertFalse(sent.contains(end(421)))
        assertEquals(1, phones.count { it.device == "dev-2" })
    }

    @Test
    fun `it waits longer after each try, up to ten seconds, and not at all when the network is back`() {
        refusals["dev-1/cable"] = 503
        plug(420)
        pass(60_000)
        // At 0, 0.5, 1.5, 3.5, 7.5, 15.5, and then every ten.
        assertEquals(10.0, cables().size.toDouble(), 1.0)
        refusals.clear()
        relay.online()
        until("connected", seconds = 1) { relay.connected }
    }

    @Test
    fun `on another network the sockets open again, and what was on is stopped`() {
        connected(420)
        val first = phoneOf("dev-1")
        first.socket.send(pulse(1, 30))
        until("the pulse") { first.said.size == 1 }
        relay.online()
        until("another one") { phones.size == 2 && relay.connected }
        assertEquals(listOf(vibrate(420, 30), end(420)), sent)
        until("the first closed") { first.closed == 1000 }
    }

    @Test
    fun `a key that was taken back ends the mode for its device only`() {
        connected()
        val phone = phoneOf("dev-1")
        phone.socket.send(pulse(1, 30))
        until("the pulse") { phone.said.size == 1 }
        phone.socket.close(4403, null)
        until("the key is gone") { store.all().map { it.device } == listOf("dev-2") }
        assertEquals(end(420), sent.last())
        pass(15_000)
        assertEquals(1, cables().count { it == "GET dev-1/cable" })
        assertTrue(relay.connected)
        assertEquals(emptyList<CableKey>(), store.turnedOff())
    }

    @Test
    fun `a key that the server does not know ends the mode too`() {
        refusals["dev-1/cable"] = 401
        plug(420, 421)
        until("the key is gone") { store.all().map { it.device } == listOf("dev-2") }
        pass(15_000)
        assertEquals(1, cables().count { it == "GET dev-1/cable" })
    }

    @Test
    fun `the button stops at once, tells the server, and drops what still comes for five seconds at most`() {
        connected(420)
        val phone = phoneOf("dev-1")
        refusals["dev-1/stop"] = 502
        phone.socket.send(pulse(1, 30))
        until("the pulse") { phone.said.size == 1 }
        relay.stop()
        assertEquals(end(420), sent.last())
        until("told") { asked.contains("POST dev-1/stop") }
        phone.socket.send(pulse(2, 31))
        until("refused") { phone.said.size == 2 }
        assertEquals("""{"n":2,"ok":false}""", phone.said.last())
        until("tried again") { relay.stopUnconfirmed }
        assertEquals(3, asked.count { it == "POST dev-1/stop" })
        pass(5_000)
        phone.socket.send(pulse(3, 32))
        until("taken") { phone.said.size == 3 }
        assertEquals("""{"n":3,"ok":true}""", phone.said.last())

        refusals.clear()
        relay.stop()
        until("confirmed") { !relay.stopUnconfirmed }
        assertEquals(4, asked.count { it == "POST dev-1/stop" })
        phone.socket.send(pulse(4, 33))
        until("taken again") { phone.said.size == 4 }
        assertEquals("""{"n":4,"ok":true}""", phone.said.last())
    }

    @Test
    fun `a stop that nobody confirmed is over once the server says that nothing is on`() {
        connected(420)
        refusals["dev-1/stop"] = 503
        refusals["dev-1/state"] = 503
        relay.stop()
        until("not confirmed") { relay.stopUnconfirmed }
        untilLater("asked how it is") { "GET dev-1/state" in asked }
        // Over Wi-Fi it goes on.
        views.getValue("dev-1").put("mode", "vibrate")
        refusals.clear()
        asked.clear()
        untilLater("asked again") { asked.count { it == "GET dev-1/state" } >= 2 }
        assertTrue(relay.stopUnconfirmed)
        views.getValue("dev-1").put("mode", JSONObject.NULL)
        untilLater("over") { !relay.stopUnconfirmed }
        assertEquals(emptyList<String>(), asked.filter { it.endsWith("/stop") })
    }

    @Test
    fun `turned off, the hub is stopped, the sockets close and the keys wait to be given back`() {
        connected()
        val phone = phoneOf("dev-1")
        phone.socket.send(pulse(1, 30))
        until("the pulse") { phone.said.size == 1 }
        relay.turnOff()
        assertTrue(sent.contains(end(420)))
        until("closed") { phones.all { it.closed == 1000 } }
        assertEquals(emptyList<CableKey>(), store.all())
        assertEquals(listOf("dev-1", "dev-2"), store.turnedOff().map { it.device })
        pass(15_000)
        assertEquals(2, cables().size)
    }

    // A hub with OpenShock

    /** The second device is on it, and the first one is on a PiShock that is not here. */
    private fun openShock() {
        store.save(listOf(store.all().last().copy(shocker = 12345, model = "caixianlin")))
        relay.reload()
        say("    Board:  Pishock-2023")
        until("connected") { relay.connected && "GET dev-2" in asked }
    }
    private fun transmit(type: String, level: Int, ms: Int) = "\$rftransmit {\"model\":\"caixianlin\",\"id\":12345,\"type\":\"$type\",\"intensity\":$level,\"durationMs\":$ms}"

    @Test
    fun `with OpenShock the devices are those whose key has a model, and their orders go out in its words`() {
        openShock()
        assertEquals(listOf("dev-2"), relay.these.map { it.device })
        val phone = phoneOf("dev-2")
        phone.socket.send(pulse(1, 30))
        phone.socket.send(pulse(2, 31, ms = 299))
        phone.socket.send("""{"type":"stop","n":3}""")
        until("answers") { phone.said.size == 3 }
        assertEquals(setOf("""{"n":1,"ok":true}""", """{"n":2,"ok":false}""", """{"n":3,"ok":true}"""), phone.said.toSet())
        assertEquals(listOf(transmit("vibrate", 30, 1000), transmit("stop", 0, 300)), sent)
        pass(3_000)
        assertEquals(listOf("GET dev-2/cable"), cables())
        // PiShock again, and with it the other device.
        relay.hub.quit()
        relay.hub.lost()
        plug(420)
        until("the other one") { relay.connected }
        assertEquals(listOf("dev-1"), relay.these.map { it.device })
        until("closed") { phone.closed == 1000 }
    }

    @Test
    fun `a shocker is called as the server says from the next order on, over the same socket and after a restart`() {
        openShock()
        val phone = phoneOf("dev-2")
        phone.socket.send("""{"type":"radio","shocker":40123,"model":"petrainer998dr"}""")
        phone.socket.send(pulse(1, 30))
        until("the answer") { phone.said.size == 1 }
        assertEquals("""{"n":1,"ok":true}""", phone.said.single())
        assertEquals("\$rftransmit {\"model\":\"petrainer998dr\",\"id\":40123,\"type\":\"vibrate\",\"intensity\":30,\"durationMs\":1000}", sent.last())
        // What cannot go into an order is no name.
        for (wrong in listOf("""{"type":"radio","shocker":70000,"model":"d80"}""", """{"type":"radio","shocker":1,"model":"d80\"}"}""", """{"type":"radio"}""")) phone.socket.send(wrong)
        pass(300)
        assertEquals(Address(40123, "petrainer998dr"), store.all().last().address)
        assertEquals(1, phones.size)
        assertNull(phone.closed)
    }

    @Test
    fun `an order that OpenShock refuses is answered so, and the socket stays`() {
        openShock()
        refuses = true
        val phone = phoneOf("dev-2")
        phone.socket.send(pulse(1, 30))
        until("the answer") { phone.said.size == 1 }
        assertEquals(listOf("""{"n":1,"ok":false}"""), phone.said)
        pass(3_000)
        assertTrue(relay.connected)
        refuses = false
        phone.socket.send(pulse(2, 31))
        until("the next") { phone.said.size == 2 }
        assertEquals("""{"n":2,"ok":true}""", phone.said.last())
        assertEquals(1, phones.size)
    }

    @Test
    fun `the panel drives a hub with OpenShock too`() {
        openShock()
        until("known") { store.all().last().view != null }
        for (path in listOf("dev-1", "dev-2", "dev-2/cable")) refusals[path] = 503
        val page = Page().also { relay.show(it, visible = true, front = true) }
        assertEquals(true, page.online().toMap()["dev-2"])
        sent.clear()
        relay.heard(page, """{"device":"dev-2","order":${pulse(1, 40)}}""")
        until("the answer") { page.heard.last() == """{"device":"dev-2","answer":{"n":1,"ok":true}}""" }
        relay.show(page, visible = true, front = false)
        assertEquals(listOf(transmit("vibrate", 40, 1000), transmit("stop", 0, 300)), sent)
    }

    // The offline panel

    private inner class Page : Relay.Panel {
        val heard = mutableListOf<String>()
        var left = 0
        override fun post(message: String) { heard += message }
        override fun leave() { left++ }
        fun online() = JSONObject(heard.last { "devices" in it }).getJSONArray("devices").let { all -> List(all.length()) { i -> all.getJSONObject(i).let { it.getString("id") to it.getBoolean("online") } } }
    }
    /** The server is gone, and was there before. */
    private fun offline(): Page {
        connected()
        pass(300)
        until("both are known") { store.all().all { it.view != null } }
        for (path in listOf("dev-1", "dev-2", "dev-1/cable", "dev-2/cable")) refusals[path] = 503
        return Page().also { relay.show(it, visible = true, front = true) }
    }

    @Test
    fun `while the panel is open it is the only one that sends`() {
        val page = offline()
        until("the sockets close") { phones.all { it.closed == 1000 } }
        relay.heard(page, """{"hello":true}""")
        assertEquals(listOf("dev-1" to true, "dev-2" to true), page.online())
        // Also when the server, or the app that stored the device, did not know of ways.
        assertEquals("""[{"way":"usb","online":true}]""", JSONObject(page.heard.last()).getJSONArray("devices").getJSONObject(0).get("ways").toString())
        sent.clear()
        relay.heard(page, """{"device":"dev-1","order":${pulse(7, 40)}}""")
        until("the answer") { page.heard.last() == """{"device":"dev-1","answer":{"n":7,"ok":true}}""" }
        assertEquals(listOf(vibrate(420, 40)), sent)
        say("rst:0x1 (POWERON_RESET)")
        assertEquals(listOf("dev-1" to false, "dev-2" to false), page.online())
        val before = cables().size
        plug(420)
        pass(12_000)
        assertEquals(listOf("dev-1" to true, "dev-2" to false), page.online())
        assertEquals(before, cables().size)
    }

    @Test
    fun `out of sight the panel is stopped, and what it still sends is refused`() {
        val page = offline()
        relay.heard(page, """{"device":"dev-1","order":${pulse(1, 40)}}""")
        until("the pulse") { sent.contains(vibrate(420, 40)) }
        relay.show(page, visible = true, front = false)
        until("the stop") { sent.contains(end(420)) }
        sent.clear()
        relay.heard(page, """{"device":"dev-1","order":${pulse(2, 41)}}""")
        assertEquals("""{"device":"dev-1","answer":{"n":2,"ok":false}}""", page.heard.last())
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun `what was changed offline reaches the server before a socket opens`() {
        val page = offline()
        assertEquals(0, unsent)
        relay.heard(page, """{"device":"dev-1","change":{"worn":false}}""")
        assertEquals(1, unsent)
        assertFalse(JSONObject(store.all().first().view!!).getBoolean("worn"))
        assertFalse(JSONObject(page.heard.last()).getJSONArray("devices").getJSONObject(0).getBoolean("worn"))
        relay.show(page, visible = false, front = false)
        asked.clear()
        pass(3_000)
        // It cannot be told, so nobody can send either.
        assertEquals(emptyList<String>(), cables().filter { "dev-1" in it })
        assertTrue(asked.contains("GET dev-1"))
        refusals.clear()
        asked.clear()
        relay.online()
        until("connected") { relay.connected }
        // One that was on its way when the list was cleared may be in it too.
        val mine = asked.filter { "dev-1" in it }.distinct()
        assertEquals(listOf("GET dev-1", """PATCH dev-1 {"worn":false}""", "GET dev-1/cable"), mine.take(3))
        assertEquals(emptySet<String>(), store.all().first().unsent)
    }

    @Test
    fun `putting it on offline counts only there, also when the hub comes back much later`() {
        views.getValue("dev-1").put("worn", false)
        val page = offline()
        relay.heard(page, """{"device":"dev-1","change":{"worn":true}}""")
        assertTrue(JSONObject(page.heard.last()).getJSONArray("devices").getJSONObject(0).getBoolean("worn"))
        say("rst:0x1 (POWERON_RESET)")
        relay.show(page, visible = false, front = false)
        refusals.clear()
        pass(60_000)
        asked.clear()
        plug(420)
        until("connected") { relay.connected }
        assertEquals(emptyList<String>(), asked.filter { it.startsWith("PATCH") })
        assertFalse(views.getValue("dev-1").getBoolean("worn"))
        until("known") { !JSONObject(store.all().first().view!!).getBoolean("worn") }
    }

    @Test
    fun `the server coming back changes nothing under the panel, and is told what holds others back`() {
        views.getValue("dev-1").put("worn", false)
        val page = offline()
        relay.heard(page, """{"device":"dev-1","change":{"worn":true}}""")
        relay.heard(page, """{"device":"dev-2","change":{"paused":true}}""")
        refusals.clear()
        asked.clear()
        repeat(8) {
            relay.heard(page, """{"device":"dev-1","order":${pulse(it, 40)}}""")
            pass(1_000)
        }
        assertEquals(listOf("""PATCH dev-2 {"paused":true}"""), asked.filter { it.startsWith("PATCH") })
        assertTrue(JSONObject(page.heard.last { "devices" in it }).getJSONArray("devices").getJSONObject(0).getBoolean("worn"))
        until("back") { page.left == 1 }
    }

    @Test
    fun `what the server says of the device is read when it changes, for the panel`() {
        connected()
        until("known") { store.all().all { it.view != null } }
        views.getValue("dev-1").put("worn", false)
        phoneOf("dev-1").socket.send("""{"type":"access"}""")
        until("read") { !JSONObject(store.all().first().view!!).getBoolean("worn") }
        assertEquals(emptyList<String>(), phoneOf("dev-1").said)
    }

    @Test
    fun `after an hour without an order another socket compares the clocks again`() {
        connected(420)
        leap(50)
        phoneOf("dev-1").socket.send(pulse(1, 30))
        until("the pulse") { phones.single().said.size == 1 }
        leap(50)
        assertEquals(1, phones.size)
        leap(11)
        until("another one") { phones.size == 2 && relay.connected }
        until("the first closed") { phones.first().closed == 1000 }
    }

    @Test
    fun `it goes back to the web app when the server is there and nothing was sent for three seconds`() {
        val page = offline()
        pass(10_000)
        assertEquals(0, page.left)
        refusals.clear()
        repeat(8) {
            relay.heard(page, """{"device":"dev-1","order":${pulse(it, 40)}}""")
            pass(1_000)
        }
        assertEquals(0, page.left)
        pass(1_500)
        assertEquals(0, page.left)
        until("back") { page.left == 1 }
    }
}
