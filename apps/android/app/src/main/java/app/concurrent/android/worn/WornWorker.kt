package app.concurrent.android.worn

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.concurrent.android.cable.CableKeyStore
import app.concurrent.android.cable.CableService
import java.util.concurrent.TimeUnit

/** Reads the devices again: a push can be lost, and a phone that restarts forgets its notifications. */
class WornWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val keys = WornKeyStore(applicationContext).all()
        if (keys.isEmpty()) WorkManager.getInstance(applicationContext).cancelUniqueWork(PERIODIC)
        val reached = keys.map { WornNotice.refresh(applicationContext, it) }
        return if (reached.all { it } || PERIODIC in tags) Result.success() else Result.retry()
    }

    companion object {
        private const val PERIODIC = "concurrent_worn_periodic"
        private const val NOW = "concurrent_worn_now"
        private const val PAUSE_END = "concurrent_worn_pause_end"
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<WornWorker>(15, TimeUnit.MINUTES).setConstraints(online).addTag(PERIODIC).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun runNow(context: Context) = run(context, NOW, 0)

        /** In case the push that says a pause is over does not arrive. Each device has its own, and the newest end is the one that counts. */
        fun runAt(context: Context, deviceId: String, at: Long) = run(context, "$PAUSE_END:$deviceId", at - System.currentTimeMillis() + 2_000)

        private fun run(context: Context, name: String, delayMs: Long) {
            val request = OneTimeWorkRequestBuilder<WornWorker>().setConstraints(online).setInitialDelay(delayMs, TimeUnit.MILLISECONDS).build()
            WorkManager.getInstance(context).enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, request)
        }
    }
}

/** After the phone starts, or the app is updated. */
class WornStartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (CableKeyStore(context).all().isNotEmpty()) CableService.start(context)
        if (WornKeyStore(context).all().isEmpty()) return
        WornWorker.schedule(context)
        WornWorker.runNow(context)
    }
}
