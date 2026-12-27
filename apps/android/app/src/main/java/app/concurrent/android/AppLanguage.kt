package app.concurrent.android

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * The language chosen inside the web app, for what this app draws itself: the notification and the widgets.
 * Until the page tells, it is the one of the phone.
 */
object AppLanguage {
    private const val CHOSEN = "language"
    private val KNOWN = setOf("es", "en")

    private fun prefs(context: Context) = context.getSharedPreferences("concurrent_app", Context.MODE_PRIVATE)

    fun choose(context: Context, language: String?) {
        if (language in KNOWN) prefs(context).edit().putString(CHOSEN, language).apply()
    }

    fun of(context: Context): String = context.inAppLanguage().getString(R.string.language)

    /** The same context, with the texts in the language of the app. */
    fun Context.inAppLanguage(): Context {
        val chosen = prefs(this).getString(CHOSEN, null) ?: return this
        val config = Configuration(resources.configuration)
        config.setLocale(Locale(chosen, config.locales[0].country))
        return createConfigurationContext(config)
    }
}
