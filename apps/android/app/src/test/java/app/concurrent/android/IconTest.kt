package app.concurrent.android

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class IconTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun state(entry: String) = context.packageManager.getComponentEnabledSetting(ComponentName(context, "app.concurrent.android.$entry"))

    private fun ask(icon: String) = assertTrue(
        Robolectric.buildActivity(IconActivity::class.java, Intent(Intent.ACTION_VIEW, Uri.parse("concurrent://icon/$icon"))).create().get().isFinishing,
    )

    @Test
    fun keepsOneIconOfTheTwoAndIgnoresAnyOther() {
        ask("aurora")
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, state("AuroraIcon"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, state("DuskIcon"))
        ask("other")
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, state("AuroraIcon"))
        ask("dusk")
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, state("DuskIcon"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, state("AuroraIcon"))
    }

    @Test
    fun opensTheAppInATaskOfItsOwnSoThatTurningAnEntryOffDoesNotCloseIt() {
        val entry = Robolectric.buildActivity(EntryActivity::class.java, Intent(Intent.ACTION_MAIN)).create().get()
        val opened = shadowOf(entry).nextStartedActivity
        assertEquals(ComponentName(context, LauncherActivity::class.java), opened.component)
        assertTrue(opened.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
        assertTrue(entry.isFinishing)
    }
}
