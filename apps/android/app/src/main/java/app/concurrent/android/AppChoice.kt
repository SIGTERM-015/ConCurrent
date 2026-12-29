package app.concurrent.android

import android.content.Context

/** Something chosen inside the web app that this app follows too. What it does not know changes nothing. */
abstract class AppChoice(private val name: String, private vararg val known: String) {
    private fun prefs(context: Context) = context.getSharedPreferences("concurrent_app", Context.MODE_PRIVATE)

    protected fun chosen(context: Context): String? = prefs(context).getString(name, null)

    fun choose(context: Context, value: String?) {
        if (value in known) prefs(context).edit().putString(name, value).apply()
    }
}
