package app.concurrent.android.cable

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.appcompat.app.AppCompatActivity
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage
import app.concurrent.android.LauncherActivity
import app.concurrent.android.data.WidgetKeyStore
import org.json.JSONArray

/**
 * Takes the answer of the set-up page, `intent://cable#Intent;scheme=concurrent;...;end`, with a key for each shocker.
 * It must come from the built-in server and carry the word that the app gave for that set-up. When that is late, or of another
 * set-up, its keys are given back and the set-up opens again. Anything else is ignored.
 */
class CableReturnActivity : AppCompatActivity() {
    private val asked = registerForActivityResult(RequestPermission()) { done() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Made again under the question about notifications, whose answer is still to come.
        if (savedInstanceState != null) return
        val store = CableKeyStore(this)
        // Any app can open this, and a crash would take the service with it.
        val keys = runCatching { keysIn(intent) }.getOrNull() ?: return finish()
        // The way back was tapped twice.
        if (store.all().map { it.secret }.containsAll(keys.map { it.secret })) return done()
        if (!store.endSetUp(intent.getStringExtra("state").orEmpty())) {
            store.refuse(keys)
            CableTellWorker.run(this)
            return open(LauncherActivity.SET_UP)
        }
        store.save(keys)
        AppLanguage.choose(this, intent.getStringExtra("language"))
        store.chooseTheme(intent.getStringExtra("theme"))
        AppColours.choose(this, intent.getStringExtra("vision"))
        CableTellWorker.run(this)
        CableService.start(this)
        if (Build.VERSION.SDK_INT >= 33) asked.launch(Manifest.permission.POST_NOTIFICATIONS) else done()
    }

    /** Whatever they said. The notification that could not be seen until now is drawn again. */
    private fun done() {
        CableService.start(this)
        open(Intent.ACTION_MAIN)
    }

    private fun open(action: String) {
        startActivity(Intent(this, LauncherActivity::class.java).setAction(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    companion object {
        private const val MOST = 16
        private val DEVICE = Regex("[A-Za-z0-9_-]{1,64}")
        private val SECRET = Regex("ck_[A-Za-z0-9_-]{32,125}")

        fun keysIn(intent: Intent): List<CableKey>? {
            val server = WidgetKeyStore.validateServerOrigin(intent.getStringExtra("server")) ?: return null
            val list = JSONArray(intent.getStringExtra("keys") ?: return null)
            if (list.length() !in 1..MOST) return null
            val keys = List(list.length()) { i ->
                val o = list.getJSONObject(i)
                val shocker = o.get("shocker") as? Int ?: return null
                // It goes into the orders as it is.
                val model = if (o.isNull("model")) null else o.getString("model")
                if (model != null && (model !in OpenShock.MODELS || shocker > OpenShock.HIGHEST_ID)) return null
                val key = CableKey(o.getString("device"), shocker, o.getString("key"), server, model = model)
                if (shocker < 0 || !DEVICE.matches(key.device) || !SECRET.matches(key.secret)) return null
                key
            }
            return keys.takeIf { all -> all.distinctBy { it.device }.size == all.size && all.distinctBy { it.address }.size == all.size }
        }
    }
}
