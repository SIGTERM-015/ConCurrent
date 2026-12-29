package app.concurrent.android.cable

/**
 * The hub at the other end of the cable, with PiShock or OpenShock. Until it says which, it only gets questions that do nothing
 * to either. It gets one order at a time, and answers each.
 *
 * With PiShock it says what it has a second after it starts, and turns its radio on much later, after the Wi-Fi and PiShock. An
 * order that comes in between makes it start again, or runs late. So nothing is sent before it is [ready]. With OpenShock its
 * radio is on some ms after it says what it is, whatever its network, and an order before that is only refused.
 */
class Hub(
    private val write: (String) -> Unit,
    /** Runs something after that many milliseconds, on the thread that everything here runs on. */
    private val later: (Long, () -> Unit) -> Unit,
    /** What it is, or null when it is not there any more. Also when it gets [ready]. */
    private val onChange: (HubInfo?) -> Unit,
) {
    companion object {
        const val PULSE_MS = 1000
        /** A hub that takes longer for one order is not there. */
        const val TAKEN_MS = 1000L
        /** The first lines of any start. One of them is enough, because letters get lost. */
        private val START = Regex("(rst|boot|load):0x|entry 0x")
    }

    /** It is asked again after every loss: the next one may have the other firmware. */
    var info: HubInfo? = null
        private set
    /** That of a hub with PiShock is on. */
    private var radio = false
    /** It takes orders. */
    val ready get() = info.let { it is OpenShock || it != null && radio }
    private val text = StringBuilder()
    private var busy: Order? = null
    /** What waits, by shocker. */
    private val stops = LinkedHashMap<Address, Order>()
    private val pulses = LinkedHashMap<Address, Order>()
    /** The shockers that took no stop after their last pulse, and what stops each. */
    private val playing = mutableMapOf<Address, String>()

    private class Order(val line: String, val done: MutableList<(Boolean) -> Unit>) {
        fun settle(taken: Boolean) = done.forEach { it(taken) }
    }

    /** One with OpenShock does not know this command, and by that it is known. Only then is it asked for more. */
    fun ask() = write(PiShock.QUESTION)

    /** The newest pulse of a shocker takes the place of the one that waits, which counts as taken. */
    fun pulse(shocker: Address, pulse: Pulse, done: (Boolean) -> Unit) {
        val hub = info
        if (hub == null || !ready || !hub.has(shocker) || pulse.ms < hub.shortest) return done(false)
        if (hub.paused(shocker)) {
            // It may not be any more.
            ask()
            return done(false)
        }
        val order = Order(hub.pulse(shocker, pulse.copy(ms = pulse.ms.coerceAtMost(PULSE_MS))), mutableListOf(done))
        pulses.put(shocker, order)?.settle(true)
        next()
        // By then the finger is somewhere else.
        if (pulses[shocker] === order) later(PULSE_MS.toLong()) { if (pulses.remove(shocker, order)) order.settle(false) }
    }

    /** It goes before every pulse that waits, and throws away the one of its shocker. */
    fun stop(shocker: Address, done: (Boolean) -> Unit) {
        val hub = info
        if (hub == null || !ready || !hub.has(shocker)) return done(false)
        pulses.remove(shocker)?.settle(true)
        stops.getOrPut(shocker) { Order(hub.stop(shocker), mutableListOf()) }.done += done
        next()
    }

    /** The port closes: whatever is still on is stopped without waiting for its turn, unless its stop is on its way. */
    fun quit() {
        for (stop in playing.values) if (busy?.line != stop) write(stop)
        playing.clear()
        radio = false
    }

    private fun next() {
        val hub = info
        if (busy != null || hub == null) return
        val queue = if (stops.isNotEmpty()) stops else pulses
        val (shocker, order) = queue.entries.firstOrNull() ?: return
        queue.remove(shocker)
        busy = order
        if (queue === stops) order.done.add(0) { if (it) playing -= shocker } else playing[shocker] = hub.stop(shocker)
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
        val piShock = PiShock.read(line)
        val openShock = OpenShock.read(line)
        val taken = info?.taken(line)
        when {
            // One that is connected got past its radio, maybe before this app was there to hear it.
            piShock != null -> piShock.let { (has, connected) -> known(has, radio || connected) }
            openShock != null -> known(openShock, radio)
            taken != null -> {
                val order = busy ?: return
                busy = null
                order.settle(taken)
                next()
            }
            START.containsMatchIn(line) -> {
                lost()
                playing.clear()
            }
            info == null && OpenShock.answersIn(line) -> write(OpenShock.QUESTION)
            PiShock.radioIn(line) -> when (val hub = info) {
                null -> {
                    radio = true
                    ask()
                }
                else -> known(hub, true)
            }
        }
    }

    private fun known(has: HubInfo, on: Boolean) {
        val was = ready
        if (has == info && on == radio) return
        info = has
        radio = on
        for (gone in pulses.keys.filterNot(has::has)) pulses.remove(gone)!!.settle(false)
        // It stopped answering for a while, and may still have played what it had.
        if (!was) for (shocker in playing.keys.toList()) stop(shocker) {}
        onChange(has)
    }

    /** The hub restarted, does not answer or went away. Whatever was on ends by itself, in a pulse. One that does not answer may have restarted too. */
    fun lost() {
        text.setLength(0)
        radio = false
        if (info == null) return
        info = null
        val open = listOfNotNull(busy) + stops.values + pulses.values
        busy = null
        stops.clear()
        pulses.clear()
        open.forEach { it.settle(false) }
        onChange(null)
    }
}
