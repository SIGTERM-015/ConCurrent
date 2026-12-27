package app.concurrent.android.worn

import android.content.Context
import android.util.AtomicFile
import app.concurrent.android.BuildConfig
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.WidgetKeyStore
import org.json.JSONObject
import java.io.File

/** What reads one device, pauses it and takes it off. */
data class WornKey(val deviceId: String, val secret: String, val server: String = "https://${BuildConfig.CONCURRENT_HOST}")

/** The keys of the notifications, by device, encrypted like those of the widgets. */
class WornKeyStore(context: Context, private val cipher: KeyCipher = WidgetKeyStore.cipher()) {
    private val file = AtomicFile(File(context.applicationContext.noBackupFilesDir, "worn_keys.enc"))
    private val prefs = context.applicationContext.getSharedPreferences("concurrent_worn", Context.MODE_PRIVATE)

    fun all(): List<WornKey> = synchronized(LOCK) {
        val root = read()
        root.keys().asSequence().map { id -> root.getJSONObject(id).let { WornKey(id, it.getString("secret"), it.getString("server")) } }.toList()
    }

    fun get(deviceId: String): WornKey? = all().find { it.deviceId == deviceId }

    fun save(key: WornKey) = change { put(key.deviceId, JSONObject().put("secret", key.secret).put("server", key.server)) }

    /** Only if it is still that key: another may have come while the server refused this one. */
    fun remove(key: WornKey): Boolean = synchronized(LOCK) {
        if (get(key.deviceId) != key) return false
        change { remove(key.deviceId) }
        dismiss(key.deviceId, null)
        true
    }

    /** What the notification said when it was swiped away. It stays away until it has something else to say. */
    fun dismissed(deviceId: String): String? = prefs.getString(deviceId, null)

    fun dismiss(deviceId: String, what: String?) = prefs.edit().putString(deviceId, what).apply()

    private fun read(): JSONObject = runCatching { JSONObject(String(cipher.decrypt(file.readFully()))) }.getOrDefault(JSONObject())

    private fun change(what: JSONObject.() -> Unit): Unit = synchronized(LOCK) {
        val bytes = cipher.encrypt(read().apply(what).toString().toByteArray())
        val out = file.startWrite()
        try {
            out.write(bytes)
            file.finishWrite(out)
        } catch (e: java.io.IOException) {
            file.failWrite(out)
            throw e
        }
    }

    private companion object {
        val LOCK = Any()
    }
}
