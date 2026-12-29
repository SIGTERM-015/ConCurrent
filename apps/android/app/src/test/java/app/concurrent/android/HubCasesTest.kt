package app.concurrent.android

import app.concurrent.android.cable.Address
import app.concurrent.android.cable.Hub
import app.concurrent.android.cable.HubInfo
import app.concurrent.android.cable.PiShock
import app.concurrent.android.cable.Pulse
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/** What the hub does here and in the web app: apps/web/src/cable/cases.test.ts runs the same file. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HubCasesTest {
    private val file = JSONObject(File("../../../packages/core/test/cases/hub.json").readText())
    private val hears = file.getJSONObject("hears")
    private val lines = file.getJSONObject("lines")

    private fun show(info: HubInfo?): String {
        assertFalse("It keeps a secret", listOf("hunter2", "pairing").any { it in info.toString() })
        if (info == null) return "none"
        val shockers = (info as? PiShock)?.shockers.orEmpty().map { "${it.id}${if (it.paused) "!" else ""}" }
        return (listOf(mapOf("PiShock" to "pishock", "OpenShock" to "openshock").getValue(info.firmware), info.name) + shockers).joinToString(" ")
    }

    private fun run(name: String, steps: JSONArray) {
        var now = 0L
        val planned = mutableListOf<Pair<Long, () -> Unit>>()
        val sent = mutableListOf<String>()
        val changes = mutableListOf<String>()
        val answers = mutableMapOf<String, Boolean>()
        var last = ""
        val hub = Hub({ last = it; sent += it }, { ms, what -> planned += now + ms to what }, { changes += show(it) })
        fun say(text: String, piece: Int = 1000) = "${hears.optString(text, text)}\r\n".toByteArray().toList().chunked(piece).forEach { hub.heard(it.toByteArray()) }
        fun order(order: String) {
            val words = order.split(" ")
            val who = words[0].split("/")
            val to = Address(who[0].toInt(), who.getOrNull(1))
            val done = { ok: Boolean -> answers[order] = ok }
            if (words[1] == "stop") hub.stop(to, done) else hub.pulse(to, Pulse(words[1], words[2].toInt(), words.getOrNull(3)?.toInt() ?: 1000), done)
        }
        /** In the order in which they were planned for. */
        fun pass(ms: Int) {
            now += ms
            val due = planned.filter { it.first <= now }.sortedBy { it.first }
            planned.removeAll(due)
            due.forEach { it.second() }
        }
        fun MutableList<String>.taken() = toList().also { clear() }
        fun strings(list: JSONArray) = List(list.length(), list::getString)
        for (index in 0 until steps.length()) {
            val step = steps.getJSONArray(index)
            val at = "$name: step ${index + 1}, ${step[0]}"
            when (step.getString(0)) {
                "say" -> say(step.getString(1))
                "pieces" -> say(step.getString(1), 7)
                "took" -> say(if (last.startsWith("$")) "\$SYS\$|Success|Command sent" else "Received JSON: $last")
                "order" -> order(step.getString(1))
                "pass" -> pass(step.getInt(1))
                "ask" -> hub.ask()
                "quit" -> hub.quit()
                "lost" -> hub.lost()
                "info" -> assertEquals(at, step.getString(1), show(hub.info))
                "ready" -> assertEquals(at, step.getBoolean(1), hub.ready)
                // These three are what there was since the last time that they were asked for.
                "sent" -> assertEquals(at, strings(step.getJSONArray(1)).map(lines::getString), sent.taken())
                "changes" -> assertEquals(at, strings(step.getJSONArray(1)), changes.taken())
                "answers" -> {
                    val all = step.getJSONObject(1)
                    assertEquals(at, all.keys().asSequence().associateWith(all::getBoolean), answers.toMap())
                    answers.clear()
                }
                else -> throw AssertionError("Unknown $at")
            }
        }
    }

    @Test
    fun `the hub does what it does in the web app`() {
        val cases = file.getJSONArray("cases")
        for (case in List(cases.length(), cases::getJSONObject)) run(case.getString("name"), case.getJSONArray("steps"))
    }
}
