package app.concurrent.android.cable

import android.os.Handler
import app.concurrent.android.data.ApiResult
import app.concurrent.android.data.DeviceApiClient
import app.concurrent.android.data.isConfirmed
import app.concurrent.android.data.isStill
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import java.util.concurrent.TimeUnit

/**
 * Between the hub and whoever sends: the server, over one socket for each device, or the offline panel. Never both.
 * It decides nothing. When one of them goes away, its shockers are stopped. All of it runs on the thread of [handler].
 */
class Relay(
    private val store: CableKeyStore,
    private val handler: Handler,
    /** Goes on while the phone sleeps. */
    private val clock: () -> Long,
    write: (String) -> Unit,
    /** Something that the notification says may be different. */
    private val onChange: () -> Unit,
    /** Something was changed offline. The server has to know it also when the hub or all of this is gone by then. */
    private val onUnsent: () -> Unit,
) {
    /** The offline panel. */
    interface Panel {
        fun post(message: String)

        /** Back to the web app. */
        fun leave()
    }

    val hub = Hub(write, ::later) { update() }
    var keys = store.all()
        private set
    private val links = mutableMapOf<String, Link>()
    /** Until when the pulses for a shocker are dropped, after a stop on this phone. */
    private val muted = mutableMapOf<Address, Long>()
    /** The last stop of each key on this phone. */
    private val stops = mutableMapOf<String, Any>()
    /** The keys whose last stop the server did not confirm. What is on may be going over Wi-Fi, past this phone. */
    private val unconfirmed = mutableSetOf<String>()
    private var panel: Panel? = null
    /** The panel can be touched. Only then may it send. */
    private var front = false
    private var told: String? = null
    private var sentAt = 0L

    /** Whether the server reaches every device that this hub has. */
    val connected get() = keys.filter(::ready).let { all -> all.isNotEmpty() && all.all { links[it.secret]?.open == true } }

    val stopUnconfirmed get() = keys.any { it.secret in unconfirmed }

    /** The devices of this hub, or all of them when there is no hub. */
    val these get() = if (hub.info == null) keys else keys.filter(::here)

    private fun here(key: CableKey) = hub.info?.has(key.address) == true
    private fun ready(key: CableKey) = hub.ready && here(key)

    /** After a set-up. */
    fun reload() {
        keys = store.all()
        update()
    }

    /** The network is back, or it is another one, and what was open on the last one is as good as gone. */
    fun online() {
        links.values.forEach { it.hurry() }
        watch()
    }

    /** Opens the sockets that should be open, closes the others, and tells the panel what there is. */
    private fun update() {
        for (gone in links.keys - keys.map { it.secret }.toSet()) links.remove(gone)!!.run {
            end()
            hub.stop(shocker) {}
        }
        for (key in keys) links.getOrPut(key.secret) { Link(key.secret, key.address) }.want(panel == null && ready(key))
        tellPanel()
        if (keys.isEmpty()) panel?.leave()
        onChange()
    }

    private fun change(secret: String, how: (CableKey) -> CableKey) {
        store.update(secret, how)
        keys = store.all()
        // Also after a change of the page itself: one from before it may still be on its way there.
        tellPanel()
    }

    /** The key was taken back, or this phone gave it back. */
    private fun ended(secret: String) {
        keys.find { it.secret == secret }?.let(store::forget)
        reload()
    }

    /** The button of the notification. What the server still sends is dropped until it knows, or for a while. */
    fun stop() {
        for (key in these) {
            hub.stop(key.address) {}
            val until = clock() + MUTE_MS
            muted[key.address] = until
            val mine = Any()
            stops[key.secret] = mine
            api({ sendStop(key.server, key.device, key.secret) }) { result ->
                if (result.isConfirmed) muted.remove(key.address, until)
                when {
                    // The one that was tapped after it says how it is.
                    stops[key.secret] !== mine -> {}
                    result.isConfirmed -> confirmed(key.secret)
                    else -> {
                        unconfirmed += key.secret
                        onChange()
                        lookLater(key, mine)
                    }
                }
            }
        }
    }

    private fun confirmed(secret: String) {
        if (unconfirmed.remove(secret)) onChange()
    }

    /** Reads the device until nothing is on. It is not stopped again: by then somebody may have sent something else. */
    private fun lookLater(key: CableKey, stop: Any): Unit = later(LONGEST_WAIT_MS) {
        val waits = { stops[key.secret] === stop && key.secret in unconfirmed && keys.any { it.secret == key.secret } }
        if (waits()) api({ fetchState(key.server, key.device, key.secret) }) { state ->
            when {
                !waits() -> {}
                state.isStill -> confirmed(key.secret)
                state is ApiResult.Refused && state.statusCode == 401 -> ended(key.secret)
                else -> lookLater(key, stop)
            }
        }
    }

    private fun <T> api(what: suspend DeviceApiClient.() -> T, then: (T) -> Unit) {
        scope.launch {
            val result = API.what()
            handler.post { then(result) }
        }
    }

    fun turnOff() {
        store.turnOff(these)
        reload()
    }

    /** The service ends. */
    fun close() {
        links.values.forEach { it.end() }
        links.clear()
        hub.quit()
    }

    /** What the server and the panel send: a `CableOrder` of packages/core. */
    private fun obey(shocker: Address, order: JSONObject, refused: Boolean, late: Boolean = false, answer: (JSONObject) -> Unit) {
        val n = order.getLong("n")
        val done = { ok: Boolean -> answer(JSONObject().put("n", n).put("ok", ok)) }
        if (order.getString("type") == "stop") return hub.stop(shocker, done)
        val pulse = Pulse(order.getString("mode"), order.getInt("intensity"), order.getInt("ms"))
        val valid = order.getString("type") == "pulse" && pulse.mode in MODES && pulse.level in 0..100 && pulse.ms <= Hub.PULSE_MS
        when {
            // Also one that came late: what was stopped here must not go on over the other way.
            !valid || refused || clock() < (muted[shocker] ?: 0) -> done(false)
            late -> answer(JSONObject().put("n", n).put("ok", false).put("why", "late"))
            else -> hub.pulse(shocker, pulse, done)
        }
    }

    // The offline panel

    /** [front] is whether it can be touched. While it is not [visible] the sockets may open. */
    fun show(from: Panel, visible: Boolean, front: Boolean) {
        // Another one took its place.
        if (!front && panel !== from) return
        if (this.front && !front) for (key in keys) hub.stop(key.address) {}
        this.front = front
        val shown = from.takeIf { visible }
        if (panel === shown) return
        panel = shown
        told = null
        sentAt = clock()
        update()
        watch()
    }

    /** An answer goes to who asked, also when it is not on the screen any more. */
    fun heard(from: Panel, message: String) = try {
        val json = JSONObject(message)
        val key = keys.find { it.device == json.optString("device") }
        when {
            json.has("hello") -> {
                told = null
                tellPanel()
            }
            key == null -> {}
            json.has("order") -> {
                sentAt = clock()
                obey(key.address, json.getJSONObject("order"), !front) { from.post(JSONObject().put("device", key.device).put("answer", it).toString()) }
            }
            json.has("change") -> {
                sentAt = clock()
                val change = json.getJSONObject("change")
                change.optString("pausedUntil").ifEmpty { null }?.let(OffsetDateTime::parse)
                change(key.secret) { it.changed(change) }
                onUnsent()
            }
            else -> {}
        }
    } catch (_: JSONException) {
        // Not a message of our page.
    } catch (_: DateTimeParseException) {
        // Nor this.
    }

    private fun tellPanel() {
        // Here the cable is the only way, whatever the server last said, and what an older app stored has none.
        val devices = keys.filter { it.view != null }.map { key ->
            val way = JSONObject().put("way", "usb").put("online", ready(key))
            JSONObject(key.view!!).put("online", ready(key)).put("ways", JSONArray().put(way))
        }
        val message = JSONObject().put("devices", JSONArray(devices)).toString()
        if (message == told) return
        told = message
        panel?.post(message)
    }

    private var watching = 0

    /** While the panel is open: when the server answers, knows what changed, and nothing was sent for a while, back to the web app. */
    private fun watch() {
        val mine = ++watching
        if (panel == null || keys.isEmpty()) return
        var left = keys.size
        var all = true
        for (key in keys) sync(key.secret) { ok ->
            all = all && ok
            if (--left > 0 || mine != watching) return@sync
            val quiet = clock() - sentAt
            if (all && quiet >= QUIET_MS && keys.none { it.unsent.isNotEmpty() }) panel?.leave()
            else later(if (all) (QUIET_MS - quiet).coerceAtLeast(0) else WATCH_MS) { if (mine == watching) watch() }
        }
    }

    // The server

    /** Reads the device, and tells the server what was changed offline. */
    private fun sync(secret: String, then: (Boolean) -> Unit) {
        // The worker may have told it already.
        keys = store.all()
        val key = keys.find { it.secret == secret }
        if (key == null) {
            handler.post(::reload)
            return then(false)
        }
        val known = { view: JSONObject? ->
            // Under the panel nothing changes by itself, or it would end what the owner is doing there.
            if (view != null) change(secret) { it.known(key, view.takeIf { _ -> panel == null || it.view == null }) }
            then(view != null)
        }
        ask(key, key.request()) { server ->
            val news = server?.let(key::toTell)
            if (news == null) known(server) else ask(key, key.request().patch(news.toString().toRequestBody(JSON)), known)
        }
    }

    /** The answer is the device, or null when it did not come. */
    private fun ask(key: CableKey, request: Request.Builder, then: (JSONObject?) -> Unit) = call(request.build()) { status, body ->
        if (status == 401) ended(key.secret)
        then(if (status == 200) key.viewIn(body) else null)
    }

    /** The status is 0 when there is no answer. */
    private fun call(request: Request, then: (Int, String) -> Unit) = HTTP.newCall(request).enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
            handler.post { then(0, "") }
        }

        override fun onResponse(call: Call, response: Response) {
            val body = try { response.use { it.body!!.string() } } catch (e: IOException) { return onFailure(call, e) }
            handler.post { then(response.code, body) }
        }
    })

    private fun later(ms: Long, what: () -> Unit) {
        handler.postDelayed(what, ms)
    }

    /** The socket of one device. It is open only while the hub is there, which is how the server knows. */
    private inner class Link(private val secret: String, var shocker: Address) : WebSocketListener() {
        /** Changes with every try, so that what an old one left behind counts for nothing. Null while it should be closed. */
        private var turn: Any? = null
        private var socket: WebSocket? = null
        var open = false
            private set
        private var openedAt = 0L
        private var tries = 0
        /** When this socket was asked for, once there was a connection to ask on. */
        private var askedAt = 0L
        /** When the last order came. */
        private var heardAt = 0L
        /** How far `at` was behind the clock of this phone in the quickest message. Null until the server says its clock. */
        private var quickest: Long? = null

        fun want(on: Boolean) {
            if (on == (turn != null)) return
            if (on) {
                tries = 0
                begin()
            } else {
                end()
            }
        }

        fun hurry() {
            if (turn == null) return
            end()
            want(true)
        }

        fun end() {
            turn = null
            // One that is still opening could end up in the place of the next.
            if (open) socket?.close(1000, null) else socket?.cancel()
            drop()
        }

        private fun drop() {
            socket = null
            if (open) hub.stop(shocker) {}
            open = false
        }

        private fun begin() {
            val mine = Any()
            turn = mine
            val key = keys.find { it.secret == secret } ?: return
            if (key.unsent.isEmpty()) {
                socket = HTTP.newWebSocket(key.request("/cable").build(), this)
                return
            }
            // Before anyone can send again.
            sync(secret) { ok -> if (turn === mine) if (ok) begin() else again() }
        }

        private fun again() {
            val mine = Any()
            turn = mine
            later(minOf(FIRST_WAIT_MS shl tries.coerceAtMost(10), LONGEST_WAIT_MS)) { if (turn === mine) begin() }
            tries++
        }

        private fun on(ws: WebSocket, what: () -> Unit) {
            handler.post { if (ws === socket) what() }
        }

        override fun onOpen(webSocket: WebSocket, response: Response) {
            // Not less than nothing, when the time of the phone was set back meanwhile.
            val asked = clock() - (response.receivedResponseAtMillis - response.sentRequestAtMillis).coerceAtLeast(0)
            on(webSocket) {
                open = true
                openedAt = clock()
                askedAt = asked
                quickest = null
                heardAt = openedAt
                compareAgain(webSocket)
                onChange()
            }
        }

        /** What is forgiven to the two clocks grows with every hour that no order comes. Another socket compares them again. */
        private fun compareAgain(ws: WebSocket) {
            if (ws !== socket) return
            val left = heardAt + COMPARED_MS - clock()
            if (left > 0) later(left) { compareAgain(ws) } else hurry()
        }

        override fun onMessage(webSocket: WebSocket, text: String) = on(webSocket) {
            try {
                val order = JSONObject(text)
                when (order.getString("type")) {
                    "clock" -> compare(order.getLong("at"))
                    // The offline panel begins with what the server last said.
                    "access" -> sync(secret) { onChange() }
                    "radio" -> called(order)
                    // Every pulse says when it left. A stop has no age.
                    else -> obey(shocker, order, !order.has("at"), order.has("at") && isLate(order.getLong("at"))) { webSocket.send(it.toString()) }
                }
            } catch (_: JSONException) {
                // Without an answer the server closes, and nothing goes on.
            }
        }

        /** Its shocker was paired, here or anywhere else, and is called like this from the next order on. */
        private fun called(message: JSONObject) {
            val radio = OpenShock.address(message) ?: return
            if (radio == shocker) return
            shocker = radio
            change(secret) { it.copy(shocker = radio.id, model = radio.model) }
        }

        /** The two clocks are never the same, and do not run equally fast either: this forgives a third of a second in an hour. */
        private fun took(at: Long) = clock() - clock() / 10_000 - at

        /** The first message. If the network held back this one too, nothing can be compared with it. */
        private fun compare(at: Long) {
            if (clock() - askedAt <= LATE_MS) {
                quickest = took(at)
                return
            }
            socket?.close(1000, null)
            lost(null)
        }

        /** The network held it back. */
        private fun isLate(at: Long): Boolean {
            heardAt = clock()
            val took = took(at)
            val least = minOf(took, quickest ?: return true)
            quickest = least
            return took - least > LATE_MS
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            on(webSocket) { lost(code) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = on(webSocket) { lost(response?.code) }

        private fun lost(code: Int?) {
            if (open && clock() - openedAt > LONGEST_WAIT_MS) tries = 0
            drop()
            if (code == ENDED || code == 401) return ended(secret)
            again()
            onChange()
        }
    }

    companion object {
        private const val ENDED = 4403
        private const val LATE_MS = 1_500L
        private const val MUTE_MS = 5_000L
        private const val FIRST_WAIT_MS = 500L
        private const val LONGEST_WAIT_MS = 10_000L
        private const val COMPARED_MS = 60 * 60_000L
        private const val WATCH_MS = 5_000L
        private const val QUIET_MS = 3_000L
        private val MODES = setOf("vibrate", "sound", "shock")
        val JSON = "application/json".toMediaType()
        private val API by lazy { DeviceApiClient() }

        /** Outlives the service: ending it must not cut a stop short. */
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

        /** The pings find out that a network went away without a word, and keep the way open through a router. */
        val HTTP: OkHttpClient by lazy {
            OkHttpClient.Builder().callTimeout(10, TimeUnit.SECONDS).pingInterval(15, TimeUnit.SECONDS).build()
        }
    }
}
