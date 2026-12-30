package app.concurrent.android.cable

import android.content.Context
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.SealedFile
import app.concurrent.android.data.WidgetKeyStore
import app.concurrent.android.data.deviceRequest
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.time.OffsetDateTime

/** A shocker, the device it is in the server, and what lets this phone be the one that has its hub. */
data class CableKey(
    val device: String,
    val shocker: Int,
    val secret: String,
    val server: String,
    /** The device as the server last gave it, with what was changed offline since. Null until it was read. */
    val view: String? = null,
    /** What was changed offline, `worn` or `pause`, and the server does not know yet. */
    val unsent: Set<String> = emptySet(),
    /** Of the shocker, for a hub with OpenShock. Null for one with PiShock. */
    val model: String? = null,
) {
    val address get() = Address(shocker, model)
    val name: String? get() = view?.let { JSONObject(it).getString("name") }

    fun request(path: String = "") = deviceRequest(server, device, secret, path)

    /** After a change made in the offline panel. It does as the server does. */
    fun changed(change: JSONObject): CableKey {
        val now = JSONObject(view ?: return this)
        val touched = unsent.toMutableSet()
        // Taking it off also ends a pause that had an end.
        val resumes = change.opt("worn") == false && !now.isNull("pausedUntil")
        if (change.has("worn")) {
            now.put("worn", change.getBoolean("worn"))
            touched += "worn"
        }
        if (change.has("paused") || change.has("pausedUntil") || resumes) {
            val until = change.optString("pausedUntil").ifEmpty { null }
            now.put("paused", until != null || change.optBoolean("paused")).put("pausedUntil", until ?: JSONObject.NULL)
            touched += "pause"
        }
        return copy(view = now.toString(), unsent = touched)
    }

    /**
     * What the server has to be told, or null. [server] is the device as it is there now. Only what holds others back is told:
     * by the time that the server hears that it was put on or resumed, it may not be so any more, and others could send.
     */
    fun toTell(server: JSONObject): JSONObject? {
        val mine = JSONObject(view ?: return null)
        val now = Instant.now()
        val change = JSONObject()
        if ("worn" in unsent && !mine.getBoolean("worn") && server.getBoolean("worn")) change.put("worn", false)
        if ("pause" in unsent && pauseEnd(mine, now) > pauseEnd(server, now)) {
            if (mine.isNull("pausedUntil")) change.put("paused", true) else change.put("pausedUntil", mine.getString("pausedUntil"))
        }
        return change.takeIf { it.length() > 0 }
    }

    /** One that is over is none. One without an end is longer than any other. */
    private fun pauseEnd(view: JSONObject, now: Instant): Instant = when {
        !view.getBoolean("paused") -> Instant.MIN
        view.isNull("pausedUntil") -> Instant.MAX
        else -> OffsetDateTime.parse(view.getString("pausedUntil")).toInstant().takeIf { it > now } ?: Instant.MIN
    }

    /** This device in an answer of the server. Null for anything else, for example the page of a Wi-Fi that wants a sign-in. */
    fun viewIn(body: String): JSONObject? = try {
        JSONObject(body).takeIf { it.getString("id") == device && it.has("name") && it.has("worn") && it.has("paused") }
    } catch (_: JSONException) {
        null
    }

    /** After the server was told what [asked] had, which was this key then. What was changed meanwhile goes next. */
    fun known(asked: CableKey, view: JSONObject? = null): CableKey =
        if (unsent.isEmpty() || this == asked) copy(view = view?.toString() ?: this.view, unsent = emptySet()) else this
}

/**
 * The keys of the devices whose hub is on the cable of this phone, encrypted like those of the widgets. Cable mode is on
 * for a device while its key is here. The keys of the devices that it was turned off for stay until the server knows.
 */
class CableKeyStore(context: Context, cipher: KeyCipher = WidgetKeyStore.cipher()) {
    private val file = SealedFile(File(context.applicationContext.noBackupFilesDir, "cable_keys.enc"), cipher)
    private val prefs = context.applicationContext.getSharedPreferences("concurrent_cable", Context.MODE_PRIVATE)

    private data class Saved(val keys: List<CableKey> = emptyList(), val off: List<CableKey> = emptyList())

    fun all(): List<CableKey> = synchronized(LOCK) { read()?.keys.orEmpty() }

    fun turnedOff(): List<CableKey> = synchronized(LOCK) { read()?.off.orEmpty() }

