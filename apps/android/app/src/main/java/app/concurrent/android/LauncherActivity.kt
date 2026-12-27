package app.concurrent.android

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import app.concurrent.android.widget.WidgetRefreshWorker
import app.concurrent.android.worn.WornKeyStore
import app.concurrent.android.worn.WornWorker
import com.google.androidbrowserhelper.trusted.TwaLauncher

/**
 * Opens the built-in ConCurrent PWA in a Trusted Web Activity (so Clerk Google sign-in and
 * passkeys work natively), falling back to a Custom Tab when no TWA-capable browser is available.
 * Also handles verified guest links (`https://<concurrentHost>/g/...`).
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
        twaLauncher = BrowserLauncher.launch(this, resolveLaunchUri(intent, BuildConfig.CONCURRENT_HOST, WornKeyStore(this).all().size, AppLanguage.of(this))) { finish() }
    }

    override fun onDestroy() {
        twaLauncher?.destroy()
        twaLauncher = null
        super.onDestroy()
    }

    companion object {
        fun resolveLaunchUri(intent: Intent?, builtInHost: String, notices: Int, language: String): Uri {
            val data = intent?.data
            if (data != null &&
                data.scheme.equals("https", ignoreCase = true) &&
                data.host.equals(builtInHost, ignoreCase = true) &&
                (data.path ?: "").startsWith("/g/")
            ) {
                return data
            }
            // Tells the page that this app can show the notification of a worn device, how many it has, which app
            // this is, so that the page can say when there is a newer one, and the language it draws in.
            val home = data?.takeIf { it.scheme == "https" && it.host.equals(builtInHost, ignoreCase = true) && it.path == "/" }
            return (home ?: Uri.Builder().scheme("https").authority(builtInHost).path("/").build())
                .buildUpon()
                .appendQueryParameter("android", notices.toString())
                .apply { if (BuildConfig.NIGHTLY) appendQueryParameter("app", "nightly") }
                .appendQueryParameter("version", BuildConfig.VERSION_NAME)
                .appendQueryParameter("revision", BuildConfig.APP_REVISION.toString())
                .appendQueryParameter("language", language)
                .build()
        }
    }
}
