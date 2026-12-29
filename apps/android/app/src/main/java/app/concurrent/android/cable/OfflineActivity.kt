package app.concurrent.android.cable

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.IBinder
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.BuildConfig
import app.concurrent.android.LauncherActivity
import app.concurrent.android.R
import org.json.JSONObject

/**
 * Control without a network: the web app that this app carries, in a WebView that reaches nothing else. What it sends
 * goes to the hub on the cable through [CableService], and only while this is in front.
 */
class OfflineActivity : AppCompatActivity(), ServiceConnection, Relay.Panel {
    private lateinit var web: WebView
    private lateinit var frame: FrameLayout
    private var service: CableService.Local? = null
    private var reply: JavaScriptReplyProxy? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        // Without colours of the system behind the bars. `paint` says how they are.
        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT).let { enableEdgeToEdge(it, it) }
        super.onCreate(savedInstanceState)
        val able = WebViewCompat.getCurrentWebViewPackage(this) != null &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (!able) {
            Toast.makeText(this, inAppLanguage().getString(R.string.old_webview), Toast.LENGTH_LONG).show()
            return finish()
        }
        val store = CableKeyStore(this)
        // Any app can open this, and a crash would take the service with it.
        runCatching {
            AppLanguage.choose(this, intent.getStringExtra("language"))
            store.chooseTheme(intent.getStringExtra("theme"))
            AppColours.choose(this, intent.getStringExtra("vision"))
        }

        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        web.settings.run {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
        }
        web.webViewClient = OnlyOurs(this)
        val ours = setOf(ORIGIN)
        WebViewCompat.addWebMessageListener(web, "concurrentHub", ours) { _, message, _, mainFrame, proxy ->
            val text = message.data
            if (!mainFrame || text == null) return@addWebMessageListener
            reply = proxy
            // A page in a WebView cannot ask for it. Without it a rhythm would end with the screen.
            if ("\"order\"" in text) web.keepScreenOn = "\"pulse\"" in text
            service?.heard(this, text)
        }
        WebViewCompat.addWebMessageListener(web, "concurrentLook", ours) { _, message, _, _, _ -> paint(message.data == "dark") }
        WebViewCompat.addDocumentStartJavaScript(web, firstScript(AppLanguage.of(this), store.theme, AppColours.of(this)), ours)

        frame = FrameLayout(this).apply { addView(web) }
        setContentView(frame)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        paint(if (store.theme == "auto") night else store.theme == "dark")
        CableService.start(this)
        bindService(Intent(this, CableService::class.java), this, Context.BIND_AUTO_CREATE)
    }

    /** The bars and what is behind them are as the page is, whatever the phone is. */
    private fun paint(dark: Boolean) {
        val config = Configuration(resources.configuration)
        config.uiMode = config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv() or if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        val paper = createConfigurationContext(config).getColor(R.color.paper)
        frame.setBackgroundColor(paper)
        web.setBackgroundColor(paper)
        WindowCompat.getInsetsController(window, frame).run {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
        service = binder as CableService.Local
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) binder.show(this, visible = true, front = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        web.loadUrl("$ORIGIN/")
    }

    override fun onServiceDisconnected(name: ComponentName) = finish()

    override fun onResume() {
        super.onResume()
        service?.show(this, visible = true, front = true)
    }

    override fun onPause() {
        service?.show(this, visible = true, front = false)
        super.onPause()
    }

    override fun onStop() {
        service?.show(this, visible = false, front = false)
        super.onStop()
    }

    override fun onDestroy() {
        if (::web.isInitialized) {
            unbindService(this)
            frame.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }

    override fun post(message: String) = runOnUiThread { if (!isDestroyed) reply?.postMessage(message) }

    override fun leave() = runOnUiThread {
        startActivity(Intent(this, LauncherActivity::class.java).setAction(LauncherActivity.ONLINE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    /** Serves the web app out of the app, and nothing from anywhere else. */
    private class OnlyOurs(private val activity: OfflineActivity) : WebViewClient() {
        private val assets = WebViewAssetLoader.AssetsPathHandler(activity)
        private val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/") { path -> if (path.isEmpty()) index() else assets.handle("web/$path") }
            .build()

        /** The Worker says in the page that it is a nightly, and here the app does: apps/worker/src/page.ts. */
        private fun index(): WebResourceResponse {
            val page = activity.assets.open("web/index.html").bufferedReader().use { it.readText() }
            val html = if (BuildConfig.NIGHTLY) page.replaceFirst("<html", "<html data-channel=\"nightly\"") else page
            return WebResourceResponse("text/html", "utf-8", html.byteInputStream())
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
            loader.shouldInterceptRequest(request.url)?.apply { responseHeaders = mapOf("Content-Security-Policy" to POLICY) }
                ?: WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), "".byteInputStream())

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !isOurs(request.url)

        /** Otherwise it would take the whole app with it, and the service. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            activity.finish()
            return true
        }
    }

    companion object {
        const val ORIGIN = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}"
        /** Also for what a WebView does not ask about, such as a WebSocket. */
        private const val POLICY = "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'"

        private fun isOurs(url: Uri) = url.scheme == "https" && url.encodedAuthority == WebViewAssetLoader.DEFAULT_DOMAIN

        /** Before any script of the page. What was chosen in the panel stays until the web app gives something else. */
        private fun firstScript(language: String, theme: String, vision: String): String {
            val given = JSONObject.quote("$language $theme $vision")
            return """
                if (localStorage.getItem('concurrent-given') !== $given) {
                  localStorage.setItem('concurrent-language', '$language');
                  localStorage.setItem('concurrent-theme', '$theme');
                  localStorage.setItem('concurrent-vision', '$vision');
                  localStorage.setItem('concurrent-given', $given);
                }
                new MutationObserver(() => concurrentLook.postMessage(document.documentElement.dataset.theme))
                  .observe(document, { attributes: true, subtree: true, attributeFilter: ['data-theme'] });
            """.trimIndent()
        }
    }
}
