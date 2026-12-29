package app.concurrent.android

import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.CableService
import app.concurrent.android.cable.HubInfo
import app.concurrent.android.cable.OfflineActivity
import app.concurrent.android.cable.OpenShock
import app.concurrent.android.cable.PiShock
import app.concurrent.android.widget.WidgetRefreshWorker
import app.concurrent.android.worn.WornKeyStore
import app.concurrent.android.worn.WornWorker
import com.google.androidbrowserhelper.trusted.TwaLauncher

/**
 * Opens the built-in ConCurrent PWA in a Trusted Web Activity (so Clerk Google sign-in and
 * passkeys work natively), falling back to a Custom Tab when no TWA-capable browser is available.
 * Also handles verified guest links (`https://<concurrentHost>/g/...`). In cable mode and without a network it opens
 * the offline panel instead.
 */
class LauncherActivity : AppCompatActivity() {
    private var twaLauncher: TwaLauncher? = null
    private var cameBack = false

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        // Made again under a browser that is already open: there is nothing to launch, only to leave.
        if (savedInstanceState != null) {
            cameBack = true
            return
        }
        open(intent)
        // Where the system does not wake the app by itself, this is what draws the widgets again after an update.
        WidgetRefreshWorker.runNow(applicationContext)
        if (WornKeyStore(this).all().isNotEmpty()) WornWorker.runNow(applicationContext)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        cameBack = false
        open(intent)
    }

    override fun onRestart() {
        super.onRestart()
        cameBack = true
    }

    // Not in onRestart: a new intent for a stopped activity arrives between the two.
    override fun onResume() {
        super.onResume()
        if (cameBack) finish()
    }

    private fun open(intent: Intent) {
        twaLauncher?.destroy()
        twaLauncher = null
        val store = CableKeyStore(this)
        val cable = store.all().isNotEmpty()
        val hub = CableService.hub
        if (cable) {
            CableService.start(this, ask = true)
            if (intent.action != ONLINE && !isOnline()) return startActivity(Intent(this, OfflineActivity::class.java))
        }
        val uri = if (intent.action == SET_UP && hub != null) {
            resolveSetUpUri(BuildConfig.CONCURRENT_HOST, store.beginSetUp(), hub, LaunchWord.next(this))
        } else {
            resolveLaunchUri(intent, BuildConfig.CONCURRENT_HOST, WornKeyStore(this).all().size, AppLanguage.of(this), AppColours.of(this), cable) { LaunchWord.next(this) }
        }
        twaLauncher = BrowserLauncher.launch(this, uri) { finish() }
    }

    private fun isOnline(): Boolean {
        val network = getSystemService(ConnectivityManager::class.java)
        return network.getNetworkCapabilities(network.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    }

    override fun onDestroy() {
        twaLauncher?.destroy()
        twaLauncher = null
        super.onDestroy()
    }

    companion object {
        /** Opens the set-up of the hub on the cable. */
        const val SET_UP = "app.concurrent.android.SET_UP"
        /** The server answers, whatever Android thinks of the network. */
        const val ONLINE = "app.concurrent.android.ONLINE"

        fun resolveSetUpUri(builtInHost: String, state: String, hub: HubInfo, word: String): Uri =
            Uri.Builder().scheme("https").authority(builtInHost).path("/")
                .appendQueryParameter("cable", state)
                .appendQueryParameter("hub", hub.name)
                .run {
                    when (hub) {
                        is PiShock -> appendQueryParameter("shockers", hub.shockers.joinToString(",") { it.id.toString() })
                        is OpenShock -> appendQueryParameter("firmware", "openshock")
                    }
                }
                .appendQueryParameter("phone", Build.MODEL)
                // The page may be in the middle of giving a hub its Wi-Fi, and goes on with that.
                .appendQueryParameter("word", word)
                .apply { if (BuildConfig.NIGHTLY) appendQueryParameter("app", "nightly") }
                .build()

        fun resolveLaunchUri(intent: Intent?, builtInHost: String, notices: Int, language: String, colours: String, cable: Boolean, word: () -> String): Uri {
            val data = intent?.data
            if (data != null &&
                data.scheme.equals("https", ignoreCase = true) &&
                data.host.equals(builtInHost, ignoreCase = true) &&
                (data.path ?: "").startsWith("/g/")
            ) {
                return data
            }
            // Tells the page that this app can show the notification of a worn device, how many it has, which app
            // this is, so that the page can say when there is a newer one, the language and the colours it draws in, whether
            // it has something to do offline, and the word that shows that a request comes from there.
            val home = data?.takeIf { it.scheme == "https" && it.host.equals(builtInHost, ignoreCase = true) && it.path == "/" }
            return (home ?: Uri.Builder().scheme("https").authority(builtInHost).path("/").build())
                .buildUpon()
                .appendQueryParameter("android", notices.toString())
                .apply { if (BuildConfig.NIGHTLY) appendQueryParameter("app", "nightly") }
                .appendQueryParameter("version", BuildConfig.VERSION_NAME)
                .appendQueryParameter("revision", BuildConfig.APP_REVISION.toString())
                .appendQueryParameter("language", language)
                .appendQueryParameter("colours", colours)
                .apply { if (cable) appendQueryParameter("offline", "1") }
                .appendQueryParameter("word", word())
                .build()
        }
    }
}
