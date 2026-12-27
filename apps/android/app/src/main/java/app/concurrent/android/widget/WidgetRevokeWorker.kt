package app.concurrent.android.widget

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.concurrent.android.data.ApiResult
import app.concurrent.android.data.DeviceApiClient
import app.concurrent.android.data.WidgetKeyStore

/** Takes back the keys that no widget has any more, as soon as there is a network. */
class WidgetRevokeWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = if (revokeGone(applicationContext)) Result.success() else Result.retry()

    companion object {
        private const val WORK_NAME = "concurrent_widget_revoke"

        /** Whether none is left. */
        suspend fun revokeGone(context: Context): Boolean {
            val store = WidgetKeyStore.create(context)
            val api = DeviceApiClient.create()
            for (key in store.gone()) {
                val result = api.revoke(key)
                // Unauthorized is that the server did not know it any more.
                if (result is ApiResult.Ok || result is ApiResult.Refused && result.statusCode == 401) store.forget(key)
            }
            return store.gone().isEmpty()
        }

        fun run(context: Context) {
            runCatching {
                val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
                WorkManager.getInstance(context).enqueueUniqueWork(
                    WORK_NAME,
                    ExistingWorkPolicy.REPLACE,
                    OneTimeWorkRequestBuilder<WidgetRevokeWorker>().setConstraints(online).build(),
                )
            }
        }
    }
}
