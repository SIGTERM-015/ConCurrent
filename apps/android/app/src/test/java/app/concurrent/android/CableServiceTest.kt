package app.concurrent.android

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.cable.CableKey
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.CableService
import app.concurrent.android.data.WidgetKeyStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.time.Duration

/** What the notification says and does without a hub. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class CableServiceTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var store: CableKeyStore
    private val service = Robolectric.buildService(CableService::class.java)

    @Before
    fun setUp() {
        prepareStores(context)
        store = CableKeyStore(context)
        fun key(n: Int, name: String) = CableKey("dev-$n", 419 + n, "ck_" + "$n".repeat(43), "http://127.0.0.1:9", """{"id":"dev-$n","name":"$name","worn":true}""")
        store.save(listOf(key(1, "Collar"), key(2, "Anklet")))
    }

    @After
    fun tearDown() {
        val looper = looper()
        service.destroy()
        // The next test must not find it still ending.
        looper.thread.join(5_000)
        WidgetKeyStore.setTestCipherOverride(null)
    }

    private fun looper(): Looper = ShadowLooper.getAllLoopers().single { it.thread.name == "cable" && it.thread.isAlive }
    private fun work(ms: Long = 100) = shadowOf(looper()).idleFor(Duration.ofMillis(ms))
    private fun send(intent: Intent) {
        service.get().onStartCommand(intent, 0, 1)
        work()
    }
    private fun shown(): Notification = shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications.single()
    private fun Notification.says(what: String) = extras.getCharSequence(what)?.toString()

    @Test
    fun `it says which devices, how they are, and has two buttons`() {
        service.create()
        send(Intent())
        assertEquals("Collar, Anklet", shown().says(Notification.EXTRA_TITLE))
        assertEquals("No cable", shown().says(Notification.EXTRA_TEXT))
        assertEquals(listOf("Stop", "Turn off"), shown().actions.map { it.title.toString() })
    }

    @Test
    fun `it is in the language of the app`() {
        AppLanguage.choose(context, "es")
        service.create()
        send(Intent())
        assertEquals("Sin cable", shown().says(Notification.EXTRA_TEXT))
        assertEquals(listOf("Parar", "Desactivar"), shown().actions.map { it.title.toString() })
    }

    @Test
    fun `its button turns the mode off for all of them, and the service ends`() {
        service.create()
        send(Intent())
        val button = shadowOf(shown().actions.last().actionIntent).savedIntent
        send(button)
        assertEquals(emptyList<CableKey>(), store.all())
        assertEquals(listOf("dev-1", "dev-2"), store.turnedOff().map { it.device })
        assertTrue(shadowOf(service.get()).isStoppedBySelf)
    }

    @Test
    fun `it says when the server did not confirm a stop`() {
        service.create()
        send(Intent())
        // Nobody answers at that address.
        send(shadowOf(shown().actions.first().actionIntent).savedIntent)
        repeat(300) {
            work(10)
            if (shown().says(Notification.EXTRA_TEXT) == "Not confirmed") return
            Thread.sleep(10)
        }
        assertEquals("Not confirmed", shown().says(Notification.EXTRA_TEXT))
    }

    @Test
    fun `what is no hub is left alone after thirty seconds, and the mode stays on`() {
        service.create()
        send(Intent())
        work(29_000)
        assertFalse(shadowOf(service.get()).isStoppedBySelf)
        work(3_000)
        assertTrue(shadowOf(service.get()).isStoppedBySelf)
        assertEquals(2, store.all().size)
    }
}
