package app.concurrent.android

import android.app.Activity
import android.app.ActivityOptions
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.window.SplashScreen

/**
 * What the icons of a nightly open. Android closes whatever was opened from an entry of the launcher when that entry
 * is turned off, which is how the icon changes. So this only opens the app, in a task of its own, and leaves.
 */
class EntryActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Without asking, an app that opens itself gets no icon on its splash screen.
        val options = if (Build.VERSION.SDK_INT >= 33) ActivityOptions.makeBasic().setSplashScreenStyle(SplashScreen.SPLASH_SCREEN_STYLE_ICON).toBundle() else null
        startActivity(Intent(this, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), options)
        finishAndRemoveTask()
    }
}
