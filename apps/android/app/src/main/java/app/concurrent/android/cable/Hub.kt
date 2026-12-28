package app.concurrent.android.cable

import org.json.JSONException
import org.json.JSONObject

/** The answer to `info`, without the Wi-Fi passwords and the pairing key that come in it. */
data class HubInfo(val type: Int, val shockers: List<Shocker>) {
    val name get() = when (type) { 3 -> "Next"; 4 -> "Lite"; else -> "Hub" }
}

/** `paused` is the pause of PiShock, not the one of ConCurrent. */
data class Shocker(val id: Int, val paused: Boolean)

/** `mode` is `vibrate`, `sound` or `shock`. */
data class Pulse(val mode: String, val level: Int, val ms: Int)

/**
 * The PiShock hub at the other end of the cable. It gets one order at a time, and has taken it when it prints it back.
 * Nothing is sent before it says what it has: an order that finds it starting up would run later.
 */
class Hub(
    private val write: (String) -> Unit,
    /** Runs something after that many milliseconds, on the thread that everything here runs on. */
    private val later: (Long, () -> Unit) -> Unit,
    /** What it has, or null when it is not there any more. */
    private val onChange: (HubInfo?) -> Unit,
) {
    companion object {
        const val PULSE_MS = 1000
        /** A hub that takes longer for one order is not there. */
        const val TAKEN_MS = 1000L
        private const val INFO = "TERMINALINFO: "
        private const val TAKEN = "Received JSON: "
    }

    var info: HubInfo? = null
        private set
    private val text = StringBuilder()
    private var busy: Order? = null
    /** What waits, by shocker. */
    private val stops = LinkedHashMap<Int, Order>()
    private val pulses = LinkedHashMap<Int, Order>()
    /** The shockers that took no stop after their last pulse. */
    private val playing = mutableSetOf<Int>()

    private class Order(val value: String, val done: MutableList<(Boolean) -> Unit>) {
        val line get() = """{"cmd":"operate","value":{$value}}"""
        fun settle(taken: Boolean) = done.forEach { it(taken) }
    }

    fun ask() = write("""{"cmd":"info"}""")

    /** The newest pulse of a shocker takes the place of the one that waits, which counts as taken. */
    fun pulse(shocker: Int, pulse: Pulse, done: (Boolean) -> Unit) {
        val known = info?.shockers?.find { it.id == shocker } ?: return done(false)
        if (known.paused) {
            // It may not be any more.
            ask()
            return done(false)
        }
        val op = if (pulse.mode == "sound") "beep" else pulse.mode
        val order = Order(""""id":$shocker,"op":"$op","duration":${pulse.ms.coerceAtMost(PULSE_MS)},"intensity":${pulse.level}""", mutableListOf(done))
        pulses.put(shocker, order)?.settle(true)
        next()
        // By then the finger is somewhere else.
        if (pulses[shocker] === order) later(PULSE_MS.toLong()) { if (pulses.remove(shocker, order)) order.settle(false) }
    }

    /** It goes before every pulse that waits, and throws away the one of its shocker. */
    fun stop(shocker: Int, done: (Boolean) -> Unit) {
        if (info?.shockers?.any { it.id == shocker } != true) return done(false)
        pulses.remove(shocker)?.settle(true)
        stops.getOrPut(shocker) { Order(end(shocker), mutableListOf()) }.done += done
        next()
    }

    /** The port closes: whatever is still on is stopped without waiting for its turn, unless its stop is on its way. */
    fun quit() {
        for (shocker in playing) if (busy?.value != end(shocker)) write(Order(end(shocker), mutableListOf()).line)
        playing.clear()
    }

    private fun end(shocker: Int) = """"id":$shocker,"op":"end","duration":0"""

    private fun next() {
        if (busy != null) return
        val queue = if (stops.isNotEmpty()) stops else pulses
        val (shocker, order) = queue.entries.firstOrNull() ?: return
        queue.remove(shocker)
        busy = order
        if (queue === stops) order.done.add(0) { if (it) playing -= shocker } else playing += shocker
        later(TAKEN_MS) { if (busy === order) lost() }
        write(order.line)
    }

    fun heard(bytes: ByteArray) {
        for (b in bytes) {
            val c = (b.toInt() and 0xff).toChar()
            if (c != '\n' && c != '\r') { if (text.length < 16_384) text.append(c) } else if (text.isNotEmpty()) {
                val line = text.toString()
                text.setLength(0)
                line(line)
            }
        }
    }

    /** Lines hold passwords, so what is not read here is dropped. */
    private fun line(line: String) {
        val at = line.indexOf(INFO)
        when {
            at >= 0 -> read(line.substring(at + INFO.length))?.let {
                val was = info
                if (it == was) return
                info = it
                for (gone in pulses.keys - it.shockers.map(Shocker::id).toSet()) pulses.remove(gone)!!.settle(false)
                // It stopped answering for a while, and may still have played what it had.
                if (was == null) for (shocker in playing.toList()) stop(shocker) {}
                onChange(it)
            }
            TAKEN in line -> if ("\"operate\"" in line) {
                val order = busy ?: return
                busy = null
                order.settle(true)
                next()
            }
            "rst:0x" in line -> {
                lost()
                playing.clear()
            }
        }
    }

    /** The hub restarted, does not answer or went away. Whatever was on ends by itself, in a pulse. */
    fun lost() {
        text.setLength(0)
        if (info == null) return
        info = null
        val open = listOfNotNull(busy) + stops.values + pulses.values
        busy = null
        stops.clear()
        pulses.clear()
        open.forEach { it.settle(false) }
        onChange(null)
    }

    private fun read(json: String): HubInfo? = try {
        val o = JSONObject(json)
        val list = o.getJSONArray("shockers")
        HubInfo(o.getInt("type"), List(list.length()) { i -> list.getJSONObject(i).let { Shocker(it.getInt("id"), it.optBoolean("paused")) } })
    } catch (_: JSONException) {
        // Its message has the whole line in it.
        null
    }
}
