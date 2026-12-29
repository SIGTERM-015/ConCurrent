package app.concurrent.android.cable

import android.content.Intent
import android.os.Bundle
import androidx.lifecycle.Lifecycle
import app.concurrent.android.LauncherActivity

/** Control without a network. What the page sends goes to the hub on the cable, and only while this is in front. */
class OfflineActivity : PageActivity("concurrentHub"), Relay.Panel {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        open()
    }

    override fun heard(message: String) {
        // A page in a WebView cannot ask for it. Without it a rhythm would end with the screen.
        if ("\"order\"" in message) web.keepScreenOn = "\"pulse\"" in message
        service?.heard(this, message)
    }

    override fun connected(to: CableService.Local) {
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) to.show(this, visible = true, front = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
    }

    override fun onResume() {
        super.onResume()
        service?.show(this, visible = true, front = true)
    }

    override fun onPause() {
        service?.show(this, visible = true, front = false)
        super.onPause()
    }

    override fun onStop() {
        service?.show(this, visible = false, front = false)
        super.onStop()
    }

    override fun leave() = runOnUiThread {
        startActivity(Intent(this, LauncherActivity::class.java).setAction(LauncherActivity.ONLINE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }
}
