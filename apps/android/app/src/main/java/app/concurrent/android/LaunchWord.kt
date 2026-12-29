package app.concurrent.android

import android.content.Context
import app.concurrent.android.data.WidgetKeyStore

/**
 * Tells the web app that this app opened from every other app and page, which can open the same things here. Its page may be
 * open for days, so the last one given is good until the next, as often as it comes.
 */
object LaunchWord {
    private fun prefs(context: Context) = context.getSharedPreferences("concurrent_word", Context.MODE_PRIVATE)

    fun next(context: Context): String = WidgetKeyStore.generateNonce().also { prefs(context).edit().putString("word", it).apply() }

    fun isGood(context: Context, word: String): Boolean =
        prefs(context).getString("word", null)?.let { WidgetKeyStore.constantTimeEquals(it, word) } == true
}
