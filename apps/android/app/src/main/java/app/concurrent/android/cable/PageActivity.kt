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
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.concurrent.android.AppColours
import app.concurrent.android.AppLanguage
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.BuildConfig
import app.concurrent.android.R
import org.json.JSONObject

/**
 * The web app that this app carries, in a WebView that reaches nothing else. The page talks to it through
 * `window.<channel>`, and it talks to the hub through [CableService].
 */
abstract class PageActivity(private val channel: String) : AppCompatActivity(), ServiceConnection {
    protected lateinit var web: WebView
    private lateinit var frame: FrameLayout
    protected var service: CableService.Local? = null
    private var reply: JavaScriptReplyProxy? = null
    private var looks: ScriptHandler? = null

    /** What the page says. */
    protected abstract fun heard(message: String)

    /** The service is there. The page loads after this. */
    protected abstract fun connected(to: CableService.Local)

    override fun onCreate(savedInstanceState: Bundle?) {
        // Without colours of the system behind the bars. `paint` says how they are.
        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT).let { enableEdgeToEdge(it, it) }
        super.onCreate(savedInstanceState)
    }

    /** With [ask], Android asks whether this app may use what is on the cable. */
    @SuppressLint("SetJavaScriptEnabled")
    protected fun open(ask: Boolean = false) {
        val able = WebViewCompat.getCurrentWebViewPackage(this) != null &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (!able) {
            Toast.makeText(this, inAppLanguage().getString(R.string.old_webview), Toast.LENGTH_LONG).show()
            return finish()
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
        WebViewCompat.addWebMessageListener(web, channel, OURS) { _, message, _, mainFrame, proxy ->
            val text = message.data
            if (!mainFrame || text == null) return@addWebMessageListener
            reply = proxy
            heard(text)
        }
        WebViewCompat.addWebMessageListener(web, "concurrentLook", OURS) { _, message, _, _, _ -> paint(message.data == "dark") }

        frame = FrameLayout(this).apply { addView(web) }
        setContentView(frame)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        dress()
        CableService.start(this, ask)
        bindService(Intent(this, CableService::class.java), this, Context.BIND_AUTO_CREATE)
    }

    /** The page is next in the language, the theme and the colours of the intent, or in the last ones chosen. */
    protected fun dress() {
        val store = CableKeyStore(this)
        // Any app can open this, and a crash would take the service with it.
        runCatching {
            AppLanguage.choose(this, intent.getStringExtra("language"))
            store.chooseTheme(intent.getStringExtra("theme"))
            AppColours.choose(this, intent.getStringExtra("vision"))
        }
        looks?.remove()
        looks = WebViewCompat.addDocumentStartJavaScript(web, firstScript(AppLanguage.of(this), store.theme, AppColours.of(this)), OURS)
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        paint(if (store.theme == "auto") night else store.theme == "dark")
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

    protected fun load() = web.loadUrl("$ORIGIN/")

    fun post(message: String) = runOnUiThread { if (!isDestroyed) reply?.postMessage(message) }

    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
        service = (binder as CableService.Local).also(::connected)
        load()
    }

    override fun onServiceDisconnected(name: ComponentName) = finish()

    override fun onDestroy() {
        if (::web.isInitialized) {
            unbindService(this)
            frame.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }

    /** Serves the web app out of the app, and nothing from anywhere else. */
    private class OnlyOurs(private val activity: PageActivity) : WebViewClient() {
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

    private companion object {
        const val ORIGIN = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}"
        val OURS = setOf(ORIGIN)
        /** Also for what a WebView does not ask about, such as a WebSocket. */
        const val POLICY = "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'"

        fun isOurs(url: Uri) = url.scheme == "https" && url.encodedAuthority == WebViewAssetLoader.DEFAULT_DOMAIN

        /** Before any script of the page. What was chosen in the page stays until the web app gives something else. */
        fun firstScript(language: String, theme: String, vision: String): String {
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
