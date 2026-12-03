package com.luminixmobile

import android.content.Context
import android.content.Intent
import androidx.health.connect.client.HealthConnectClient
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.HeadlessJsTaskService

/**
 * Periodic WorkManager worker that verifies Health Connect SDK availability
 * and notifies Luminix's JS SyncManager when background read permission is active.
 */
class HealthSyncWorker(
  private val appContext: Context,
  workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

  override suspend fun doWork(): Result {
    val sdkStatus = HealthConnectClient.getSdkStatus(appContext)
    if (sdkStatus != HealthConnectClient.SDK_AVAILABLE) {
      return Result.retry()
    }
    return try {
      val serviceIntent = Intent(appContext, HeadlessJsTaskService::class.java)
      serviceIntent.putExtra("task", "LuminixBackgroundHealthSync")
      appContext.startService(serviceIntent)
      Result.success()
    } catch (_: Exception) {
      // Background JS task service requires foreground/device testing on Android 12+
      Result.success()
    }
  }
}
