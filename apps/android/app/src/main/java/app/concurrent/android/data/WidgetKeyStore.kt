package app.concurrent.android.data

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.concurrent.android.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** What the button of a widget sends now, and how far it can be changed on the widget itself. */
data class WidgetShot(
    val mode: String,
    val intensity: Int,
    val durationMs: Int,
    val maxIntensity: Int = intensity,
    val modes: List<String> = listOf(mode),
    /** The level every mode begins at. */
    val start: Int = intensity,
) {
    fun stepped(by: Int): WidgetShot {
        // From 12, more is 15 and less is 10.
        val next = if (by > 0) (intensity / by + 1) * by else -(((intensity - 1) / -by) * by)
        return copy(intensity = next.coerceIn(1, maxIntensity))
    }

    /** No mode inherits the level chosen for another. */
    fun withMode(next: String): WidgetShot = if (next == mode || next !in modes) this else copy(mode = next, intensity = start)

    fun toJson(): JSONObject = JSONObject()
        .put("mode", mode)
        .put("intensity", intensity)
        .put("durationMs", durationMs)
        .put("maxIntensity", maxIntensity)
        .put("modes", modes.joinToString(","))
        .put("start", start)

    companion object {
        val VALID_MODES = setOf("vibrate", "sound", "shock")

        /** Widgets saved before the level could be changed have only the first three. */
        fun fromJson(json: JSONObject): WidgetShot? = validated(
            mode = json.optString("mode"),
            intensity = json.optInt("intensity", -1),
            durationMs = json.optInt("durationMs", -1),
            maxIntensity = if (json.has("maxIntensity")) json.optInt("maxIntensity", -1) else null,
            modes = json.optString("modes").ifEmpty { null },
            start = if (json.has("start")) json.optInt("start", -1) else null,
        )

        fun validated(
            mode: String?,
            intensity: Int?,
            durationMs: Int?,
            maxIntensity: Int? = null,
            modes: String? = null,
            start: Int? = null,
        ): WidgetShot? {
            if (mode == null || mode !in VALID_MODES) return null
            val level = intensity ?: return null
            val duration = durationMs ?: return null
            if (level !in 1..100 || duration !in 300..15_000) return null
            val max = maxIntensity ?: level
            val all = modes?.split(",") ?: listOf(mode)
            val first = start ?: level
            if (max !in level..100 || first !in 1..max || mode !in all || !VALID_MODES.containsAll(all)) return null
            return WidgetShot(mode, level, duration, max, all, first)
        }
    }
}

data class WidgetKeyEntry(
    val appWidgetId: Int,
    val serverOrigin: String,
    val deviceId: String,
    val deviceName: String,
    val secret: String,
    val shot: WidgetShot?,
)

interface KeyCipher {
    fun encrypt(plaintext: ByteArray): ByteArray
    fun decrypt(ciphertext: ByteArray): ByteArray

    /** Takes another key when the one there is does not work any more. Throws when no other would work either. */
    fun renew() {}
}

/**
 * Encrypts widget keys with an AES-256-GCM key held in Android Keystore.
 * Stored files are excluded from cloud and device backups via manifest rules.
 */
