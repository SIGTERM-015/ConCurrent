package app.concurrent.android

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.trusted.TrustedWebActivityIntentBuilder
import androidx.core.content.ContextCompat
import com.google.androidbrowserhelper.trusted.TwaLauncher

/**
 * Shared TWA launcher with Custom Tab fallback, styled with ConCurrent's ivory paper palette.
 */
object BrowserLauncher {
    /** Takes the place of the browser in tests, so none is needed on the emulator. Nothing sets it in a release. */
    @Volatile
    var testBrowser: Class<out Activity>? = null

    fun launch(context: Context, uri: Uri, onNoBrowser: (() -> Unit)? = null): TwaLauncher {
        if (BuildConfig.ALLOW_DEBUG_OVERRIDES) {
            testBrowser?.let {
                context.startActivity(Intent(context, it).setData(uri))
                return TwaLauncher(context)
            }
        }
        val paper = ContextCompat.getColor(context, R.color.paper)
        val colors = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(paper)
            .setNavigationBarColor(paper)
            .setNavigationBarDividerColor(paper)
            .build()

        val twaBuilder = TrustedWebActivityIntentBuilder(uri)
            .setDefaultColorSchemeParams(colors)

        val launcher = TwaLauncher(context)
        launcher.launch(
            twaBuilder,
            null,
            null,
            null,
            TwaLauncher.FallbackStrategy { ctx, builder, _, _ ->
                launchCustomTabFallback(ctx, builder.uri, colors, onNoBrowser)
            },
        )
        return launcher
    }

    private fun launchCustomTabFallback(
        context: Context,
        uri: Uri,
        colors: CustomTabColorSchemeParams,
        onNoBrowser: (() -> Unit)?,
    ) {
        val customTabsIntent = CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colors)
            .setShowTitle(false)
            .build()
        try {
            customTabsIntent.launchUrl(context, uri)
        } catch (_: ActivityNotFoundException) {
            val viewIntent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
            try {
                context.startActivity(viewIntent)
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(context, R.string.no_browser_error, Toast.LENGTH_LONG).show()
                onNoBrowser?.invoke()
            }
        }
    }
}
