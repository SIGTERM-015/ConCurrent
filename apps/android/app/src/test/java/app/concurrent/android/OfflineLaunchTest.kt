package app.concurrent.android

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.WorkManager
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.HubInfo
import app.concurrent.android.cable.OfflineActivity
import app.concurrent.android.cable.Shocker
import app.concurrent.android.data.KeyCipher
import app.concurrent.android.data.WidgetKeyStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities

/** When the app opens the offline panel, and when the web app. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class OfflineLaunchTest {
    private object Plain : KeyCipher {
        override fun encrypt(plaintext: ByteArray) = plaintext
        override fun decrypt(ciphertext: ByteArray) = ciphertext
    }

    private val context: Context = ApplicationProvider.getApplicationContext()

    @Before
    fun setUp() {
        WidgetKeyStore.setTestCipherOverride(Plain)
        runCatching { WorkManager.initialize(context, Configuration.Builder().build()) }
    }

    @After
    fun tearDown() = WidgetKeyStore.setTestCipherOverride(null)

    private fun internet(works: Boolean) {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val can = ShadowNetworkCapabilities.newInstance()
        // A Wi-Fi without internet is a network too.
        shadowOf(can).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        if (works) shadowOf(can).addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, can)
    }
    private fun cable() = CableKeyStore(context).save(listOf(CableKey("dev-1", 420, "ck_" + "a".repeat(43), "https://concurrent.sigterm.vodka")))
    private fun opened(action: String = Intent.ACTION_MAIN): Intent =
        shadowOf(Robolectric.buildActivity(LauncherActivity::class.java, Intent(action)).create().get()).nextStartedActivity
    private fun Intent.isPanel() = assertEquals(ComponentName(context, OfflineActivity::class.java), component)
    /** The address that the browser opens. */
    private fun Intent.web() = data!!.also { assertEquals("concurrent.sigterm.vodka/", it.host + it.path) }

    @Test
    fun `without internet and in cable mode it is the offline panel`() {
        cable()
        internet(false)
        opened().isPanel()
        // The panel found the server, whatever Android thinks of the network.
        opened(LauncherActivity.ONLINE).web()
    }

    @Test
    fun `with internet it is the web app, which is told that there is a panel`() {
        cable()
        internet(true)
        assertEquals("1", opened().web().getQueryParameter("offline"))
    }

    @Test
    fun `without cable mode it is always the web app`() {
        internet(false)
        assertEquals(null, opened().web().getQueryParameter("offline"))
        // Nor is there a set-up without a hub.
        assertEquals(null, opened(LauncherActivity.SET_UP).web().getQueryParameter("cable"))
    }

    @Test
    fun `the set-up says what the hub has`() {
        val hub = HubInfo(3, listOf(Shocker(420, false), Shocker(421, true)))
        assertEquals("https://concurrent.sigterm.vodka/?cable=a-word&hub=Next&shockers=420%2C421&phone=robolectric", LauncherActivity.resolveSetUpUri("concurrent.sigterm.vodka", "a-word", hub).toString())
    }
}
