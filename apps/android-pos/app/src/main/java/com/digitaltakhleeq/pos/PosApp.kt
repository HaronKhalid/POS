package com.digitaltakhleeq.pos

import android.app.Application
import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.digitaltakhleeq.pos.data.ApiClient
import com.digitaltakhleeq.pos.data.ApiException
import com.digitaltakhleeq.pos.data.CatalogRepository
import com.digitaltakhleeq.pos.data.LocalDb
import com.digitaltakhleeq.pos.data.SalesRepository
import com.digitaltakhleeq.pos.data.SecureStore
import java.util.concurrent.TimeUnit

/** Manual dependency wiring: one instance of each for the whole app. */
class AppContainer(context: Context) {
    val store = SecureStore(context)
    val api = ApiClient { store.apiUrl ?: BuildConfig.DEFAULT_API_URL }
    val db = LocalDb.open(context)
    val catalog = CatalogRepository(db, api, store)
    val sales = SalesRepository(db, api, store)
    private val work = WorkManager.getInstance(context)

    /** Upload pending sales and refresh the catalogue as soon as there is a network. */
    fun syncSoon() {
        work.enqueueUniqueWork(
            "sync-now",
            ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(online)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build(),
        )
    }

    /** A safety net every 15 minutes (the shortest period Android allows). */
    fun schedulePeriodicSync() {
        work.enqueueUniquePeriodicWork(
            "sync-periodic",
            ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).setConstraints(online).build(),
        )
    }

    fun cancelSync() = work.cancelAllWork()

    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
}

class PosApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        if (container.store.isRegistered) container.schedulePeriodicSync()
    }
}

val Context.container: AppContainer get() = (applicationContext as PosApp).container

/** Uploads sales first (money matters most), then refreshes the catalogue. */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext.container
        if (!c.store.isRegistered) return Result.success()
        return try {
            c.sales.uploadPending()
            c.catalog.sync()
            Result.success()
        } catch (e: ApiException) {
            // 401: the device was revoked. Retrying won't help; the app shows it on next sync attempt.
            if (e.status == 401) Result.failure() else Result.retry()
        } catch (e: Exception) {
            if (ApiClient.isNetworkError(e)) Result.retry() else Result.failure()
        }
    }
}
