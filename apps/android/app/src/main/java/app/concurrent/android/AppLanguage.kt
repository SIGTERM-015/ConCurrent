package app.concurrent.android

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * The language chosen inside the web app, for what this app draws itself: the notification and the widgets.
 * Until the page tells, it is the one of the phone.
 */
object AppLanguage : AppChoice("language", "es", "en") {
    fun of(context: Context): String = context.inAppLanguage().getString(R.string.language)

    /** The same context, with the texts in the language of the app. */
    fun Context.inAppLanguage(): Context {
        val chosen = chosen(this) ?: return this
        val config = Configuration(resources.configuration)
        config.setLocale(Locale(chosen, config.locales[0].country))
        return createConfigurationContext(config)
    }
}
