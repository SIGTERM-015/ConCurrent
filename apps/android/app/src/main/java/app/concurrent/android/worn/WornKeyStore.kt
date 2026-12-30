package app.concurrent.android.worn

import android.content.Context
import app.concurrent.android.BuildConfig
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.SealedFile
import app.concurrent.android.data.WidgetKeyStore
import org.json.JSONObject
import java.io.File

/** What reads one device, pauses it and takes it off. */
data class WornKey(val deviceId: String, val secret: String, val server: String = "https://${BuildConfig.CONCURRENT_HOST}")

/** The keys of the notifications, by device, encrypted like those of the widgets. */
class WornKeyStore(context: Context, cipher: KeyCipher = WidgetKeyStore.cipher()) {
    private val file = SealedFile(File(context.applicationContext.noBackupFilesDir, "worn_keys.enc"), cipher)
    private val prefs = context.applicationContext.getSharedPreferences("concurrent_worn", Context.MODE_PRIVATE)

    fun all(): List<WornKey> = synchronized(LOCK) {
        val root = read() ?: return emptyList()
        root.keys().asSequence().map { id -> root.getJSONObject(id).let { WornKey(id, it.getString("secret"), it.getString("server")) } }.toList()
    }

    fun get(deviceId: String): WornKey? = all().find { it.deviceId == deviceId }

    fun save(key: WornKey): Unit = synchronized(LOCK) {
        val root = file.readOrBegin(JSONObject(), ::JSONObject)
        file.write(root.put(key.deviceId, JSONObject().put("secret", key.secret).put("server", key.server)).toString())
    }

    /** Only if it is still that key: another may have come while the server refused this one. */
    fun remove(key: WornKey): Boolean = synchronized(LOCK) {
        val root = read() ?: return false
        if (get(key.deviceId) != key) return false
        root.remove(key.deviceId)
        file.write(root.toString())
        dismiss(key.deviceId, null)
        true
    }

    /** What the notification said when it was swiped away. It stays away until it has something else to say. */
    fun dismissed(deviceId: String): String? = prefs.getString(deviceId, null)

    fun dismiss(deviceId: String, what: String?) = prefs.edit().putString(deviceId, what).apply()

    /** Null when it cannot be read. */
    private fun read(): JSONObject? = file.read(JSONObject(), ::JSONObject)

    private companion object {
        val LOCK = Any()
    }
}
