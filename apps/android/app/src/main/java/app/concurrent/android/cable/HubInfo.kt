package app.concurrent.android.cable

import org.json.JSONException
import org.json.JSONObject

/** A shocker as its hub calls it: by the number that PiShock gave it or, with OpenShock, by its number and [model] by radio. */
data class Address(val id: Int, val model: String? = null)

/** `mode` is `vibrate`, `sound` or `shock`. */
data class Pulse(val mode: String, val level: Int, val ms: Int)

/** What a hub said that it is, with all that is different between the firmwares. What goes when is for [Hub]. */
sealed interface HubInfo {
    val firmware: String
    /** `Next`, `Lite` or `Hub`. */
    val name: String
    /** It does not take a pulse of less ms. */
    val shortest: Int

    fun has(shocker: Address): Boolean
    /** It said that it will not play this one. That may change. */
    fun paused(shocker: Address): Boolean
    /** Whether there is something in it to set up, with these already there. */
    fun lacks(known: List<Address>): Boolean
    fun pulse(shocker: Address, pulse: Pulse): String
    fun stop(shocker: Address): String
    /** Whether it took the order, or null when the line is not about that. */
    fun taken(line: String): Boolean?
}

/** The answer to `info`, without the Wi-Fi passwords and the pairing key that come in it. */
data class PiShock(val type: Int, val shockers: List<Shocker>) : HubInfo {
    /** `paused` is the pause of PiShock, not the one of ConCurrent. */
    data class Shocker(val id: Int, val paused: Boolean)

    override val firmware get() = "PiShock"
    override val name get() = when (type) { 3 -> "Next"; 4 -> "Lite"; else -> "Hub" }
    override val shortest get() = 16

    override fun has(shocker: Address) = shocker.model == null && shockers.any { it.id == shocker.id }
    override fun paused(shocker: Address) = shockers.any { it.id == shocker.id && it.paused }
    override fun lacks(known: List<Address>) = shockers.any { Address(it.id) !in known }
    override fun pulse(shocker: Address, pulse: Pulse): String {
        val op = if (pulse.mode == "sound") "beep" else pulse.mode
        return """{"cmd":"operate","value":{"id":${shocker.id},"op":"$op","duration":${pulse.ms},"intensity":${pulse.level}}}"""
    }
    override fun stop(shocker: Address) = """{"cmd":"operate","value":{"id":${shocker.id},"op":"end","duration":0}}"""
    override fun taken(line: String) = if ("Received JSON: " in line && "\"operate\"" in line) true else null

    companion object {
        const val QUESTION = """{"cmd":"info"}"""
        private const val INFO = "TERMINALINFO: "
        /** Only a radio that is on says this: once when it starts, and each time it has nothing left to send. Letters get lost. */
        private val RADIO = Regex("Transmitter loop starting|Transmitter task going|task going sleepy")

        fun radioIn(line: String) = RADIO.containsMatchIn(line)

        /** What it has, and whether it is connected to PiShock. */
        fun read(line: String): Pair<PiShock, Boolean>? {
            val at = line.indexOf(INFO)
            if (at < 0) return null
            return try {
                val o = JSONObject(line.substring(at + INFO.length))
                val list = o.getJSONArray("shockers")
                PiShock(o.getInt("type"), List(list.length()) { i -> list.getJSONObject(i).let { Shocker(it.getInt("id"), it.optBoolean("paused")) } }) to o.optBoolean("connected")
            } catch (_: JSONException) {
                // Its message has the whole line in it.
                null
            }
        }
    }
}

/** It sends to any shocker that it is told, and does not know which ones there are. The keys do. */
data class OpenShock(override val name: String) : HubInfo {
    override val firmware get() = "OpenShock"
    /** The versions after 1.6.0 refuse less. */
    override val shortest get() = 300

    override fun has(shocker: Address) = shocker.model != null
    override fun paused(shocker: Address) = false
    override fun lacks(known: List<Address>) = known.none(::has)
    override fun pulse(shocker: Address, pulse: Pulse) = order(shocker, pulse.mode, pulse.level, pulse.ms)
    override fun stop(shocker: Address) = order(shocker, "stop", 0, 300)
    override fun taken(line: String) = when {
        "$SYSTEM|Success|Command sent" in line -> true
        // The question for PiShock is no command here, and its answer can come after an order went.
        "$SYSTEM|Error|" in line && "|Command \"{" !in line -> false
        else -> null
    }

    private fun order(shocker: Address, type: String, level: Int, ms: Int) =
        """${'$'}rftransmit {"model":"${shocker.model}","id":${shocker.id},"type":"$type","intensity":$level,"durationMs":$ms}"""

    companion object {
        const val QUESTION = "\$version"
        private const val SYSTEM = "\$SYS\$"
        private val BOARD = Regex("""^\s*Board:\s+(\S+)""")
        /** As OpenShock names them over the cable: `ShockerModelSchema` of packages/core. */
        val MODELS = setOf("caixianlin", "petrainer", "petrainer998dr", "wellturnt330", "d80")
        const val HIGHEST_ID = 65_535

        /** How the server says that a shocker is called. Null for what cannot go into an order. */
        fun address(message: JSONObject): Address? {
            val id = message.optInt("shocker", -1)
            return message.optString("model").takeIf { it in MODELS && id in 0..HIGHEST_ID }?.let { Address(id, it) }
        }

        /** It answers every command like this, also one that it does not know. */
        fun answersIn(line: String) = "$SYSTEM|" in line

        /** It says its board when it starts, and when it is asked for its version. */
        fun read(line: String): OpenShock? = BOARD.find(line)?.let {
            OpenShock(when (it.groupValues[1]) { "Pishock-2023" -> "Next"; "Pishock-Lite-2021" -> "Lite"; else -> "Hub" })
        }
    }
}
