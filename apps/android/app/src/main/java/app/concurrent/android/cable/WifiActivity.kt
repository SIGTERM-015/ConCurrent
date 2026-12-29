package app.concurrent.android.cable

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager.LayoutParams
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import androidx.activity.addCallback
import app.concurrent.android.BuildConfig
import app.concurrent.android.LaunchWord
import app.concurrent.android.LauncherActivity
import app.concurrent.android.data.WidgetKeyStore
import org.json.JSONException
import org.json.JSONObject

/**
 * Gives a hub with OpenShock its Wi-Fi and this server, `intent://wifi#Intent;scheme=concurrent;...;end`, because the web app
 * in the browser cannot reach the cable. The page says everything to the hub, and this only passes it on.
 */
class WifiActivity : PageActivity("concurrentCable"), CableService.Pipe {
    /** What the hub gets, and where the web app goes on. Not a data class, which would print the secret. */
    private class Job(val hub: String, val domain: String, val secret: String, val to: String)

    private lateinit var job: Job
    private var isPlugged = false
    /** The hub took its settings. */
    private var saved = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!hasWord(intent)) {
            // The web app gets the word of now, so that one more tap works.
            openWeb(Uri.Builder().encodedFragment(toIn(intent)))
            return finish()
        }
        job = jobIn(intent) ?: return finish()
        window.addFlags(LayoutParams.FLAG_KEEP_SCREEN_ON)
        onBackPressedDispatcher.addCallback(this) { leave() }
        open(ask = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Opening the web app would end what is being done here, so one without the word changes nothing.
        if (!hasWord(intent)) return
        job = jobIn(intent) ?: return
        setIntent(intent)
        saved = false
        CableService.start(this, ask = true)
        dress()
        load()
    }

    /** Any app and any page can open this, and one that chose the secret would have the hub in its own account. */
    private fun hasWord(intent: Intent) = LaunchWord.isGood(this, intent.text("word"))

    private fun toIn(intent: Intent) = intent.text("to").takeIf(TO::matches)

    private fun jobIn(intent: Intent): Job? {
        val server = WidgetKeyStore.validateServerOrigin(intent.text("server")) ?: return null
        val job = Job(intent.text("hub"), server.substringAfter("://"), intent.text("secret"), toIn(intent) ?: return null)
        return job.takeIf { HUB.matches(it.hub) && SECRET.matches(it.secret) }
    }

    /** What cannot be read would throw, and a crash would take the service with it. */
    private fun Intent.text(name: String) = runCatching { getStringExtra(name) }.getOrNull().orEmpty()

    private fun openWeb(at: Uri.Builder) {
        val address = at.scheme("https").authority(BuildConfig.CONCURRENT_HOST).path("/").build()
        startActivity(Intent(Intent.ACTION_VIEW, address, this, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** The page that opened this is under it. Only when the hub has its settings does it have to go on somewhere else. */
    private fun leave() {
        // Tapped twice.
        if (isFinishing) return
        if (saved) {
            val here = CableKeyStore(this).all().filter { it.model != null }.joinToString(",") { it.device }
            openWeb(
                Uri.Builder().encodedFragment(job.to).appendQueryParameter("hub", job.hub)
                    .apply { if (here.isNotEmpty()) appendQueryParameter("here", here) },
            )
        }
        finish()
    }

    override fun heard(message: String) {
        val json = try {
            JSONObject(message)
        } catch (_: JSONException) {
            // Its message has the whole text in it.
            return
        }
        when {
            json.has("hello") -> post(JSONObject().put("job", JSONObject().put("domain", job.domain).put("secret", job.secret)).put("plugged", isPlugged).toString())
            json.has("write") -> service?.write(this, json.optString("write").toByteArray(Charsets.ISO_8859_1))
            json.has("saved") -> saved = true
            json.has("leave") -> leave()
        }
    }

    // The port

    override fun connected(to: CableService.Local) {
        // An error of the page may quote what the hub said, and otherwise it goes to the log of the phone.
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage) = true
        }
        to.take(this)
    }

    /** Not in onStop: somebody may look up their password in another app. */
    override fun onDestroy() {
        service?.giveBack(this)
        super.onDestroy()
    }

    override fun plugged(now: Boolean) = runOnUiThread {
        isPlugged = now
        post(JSONObject().put("plugged", now).toString())
    }

    override fun said(data: ByteArray) = post(JSONObject().put("data", String(data, Charsets.ISO_8859_1)).toString())

    private companion object {
        val TO = Regex("/[A-Za-z0-9/_-]{1,200}")
        val HUB = Regex("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
        val SECRET = Regex("ch_[A-Za-z0-9_-]{32,125}")
    }
}
