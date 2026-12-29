package app.concurrent.android.cable

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager.LayoutParams
import app.concurrent.android.LauncherActivity

/**
 * What Android opens when the hub is plugged in, which is how an app gets to use it. It shows nothing and lets touches
 * through. When cable mode was never set up, it waits a moment for the hub to say what it has, and opens the set-up.
 */
class PlugActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var looks = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CableService.start(this)
        if (CableKeyStore(this).all().isNotEmpty()) return finish()
        window.addFlags(LayoutParams.FLAG_NOT_TOUCHABLE or LayoutParams.FLAG_NOT_FOCUSABLE)
        window.attributes = window.attributes.apply { alpha = 0f }
        look()
    }

    private fun look() {
        val hub = CableService.hub
        if (hub == null && looks++ < LOOKS) {
            handler.postDelayed(::look, EVERY_MS)
            return
        }
        if (hub?.lacks(emptyList()) == true) startActivity(Intent(this, LauncherActivity::class.java).setAction(LauncherActivity.SET_UP).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    override fun onStop() {
        super.onStop()
        finish()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private companion object {
        const val EVERY_MS = 250L
        const val LOOKS = 40
    }
}
