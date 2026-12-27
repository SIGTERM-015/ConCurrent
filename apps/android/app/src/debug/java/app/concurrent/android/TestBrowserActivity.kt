package app.concurrent.android

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity

/** Debug-only stand-in for the browser: answers a widget configuration the way the web page does, in a new task. */
class TestBrowserActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val page = intent.data ?: return
        val answer = "intent://widget#Intent;scheme=concurrent;package=$packageName;" +
            "S.widget=${page.getQueryParameter("widget")};S.state=${page.getQueryParameter("state")};" +
            "S.server=$server;S.device=dev-emu;S.name=Collar%20azul;S.key=$key;" +
            "S.mode=shock;S.modes=vibrate%2Csound%2Cshock;i.intensity=30;i.max=100;i.durationMs=1000;end"
        if (answers) startActivity(Intent.parseUri(answer, Intent.URI_INTENT_SCHEME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    companion object {
        var server = ""
        var key = ""
        var answers = true
    }
}
