package app.concurrent.android

import android.content.Context
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.testing.unit.GlanceAppWidgetUnitTest
import androidx.glance.appwidget.testing.unit.runGlanceAppWidgetUnitTest
import androidx.glance.appwidget.testing.unit.hasStartActivityClickAction
import androidx.glance.testing.unit.hasAnyDescendant
import androidx.glance.testing.unit.hasContentDescription
import androidx.glance.testing.unit.hasText
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidgetContent
import app.concurrent.android.widget.WidgetDisplayState
import app.concurrent.android.widget.WidgetFeedbackKind
import app.concurrent.android.widget.WidgetTap
import app.concurrent.android.widget.WidgetTapActivity
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "es")
class DeviceWidgetUiTest {
    private val shot = WidgetShot("shock", 30, 1000, maxIntensity = 100, modes = listOf("shock", "vibrate", "sound"))
    private val display = WidgetDisplayState(
        appWidgetId = 6,
        configured = true,
        deviceName = "Collar",
        statusLine = "Parado",
        shot = shot,
    )

    private fun GlanceAppWidgetUnitTest.show(width: Int, height: Int, display: WidgetDisplayState) {
        setContext(ApplicationProvider.getApplicationContext<Context>())
        setAppWidgetSize(DpSize(width.dp, height.dp))
        provideComposable { DeviceWidgetContent(display) }
    }

    private fun GlanceAppWidgetUnitTest.has(vararg texts: String) = texts.forEach { onNode(hasText(it)).assertExists() }

    private fun GlanceAppWidgetUnitTest.hasNo(vararg texts: String) =
        texts.forEach { onNode(hasText(it)).assertDoesNotExist() }

    @Test
    fun aWideAndTallWidgetHasTheModesTheLevelAndNoStop() = runGlanceAppWidgetUnitTest {
        show(300, 150, display)
        has("Collar", "Parado", "Vibración", "Sonido", "Electro", "−", "+", "30 % · 1 s")
        hasNo("Parar")
    }

    @Test
    fun aLowOneSaysTheModeOnTheButtonAndANarrowOneShowsItsSymbol() {
        runGlanceAppWidgetUnitTest {
            show(300, 100, display)
            has("Electro 30 % · 1 s", "−", "+")
            hasNo("Vibración")
        }
        runGlanceAppWidgetUnitTest {
            show(200, 100, display)
            has("30 %")
            onNode(hasContentDescription("Electro")).assertExists()
        }
        runGlanceAppWidgetUnitTest {
            show(200, 100, display.copy(running = true))
            has("Parar")
            onNode(hasContentDescription("Electro")).assertDoesNotExist()
        }
    }

    @Test
    fun stopIsThereOnlyWhileALongShotPlays() = runGlanceAppWidgetUnitTest {
        show(300, 150, display.copy(running = true, feedbackKind = WidgetFeedbackKind.SENT, feedbackText = "Enviado"))
        has("Parar", "Enviado")
        hasNo("30 % · 1 s")
    }

    @Test
    fun theBigButtonStopsFromTheTapOnAndSendsAgainAfterwards() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        for ((state, text, tap) in listOf(
            Triple(display, "30 % · 1 s", WidgetTap.SEND),
            Triple(display.copy(running = true), "Parar", WidgetTap.STOP),
            Triple(display.copy(running = true, stopping = true), "Parando…", WidgetTap.STOP),
            Triple(display.copy(stopping = true), "Parando…", WidgetTap.STOP),
        )) runGlanceAppWidgetUnitTest {
            show(300, 150, state)
            onNode(hasAnyDescendant(hasText(text)).and(hasStartActivityClickAction(WidgetTapActivity.intent(context, 6, tap)))).assertExists()
        }
    }

    @Test
    fun aWidgetWithNothingToSendAsksToBeConfigured() {
        for (empty in listOf(display.copy(shot = null), display.copy(configured = false))) runGlanceAppWidgetUnitTest {
            show(300, 150, empty)
            has("Toca para configurar")
            hasNo("Parar", "+")
        }
    }
}
