package com.luminixmobile

import android.content.Context
import android.content.Intent
import androidx.health.connect.client.HealthConnectClient
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.HeadlessJsTaskService

/**
 * WorkManager CoroutineWorker for Android Health Connect background sync.
 * Verifies SDK availability & granted permissions (detecting revocations),
 * then triggers Headless JS sync with exponential retry backoff on transient errors.
 * Note: Android OS scheduling constraints (Doze / OEM battery savers) govern actual timing.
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
      val hc = HealthConnectClient.getOrCreate(appContext)
      val granted = hc.permissionController.getGrantedPermissions()
      val prefs = appContext.getSharedPreferences("luminix_health_bridge", Context.MODE_PRIVATE)
      if (granted.isEmpty()) {
        prefs.edit().putBoolean("permissions_revoked", true).apply()
        return Result.success()
      }

      prefs.edit()
          .putBoolean("permissions_revoked", false)
          .putLong("last_worker_wakeup_ms", System.currentTimeMillis())
          .apply()

      val serviceIntent = Intent(appContext, HeadlessJsTaskService::class.java).apply {
        putExtra("task", "LuminixBackgroundHealthSync")
        putExtra("grantedCount", granted.size)
      }
      appContext.startService(serviceIntent)
      Result.success()
    } catch (_: Exception) {
      Result.retry()
    }
  }
}
