package app.concurrent.android.cable

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Tells the server what was changed offline, and that cable mode was turned off on this phone, as soon as it can be reached. */
class CableTellWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = if (tell(CableKeyStore(applicationContext))) Result.success() else Result.retry()

    companion object {
        private const val NAME = "concurrent_cable_tell"
        private const val GONE = 401

        /** Whether nothing is left to tell. */
        suspend fun tell(store: CableKeyStore): Boolean = withContext(Dispatchers.IO) {
            for (key in store.all()) if (key.unsent.isNotEmpty() && change(store, key) == GONE) store.forget(key)
            for (key in store.turnedOff()) {
                // First what was changed offline: without the cable, others can reach a device that was taken off.
                val changed = if (key.unsent.isEmpty()) 200 else change(store, key)
                if (changed == 0 || changed in 500..599) continue
                val status = send(key.request("/keys/self").delete().build()).first
                if (status in 200..299 || status == GONE) store.forget(key)
            }
            store.turnedOff().isEmpty() && store.all().all { it.unsent.isEmpty() }
        }

        /** The status, or 0 without an answer. */
        private fun change(store: CableKeyStore, key: CableKey): Int {
            val (status, body) = send(key.request().build())
            if (status != 200) return status
            val server = key.viewIn(body) ?: return 0
            val news = key.toTell(server)
            val told = if (news == null) 200 else send(key.request().patch(news.toString().toRequestBody(Relay.JSON)).build()).first
            // The device itself is read by who has it on the screen.
            if (told == 200) store.update(key.secret) { it.known(key) }
            return told
        }

        private fun send(request: Request): Pair<Int, String> = try {
            Relay.HTTP.newCall(request).execute().use { it.code to it.body!!.string() }
        } catch (_: IOException) {
            0 to ""
        }

        fun run(context: Context) {
            val request = OneTimeWorkRequestBuilder<CableTellWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, request)
        }
    }
}
