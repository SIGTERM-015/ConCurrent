package app.concurrent.android

import app.concurrent.android.cable.Hub
import app.concurrent.android.cable.HubInfo
import app.concurrent.android.cable.Pulse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HubTest {
    private var now = 0L
    private val sent = mutableListOf<String>()
    private val changes = mutableListOf<HubInfo?>()
    private val planned = mutableListOf<Pair<Long, () -> Unit>>()
    private val hub = Hub({ sent += it }, { ms, what -> planned += now + ms to what }, { changes += it })

    private val info = """{"version":"3.1.4","type":4,"connected":true,"shockers":[{"id":420,"type":1,"paused":false},{"id":421,"type":1,"paused":false},{"id":422,"type":1,"paused":true}],"networks":[{"ssid":"home","password":"hunter2"}],"otk":"pairing"}"""

    private fun say(line: String) = hub.heard((line + "\r\n").toByteArray())
    private fun ready() = say("TERMINALINFO: $info")
    /** What it says it has while its radio is still off. */
    private fun starting() = say("TERMINALINFO: " + info.replace("\"connected\":true", "\"connected\":false"))
    private fun took() = say("Received JSON: ${sent.last()}")
    private fun pass(ms: Long) {
        now += ms
        val due = planned.filter { it.first <= now }
        planned.removeAll(due)
        due.forEach { it.second() }
    }

    private fun order(id: Int, op: String, level: Int, ms: Int = 1000) = """{"cmd":"operate","value":{"id":$id,"op":"$op","duration":$ms,"intensity":$level}}"""
    private fun end(id: Int) = """{"cmd":"operate","value":{"id":$id,"op":"end","duration":0}}"""

    /** What was answered to each order, by a name given here. */
    private val answers = mutableMapOf<String, Boolean>()
    private fun vibrate(id: Int, level: Int) = hub.pulse(id, Pulse("vibrate", level, 1000)) { answers["$id at $level"] = it }
    private fun stop(id: Int) = hub.stop(id) { answers["$id stop"] = it }

    @Test
    fun `reads what the hub has and keeps no secret`() {
        ready()
        assertEquals("HubInfo(type=4, shockers=[Shocker(id=420, paused=false), Shocker(id=421, paused=false), Shocker(id=422, paused=true)])", hub.info.toString())
        assertEquals("Lite", hub.info!!.name)
        assertEquals("Next", hub.info!!.copy(type = 3).name)
        assertEquals("Hub", hub.info!!.copy(type = 9).name)
    }

    @Test
    fun `a line in pieces is one line, and a broken one is dropped without a word`() {
        say("""TERMINALINFO: {"version":"3","networks":[{"password":"hunter2""")
        assertNull(hub.info)
        "TERMINALINFO: $info\n".toByteArray().toList().chunked(7).forEach { hub.heard(it.toByteArray()) }
        assertEquals(listOf(420, 421, 422), hub.info!!.shockers.map { it.id })
    }

    @Test
    fun `nothing is sent before the hub says what it has, nor for a shocker that it does not have`() {
        vibrate(420, 20)
        stop(420)
        assertEquals(mapOf("420 at 20" to false, "420 stop" to false), answers)
        ready()
        vibrate(999, 20)
        stop(999)
        assertEquals(false, answers["999 at 20"])
        assertEquals(false, answers["999 stop"])
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun `nothing is sent while the hub starts, until it says that its radio is on`() {
        for (radio in listOf("Before Redis SetupTransmitter loop starting", "Transmitter task going sleepy sleep")) {
            say("rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)")
            sent.clear()
            answers.clear()
            starting()
            // What it has is known by then, for the set-up.
            assertEquals(listOf(420, 421, 422), hub.info!!.shockers.map { it.id })
            assertFalse(hub.ready)
            vibrate(420, 20)
            stop(420)
            assertEquals(mapOf("420 at 20" to false, "420 stop" to false), answers)
            assertEquals(emptyList<String>(), sent)
            say(radio)
            assertTrue(hub.ready)
            vibrate(420, 21)
            assertEquals(listOf(order(420, "vibrate", 21)), sent)
        }
    }

    @Test
    fun `a hub that was already on is ready when it is connected, and after a restart it is not`() {
        starting()
        ready()
        assertTrue(hub.ready)
        // The error of an order that came too early has the name of the radio in it.
        say("assert failed: bool Transmitter::is_on_task() const transmit.cpp:705 (m_task_handle != nullptr)")
        say("rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)")
        starting()
        assertFalse(hub.ready)
    }

    @Test
    fun `one that only was slow to answer still has its radio on, and one that was unplugged does not`() {
        starting()
        say("Transmitter task going sleepy sleep")
        vibrate(420, 20)
        pass(1_000)
        assertNull(hub.info)
        starting()
        assertTrue(hub.ready)
        hub.quit()
        hub.lost()
        starting()
        assertFalse(hub.ready)
    }

    @Test
    fun `one order at a time, and only the newest pulse of each shocker waits`() {
        ready()
        vibrate(420, 20)
        vibrate(420, 21)
        vibrate(421, 50)
        vibrate(420, 22)
        assertEquals(listOf(order(420, "vibrate", 20)), sent)
        // What a newer one replaced counts as taken.
        assertEquals(mapOf("420 at 21" to true), answers)
        took()
        took()
        took()
        assertEquals(listOf(order(420, "vibrate", 20), order(420, "vibrate", 22), order(421, "vibrate", 50)), sent)
        assertEquals(setOf("420 at 20", "420 at 21", "420 at 22", "421 at 50"), answers.filterValues { it }.keys)
    }

    @Test
    fun `a stop goes before every pulse that waits and throws away only the one of its shocker`() {
        ready()
        vibrate(420, 20)
        vibrate(420, 21)
        vibrate(421, 50)
        stop(421)
        stop(420)
        took()
        took()
        took()
        assertEquals(listOf(order(420, "vibrate", 20), end(421), end(420)), sent)
        assertEquals(true, answers["420 stop"])

        sent.clear()
        vibrate(420, 30)
        vibrate(421, 60)
        stop(420)
        took()
        took()
        took()
        assertEquals(listOf(order(420, "vibrate", 30), end(420), order(421, "vibrate", 60)), sent)
    }

    @Test
    fun `a sound is a beep, and no pulse is longer than a second`() {
        ready()
        hub.pulse(420, Pulse("sound", 5, 400)) {}
        took()
        hub.pulse(420, Pulse("shock", 7, 60_000)) {}
        assertEquals(listOf(order(420, "beep", 5, 400), order(420, "shock", 7, 1000)), sent)
    }

    @Test
    fun `a pulse that waited for a second is dropped`() {
        ready()
        vibrate(420, 20)
        pass(100)
        vibrate(421, 50)
        vibrate(420, 21)
        pass(800)
        took()
        assertEquals(order(421, "vibrate", 50), sent.last())
        // The hub is slow and still there, but the finger is somewhere else by now.
        pass(200)
        assertEquals(false, answers["420 at 21"])
        took()
        assertEquals(true, answers["421 at 50"])
        assertEquals(listOf(order(420, "vibrate", 20), order(421, "vibrate", 50)), sent)
    }

    @Test
    fun `a hub that does not take an order in a second is gone, until it says what it has again`() {
        ready()
        vibrate(420, 20)
        stop(420)
        pass(999)
        assertTrue(answers.isEmpty())
        pass(1)
        assertEquals(mapOf("420 at 20" to false, "420 stop" to false), answers)
        assertNull(changes.last())
        vibrate(420, 21)
        assertEquals(listOf(order(420, "vibrate", 20)), sent)
        // It may have played what it had after all, so it is stopped before anything else.
        ready()
        vibrate(420, 23)
        assertEquals(end(420), sent.last())
        took()
        assertEquals(order(420, "vibrate", 23), sent.last())
    }

    @Test
    fun `a stop that the hub did not take is told again when it is back, and one that it took is not`() {
        ready()
        vibrate(420, 20)
        took()
        stop(420)
        pass(1_000)
        assertEquals(false, answers["420 stop"])
        sent.clear()
        ready()
        assertEquals(listOf(end(420)), sent)
        took()
        vibrate(421, 30)
        took()
        stop(421)
        took()
        hub.lost()
        sent.clear()
        ready()
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun `after a restart nothing that waited is sent`() {
        ready()
        vibrate(420, 20)
        vibrate(421, 50)
        say("rst:0x1 (POWERON_RESET),boot:0x12 (SPI_FAST_FLASH_BOOT)")
        assertNull(hub.info)
        assertEquals(mapOf("420 at 20" to false, "421 at 50" to false), answers)
        sent.clear()
        ready()
        assertEquals(emptyList<String>(), sent)
        assertEquals(3, changes.size)
    }

    @Test
    fun `a shocker that PiShock has in pause gets no pulse, and the hub is asked whether it still is`() {
        ready()
        vibrate(422, 20)
        assertEquals(false, answers["422 at 20"])
        assertEquals(listOf("""{"cmd":"info"}"""), sent)
        say("TERMINALINFO: " + info.replace("\"paused\":true", "\"paused\":false"))
        vibrate(422, 20)
        assertEquals(order(422, "vibrate", 20), sent.last())
    }

    @Test
    fun `before the port closes, what is on is stopped without waiting`() {
        ready()
        vibrate(421, 50)
        took()
        stop(421)
        took()
        vibrate(420, 20)
        hub.quit()
        assertEquals(listOf(order(420, "vibrate", 20), end(420)), sent.takeLast(2))
        assertFalse(sent.drop(2).contains(end(421)))
    }

    @Test
    fun `a stop that is on its way is not sent again when the port closes, and one that waits is`() {
        ready()
        vibrate(420, 20)
        took()
        vibrate(421, 50)
        took()
        sent.clear()
        stop(420)
        stop(421)
        hub.quit()
        assertEquals(listOf(end(420), end(421)), sent)
    }
}
