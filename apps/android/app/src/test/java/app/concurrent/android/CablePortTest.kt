package app.concurrent.android

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.hardware.usb.UsbConfiguration
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.hardware.usb.UsbRequest
import android.os.Looper
import android.os.Parcelable
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.CableService
import app.concurrent.android.cable.OpenShock
import app.concurrent.android.data.WidgetKeyStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowLooper
import org.robolectric.util.ReflectionHelpers.ClassParameter.from
import org.robolectric.util.ReflectionHelpers.callConstructor
import org.robolectric.util.ReflectionHelpers.callInstanceMethod
import java.lang.reflect.Proxy
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue

/** The service with a hub on a USB port that is simulated below the serial driver. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en", shadows = [CablePortTest.Port::class, CablePortTest.Read::class])
class CablePortTest {
    /** What is at the other end: the lines it got, and what it says to each. */
    private class Firmware(val answer: (String) -> String?) {
        val got = CopyOnWriteArrayList<String>()
        val says = LinkedBlockingQueue<ByteArray>()
        private var left = ""

        fun say(text: String) = text.toByteArray().toList().chunked(32).forEach { says += it.toByteArray() }
        fun take(data: String) {
            val lines = (left + data).split("\n")
            left = lines.last()
            for (line in lines.dropLast(1)) {
                got += line
                answer(line)?.let(::say)
            }
        }
    }

    @Implements(UsbDeviceConnection::class)
    class Port {
        private val firmware = plugged!!
        internal var buffer: ByteBuffer? = null
        internal var request: UsbRequest? = null

        @Implementation fun claimInterface(face: UsbInterface?, force: Boolean) = true
        @Implementation fun releaseInterface(face: UsbInterface?) = true
        @Implementation fun controlTransfer(type: Int, request: Int, value: Int, index: Int, buffer: ByteArray?, length: Int, timeout: Int) = length
        @Implementation fun bulkTransfer(end: UsbEndpoint?, data: ByteArray, length: Int, timeout: Int): Int {
            firmware.take(String(data, 0, length))
            return length
        }
        @Implementation fun requestWait(): UsbRequest? {
            val data = firmware.says.take()
            if (data.isEmpty()) return null
            buffer!!.put(data)
            return request
        }
        fun cut() { firmware.says += ByteArray(0) }
    }

    @Implements(UsbRequest::class)
    class Read {
        @RealObject private lateinit var real: UsbRequest
        private var port: Port? = null

        @Implementation fun initialize(connection: UsbDeviceConnection, end: UsbEndpoint): Boolean {
            port = Shadow.extract(connection)
            return true
        }
        @Implementation fun queue(buffer: ByteBuffer, length: Int): Boolean {
            port!!.buffer = buffer
            port!!.request = real
            return true
        }
        @Implementation fun cancel(): Boolean {
            port?.cut()
            return true
        }
        @Implementation fun close() {}
    }

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var store: CableKeyStore
    private val service = Robolectric.buildService(CableService::class.java)

    @Before
    fun setUp() {
        prepareStores(context)
        store = CableKeyStore(context)
    }

    @After
    fun tearDown() {
        val looper = looper()
        service.destroy()
        looper.thread.join(5_000)
        WidgetKeyStore.setTestCipherOverride(null)
        plugged = null
    }
    private fun looper(): Looper = ShadowLooper.getAllLoopers().single { it.thread.name == "cable" && it.thread.isAlive }
    private fun until(what: String, true_: () -> Boolean) {
        repeat(400) {
            shadowOf(looper()).idleFor(Duration.ofMillis(20))
            if (true_()) return
            Thread.sleep(5)
        }
        throw AssertionError("$what: not in 8 s. It says ${says()}, and the hub got ${plugged?.got}")
    }
    private fun shown(): Notification = shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications.single()
    private fun says() = shown().run { listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TEXT).map { extras.getCharSequence(it).toString() } }

    private fun key(n: Int, name: String, shocker: Int, model: String?) =
        CableKey("dev-$n", shocker, "ck_" + "$n".repeat(43), "http://127.0.0.1:9", """{"id":"dev-$n","name":"$name","worn":true}""", model = model)

    /** As the Next is on a cable. */
    private fun device(): UsbDevice {
        fun end(address: Int) = callConstructor(UsbEndpoint::class.java, from(Int::class.java, address), from(Int::class.java, 2), from(Int::class.java, 32), from(Int::class.java, 0))
        val face = callConstructor(UsbInterface::class.java, *listOf(0, 0).map { from(Int::class.java, it) }.toTypedArray(), from(String::class.java, null), *listOf(255, 0, 0).map { from(Int::class.java, it) }.toTypedArray())
        callInstanceMethod<Unit>(face, "setEndpoints", from(Array<Parcelable>::class.java, arrayOf<Parcelable>(end(0x82), end(0x02))))
        val config = callConstructor(UsbConfiguration::class.java, from(Int::class.java, 1), from(String::class.java, null), from(Int::class.java, 0x80), from(Int::class.java, 48))
        callInstanceMethod<Unit>(config, "setInterfaces", from(Array<Parcelable>::class.java, arrayOf<Parcelable>(face)))
        val builder = Class.forName("android.hardware.usb.UsbDevice\$Builder")
        val made = builder.constructors.maxBy { it.parameterCount }.newInstance("/dev/bus/usb/001/002", 0x1A86, 0x7523, 255, 0, 0, null, null, "1", arrayOf(config), null, false, false, false, false, false)
        val reader = Class.forName("android.hardware.usb.IUsbSerialReader")
        val none = Proxy.newProxyInstance(reader.classLoader, arrayOf(reader)) { _, _, _ -> null }
        return builder.getMethod("build", reader).invoke(made, none) as UsbDevice
    }

    private fun plug(firmware: Firmware) {
        plugged = firmware
        val usb = shadowOf(context.getSystemService(UsbManager::class.java))
        usb.addOrUpdateUsbDevice(device(), true)
        if (first) service.create().get().onStartCommand(Intent(), 0, 1) else context.sendBroadcast(Intent(UsbManager.ACTION_USB_DEVICE_ATTACHED).setPackage(context.packageName))
        first = false
        shadowOf(Looper.getMainLooper()).idle()
    }
    private fun unplug() {
        val gone = device()
        shadowOf(context.getSystemService(UsbManager::class.java)).removeUsbDevice(gone)
        context.sendBroadcast(Intent(UsbManager.ACTION_USB_DEVICE_DETACHED).setPackage(context.packageName).putExtra(UsbManager.EXTRA_DEVICE, gone))
        shadowOf(Looper.getMainLooper()).idle()
        until("the cable is out") { CableService.hub == null }
    }
    private var first = true

    private val info = "{\"cmd\":\"info\"}"
    private fun openShock() = Firmware { line ->
        when (line) {
            info -> "\r\u001B[K> $info\r\n\$SYS\$|Error|Command \"$info\" not found\r\n"
            "\$version" -> "\r\n  Version:  1.6.0\r\n    Build:  release\r\n   Commit:  0123456789abcdef\r\n    Board:  Pishock-2023\r\n     Chip:  ESP32\r\n"
            else -> null
        }
    }
    private fun piShock() = Firmware { line ->
        if (line == info) """TERMINALINFO: {"type":3,"connected":false,"shockers":[{"id":420,"paused":false}],"networks":[{"password":"hunter2"}],"otk":"pairing"}""" + "\r\n" else null
    }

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

    private companion object {
        /** What the next port that opens is connected to. */
        @Volatile var plugged: Firmware? = null
    }
}
