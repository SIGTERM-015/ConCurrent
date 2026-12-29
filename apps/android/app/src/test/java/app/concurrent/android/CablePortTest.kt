package app.concurrent.android

import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableService
import app.concurrent.android.cable.OpenShock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.Shadows.shadowOf

class CablePortTest : SimulatedCable() {
    private fun key(n: Int, name: String, shocker: Int, model: String?) =
        CableKey("dev-$n", shocker, "ck_" + "$n".repeat(43), "http://127.0.0.1:9", """{"id":"dev-$n","name":"$name","worn":true}""", model = model)

    @Test
    fun `each firmware is recognised when it is plugged in, and brings its own devices`() {
        store.save(listOf(key(1, "Collar", 420, null), key(2, "Anklet", 12345, "caixianlin")))
        val first = openShock()
        plug(first)
        // The server is not there.
        until("OpenShock") { says() == listOf("Anklet", "Offline") }
        assertEquals(listOf(info, "\$version"), first.got)
        unplug()
        assertEquals(listOf("Collar, Anklet", "No cable"), says())

        val second = piShock()
        plug(second)
        until("PiShock") { says() == listOf("Collar", "Starting") }
        second.say("Transmitter task going sleepy sleep\r\n")
        until("its radio") { says() == listOf("Collar", "Offline") }
        assertEquals(setOf(info), second.got.toSet())
        unplug()

        val third = openShock()
        plug(third)
        until("OpenShock again") { says() == listOf("Anklet", "Offline") }
        assertEquals(listOf(info, "\$version"), third.got)
    }

    @Test
    fun `a hub flashed with OpenShock offers its set-up, although there are keys for PiShock`() {
        store.save(listOf(key(1, "Collar", 420, null)))
        plug(openShock())
        until("OpenShock") { says() == listOf("OpenShock Next", "Tap to set up") }
        assertEquals(LauncherActivity.SET_UP, shadowOf(shown().contentIntent).savedIntent.action)
        assertEquals(OpenShock("Next"), CableService.hub)
    }

    @Test
    fun `a hub with OpenShock can always get one more shocker, and one with PiShock says when it has one`() {
        fun setUp() = shown().actions.orEmpty().firstOrNull { it.title == "Set up" }?.actionIntent
        store.save(listOf(key(1, "Collar", 420, null), key(2, "Anklet", 12345, "caixianlin")))
        plug(openShock())
        until("OpenShock") { says() == listOf("Anklet", "Offline") }
        assertEquals(LauncherActivity.SET_UP, shadowOf(setUp()).savedIntent.action)
        unplug()
        assertNull(setUp())
        plug(piShock())
        until("PiShock") { says() == listOf("Collar", "Starting") }
        assertNull(setUp())
    }

    @Test
    fun `after a restart it is asked again`() {
        store.save(listOf(key(2, "Anklet", 12345, "caixianlin")))
        val hub = openShock()
        plug(hub)
        until("OpenShock") { CableService.hub != null }
        hub.got.clear()
        hub.say("rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\r\n")
        until("asked") { hub.got.size == 2 && CableService.hub != null }
        assertEquals(listOf(info, "\$version"), hub.got)
    }
}
