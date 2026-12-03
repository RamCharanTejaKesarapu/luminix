package com.luminixmobile

import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.changes.DeletionChange
import androidx.health.connect.client.changes.UpsertionChange
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.request.ChangesTokenRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.facebook.react.bridge.*
import kotlinx.coroutines.*
import java.time.Instant
import java.time.ZoneOffset
import kotlin.reflect.KClass

/**
 * Official Android Health Connect Kotlin Native Module for Luminix.
 * Handles SDK availability, runtime permissions, revocation detection,
 * paginated queries across supported record types, and incremental change tokens.
 */
class LuminixHealthConnectModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var client: HealthConnectClient? = null

  override fun getName(): String = "LuminixHealthConnect"

  override fun invalidate() {
    super.invalidate()
    scope.cancel()
  }

  private val recordTypeMap: Map<String, KClass<out Record>> = mapOf(
      "Steps" to StepsRecord::class,
      "Distance" to DistanceRecord::class,
      "ActiveCaloriesBurned" to ActiveCaloriesBurnedRecord::class,
      "TotalCaloriesBurned" to TotalCaloriesBurnedRecord::class,
      "BasalMetabolicRate" to BasalMetabolicRateRecord::class,
      "FloorsClimbed" to FloorsClimbedRecord::class,
      "ExerciseSession" to ExerciseSessionRecord::class,
      "HeartRate" to HeartRateRecord::class,
      "RestingHeartRate" to RestingHeartRateRecord::class,
      "HeartRateVariabilityRmssd" to HeartRateVariabilityRmssdRecord::class,
      "OxygenSaturation" to OxygenSaturationRecord::class,
      "BloodPressure" to BloodPressureRecord::class,
      "SleepSession" to SleepSessionRecord::class,
      "Weight" to WeightRecord::class,
      "Height" to HeightRecord::class,
      "BodyFat" to BodyFatRecord::class,
      "BodyTemperature" to BodyTemperatureRecord::class,
      "BloodGlucose" to BloodGlucoseRecord::class,
      "Hydration" to HydrationRecord::class,
      "Nutrition" to NutritionRecord::class,
      "RespiratoryRate" to RespiratoryRateRecord::class,
      "MenstruationPeriod" to MenstruationPeriodRecord::class,
  )

  private fun allReadPermissionStrings(): Set<String> =
      recordTypeMap.values.map { HealthPermission.getReadPermission(it) }.toSet()

  @ReactMethod
  fun getSdkStatus(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        val map = Arguments.createMap().apply {
          putBoolean("available", false)
          putString("status", "SDK_UNAVAILABLE")
          putInt("apiLevel", Build.VERSION.SDK_INT)
          putString("reason", "Android 8.0+ (API 26) is required for Health Connect.")
        }
        promise.resolve(map)
        return
      }
      val status = HealthConnectClient.getSdkStatus(reactContext)
      val map = Arguments.createMap()
      map.putInt("apiLevel", Build.VERSION.SDK_INT)
      when (status) {
        HealthConnectClient.SDK_AVAILABLE -> {
          map.putBoolean("available", true)
          map.putString("status", "SDK_AVAILABLE")
        }
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> {
          map.putBoolean("available", false)
          map.putString("status", "SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED")
          map.putString("actionRequired", "install_or_update_health_connect_play_store")
        }
        else -> {
          map.putBoolean("available", false)
          map.putString("status", "SDK_UNAVAILABLE")
        }
      }
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("HC_STATUS_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun initializeClient(promise: Promise) {
    try {
      val status = HealthConnectClient.getSdkStatus(reactContext)
      if (status != HealthConnectClient.SDK_AVAILABLE) {
        promise.reject("HC_UNAVAILABLE", "Health Connect SDK not available (code=$status).")
        return
      }
      client = HealthConnectClient.getOrCreate(reactContext)
      val out = Arguments.createMap().apply {
        putBoolean("initialized", true)
        putInt("supportedMetricTypes", recordTypeMap.size)
      }
      promise.resolve(out)
    } catch (e: Exception) {
      promise.reject("HC_INIT_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun getGrantedPermissions(promise: Promise) {
    val hc = client ?: try {
      HealthConnectClient.getOrCreate(reactContext).also { client = it }
    } catch (e: Exception) {
      promise.reject("HC_NOT_READY", e.message, e)
      return
    }
    scope.launch {
      try {
        val granted = hc.permissionController.getGrantedPermissions()
        val arr = Arguments.createArray()
        granted.forEach { arr.pushString(it) }
        promise.resolve(arr)
      } catch (e: Exception) {
        promise.reject("HC_PERM_CHECK_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun detectRevokedPermissions(expectedRecordTypes: ReadableArray, promise: Promise) {
    val hc = client ?: try {
      HealthConnectClient.getOrCreate(reactContext).also { client = it }
    } catch (e: Exception) {
      promise.reject("HC_NOT_READY", e.message, e)
      return
    }
    scope.launch {
      try {
        val granted = hc.permissionController.getGrantedPermissions()
        val revokedArr = Arguments.createArray()
        val grantedArr = Arguments.createArray()
        for (i in 0 until expectedRecordTypes.size()) {
          val key = expectedRecordTypes.getString(i) ?: continue
          val cls = recordTypeMap[key] ?: continue
          val perm = HealthPermission.getReadPermission(cls)
          if (granted.contains(perm)) grantedArr.pushString(key) else revokedArr.pushString(key)
        }
        val out = Arguments.createMap().apply {
          putArray("granted", grantedArr)
          putArray("revoked", revokedArr)
          putBoolean("hasRevocations", revokedArr.size() > 0)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("HC_REVOKE_CHECK_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun requestPermissions(recordTypes: ReadableArray?, promise: Promise) {
    val activity = reactContext.currentActivity as? MainActivity
    if (activity == null) {
      promise.reject("HC_NO_ACTIVITY", "Foreground MainActivity required to request Health Connect permissions.")
      return
    }
    val requestedPerms: Set<String> = if (recordTypes == null || recordTypes.size() == 0) {
      allReadPermissionStrings()
    } else {
      val set = mutableSetOf<String>()
      for (i in 0 until recordTypes.size()) {
        val key = recordTypes.getString(i) ?: continue
        recordTypeMap[key]?.let { set.add(HealthPermission.getReadPermission(it)) }
      }
      set
    }
    activity.runOnUiThread {
      activity.launchHealthConnectPermissions(requestedPerms) { granted ->
        val grantedArr = Arguments.createArray()
        val deniedArr = Arguments.createArray()
        requestedPerms.forEach { p ->
          if (granted.contains(p)) grantedArr.pushString(p) else deniedArr.pushString(p)
        }
        val out = Arguments.createMap().apply {
          putBoolean("granted", granted.isNotEmpty())
          putArray("grantedPermissions", grantedArr)
          putArray("deniedPermissions", deniedArr)
        }
        promise.resolve(out)
      }
    }
  }

  @ReactMethod
  fun openHealthConnectSettings(promise: Promise) {
    try {
      val intent = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openPlayStoreInstall(promise: Promise) {
    try {
      val uri = Uri.parse("market://details?id=com.google.android.apps.healthdata")
      val intent = Intent(Intent.ACTION_VIEW, uri).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (_e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun readRecordsPaged(
      recordType: String,
      startTimeIso: String,
      endTimeIso: String,
      pageSize: Int,
      pageToken: String?,
      promise: Promise
  ) {
    val hc = client ?: run {
      promise.reject("HC_NOT_INITIALIZED", "Call initializeClient() before reading records.")
      return
    }
    val cls = recordTypeMap[recordType]
    if (cls == null) {
      promise.reject("HC_UNSUPPORTED_METRIC", "Unsupported Health Connect recordType: $recordType")
      return
    }
    scope.launch {
      try {
        val granted = hc.permissionController.getGrantedPermissions()
        val reqPerm = HealthPermission.getReadPermission(cls)
        if (!granted.contains(reqPerm)) {
          val deniedMap = Arguments.createMap().apply {
            putString("recordType", recordType)
            putBoolean("permissionDenied", true)
            putArray("records", Arguments.createArray())
          }
          promise.resolve(deniedMap)
          return@launch
        }

        val start = Instant.parse(startTimeIso)
        val end = Instant.parse(endTimeIso)
        val request = ReadRecordsRequest(
            recordType = cls,
            timeRangeFilter = TimeRangeFilter.between(start, end),
            pageSize = pageSize.coerceIn(1, 500),
            pageToken = pageToken?.takeIf { it.isNotBlank() },
        )
        val response = hc.readRecords(request)
        val serialized = Arguments.createArray()
        response.records.forEach { rec ->
          serializeRecordToCanonical(rec).forEach { serialized.pushMap(it) }
        }
        val out = Arguments.createMap().apply {
          putString("recordType", recordType)
          putBoolean("permissionDenied", false)
          putArray("records", serialized)
          if (response.pageToken != null) putString("nextPageToken", response.pageToken) else putNull("nextPageToken")
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("HC_READ_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getChangesToken(recordTypes: ReadableArray?, promise: Promise) {
    val hc = client ?: run {
      promise.reject("HC_NOT_INITIALIZED", "Health Connect client is not initialized.")
      return
    }
    scope.launch {
      try {
        val classes = mutableSetOf<KClass<out Record>>()
        if (recordTypes != null && recordTypes.size() > 0) {
          for (i in 0 until recordTypes.size()) {
            recordTypeMap[recordTypes.getString(i)]?.let { classes.add(it) }
          }
        } else {
          classes.addAll(listOf(
              StepsRecord::class,
              DistanceRecord::class,
              ActiveCaloriesBurnedRecord::class,
              HeartRateRecord::class,
              RestingHeartRateRecord::class,
              SleepSessionRecord::class,
              ExerciseSessionRecord::class,
              BloodPressureRecord::class,
              OxygenSaturationRecord::class,
              WeightRecord::class,
          ))
        }
        val token = hc.getChangesToken(ChangesTokenRequest(recordTypes = classes))
        promise.resolve(token)
      } catch (e: Exception) {
        promise.reject("HC_TOKEN_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun readChangesPaged(changesToken: String, promise: Promise) {
    val hc = client ?: run {
      promise.reject("HC_NOT_INITIALIZED", "Health Connect client is not initialized.")
      return
    }
    scope.launch {
      try {
        var currentToken = changesToken
        val upserted = Arguments.createArray()
        val deletedIds = Arguments.createArray()
        var tokenExpired = false
        var safetyPages = 0

        do {
          val resp = hc.getChanges(currentToken)
          if (resp.changesTokenExpired) {
            tokenExpired = true
            break
          }
          resp.changes.forEach { ch ->
            when (ch) {
              is UpsertionChange -> {
                serializeRecordToCanonical(ch.record).forEach { upserted.pushMap(it) }
              }
              is DeletionChange -> {
                deletedIds.pushString(ch.recordId)
              }
            }
          }
          currentToken = resp.nextChangesToken
          safetyPages += 1
        } while (resp.hasMore && safetyPages < 25)

        val out = Arguments.createMap().apply {
          putArray("upsertedRecords", upserted)
          putArray("deletedRecordIds", deletedIds)
          putString("nextChangesToken", currentToken)
          putBoolean("changesTokenExpired", tokenExpired)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("HC_CHANGES_ERROR", e.message, e)
      }
    }
  }

  private fun baseMetaMap(
      record: Record,
      metricType: String,
      value: Double,
      unit: String,
      startTime: Instant,
      endTime: Instant?,
      zoneOffset: ZoneOffset?,
      extraMeta: WritableMap? = null
  ): WritableMap {
    val map = Arguments.createMap()
    val meta = record.metadata
    val deviceLabel = listOfNotNull(meta.device?.manufacturer, meta.device?.model)
        .filter { it.isNotBlank() }
        .joinToString(" ")
        .ifBlank { null }

    map.putString("metric_type", metricType)
    map.putDouble("value", value)
    map.putString("unit", unit)
    map.putString("source", "health_connect")
    map.putString("source_app", meta.dataOrigin.packageName)
    if (deviceLabel != null) map.putString("source_device", deviceLabel) else map.putNull("source_device")
    map.putString("source_record_id", meta.id)
    map.putString("start_time", startTime.toString())
    map.putString("timestamp", startTime.toString())
    if (endTime != null) map.putString("end_time", endTime.toString())
    map.putString("timezone_name", zoneOffset?.id ?: "UTC")
    if (extraMeta != null) map.putMap("metadata", extraMeta)
    return map
  }

  private fun serializeRecordToCanonical(rec: Record): List<WritableMap> {
    return when (rec) {
      is StepsRecord -> listOf(
          baseMetaMap(rec, "steps", rec.count.toDouble(), "count", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is DistanceRecord -> listOf(
          baseMetaMap(rec, "distance", rec.distance.inMeters, "m", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is ActiveCaloriesBurnedRecord -> listOf(
          baseMetaMap(rec, "active_calories", rec.energy.inKilocalories, "kcal", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is TotalCaloriesBurnedRecord -> listOf(
          baseMetaMap(rec, "total_calories", rec.energy.inKilocalories, "kcal", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is BasalMetabolicRateRecord -> listOf(
          baseMetaMap(rec, "basal_metabolic_rate", rec.basalMetabolicRate.inKilocaloriesPerDay, "kcal", rec.time, rec.time, rec.zoneOffset)
      )
      is FloorsClimbedRecord -> listOf(
          baseMetaMap(rec, "floors_climbed", rec.floors, "count", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is HeartRateRecord -> rec.samples.map { sample ->
          baseMetaMap(rec, "heart_rate", sample.beatsPerMinute.toDouble(), "bpm", sample.time, sample.time, rec.startZoneOffset)
      }
      is RestingHeartRateRecord -> listOf(
          baseMetaMap(rec, "resting_heart_rate", rec.beatsPerMinute.toDouble(), "bpm", rec.time, rec.time, rec.zoneOffset)
      )
      is HeartRateVariabilityRmssdRecord -> listOf(
          baseMetaMap(rec, "hrv", rec.heartRateVariabilityMillis, "ms", rec.time, rec.time, rec.zoneOffset)
      )
      is OxygenSaturationRecord -> listOf(
          baseMetaMap(rec, "spo2", rec.percentage.value, "%", rec.time, rec.time, rec.zoneOffset)
      )
      is BloodPressureRecord -> listOf(
          baseMetaMap(rec, "blood_pressure_systolic", rec.systolic.inMillimetersOfMercury, "mmHg", rec.time, rec.time, rec.zoneOffset),
          baseMetaMap(rec, "blood_pressure_diastolic", rec.diastolic.inMillimetersOfMercury, "mmHg", rec.time, rec.time, rec.zoneOffset),
      )
      is SleepSessionRecord -> {
        val mins = ((rec.endTime.epochSecond - rec.startTime.epochSecond) / 60.0).coerceAtLeast(0.0)
        var deepMin = 0.0
        var remMin = 0.0
        var lightMin = 0.0
        var awakeMin = 0.0
        rec.stages.forEach { st ->
          val dur = ((st.endTime.epochSecond - st.startTime.epochSecond) / 60.0).coerceAtLeast(0.0)
          when (st.stage) {
            SleepSessionRecord.STAGE_TYPE_DEEP -> deepMin += dur
            SleepSessionRecord.STAGE_TYPE_REM -> remMin += dur
            SleepSessionRecord.STAGE_TYPE_LIGHT -> lightMin += dur
            SleepSessionRecord.STAGE_TYPE_AWAKE -> awakeMin += dur
          }
        }
        val extra = Arguments.createMap().apply {
          rec.title?.let { putString("title", it) }
          putDouble("deep_minutes", deepMin)
          putDouble("rem_minutes", remMin)
          putDouble("light_minutes", lightMin)
          putDouble("awake_minutes", awakeMin)
        }
        listOf(baseMetaMap(rec, "sleep_duration", mins, "min", rec.startTime, rec.endTime, rec.startZoneOffset, extra))
      }
      is ExerciseSessionRecord -> {
        val mins = ((rec.endTime.epochSecond - rec.startTime.epochSecond) / 60.0).coerceAtLeast(1.0)
        val extra = Arguments.createMap().apply {
          putString("activity_type", rec.exerciseType.toString())
          rec.title?.let { putString("title", it) }
        }
        listOf(baseMetaMap(rec, "workout_duration", mins, "min", rec.startTime, rec.endTime, rec.startZoneOffset, extra))
      }
      is WeightRecord -> listOf(
          baseMetaMap(rec, "weight", rec.weight.inKilograms, "kg", rec.time, rec.time, rec.zoneOffset)
      )
      is HeightRecord -> listOf(
          baseMetaMap(rec, "height", rec.height.inMeters * 100.0, "cm", rec.time, rec.time, rec.zoneOffset)
      )
      is BodyFatRecord -> listOf(
          baseMetaMap(rec, "body_fat", rec.percentage.value, "%", rec.time, rec.time, rec.zoneOffset)
      )
      is BodyTemperatureRecord -> listOf(
          baseMetaMap(rec, "body_temperature", rec.temperature.inCelsius, "C", rec.time, rec.time, rec.zoneOffset)
      )
      is BloodGlucoseRecord -> listOf(
          baseMetaMap(rec, "blood_glucose", rec.level.inMillimolesPerLiter * 18.0182, "mg/dL", rec.time, rec.time, rec.zoneOffset)
      )
      is HydrationRecord -> listOf(
          baseMetaMap(rec, "hydration", rec.volume.inLiters * 1000.0, "mL", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is NutritionRecord -> listOf(
          baseMetaMap(rec, "nutrition_calories", rec.energy?.inKilocalories ?: 0.0, "kcal", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      is RespiratoryRateRecord -> listOf(
          baseMetaMap(rec, "respiratory_rate", rec.rate, "breaths/min", rec.time, rec.time, rec.zoneOffset)
      )
      is MenstruationPeriodRecord -> listOf(
          baseMetaMap(rec, "menstrual_cycle", 1.0, "level", rec.startTime, rec.endTime, rec.startZoneOffset)
      )
      else -> emptyList()
    }
  }
}
