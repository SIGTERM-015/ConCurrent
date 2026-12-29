package app.concurrent.android

import android.content.Context

/**
 * Whose eyes the colours chosen inside the web app are for, as in apps/web/src/ui/theme.ts: `cvd` is who confuses some of
 * them and `achroma` who sees none. The widgets and the offline panel follow it.
 */
object AppColours : AppChoice("colours", "normal", "cvd", "achroma") {
    const val NORMAL = "normal"

    fun of(context: Context): String = chosen(context) ?: NORMAL
}