class AndroidKeystoreCipher(
    private val alias: String = KEY_ALIAS,
) : KeyCipher {
    /** Every store has the same key, and two at once must not each make one. */
    private fun getOrCreateKey(): SecretKey = synchronized(KEY_LOCK) { key() ?: create(alias) }

    private fun key() = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }.getKey(alias, null) as? SecretKey

    private fun create(alias: String): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    override fun renew(): Unit = synchronized(KEY_LOCK) {
        // When another key does not work either, it is the keystore, and the one there is may be good again later.
        encrypt(ByteArray(0), create("$alias.other"))
        runCatching { KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }.deleteEntry("$alias.other") }
        if (runCatching { encrypt(ByteArray(0)) }.isFailure) create(alias)
    }

    override fun encrypt(plaintext: ByteArray): ByteArray = encrypt(plaintext, getOrCreateKey())

    private fun encrypt(plaintext: ByteArray, key: SecretKey): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        val body = cipher.doFinal(plaintext)
        return ByteArray(1 + iv.size + body.size).apply {
            this[0] = iv.size.toByte()
            System.arraycopy(iv, 0, this, 1, iv.size)
            System.arraycopy(body, 0, this, 1 + iv.size, body.size)
        }
    }

    override fun decrypt(ciphertext: ByteArray): ByteArray {
        require(ciphertext.size > 13) { "Ciphertext truncated" }
        val ivLen = ciphertext[0].toInt() and 0xFF
        require(ivLen in 12..16 && ciphertext.size > 1 + ivLen) { "Invalid IV" }
        val iv = ciphertext.copyOfRange(1, 1 + ivLen)
        val body = ciphertext.copyOfRange(1 + ivLen, ciphertext.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        // A new key could not read it, and would take the place of one that may only be missing for a moment.
        cipher.init(Cipher.DECRYPT_MODE, checkNotNull(key()) { "No key" }, GCMParameterSpec(128, iv))
        return cipher.doFinal(body)
    }

    companion object {
        private val KEY_LOCK = Any()
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "concurrent_widget_keys_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}

/** What the installed apps have in the file of the widgets is text. */
private class AsText(private val cipher: KeyCipher) : KeyCipher by cipher {
    override fun encrypt(plaintext: ByteArray): ByteArray = Base64.encode(cipher.encrypt(plaintext), Base64.NO_WRAP)
    override fun decrypt(ciphertext: ByteArray) = cipher.decrypt(Base64.decode(ciphertext, Base64.NO_WRAP))
}

/**
 * Encrypted store of per-widget keys (`appWidgetId -> WidgetKeyEntry`), the keys no widget has any more, and
 * pending configuration nonces (`state`) used to validate intents returning from the web page.
 * Secrets are never logged and never written to plaintext preferences.
 */
class WidgetKeyStore(
    context: Context,
    cipher: KeyCipher = AndroidKeystoreCipher(),
) {
    private val appContext = context.applicationContext
    private val file = SealedFile(File(appContext.noBackupFilesDir, "widget_keys.enc"), AsText(cipher))
    private val pendingPrefs = appContext.getSharedPreferences("concurrent_widget_pending", Context.MODE_PRIVATE)

    fun beginPendingConfig(appWidgetId: Int, nowMillis: Long = System.currentTimeMillis()): String = synchronized(LOCK) {
        val nonce = generateNonce()
        pendingPrefs.edit()
            .putString(pendingNonceKey(appWidgetId), nonce)
            .putLong(pendingAtKey(appWidgetId), nowMillis)
            .apply()
        nonce
    }

    fun consumePendingConfig(
        appWidgetId: Int,
        state: String?,
        nowMillis: Long = System.currentTimeMillis(),
    ): Boolean = synchronized(LOCK) {
        if (state.isNullOrBlank()) return false
        val expected = pendingPrefs.getString(pendingNonceKey(appWidgetId), null) ?: return false
        val createdAt = pendingPrefs.getLong(pendingAtKey(appWidgetId), 0L)
        if (nowMillis - createdAt > PENDING_TTL_MS || !constantTimeEquals(expected, state)) {
            return false
        }
        pendingPrefs.edit()
            .remove(pendingNonceKey(appWidgetId))
            .remove(pendingAtKey(appWidgetId))
            .putString(answeredKey(appWidgetId), state)
            .apply()
        true
    }

    /** Whether the page answered the configuration that was opened with this `state`. */
    fun wasAnswered(appWidgetId: Int, state: String?): Boolean = synchronized(LOCK) {
        state != null && pendingPrefs.getString(answeredKey(appWidgetId), null) == state
    }

    fun clearPendingConfig(appWidgetId: Int): Unit = synchronized(LOCK) {
        pendingPrefs.edit()
            .remove(pendingNonceKey(appWidgetId))
            .remove(pendingAtKey(appWidgetId))
            .remove(answeredKey(appWidgetId))
            .apply()
    }

    fun saveForWidget(
        appWidgetId: Int,
        serverOrigin: String,
        deviceId: String,
        deviceName: String,
        secret: String,
        shot: WidgetShot?,
    ): WidgetKeyEntry = synchronized(LOCK) {
        val saved = file.readOrBegin(Saved(), ::savedIn)
        val entry = WidgetKeyEntry(
            appWidgetId = appWidgetId,
            serverOrigin = serverOrigin,
            deviceId = deviceId,
            deviceName = deviceName,
            secret = secret,
            shot = shot,
        )
        val before = saved.widgets[appWidgetId]?.takeIf { it.secret != secret }
        writeLocked(Saved(saved.widgets + (appWidgetId to entry), saved.gone + listOfNotNull(before)))
        entry
    }

    fun getForWidget(appWidgetId: Int): WidgetKeyEntry? = synchronized(LOCK) { readLocked()?.widgets?.get(appWidgetId) }

    /** Changes what the button sends. Two quick taps both count. */
    fun changeShot(appWidgetId: Int, change: (WidgetShot) -> WidgetShot): WidgetKeyEntry? = synchronized(LOCK) {
        val saved = readLocked() ?: return null
        val entry = saved.widgets[appWidgetId] ?: return null
        val changed = entry.copy(shot = entry.shot?.let(change))
        if (changed != entry) writeLocked(saved.copy(widgets = saved.widgets + (appWidgetId to changed)))
        changed
    }

    fun listEntries(): List<WidgetKeyEntry> = synchronized(LOCK) { readLocked()?.widgets?.values.orEmpty().toList() }

    /** The keys of widgets that were removed or set up again. The server still takes them, until [forget]. */
    fun gone(): List<WidgetKeyEntry> = synchronized(LOCK) { readLocked()?.gone.orEmpty() }

    /** The server no longer takes this one. */
    fun forget(key: WidgetKeyEntry): Unit = synchronized(LOCK) {
        val saved = readLocked() ?: return
        writeLocked(saved.copy(gone = saved.gone.filter { it.secret != key.secret }))
    }

    fun removeWidget(appWidgetId: Int): Unit = synchronized(LOCK) {
        clearPendingConfig(appWidgetId)
        val saved = readLocked() ?: return
        val entry = saved.widgets[appWidgetId] ?: return
        writeLocked(Saved(saved.widgets - appWidgetId, saved.gone + entry))
    }

    fun clearAll(): Unit = synchronized(LOCK) {
        file.delete()
        pendingPrefs.edit().clear().apply()
    }

    private data class Saved(val widgets: Map<Int, WidgetKeyEntry> = emptyMap(), val gone: List<WidgetKeyEntry> = emptyList())

    /** Null when it cannot be read. */
    private fun readLocked(): Saved? = file.read(Saved(), ::savedIn)

    private fun savedIn(text: String): Saved {
        val root = JSONObject(text)
        val widgets = root.keys().asSequence().mapNotNull(String::toIntOrNull).associateWith { entryOf(it, root.getJSONObject(it.toString())) }
        val gone = root.optJSONArray(GONE)
        return Saved(widgets, List(gone?.length() ?: 0) { i -> gone!!.getJSONObject(i).let { entryOf(it.getInt("widget"), it) } })
    }

    private fun entryOf(appWidgetId: Int, json: JSONObject) = WidgetKeyEntry(
        appWidgetId = appWidgetId,
        serverOrigin = json.getString("serverOrigin"),
        deviceId = json.getString("deviceId"),
        deviceName = json.getString("deviceName"),
        secret = json.getString("secret"),
        shot = json.optJSONObject("shot")?.let(WidgetShot::fromJson),
    )

    private fun jsonOf(entry: WidgetKeyEntry): JSONObject = JSONObject()
        .put("serverOrigin", entry.serverOrigin)
        .put("deviceId", entry.deviceId)
        .put("deviceName", entry.deviceName)
        .put("secret", entry.secret)
        .apply { entry.shot?.let { put("shot", it.toJson()) } }

    private fun writeLocked(saved: Saved) {
        val root = JSONObject()
        for ((widgetId, entry) in saved.widgets) root.put(widgetId.toString(), jsonOf(entry))
        root.put(GONE, JSONArray(saved.gone.map { jsonOf(it).put("widget", it.appWidgetId) }))
        file.write(root.toString())
    }

    companion object {
        /** One for all: every tap and every worker makes a store of its own over the same file. */
        private val LOCK = Any()
        private const val GONE = "gone"
        private const val PENDING_TTL_MS = 15 * 60 * 1000L
        private val random = SecureRandom()

        private fun pendingNonceKey(appWidgetId: Int) = "nonce_$appWidgetId"
        private fun answeredKey(appWidgetId: Int) = "answered_$appWidgetId"
        private fun pendingAtKey(appWidgetId: Int) = "at_$appWidgetId"

        internal fun generateNonce(): String {
            val bytes = ByteArray(24)
            random.nextBytes(bytes)
            return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        }

        internal fun constantTimeEquals(a: String, b: String): Boolean {
            val ab = a.toByteArray(StandardCharsets.UTF_8)
            val bb = b.toByteArray(StandardCharsets.UTF_8)
            if (ab.size != bb.size) return false
            var diff = 0
            for (i in ab.indices) diff = diff or (ab[i].toInt() xor bb[i].toInt())
            return diff == 0
        }

        /**
         * Validates and normalizes the `server` extra from a widget return intent.
         * Release builds accept only `https://<CONCURRENT_HOST>`. Debug builds additionally allow
         * loopback HTTP hosts (`127.0.0.1`, `localhost`, `10.0.2.2`) for local/emulator tests.
         */
        fun validateServerOrigin(
            rawServer: String?,
            builtInHost: String = BuildConfig.CONCURRENT_HOST,
            allowDebugOverrides: Boolean = BuildConfig.ALLOW_DEBUG_OVERRIDES,
        ): String? {
            if (rawServer.isNullOrBlank()) return null
            val trimmed = rawServer.trim().trimEnd('/')
            val uri = Uri.parse(trimmed)
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host?.lowercase() ?: return null
            if (!uri.path.isNullOrEmpty() && uri.path != "/") return null
            if (!uri.query.isNullOrEmpty() || !uri.fragment.isNullOrEmpty()) return null
            if (!uri.userInfo.isNullOrEmpty()) return null

            if (scheme == "https" && host == builtInHost.lowercase() && uri.port == -1) {
                return "https://$host"
            }
            if (allowDebugOverrides &&
                (scheme == "http" || scheme == "https") &&
                host in setOf("127.0.0.1", "localhost", "10.0.2.2")
            ) {
                val portPart = if (uri.port != -1) ":${uri.port}" else ""
                return "$scheme://$host$portPart"
            }
            return null
        }

        @Volatile
        private var testCipherOverride: KeyCipher? = null

        fun setTestCipherOverride(cipher: KeyCipher?) {
            testCipherOverride = cipher
        }

        fun create(context: Context): WidgetKeyStore =
            WidgetKeyStore(context, cipher())

        fun cipher(): KeyCipher = testCipherOverride ?: AndroidKeystoreCipher()
    }
}
