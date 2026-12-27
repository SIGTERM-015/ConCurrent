package app.concurrent.android

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle

/**
 * Takes the icon chosen in the page, `intent://icon/<name>#Intent;scheme=concurrent;...;end`, and shows nothing.
 * Only the nightly has more than one, so only its manifest has this activity.
 */
class IconActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent?.data?.lastPathSegment?.let { choose(this, it) }
        finish()
    }

    companion object {
        /** The entries of the launcher in `src/nightly/AndroidManifest.xml`. */
        private val ICONS = mapOf("dusk" to "DuskIcon", "aurora" to "AuroraIcon")

        fun choose(context: Context, name: String) {
            if (name !in ICONS) return
            // The chosen one first, so that the app is never without an entry.
            for ((icon, entry) in ICONS.entries.sortedByDescending { it.key == name }) {
                context.packageManager.setComponentEnabledSetting(
                    ComponentName(context, "app.concurrent.android.$entry"),
                    if (icon == name) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP,
                )
            }
        }
    }
}
