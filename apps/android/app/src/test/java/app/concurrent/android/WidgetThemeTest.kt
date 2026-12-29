package app.concurrent.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.datastore.preferences.core.emptyPreferences
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import androidx.glance.appwidget.compose
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidget
import app.concurrent.android.widget.DeviceWidgetContent
import app.concurrent.android.widget.WidgetDisplayState
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Draws the widget as a launcher would, by day and by night. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WidgetThemeTest {
    @OptIn(ExperimentalGlanceRemoteViewsApi::class)
    private fun draw(name: String, width: Int = 320, height: Int = 160, mode: String = "shock", colours: String = AppColours.NORMAL): Bitmap {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val display = WidgetDisplayState(
            appWidgetId = 7,
            configured = true,
            deviceName = "Collar",
            statusLine = "Parado",
            shot = WidgetShot(mode, 20, 1000, maxIntensity = 100, modes = listOf("vibrate", "sound", "shock")),
            colours = colours,
        )
        val views = runBlocking {
            GlanceRemoteViews().compose(context, DpSize(width.dp, height.dp)) { DeviceWidgetContent(display) }.remoteViews
        }
        val parent = FrameLayout(context)
        parent.addView(views.apply(context, parent))
        fun exactly(size: Int) = View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY)
        parent.measure(exactly(width), exactly(height))
        parent.layout(0, 0, width, height)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        parent.draw(Canvas(bitmap))
        System.getenv("SHOTS")?.let { folder ->
            File(folder, "widget-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        return bitmap
    }

    private fun Bitmap.hex(x: Int, y: Int) = "%06x".format(getPixel(x, y) and 0xffffff)

    /** The paper, a mode that is not chosen, the chosen one, and the button that sends. */
    private fun Bitmap.colors() = listOf(hex(160, 6), hex(24, 73), hex(224, 73), hex(80, 126))

    @Test
    @Config(qualifiers = "notnight")
    fun isPaperByDay() = assertEquals(listOf("f6f0e2", "eee3cf", "a84423", "a84423"), draw("day").colors())

    @Test
    @Config(qualifiers = "notnight")
    fun takesTheColoursChosenInTheAppByDay() {
        assertEquals(listOf("b93000", "1e2254"), listOf("shock", "vibrate").map { draw("cvd-$it", mode = it, colours = "cvd").hex(80, 126) })
        assertEquals(listOf("7b622d", "0b0305"), listOf("shock", "vibrate").map { draw("achroma-$it", mode = it, colours = "achroma").hex(80, 126) })
    }

    @Test
    @Config(qualifiers = "night")
    fun takesTheColoursChosenInTheAppByNight() {
        assertEquals(listOf("ee7220", "a9cff8"), listOf("shock", "vibrate").map { draw("cvd-night-$it", mode = it, colours = "cvd").hex(80, 126) })
        assertEquals(listOf("b07a5c", "fef8ea"), listOf("shock", "vibrate").map { draw("achroma-night-$it", mode = it, colours = "achroma").hex(80, 126) })
    }

    /** What is not the colour of the button, wherever it is on it. */
    private fun Bitmap.symbol(): Set<Pair<Int, Int>> {
        val back = getPixel(70, height - 34)
        return (70 until 95).flatMap { x -> (height - 50 until height - 18).map { x to it } }.filter { (x, y) -> getPixel(x, y) != back }.toSet()
    }

    /** The smallest one has no room for the names of the modes, so the button shows the symbol of its own. */
    @Test
    fun tellsTheModesApartWithoutColour() {
        val (vibrate, sound, shock) = listOf("vibrate", "sound", "shock").map { draw("small-$it", 190, 100, it).symbol() }
        for ((one, other) in listOf(vibrate to sound, vibrate to shock, sound to shock)) {
            assertTrue("${((one - other) + (other - one)).size} pixels", ((one - other) + (other - one)).size > 60)
        }
    }

    @Test
    fun fitsSmallSizes() {
        draw("low", 320, 100)
        draw("narrow", 190, 160)
    }

    @Test
    @Config(qualifiers = "en")
    fun isInTheLanguageChosenInTheApp() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        fun texts(): List<String> {
            val views = runBlocking { DeviceWidget().compose(context, size = DpSize(320.dp, 160.dp), state = emptyPreferences()) }
            val parent = FrameLayout(context)
            fun within(view: View): List<String> = when (view) {
                is TextView -> listOf(view.text.toString())
                is ViewGroup -> (0 until view.childCount).flatMap { within(view.getChildAt(it)) }
                else -> emptyList()
            }
            return within(views.apply(context, parent))
        }
        assertTrue("Tap to set up" in texts())
        AppLanguage.choose(context, "es")
        assertTrue("Toca para configurar" in texts())
    }

    @Test
    @Config(qualifiers = "night")
    fun isDarkByNight() = assertEquals(listOf("1c1418", "261b21", "e0805c", "e0805c"), draw("night").colors())
}
