package app.concurrent.android

import android.content.Context
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.testing.unit.runGlanceAppWidgetUnitTest
import androidx.glance.testing.unit.hasText
import androidx.test.core.app.ApplicationProvider
import app.concurrent.android.data.WidgetShot
import app.concurrent.android.widget.DeviceWidgetContent
import app.concurrent.android.widget.WidgetDisplayState
import app.concurrent.android.widget.WidgetFeedbackKind
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DeviceWidgetUiTest {
    @Test
    fun rendersStopOnlyWidgetWithoutSendButton() = runGlanceAppWidgetUnitTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        setContext(context)
        setAppWidgetSize(DpSize(280.dp, 120.dp))

        provideComposable {
            DeviceWidgetContent(
                WidgetDisplayState(
                    appWidgetId = 5,
                    configured = true,
                    deviceName = "Collar",
                    statusLine = "En reposo",
                    updatedAtMillis = 1_700_000_000_000L,
                    shot = null,
                ),
            )
        }

        onNode(hasText("Collar")).assertExists()
        onNode(hasText("En reposo")).assertExists()
        onNode(hasText("Parar")).assertExists()
        onNode(hasText("Electro 30 % · 1 s")).assertDoesNotExist()
    }

    @Test
    fun rendersShotButtonAndOutcomeFeedback() = runGlanceAppWidgetUnitTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        setContext(context)
        setAppWidgetSize(DpSize(300.dp, 130.dp))

        provideComposable {
            DeviceWidgetContent(
                WidgetDisplayState(
                    appWidgetId = 6,
                    configured = true,
                    deviceName = "Collar",
                    statusLine = "En marcha · 30 %",
                    updatedAtMillis = 1_700_000_000_000L,
                    shot = WidgetShot(mode = "shock", intensity = 30, durationMs = 1000),
                    feedbackKind = WidgetFeedbackKind.SENT,
                    feedbackText = "Enviado",
                ),
            )
        }

        onNode(hasText("Collar")).assertExists()
        onNode(hasText("Enviado")).assertExists()
        onNode(hasText("Parar")).assertExists()
        onNode(hasText("Electro 30 % · 1 s")).assertExists()
    }

    @Test
    fun rendersUnconfiguredPrompt() = runGlanceAppWidgetUnitTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        setContext(context)
        setAppWidgetSize(DpSize(260.dp, 110.dp))

        provideComposable {
            DeviceWidgetContent(
                WidgetDisplayState(
                    appWidgetId = 7,
                    configured = false,
                    deviceName = "ConCurrent",
                    statusLine = "Toca para configurar",
                    updatedAtMillis = null,
                    shot = null,
                ),
            )
        }

        onNode(hasText("Toca para configurar")).assertExists()
        onNode(hasText("Parar")).assertDoesNotExist()
    }
}
