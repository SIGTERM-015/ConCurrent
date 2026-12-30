package app.concurrent.android.cable

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.LauncherActivity
import app.concurrent.android.R
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.hoho.android.usbserial.util.SerialInputOutputManager
import java.io.IOException

/** Has the hub on the USB cable, and goes on with the screen off. The pages in this app bind to it, also without a hub. */
class CableService : Service() {
    private val thread = HandlerThread("cable").apply { start() }
    private val handler = Handler(thread.looper)
    private val clock = SystemClock::elapsedRealtime
    private lateinit var relay: Relay
    private lateinit var awake: PowerManager.WakeLock
    private var port: UsbSerialPort? = null
    private var reader: SerialInputOutputManager? = null
    /** What is plugged in has answered as a hub. Its chip is also in many other things. */
    private var isHub = false
    /** There was a hub since the service began. */
    private var hadHub = false
    private var lookUntil = 0L
    /** Some device of this hub is in cable mode. */
    private var on = false
    private var keys = 0
    private var idle = false
    private var started = 0
    private var drawn: List<Any?>? = null
    /** Who has the port now, instead of the relay. */
    private var pipe: Pipe? = null

    private val plugs = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            handler.post {
                if (intent.action != UsbManager.ACTION_USB_DEVICE_DETACHED) plugged() else if (device == port?.device) close()
            }
        }
    }
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = relay.online()
    }
    private val end = AlarmManager.OnAlarmListener { end() }

    /** The page that sets up a hub. It has the port to itself, with every byte that comes and goes. */
    interface Pipe {
        /** The port opened or closed. */
        fun plugged(now: Boolean)
        fun said(data: ByteArray)
    }

    /** For the offline panel, and for the page that sets up a hub. */
    inner class Local : Binder() {
        fun show(panel: Relay.Panel, visible: Boolean, front: Boolean) {
            handler.post { relay.show(panel, visible, front) }
        }

        fun heard(from: Relay.Panel, message: String) {
            handler.post { relay.heard(from, message) }
        }

        fun take(pipe: Pipe) {
            handler.post { lend(pipe) }
        }

        fun write(from: Pipe, data: ByteArray) {
            handler.post { if (pipe === from) write(data) }
        }

        fun giveBack(from: Pipe) {
            handler.post { if (pipe === from) lend(null) }
        }
    }

    override fun onBind(intent: Intent?): IBinder = Local()

    override fun onCreate() {
        super.onCreate()
        relay = Relay(CableKeyStore(this), handler, clock, ::write, ::changed) { CableTellWorker.run(this) }
        awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "concurrent:cable").apply { setReferenceCounted(false) }
        val filter = IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED).apply {
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(ALLOWED)
        }
        ContextCompat.registerReceiver(this, plugs, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network, handler)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        handler.post {
            val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE else 0
            try {
                ServiceCompat.startForeground(this, ID, notification(), type)
            } catch (_: IllegalStateException) {
                // The system brought it back at a moment when it may not.
                return@post stopSelf(startId)
            }
            started = startId
            when (intent?.action) {
                STOP -> relay.stop()
                OFF -> {
                    relay.turnOff()
                    CableTellWorker.run(this)
                }
                else -> {
                    relay.reload()
                    plugged()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        unregisterReceiver(plugs)
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        handler.post {
            started = 0
            relay.close()
            close()
            handler.removeCallbacksAndMessages(null)
            getSystemService(AlarmManager::class.java).cancel(end)
            thread.quitSafely()
        }
        super.onDestroy()
    }

    private fun end() {
        close()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        // Not when something was plugged in at this very moment.
        stopSelf(started)
        started = 0
    }

    // The cable

    /**
     * Gives the port to the page that sets up a hub, or back to the relay with null. For the relay the hub is gone meanwhile, so
     * the sockets close and the server goes by Wi-Fi. Afterwards it is asked again who it is.
     */
    private fun lend(to: Pipe?) {
        relay.hub.quit()
        pipe = to
        lent = to != null
        relay.hub.lost()
        to?.plugged(port != null)
        changed()
        plugged()
    }

    private fun plugged() {
        lookUntil = clock() + LOOK_MS
        look.run()
    }

    /** Opens the port and asks until the hub is ready. What does not answer is no hub, and is left alone. */
    private val look = object : Runnable {
        override fun run() {
            handler.removeCallbacks(this)
            if (relay.hub.ready) return
            if (pipe == null && !isHub && clock() >= lookUntil) return if (hadHub) close() else end()
            open()
            if (pipe == null && port != null) relay.hub.ask()
            handler.postDelayed(this, ASK_MS)
        }
    }

    /** It could not be read or written. The cable is out, or else it is tried again. */
    private fun failed(from: UsbSerialPort) {
        if (port !== from) return
        if (isHub) lookUntil = clock() + LOOK_MS
        close()
        handler.postDelayed(look, ASK_MS)
    }

    private fun open() {
        if (port != null) return
        val usb = getSystemService(UsbManager::class.java)
        val device = hubIn(usb)?.takeIf(usb::hasPermission) ?: return
        val found = UsbSerialProber.getDefaultProber().probeDevice(device)?.ports?.firstOrNull() ?: return
        try {
            found.open(usb.openDevice(device) ?: return)
            found.setParameters(115200, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
        } catch (_: Exception) {
            // It went away meanwhile, which says so in more ways than an IOException.
            runCatching { found.close() }
            return
        }
        port = found
        reader = SerialInputOutputManager(found, object : SerialInputOutputManager.Listener {
            override fun onNewData(data: ByteArray) {
                handler.post { if (port === found) pipe.let { if (it != null) it.said(data) else relay.hub.heard(data) } }
            }

            override fun onRunError(e: Exception) {
                handler.post { failed(found) }
            }
        }).also { it.start() }
        pipe?.plugged(true)
        changed()
    }

    private fun write(line: String) = write((line + "\n").toByteArray())

    private fun write(data: ByteArray) {
        val to = port ?: return
        try {
            to.write(data, 500)
        } catch (_: IOException) {
            // Not from here, that is in the middle of an order.
            handler.post { failed(to) }
        }
    }

    private fun close() {
        val was = port ?: return
        relay.hub.quit()
        reader?.listener = null
        reader?.stop()
        reader = null
        port = null
        isHub = false
        handler.removeCallbacks(look)
        runCatching { was.close() }
        relay.hub.lost()
        pipe?.plugged(false)
        changed()
    }

    // What there is now

    private fun changed() {
        hub = relay.hub.info
        if (hub != null) {
            isHub = true
            hadHub = true
        } else if (isHub) {
            handler.post(look)
        }
        on = relay.these.isNotEmpty()
        val turnedOff = !on && relay.keys.size < keys
        keys = relay.keys.size
        if (on && port != null) awake.acquire() else if (awake.isHeld) awake.release()
        val nothingToDo = pipe == null && !(on && isHub)
        if (nothingToDo != idle) {
            idle = nothingToDo
            // It does not wake the phone, and comes when something else does.
            val alarms = getSystemService(AlarmManager::class.java)
            if (idle) alarms.set(AlarmManager.ELAPSED_REALTIME, clock() + IDLE_MS, "cable", end, handler) else alarms.cancel(end)
        }
        if (started == 0) return
        if (turnedOff && pipe == null) return end()
        if (says() != drawn) getSystemService(NotificationManager::class.java).notify(ID, notification())
    }

    /** Title, text, and whether tapping it opens the set-up. */
    private fun says(): List<Any?> {
        val words = inAppLanguage()
        val hub = relay.hub.info
        val names = relay.these.mapNotNull { it.name }.joinToString()
        return listOf(
            names.ifEmpty { if (hub != null) "${hub.firmware} ${hub.name}" else words.getString(R.string.app_name) },
            when {
                relay.stopUnconfirmed -> words.getString(R.string.state_unconfirmed)
                !on || pipe != null -> if (hub != null) words.getString(R.string.state_unconfigured) else "USB"
                !isHub -> words.getString(R.string.cable_out)
                hub != null && !relay.hub.ready -> words.getString(R.string.cable_starting)
                relay.connected -> words.getString(R.string.cable_connected)
                else -> words.getString(R.string.state_offline)
            },
            hub?.lacks(relay.keys.map { it.address }) == true,
            hub is OpenShock,
        )
    }

    private fun notification(): Notification {
        val words = inAppLanguage()
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, words.getString(R.string.cable_channel), NotificationManager.IMPORTANCE_LOW))
        val says = says().also { drawn = it }
        val (title, text, setUp) = says
        val open = Intent(this, LauncherActivity::class.java).setAction(if (setUp == true) LauncherActivity.SET_UP else Intent.ACTION_MAIN)
        val builder = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_fingerprint)
            .setContentTitle(title as String)
            .setContentText(text as String)
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setShowWhen(false)
            .setOngoing(true)
        if (on) {
            for ((label, action) in listOf(R.string.button_stop to STOP, R.string.cable_turn_off to OFF)) {
                val tap = PendingIntent.getService(this, 0, Intent(this, CableService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)
                builder.addAction(0, words.getString(label), tap)
            }
            // It never says that it has more shockers, so there is always a way to add one.
            if (isHub && relay.hub.info is OpenShock) {
                val more = Intent(this, LauncherActivity::class.java).setAction(LauncherActivity.SET_UP)
                builder.addAction(0, words.getString(R.string.cable_set_up), PendingIntent.getActivity(this, 0, more, PendingIntent.FLAG_IMMUTABLE))
            }
        }
        return builder.build()
    }

    companion object {
        private const val ID = 2
        private const val CHANNEL = "cable"
        private const val STOP = "stop"
        private const val OFF = "off"
        /** Somebody answered whether this app may use the hub. */
        const val ALLOWED = "app.concurrent.android.USB_ALLOWED"
        private const val ASK_MS = 2_000L
        private const val LOOK_MS = 30_000L
        private const val IDLE_MS = 10 * 60_000L
        /** 0x7523 is the Next and 0x55D4 the Lite. The same are in res/xml/hub.xml. */
        private const val CHIP_MAKER = 0x1A86
        private val CHIPS = setOf(0x7523, 0x55D4)

        /** What the hub that is plugged in has. */
        @Volatile
        var hub: HubInfo? = null
            private set

        /** A page has the port. */
        @Volatile
        var lent = false
            private set

        /** What may be a hub, and first one that this app may use. */
        private fun hubIn(usb: UsbManager) =
            usb.deviceList.values.filter { it.vendorId == CHIP_MAKER && it.productId in CHIPS }.maxByOrNull(usb::hasPermission)

        /** Whether this app may use what is on the cable, or null when there is nothing that may be a hub. */
        fun mayUse(context: Context): Boolean? = context.getSystemService(UsbManager::class.java).let { usb -> hubIn(usb)?.let(usb::hasPermission) }

        /**
         * If there may be a hub on the cable. With [ask], Android asks whether this app may use it, when it has not yet or
         * the phone started again since.
         */
        fun start(context: Context, ask: Boolean = false) {
            val usb = context.getSystemService(UsbManager::class.java)
            val device = hubIn(usb) ?: return
            if (!usb.hasPermission(device)) {
                if (!ask) return
                val allowed = Intent(ALLOWED).setPackage(context.packageName)
                usb.requestPermission(device, PendingIntent.getBroadcast(context, 0, allowed, PendingIntent.FLAG_IMMUTABLE))
            }
            try {
                ContextCompat.startForegroundService(context, Intent(context, CableService::class.java))
            } catch (_: IllegalStateException) {
                // Not at this moment. Opening the app starts it.
            }
        }
    }
}
