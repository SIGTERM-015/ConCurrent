package app.concurrent.android.cable

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager.LayoutParams
import android.widget.Toast
import androidx.core.content.ContextCompat
import app.concurrent.android.AppLanguage.inAppLanguage
import app.concurrent.android.LauncherActivity
import app.concurrent.android.R

/**
 * What Android opens when the hub is plugged in, which is how an app gets to use it. It shows nothing and lets touches
 * through. When cable mode was never set up, it waits a moment for the hub to say what it has, and opens the set-up.
 * A tap in the web app, `intent://usb#Intent;scheme=concurrent;...;end`, opens the set-up always, or says that there is no hub.
 */
class PlugActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var looks = 0
    private val tapped get() = intent.action == Intent.ACTION_VIEW

    /** Android is asking whether this app may use the hub. */
    private var asking = false
    private val answer = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!asking) return
            asking = false
            if (CableService.mayUse(context) != true) return end()
            // The service may have given up meanwhile.
            CableService.start(context)
            look()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ContextCompat.registerReceiver(this, answer, IntentFilter(CableService.ALLOWED), ContextCompat.RECEIVER_NOT_EXPORTED)
        // Made again under the question, whose answer is still to come.
        CableService.start(this, ask = tapped && savedInstanceState == null)
        // The page that has the port asks the hub by itself.
        if (CableService.lent || !tapped && CableKeyStore(this).all().isNotEmpty()) return finish()
        window.addFlags(LayoutParams.FLAG_NOT_TOUCHABLE or LayoutParams.FLAG_NOT_FOCUSABLE)
        window.attributes = window.attributes.apply { alpha = 0f }
        if (!tapped) return look()
        when (CableService.mayUse(this)) {
            true -> look()
            false -> asking = true
            null -> end()
        }
    }

    private fun look() {
        val hub = CableService.hub
        if (hub == null && looks++ < LOOKS) {
            handler.postDelayed(::look, EVERY_MS)
            return
        }
        if (hub == null) return end()
        if (tapped || hub.lacks(emptyList())) startActivity(Intent(this, LauncherActivity::class.java).setAction(LauncherActivity.SET_UP).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    /** There is no hub that can be used. */
    private fun end() {
        if (tapped) Toast.makeText(this, inAppLanguage().getString(R.string.cable_out), Toast.LENGTH_LONG).show()
        finish()
    }

    override fun onStop() {
        super.onStop()
        // The question may cover this, and its answer opens the set-up.
        if (!asking) finish()
    }

    override fun onDestroy() {
        unregisterReceiver(answer)
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private companion object {
        const val EVERY_MS = 250L
        const val LOOKS = 40
    }
}
