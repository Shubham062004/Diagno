package expo.modules.diagnoinspector

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build

internal object BatteryAnalyticsHelper {
  private const val SOURCE_BATTERY = "Android BatteryManager"

  private fun metric(
    value: Any?,
    unit: String?,
    status: String,
    collectionMethod: String,
    timestamp: Long,
    permissionRequirement: String = "None (Public Android Battery API)",
    detail: String? = null
  ): Map<String, Any?> = mapOf(
    "value" to value,
    "unit" to unit,
    "source" to SOURCE_BATTERY,
    "timestamp" to timestamp.toDouble(),
    "status" to status,
    "permissionRequirement" to permissionRequirement,
    "collectionMethod" to collectionMethod,
    "detail" to detail
  )

  fun collectBatterySnapshot(context: Context): Map<String, Any?> {
    val now = System.currentTimeMillis()
    val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))

    if (intent == null) {
      return mapOf(
        "timestamp" to now.toDouble(),
        "status" to "collection_failed",
        "detail" to "ACTION_BATTERY_CHANGED sticky broadcast returned null",
        "metrics" to emptyMap<String, Any?>()
      )
    }

    val rawLevel = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val rawScale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
    val levelPct = if (rawLevel >= 0 && rawScale > 0) {
      (rawLevel * 100.0) / rawScale.toDouble()
    } else {
      bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        ?.takeIf { it in 0..100 }
        ?.toDouble()
    }

    val statusInt = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
    val statusLabel = when (statusInt) {
      BatteryManager.BATTERY_STATUS_CHARGING -> "Charging"
      BatteryManager.BATTERY_STATUS_DISCHARGING -> "Discharging"
      BatteryManager.BATTERY_STATUS_FULL -> "Full"
      BatteryManager.BATTERY_STATUS_NOT_CHARGING -> "Not Charging"
      else -> null
    }

    val pluggedRaw = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)
    val sourceLabel = when {
      pluggedRaw == 0 -> "Battery (Unplugged)"
      (pluggedRaw and BatteryManager.BATTERY_PLUGGED_AC) != 0 -> "AC Adapter"
      (pluggedRaw and BatteryManager.BATTERY_PLUGGED_USB) != 0 -> "USB"
      (pluggedRaw and BatteryManager.BATTERY_PLUGGED_WIRELESS) != 0 -> "Wireless"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        (pluggedRaw and BatteryManager.BATTERY_PLUGGED_DOCK) != 0 -> "Dock"
      else -> null
    }

    val healthInt = intent.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)
    val healthLabel = when (healthInt) {
      BatteryManager.BATTERY_HEALTH_GOOD -> "Good"
      BatteryManager.BATTERY_HEALTH_OVERHEAT -> "Overheat"
      BatteryManager.BATTERY_HEALTH_DEAD -> "Dead"
      BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "Over Voltage"
      BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "Failure"
      BatteryManager.BATTERY_HEALTH_COLD -> "Cold"
      else -> null
    }

    val tempRaw = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
    val tempC = if (tempRaw != Int.MIN_VALUE && tempRaw > -500 && tempRaw < 2000) tempRaw / 10.0 else null

    val voltageRaw = intent.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1)
    val voltageMv = if (voltageRaw > 0) voltageRaw else null

    val technology = intent.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)?.trim()?.takeIf { it.isNotEmpty() }

    val cycleCount = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      intent.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1).takeIf { it >= 0 }
    } else {
      null
    }

    val chargeCounterUah = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
      ?.takeIf { it != Int.MIN_VALUE && it > 0 }
    val currentNowUa = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW)
      ?.takeIf { it != Int.MIN_VALUE }

    return mapOf(
      "timestamp" to now.toDouble(),
      "status" to "available",
      "metrics" to mapOf(
        "levelPercent" to metric(
          value = levelPct,
          unit = "%",
          status = if (levelPct != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED + BatteryManager",
          timestamp = now
        ),
        "chargeState" to metric(
          value = statusLabel,
          unit = null,
          status = if (statusLabel != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_STATUS",
          timestamp = now
        ),
        "chargingSource" to metric(
          value = sourceLabel,
          unit = null,
          status = if (sourceLabel != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_PLUGGED",
          timestamp = now
        ),
        "temperatureC" to metric(
          value = tempC,
          unit = "°C",
          status = if (tempC != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_TEMPERATURE",
          timestamp = now
        ),
        "voltageMv" to metric(
          value = voltageMv,
          unit = "mV",
          status = if (voltageMv != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_VOLTAGE",
          timestamp = now
        ),
        "technology" to metric(
          value = technology,
          unit = null,
          status = if (technology != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_TECHNOLOGY",
          timestamp = now
        ),
        "health" to metric(
          value = healthLabel,
          unit = null,
          status = if (healthLabel != null) "available" else "unavailable",
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_HEALTH",
          timestamp = now
        ),
        "cycleCount" to metric(
          value = cycleCount,
          unit = "cycles",
          status = when {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> "unsupported_api"
            cycleCount != null -> "available"
            else -> "unavailable"
          },
          collectionMethod = "ACTION_BATTERY_CHANGED.EXTRA_CYCLE_COUNT (API 34+)",
          timestamp = now,
          detail = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            "Requires Android 14 (API 34)+"
          } else if (cycleCount == null) {
            "Battery HAL does not expose cycle count"
          } else {
            null
          }
        ),
        "chargeCounterMicroAh" to metric(
          value = chargeCounterUah?.toDouble(),
          unit = "uAh",
          status = if (chargeCounterUah != null) "available" else "unavailable",
          collectionMethod = "BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER",
          timestamp = now
        ),
        "currentNowMicroA" to metric(
          value = currentNowUa,
          unit = "uA",
          status = if (currentNowUa != null) "available" else "unavailable",
          collectionMethod = "BatteryManager.BATTERY_PROPERTY_CURRENT_NOW",
          timestamp = now
        ),
        "perAppBatteryConsumption" to metric(
          value = null,
          unit = null,
          status = "restricted_by_android",
          collectionMethod = "Public Android API policy check",
          timestamp = now,
          permissionRequirement = "BATTERY_STATS (System/Privileged only — unavailable to ordinary apps)",
          detail = "Per-app battery consumption unavailable through public Android APIs."
        )
      )
    )
  }
}