    /** The answer of a set-up. The keys that its devices had here are given back: the server lets a device have several. */
    fun save(keys: List<CableKey>) = change({ file.readOrBegin(Saved(), ::savedIn) }) { saved ->
        val (again, others) = saved.keys.partition { old -> keys.any { it.device == old.device } }
        // The shocker is another device now.
        val (moved, rest) = others.partition { old -> keys.any { it.address == old.address } }
        // Also what was changed before the mode was turned off here, when the server does not know yet.
        val known = saved.off + again
        Saved(rest + keys.map { key -> known.findLast { it.device == key.device && it.view != null }?.let { key.copy(view = it.view, unsent = it.unsent) } ?: key }, saved.off + again.map { it.copy(unsent = emptySet()) } + moved)
    }

    /** Keys that the page made and this phone will not use. The server is told, or their devices could not be used at all. */
    fun refuse(keys: List<CableKey>) = change({ file.readOrBegin(Saved(), ::savedIn) }) { saved ->
        val known = (saved.keys + saved.off).map { it.secret }
        saved.copy(off = saved.off + keys.filter { it.secret !in known })
    }

    /** Only if it is still there. */
    fun update(secret: String, how: (CableKey) -> CableKey) = change { saved ->
        val one = { key: CableKey -> if (key.secret == secret) how(key) else key }
        Saved(saved.keys.map(one), saved.off.map(one))
    }

    fun turnOff(keys: List<CableKey>) = change { saved ->
        val (off, on) = saved.keys.partition { key -> keys.any { it.secret == key.secret } }
        Saved(on, saved.off + off)
    }

    /** The server does not take this one any more. */
    fun forget(key: CableKey) = change { saved -> Saved(saved.keys.filter { it.secret != key.secret }, saved.off.filter { it.secret != key.secret }) }

    /** Gives the word that the answer to a set-up must bring back. */
    fun beginSetUp(now: Long = System.currentTimeMillis()): String {
        val state = WidgetKeyStore.generateNonce()
        prefs.edit().putString("state", state).putLong("at", now).apply()
        return state
    }

    /** Whether this is the answer to the last set-up. Only once. */
    fun endSetUp(state: String, now: Long = System.currentTimeMillis()): Boolean {
        val expected = prefs.getString("state", null) ?: return false
        if (now - prefs.getLong("at", 0) > SET_UP_MS || !WidgetKeyStore.constantTimeEquals(expected, state)) return false
        prefs.edit().remove("state").remove("at").apply()
        return true
    }

    /** `auto`, `light` or `dark`, as last chosen in the web app. */
    val theme: String get() = prefs.getString("theme", null) ?: "auto"

    fun chooseTheme(theme: String?) {
        if (theme in THEMES) prefs.edit().putString("theme", theme).apply()
    }

    /** Null when it cannot be read. */
    private fun read(): Saved? = file.read(Saved(), ::savedIn)

    private fun savedIn(text: String) = JSONObject(text).let { Saved(keysIn(it.getJSONArray("keys")), keysIn(it.getJSONArray("off"))) }

    private fun keysIn(list: JSONArray) = List(list.length()) { i ->
        val o = list.getJSONObject(i)
        CableKey(
            o.getString("device"), o.getInt("shocker"), o.getString("secret"), o.getString("server"),
            o.optString("view").ifEmpty { null }, o.getString("unsent").split(",").filter(String::isNotEmpty).toSet(),
            // Those from before OpenShock have none.
            o.optString("model").ifEmpty { null },
        )
    }

    private fun jsonOf(keys: List<CableKey>) = JSONArray(
        keys.map {
            JSONObject().put("device", it.device).put("shocker", it.shocker).put("secret", it.secret).put("server", it.server)
                .put("view", it.view).put("unsent", it.unsent.joinToString(",")).put("model", it.model)
        },
    )

    private fun change(from: () -> Saved? = ::read, what: (Saved) -> Saved): Unit = synchronized(LOCK) {
        val before = from() ?: return
        val after = what(before)
        if (after == before) return
        file.write(JSONObject().put("keys", jsonOf(after.keys)).put("off", jsonOf(after.off)).toString())
    }

    private companion object {
        val LOCK = Any()
        val THEMES = setOf("auto", "light", "dark")
        const val SET_UP_MS = 15 * 60_000L
    }
}
