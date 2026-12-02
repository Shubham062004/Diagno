package expo.modules.diagnoinspector

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.app.usage.StorageStatsManager
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.display.DisplayManager
import android.hardware.usb.UsbManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaCodecList
import android.media.MediaDrm
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.ScanResult
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.nfc.NfcAdapter
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import android.provider.Settings
import android.system.Os
import android.system.OsConstants
import android.telephony.CellInfoCdma
import android.telephony.CellInfoGsm
import android.telephony.CellInfoLte
import android.telephony.CellInfoNr
import android.telephony.CellInfoTdscdma
import android.telephony.CellInfoWcdma
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

class DiagnoInspectorModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  companion object {
    private const val STATUS_AVAILABLE = "Available"
    private const val STATUS_PERMISSION_REQUIRED = "Permission Required"
    private const val STATUS_RESTRICTED_BY_ANDROID = "Restricted by Android"
    private const val STATUS_UNSUPPORTED_HARDWARE = "Unsupported Hardware"
    private const val STATUS_UNSUPPORTED_API = "Unsupported API"
    private const val STATUS_OEM_RESTRICTED = "OEM Restricted"
    private const val STATUS_COLLECTION_FAILED = "Collection Failed"

    private const val CODE_AVAILABLE = "available"
    private const val CODE_PERMISSION_REQUIRED = "permission_required"
    private const val CODE_RESTRICTED_BY_ANDROID = "restricted_by_android"
    private const val CODE_UNSUPPORTED_HARDWARE = "unsupported_hardware"
    private const val CODE_UNSUPPORTED_API = "unsupported_api"
    private const val CODE_OEM_RESTRICTED = "oem_restricted"
    private const val CODE_COLLECTION_FAILED = "collection_failed"
    private const val CODE_NOT_TESTED = "not_tested"
    private const val CODE_UNAVAILABLE = "unavailable"
    private const val CODE_UNKNOWN_VALUE = "unknown_value"
    private const val SOURCE_ANDROID_BUILD_API = "Android Build API"

    private val LIVE_NATIVE_KEYS = setOf(
      "thermalStatus", "thermalHeadroom", "deviceIdleMode",
      "availMemBytes", "usedMemBytes", "lowMemory", "processPssKb", "processMemoryBreakdown",
      "systemFreeBytes", "volumes",
      "present", "powerSource", "isCharging", "chargeTimeRemainingMs", "health",
      "temperatureC", "voltageMv", "chargeCounterMicroAh", "currentNowMicroA",
      "currentAverageMicroA", "energyCounterNwh", "systemBrightness",
      "wifiStandard", "wifiRssiDbm", "interfaceName", "dnsServers", "ipv6Addresses",
      "mtu", "downstreamKbps", "upstreamKbps", "isMetered", "restrictBackgroundStatus", "isVpn",
      "dataState", "isNetworkRoaming", "servingCellType", "signalLevel", "signalDbm",
      "ringerMode", "mediaVolumePercent", "isKeyguardLocked",
      "usbDevices", "nfcEnabled", "bluetoothEnabled"
    )

    private val PERMISSION_NATIVE_KEYS = mapOf(
      "wifiCapabilities" to "ACCESS_WIFI_STATE",
      "wifiStandard" to "ACCESS_WIFI_STATE",
      "wifiRssiDbm" to "ACCESS_WIFI_STATE",
      "interfaceName" to "ACCESS_NETWORK_STATE",
      "dnsServers" to "ACCESS_NETWORK_STATE",
      "ipv6Addresses" to "ACCESS_NETWORK_STATE",
      "mtu" to "ACCESS_NETWORK_STATE",
      "downstreamKbps" to "ACCESS_NETWORK_STATE",
      "upstreamKbps" to "ACCESS_NETWORK_STATE",
      "isMetered" to "ACCESS_NETWORK_STATE",
      "restrictBackgroundStatus" to "ACCESS_NETWORK_STATE",
      "isVpn" to "ACCESS_NETWORK_STATE",
      "subscriptions" to "READ_PHONE_STATE",
      "servingCellType" to "ACCESS_FINE_LOCATION or READ_PHONE_STATE",
      "signalDbm" to "ACCESS_FINE_LOCATION + Location ON",
      "bluetoothEnabled" to "BLUETOOTH_CONNECT (Android 12+)"
    )

    private val SECTION_NATIVE_SOURCES = mapOf(
      "identityAndOs" to "Android Build / Os.uname API",
      "cpuAndMemory" to "Android ActivityManager / PowerManager / Debug API",
      "storage" to "Android StorageManager / StorageStatsManager / StatFs",
      "battery" to "Android BatteryManager API",
      "display" to "Android DisplayManager / DisplayMetrics / Settings",
      "network" to "Android ConnectivityManager / WifiManager",
      "cellular" to "Android TelephonyManager / SubscriptionManager",
      "sensors" to "Android SensorManager API",
      "cameras" to "Android Camera2 CameraManager API",
      "multimedia" to "Android AudioManager / MediaCodecList / MediaDrm",
      "security" to "Android KeyguardManager / DevicePolicyManager",
      "application" to "Android PackageManager API",
      "hardware" to "Android UsbManager / NfcAdapter / BluetoothManager"
    )
  }

  override fun definition() = ModuleDefinition {
    Name("DiagnoInspector")

    AsyncFunction("getHardwareIdentifiers") Coroutine { ->
      collectHardwareIdentifiers()
    }

    AsyncFunction("getAppInventoryAsync") Coroutine { includeIcons: Boolean? ->
      PackageInventoryHelper.collectInstalledApps(context, includeIcons ?: true)
    }

    AsyncFunction("getUsageAccessStatusAsync") Coroutine { ->
      UsageStatsHelper.getUsageAccessStatus(context)
    }

    AsyncFunction("openUsageAccessSettingsAsync") Coroutine { ->
      UsageStatsHelper.openUsageAccessSettings(context)
    }

    AsyncFunction("getScreenTimeReportAsync") Coroutine { beginTimeMs: Double, endTimeMs: Double ->
      UsageStatsHelper.collectScreenTimeReport(context, beginTimeMs.toLong(), endTimeMs.toLong())
    }

    AsyncFunction("getBatteryAnalyticsSnapshotAsync") Coroutine { ->
      BatteryAnalyticsHelper.collectBatterySnapshot(context)
    }

    AsyncFunction("collectAllDiagnosticsAsync") Coroutine { ->
      mapOf(
        "identityAndOs" to enrichSection("identityAndOs", safeSection { collectIdentityAndOs() }),
        "cpuAndMemory" to enrichSection("cpuAndMemory", safeSection { collectCpuAndMemory() }),
        "storage" to enrichSection("storage", safeSection { collectStorage() }),
        "battery" to enrichSection("battery", safeSection { collectBattery() }),
        "display" to enrichSection("display", safeSection { collectDisplay() }),
        "network" to enrichSection("network", safeSection { collectNetwork() }),
        "cellular" to enrichSection("cellular", safeSection { collectCellular() }),
        "sensors" to enrichSection("sensors", safeSection { collectSensors() }),
        "cameras" to enrichSection("cameras", safeSection { collectCameras() }),
        "multimedia" to enrichSection("multimedia", safeSection { collectMultimedia() }),
        "security" to enrichSection("security", safeSection { collectSecurity() }),
        "application" to enrichSection("application", safeSection { collectApplication() }),
        "hardware" to enrichSection("hardware", safeSection { collectHardwarePeripherals() })
      )
    }
  }

  private fun statusCodeFor(status: String): String = when (status) {
    STATUS_AVAILABLE -> CODE_AVAILABLE
    STATUS_PERMISSION_REQUIRED -> CODE_PERMISSION_REQUIRED
    STATUS_RESTRICTED_BY_ANDROID -> CODE_RESTRICTED_BY_ANDROID
    STATUS_UNSUPPORTED_HARDWARE -> CODE_UNSUPPORTED_HARDWARE
    STATUS_UNSUPPORTED_API -> CODE_UNSUPPORTED_API
    STATUS_OEM_RESTRICTED -> CODE_OEM_RESTRICTED
    STATUS_COLLECTION_FAILED -> CODE_COLLECTION_FAILED
    else -> CODE_NOT_TESTED
  }

  private fun enrichSection(sectionKey: String, sectionMap: Map<String, Any?>): Map<String, Any?> {
    if (sectionMap.containsKey("_sectionError")) {
      return sectionMap
    }
    val defaultSource = SECTION_NATIVE_SOURCES[sectionKey] ?: "DiagnoInspector Android Native"
    val ts = System.currentTimeMillis().toDouble()
    val enriched = LinkedHashMap<String, Any?>(sectionMap.size)
    for ((key, raw) in sectionMap) {
      @Suppress("UNCHECKED_CAST")
      val fieldMap = raw as? Map<String, Any?>
      if (fieldMap == null) {
        enriched[key] = raw
        continue
      }
      val mutable = LinkedHashMap(fieldMap)
      val statusStr = mutable["status"] as? String
      if (!mutable.containsKey("statusCode") && statusStr != null) {
        mutable["statusCode"] = statusCodeFor(statusStr)
      }
      if (!mutable.containsKey("timestamp")) {
        mutable["timestamp"] = ts
      }
      if (!mutable.containsKey("source")) {
        mutable["source"] = defaultSource
      }
      if (!mutable.containsKey("permissionRequirement")) {
        mutable["permissionRequirement"] = PERMISSION_NATIVE_KEYS[key] ?: "None"
      }
      if (!mutable.containsKey("isLive")) {
        mutable["isLive"] = LIVE_NATIVE_KEYS.contains(key)
      }
      if (statusStr == STATUS_COLLECTION_FAILED && !mutable.containsKey("errorDetails")) {
        (mutable["detail"] as? String)?.takeIf { it.isNotBlank() }?.let {
          mutable["errorDetails"] = it
        }
      }
      enriched[key] = mutable
    }
    return enriched
  }

  private fun fieldAvailable(
    value: Any?,
    source: String? = null,
    isLive: Boolean? = null,
    permissionRequirement: String? = null
  ): Map<String, Any?> {
    val out = mutableMapOf<String, Any?>(
      "status" to STATUS_AVAILABLE,
      "statusCode" to CODE_AVAILABLE,
      "value" to value,
      "timestamp" to System.currentTimeMillis().toDouble()
    )
    if (!source.isNullOrBlank()) out["source"] = source
    if (isLive != null) out["isLive"] = isLive
    if (!permissionRequirement.isNullOrBlank()) out["permissionRequirement"] = permissionRequirement
    return out
  }

  private fun fieldStatus(
    status: String,
    detail: String? = null,
    source: String? = null,
    permissionRequirement: String? = null,
    errorDetails: String? = null,
    isLive: Boolean? = null
  ): Map<String, Any?> {
    val out = mutableMapOf<String, Any?>(
      "status" to status,
      "statusCode" to statusCodeFor(status),
      "detail" to detail,
      "timestamp" to System.currentTimeMillis().toDouble()
    )
    if (!source.isNullOrBlank()) out["source"] = source
    if (!permissionRequirement.isNullOrBlank()) out["permissionRequirement"] = permissionRequirement
    if (!errorDetails.isNullOrBlank()) {
      out["errorDetails"] = errorDetails
    } else if (status == STATUS_COLLECTION_FAILED && !detail.isNullOrBlank()) {
      out["errorDetails"] = detail
    }
    if (isLive != null) out["isLive"] = isLive
    return out
  }

  private inline fun <T> safeRaw(block: () -> T): T? {
    return try {
      block()
    } catch (_: Throwable) {
      null
    }
  }

  private inline fun safeSection(block: () -> Map<String, Any?>): Map<String, Any?> {
    return try {
      block()
    } catch (t: Throwable) {
      mapOf("_sectionError" to (t.message ?: t.javaClass.simpleName))
    }
  }

  private inline fun safeField(
    permissionHint: String? = null,
    block: () -> Map<String, Any?>
  ): Map<String, Any?> {
    return try {
      block()
    } catch (_: SecurityException) {
      fieldStatus(
        STATUS_PERMISSION_REQUIRED,
        permissionHint ?: "Missing required Android permission"
      )
    } catch (t: Throwable) {
      fieldStatus(STATUS_COLLECTION_FAILED, t.message ?: t.javaClass.simpleName)
    }
  }

  private fun hasPermission(permission: String): Boolean {
    return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
  }

  private fun hasFeature(feature: String): Boolean {
    return safeRaw { context.packageManager.hasSystemFeature(feature) } ?: false
  }

  private fun cleanBuildField(raw: String?, oemReason: String): Map<String, Any?> {
    val value = raw?.trim()
    return if (value.isNullOrEmpty() || value.equals(Build.UNKNOWN, ignoreCase = true)) {
      fieldStatus(STATUS_OEM_RESTRICTED, oemReason)
    } else {
      fieldAvailable(value)
    }
  }

  private fun readBuildIdentifier(
    minApiLevel: Int,
    propertyName: String,
    reader: () -> String?
  ): Map<String, Any?> {
    val sdkInt = Build.VERSION.SDK_INT
    val ts = System.currentTimeMillis().toDouble()
    if (sdkInt < minApiLevel) {
      return mapOf(
        "status" to STATUS_UNSUPPORTED_API,
        "statusCode" to CODE_UNSUPPORTED_API,
        "value" to null,
        "detail" to "$propertyName requires Android API $minApiLevel+ (device runs API $sdkInt)",
        "source" to SOURCE_ANDROID_BUILD_API,
        "apiLevel" to sdkInt,
        "minApiLevel" to minApiLevel,
        "property" to propertyName,
        "timestamp" to ts,
        "permissionRequirement" to "None",
        "isLive" to false
      )
    }

    return try {
      val trimmed = reader()?.trim()
      when {
        trimmed.isNullOrEmpty() -> mapOf(
          "status" to STATUS_OEM_RESTRICTED,
          "statusCode" to CODE_UNAVAILABLE,
          "value" to null,
          "detail" to "$propertyName returned null or empty by device firmware",
          "source" to SOURCE_ANDROID_BUILD_API,
          "apiLevel" to sdkInt,
          "minApiLevel" to minApiLevel,
          "property" to propertyName,
          "timestamp" to ts,
          "permissionRequirement" to "None",
          "isLive" to false
        )
        trimmed.equals(Build.UNKNOWN, ignoreCase = true) ||
          trimmed.equals("unknown", ignoreCase = true) -> mapOf(
          "status" to STATUS_OEM_RESTRICTED,
          "statusCode" to CODE_UNKNOWN_VALUE,
          "value" to null,
          "detail" to "$propertyName returned Android Build.UNKNOWN ('unknown')",
          "source" to SOURCE_ANDROID_BUILD_API,
          "apiLevel" to sdkInt,
          "minApiLevel" to minApiLevel,
          "property" to propertyName,
          "timestamp" to ts,
          "permissionRequirement" to "None",
          "isLive" to false
        )
        else -> mapOf(
          "status" to STATUS_AVAILABLE,
          "statusCode" to CODE_AVAILABLE,
          "value" to trimmed,
          "detail" to null,
          "source" to SOURCE_ANDROID_BUILD_API,
          "apiLevel" to sdkInt,
          "minApiLevel" to minApiLevel,
          "property" to propertyName,
          "timestamp" to ts,
          "permissionRequirement" to "None",
          "isLive" to false
        )
      }
    } catch (t: Throwable) {
      val errMsg = t.message ?: t.javaClass.simpleName
      mapOf(
        "status" to STATUS_COLLECTION_FAILED,
        "statusCode" to CODE_COLLECTION_FAILED,
        "value" to null,
        "detail" to errMsg,
        "errorDetails" to errMsg,
        "source" to SOURCE_ANDROID_BUILD_API,
        "apiLevel" to sdkInt,
        "minApiLevel" to minApiLevel,
        "property" to propertyName,
        "timestamp" to ts,
        "permissionRequirement" to "None",
        "isLive" to false
      )
    }
  }

  private fun collectHardwareIdentifiers(): Map<String, Any?> {
    return mapOf(
      "board" to readBuildIdentifier(Build.VERSION_CODES.BASE, "Build.BOARD") { Build.BOARD },
      "hardware" to readBuildIdentifier(Build.VERSION_CODES.FROYO, "Build.HARDWARE") { Build.HARDWARE },
      "sku" to readBuildIdentifier(Build.VERSION_CODES.S, "Build.SKU") {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SKU else null
      },
      "odmSku" to readBuildIdentifier(Build.VERSION_CODES.S, "Build.ODM_SKU") {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.ODM_SKU else null
      },
      "bootloader" to readBuildIdentifier(Build.VERSION_CODES.FROYO, "Build.BOOTLOADER") { Build.BOOTLOADER },
      "source" to SOURCE_ANDROID_BUILD_API,
      "apiLevel" to Build.VERSION.SDK_INT
    )
  }

  private fun collectIdentityAndOs(): Map<String, Any?> {
    val uname = safeRaw { Os.uname() }
    val hasTelephony = hasFeature(PackageManager.FEATURE_TELEPHONY)
    val hwIds = collectHardwareIdentifiers()

    val radioField = safeField {
      val radio = Build.getRadioVersion()?.trim()
      when {
        !radio.isNullOrEmpty() && !radio.equals(Build.UNKNOWN, ignoreCase = true) -> fieldAvailable(radio)
        !hasTelephony -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no cellular baseband radio")
        else -> fieldStatus(STATUS_OEM_RESTRICTED, "Baseband version omitted by firmware")
      }
    }

    val socManufField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      cleanBuildField(Build.SOC_MANUFACTURER, "SoC manufacturer omitted by OEM")
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 12 (API 31)+")
    }

    val socModelField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      cleanBuildField(Build.SOC_MODEL, "SoC model omitted by OEM")
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 12 (API 31)+")
    }

    val secPatchField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      cleanBuildField(Build.VERSION.SECURITY_PATCH, "Security patch level omitted")
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
    }

    val buildTypeTags = listOfNotNull(
      Build.TYPE?.takeIf { it.isNotBlank() },
      Build.TAGS?.takeIf { it.isNotBlank() }
    ).joinToString(" / ")

    val javaVmField = safeField {
      val vm = System.getProperty("java.vm.version")?.trim()
      if (!vm.isNullOrEmpty()) fieldAvailable(vm)
      else fieldStatus(STATUS_COLLECTION_FAILED, "java.vm.version property unavailable")
    }

    val kernelReleaseField = safeField {
      val release = uname?.release?.takeIf { it.isNotBlank() }
        ?: System.getProperty("os.version")?.takeIf { it.isNotBlank() }
      if (release != null) fieldAvailable(release)
      else fieldStatus(STATUS_COLLECTION_FAILED, "Kernel release unavailable")
    }

    val kernelMachineField = safeField {
      val machine = uname?.machine?.takeIf { it.isNotBlank() }
        ?: System.getProperty("os.arch")?.takeIf { it.isNotBlank() }
      if (machine != null) fieldAvailable(machine)
      else fieldStatus(STATUS_COLLECTION_FAILED, "Kernel architecture unavailable")
    }

    val kernelVersionField = safeField {
      val version = uname?.version?.takeIf { it.isNotBlank() }
      if (version != null) fieldAvailable(version)
      else fieldStatus(STATUS_RESTRICTED_BY_ANDROID, "Kernel build string unavailable")
    }

    return mapOf(
      "board" to hwIds["board"],
      "hardware" to hwIds["hardware"],
      "bootloader" to hwIds["bootloader"],
      "radioVersion" to radioField,
      "sku" to hwIds["sku"],
      "odmSku" to hwIds["odmSku"],
      "socManufacturer" to socManufField,
      "socModel" to socModelField,
      "securityPatch" to secPatchField,
      "codename" to cleanBuildField(Build.VERSION.CODENAME, "Codename unavailable"),
      "incremental" to cleanBuildField(Build.VERSION.INCREMENTAL, "Incremental build unavailable"),
      "buildTypeAndTags" to if (buildTypeTags.isNotEmpty()) fieldAvailable(buildTypeTags) else fieldStatus(STATUS_OEM_RESTRICTED, "Build type/tags omitted"),
      "supported64BitAbis" to fieldAvailable(Build.SUPPORTED_64_BIT_ABIS.toList()),
      "supported32BitAbis" to fieldAvailable(Build.SUPPORTED_32_BIT_ABIS.toList()),
      "javaVmVersion" to javaVmField,
      "kernelRelease" to kernelReleaseField,
      "kernelMachine" to kernelMachineField,
      "kernelVersion" to kernelVersionField
    )
  }

  private fun collectCpuAndMemory(): Map<String, Any?> {
    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager

    val cpuCoreField = safeField {
      val configured = safeRaw { Os.sysconf(OsConstants._SC_NPROCESSORS_CONF).toInt() }
        ?.takeIf { it > 0 }
      val online = Runtime.getRuntime().availableProcessors().takeIf { it > 0 }
      when {
        configured != null && online != null && configured != online ->
          fieldAvailable("$configured configured ($online currently online)")
        configured != null -> fieldAvailable("$configured")
        online != null -> fieldAvailable("$online (online)")
        else -> fieldStatus(STATUS_COLLECTION_FAILED, "Unable to query CPU count")
      }
    }

    val thermalStatusField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 10 (API 29)+")
      powerManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "PowerManager service unavailable")
      else -> safeField {
        val status = when (powerManager.currentThermalStatus) {
          PowerManager.THERMAL_STATUS_NONE -> "None (Normal)"
          PowerManager.THERMAL_STATUS_LIGHT -> "Light"
          PowerManager.THERMAL_STATUS_MODERATE -> "Moderate"
          PowerManager.THERMAL_STATUS_SEVERE -> "Severe"
          PowerManager.THERMAL_STATUS_CRITICAL -> "Critical"
          PowerManager.THERMAL_STATUS_EMERGENCY -> "Emergency"
          PowerManager.THERMAL_STATUS_SHUTDOWN -> "Shutdown"
          else -> null
        }
        if (status != null) fieldAvailable(status)
        else fieldStatus(STATUS_OEM_RESTRICTED, "Thermal status not reported by HAL")
      }
    }

    val thermalHeadroomField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.R ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 11 (API 30)+")
      powerManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "PowerManager service unavailable")
      else -> safeField {
        val v = powerManager.getThermalHeadroom(0)
        if (!v.isNaN() && v.isFinite()) fieldAvailable(v.toDouble())
        else fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Thermal headroom unsupported by skin sensor HAL or rate-limited")
      }
    }

    val sustainedPerfField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.N ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 7 (API 24)+")
      powerManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "PowerManager service unavailable")
      else -> safeField { fieldAvailable(powerManager.isSustainedPerformanceModeSupported) }
    }

    val deviceIdleField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      powerManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "PowerManager service unavailable")
      else -> safeField { fieldAvailable(powerManager.isDeviceIdleMode) }
    }

    var totalMemField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")
    var availMemField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")
    var usedMemField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")
    var lowMemoryField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")
    var lowThresholdField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")
    var isLowRamField: Map<String, Any?> = fieldStatus(STATUS_COLLECTION_FAILED, "ActivityManager unavailable")

    if (activityManager != null) {
      try {
        val memInfo = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memInfo)
        totalMemField = if (memInfo.totalMem > 0L) fieldAvailable(memInfo.totalMem.toDouble())
        else fieldStatus(STATUS_COLLECTION_FAILED, "Invalid totalMem reported")
        availMemField = if (memInfo.availMem >= 0L) fieldAvailable(memInfo.availMem.toDouble())
        else fieldStatus(STATUS_COLLECTION_FAILED, "Invalid availMem reported")
        usedMemField = if (memInfo.totalMem > 0L && memInfo.availMem >= 0L) {
          fieldAvailable((memInfo.totalMem - memInfo.availMem).coerceAtLeast(0L).toDouble())
        } else {
          fieldStatus(STATUS_COLLECTION_FAILED, "Cannot derive used RAM")
        }
        lowMemoryField = fieldAvailable(memInfo.lowMemory)
        lowThresholdField = if (memInfo.threshold >= 0L) fieldAvailable(memInfo.threshold.toDouble())
        else fieldStatus(STATUS_COLLECTION_FAILED, "Invalid threshold reported")
        isLowRamField = fieldAvailable(activityManager.isLowRamDevice)
      } catch (t: Throwable) {
        val errMsg = t.message ?: t.javaClass.simpleName
        val errField = fieldStatus(STATUS_COLLECTION_FAILED, errMsg, errorDetails = errMsg)
        totalMemField = errField
        availMemField = errField
        usedMemField = errField
        lowMemoryField = errField
        lowThresholdField = errField
        isLowRamField = errField
      }
    }

    val processPssField = safeField {
      val debugMem = Debug.MemoryInfo()
      Debug.getMemoryInfo(debugMem)
      if (debugMem.totalPss > 0) fieldAvailable(debugMem.totalPss.toDouble())
      else fieldStatus(STATUS_COLLECTION_FAILED, "Process PSS reported zero")
    }

    val processBreakdownField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      safeField {
        val debugMem = Debug.MemoryInfo()
        Debug.getMemoryInfo(debugMem)
        val stats = debugMem.memoryStats
        val javaKb = stats["summary.java-heap"]?.toLongOrNull()
        val nativeKb = stats["summary.native-heap"]?.toLongOrNull()
        val graphicsKb = stats["summary.graphics"]?.toLongOrNull()
        val codeKb = stats["summary.code"]?.toLongOrNull()
        val stackKb = stats["summary.stack"]?.toLongOrNull()
        val swapKb = stats["summary.total-swap"]?.toLongOrNull()
        fieldAvailable(
          mapOf(
            "javaHeapKb" to javaKb?.toDouble(),
            "nativeHeapKb" to nativeKb?.toDouble(),
            "graphicsKb" to graphicsKb?.toDouble(),
            "codeKb" to codeKb?.toDouble(),
            "stackKb" to stackKb?.toDouble(),
            "swapKb" to swapKb?.toDouble()
          )
        )
      }
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
    }

    return mapOf(
      "cpuCoreCount" to cpuCoreField,
      "thermalStatus" to thermalStatusField,
      "thermalHeadroom" to thermalHeadroomField,
      "sustainedPerformanceSupported" to sustainedPerfField,
      "deviceIdleMode" to deviceIdleField,
      "totalMemBytes" to totalMemField,
      "availMemBytes" to availMemField,
      "usedMemBytes" to usedMemField,
      "lowMemory" to lowMemoryField,
      "lowMemThresholdBytes" to lowThresholdField,
      "isLowRamDevice" to isLowRamField,
      "processPssKb" to processPssField,
      "processMemoryBreakdown" to processBreakdownField
    )
  }

  private fun collectStorage(): Map<String, Any?> {
    val systemTotalField = safeField {
      val stat = StatFs(Environment.getRootDirectory().absolutePath)
      val bytes = stat.totalBytes.toDouble()
      if (bytes > 0) fieldAvailable(bytes) else fieldStatus(STATUS_COLLECTION_FAILED, "Root StatFs returned 0")
    }

    val systemFreeField = safeField {
      val stat = StatFs(Environment.getRootDirectory().absolutePath)
      fieldAvailable(stat.availableBytes.toDouble())
    }

    val storageManager = context.getSystemService(Context.STORAGE_SERVICE) as? StorageManager
    val statsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.getSystemService(Context.STORAGE_STATS_SERVICE) as? StorageStatsManager
    } else {
      null
    }

    val volumesField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.N ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 7 (API 24)+")
      storageManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "StorageManager unavailable")
      else -> safeField {
        val volumes = storageManager.storageVolumes.map { vol ->
          var totalBytes: Double? = null
          var freeBytes: Double? = null
          var sizeNote: String? = null

          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val dir = vol.directory
            if (dir != null && vol.state == Environment.MEDIA_MOUNTED) {
              val volStat = safeRaw { StatFs(dir.absolutePath) }
              totalBytes = volStat?.totalBytes?.toDouble()
              freeBytes = volStat?.availableBytes?.toDouble()
            }
          } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vol.isPrimary && statsManager != null) {
            totalBytes = safeRaw { statsManager.getTotalBytes(StorageManager.UUID_DEFAULT).toDouble() }
            freeBytes = safeRaw { statsManager.getFreeBytes(StorageManager.UUID_DEFAULT).toDouble() }
          } else {
            sizeNote = "Volume byte sizes require Android 11 (API 30)+"
          }

          mapOf(
            "description" to vol.getDescription(context),
            "isPrimary" to vol.isPrimary,
            "isRemovable" to vol.isRemovable,
            "isEmulated" to vol.isEmulated,
            "state" to vol.state,
            "totalBytes" to totalBytes,
            "freeBytes" to freeBytes,
            "sizeNote" to sizeNote
          )
        }
        fieldAvailable(volumes)
      }
    }

    var appBytesField: Map<String, Any?> = fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 8 (API 26)+")
    var dataBytesField: Map<String, Any?> = fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 8 (API 26)+")
    var cacheBytesField: Map<String, Any?> = fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 8 (API 26)+")

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (statsManager == null) {
        appBytesField = fieldStatus(STATUS_COLLECTION_FAILED, "StorageStatsManager unavailable")
        dataBytesField = appBytesField
        cacheBytesField = appBytesField
      } else {
        safeField {
          val stats = statsManager.queryStatsForPackage(
            StorageManager.UUID_DEFAULT,
            context.packageName,
            Process.myUserHandle()
          )
          appBytesField = fieldAvailable(stats.appBytes.toDouble())
          dataBytesField = fieldAvailable(stats.dataBytes.toDouble())
          cacheBytesField = fieldAvailable(stats.cacheBytes.toDouble())
          fieldAvailable(true)
        }.let { result ->
          if (result["status"] != STATUS_AVAILABLE) {
            appBytesField = result
            dataBytesField = result
            cacheBytesField = result
          }
        }
      }
    }

    return mapOf(
      "systemTotalBytes" to systemTotalField,
      "systemFreeBytes" to systemFreeField,
      "volumes" to volumesField,
      "appBytes" to appBytesField,
      "dataBytes" to dataBytesField,
      "cacheBytes" to cacheBytesField
    )
  }

  private fun collectBattery(): Map<String, Any?> {
    val batteryManager = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val intent = safeRaw {
      context.applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    }

    if (intent == null) {
      val failed = fieldStatus(STATUS_COLLECTION_FAILED, "ACTION_BATTERY_CHANGED broadcast unavailable")
      return mapOf(
        "present" to failed,
        "powerSource" to failed,
        "health" to failed,
        "temperatureC" to failed,
        "voltageMv" to failed,
        "technology" to failed,
        "cycleCount" to failed,
        "isCharging" to failed,
        "chargeTimeRemainingMs" to failed,
        "chargeCounterMicroAh" to failed,
        "currentNowMicroA" to failed,
        "currentAverageMicroA" to failed,
        "energyCounterNwh" to failed
      )
    }

    val batteryPresent = intent.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true)
    if (!batteryPresent) {
      val noBattery = fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "No physical battery detected")
      return mapOf(
        "present" to fieldAvailable(false),
        "powerSource" to noBattery,
        "health" to noBattery,
        "temperatureC" to noBattery,
        "voltageMv" to noBattery,
        "technology" to noBattery,
        "cycleCount" to noBattery,
        "isCharging" to noBattery,
        "chargeTimeRemainingMs" to noBattery,
        "chargeCounterMicroAh" to noBattery,
        "currentNowMicroA" to noBattery,
        "currentAverageMicroA" to noBattery,
        "energyCounterNwh" to noBattery
      )
    }

    val pluggedRaw = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)
    val powerSourceField = when {
      pluggedRaw < 0 -> fieldStatus(STATUS_OEM_RESTRICTED, "Plugged source not reported")
      pluggedRaw == 0 -> fieldAvailable("Unplugged")
      else -> {
        val sources = mutableListOf<String>()
        if ((pluggedRaw and BatteryManager.BATTERY_PLUGGED_AC) != 0) sources.add("AC Adapter")
        if ((pluggedRaw and BatteryManager.BATTERY_PLUGGED_USB) != 0) sources.add("USB")
        if ((pluggedRaw and BatteryManager.BATTERY_PLUGGED_WIRELESS) != 0) sources.add("Wireless")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
          (pluggedRaw and BatteryManager.BATTERY_PLUGGED_DOCK) != 0
        ) {
          sources.add("Dock")
        }
        fieldAvailable(if (sources.isNotEmpty()) sources.joinToString(" + ") else "Other ($pluggedRaw)")
      }
    }

    val healthRaw = intent.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)
    val healthField = when (healthRaw) {
      BatteryManager.BATTERY_HEALTH_GOOD -> fieldAvailable("Good")
      BatteryManager.BATTERY_HEALTH_OVERHEAT -> fieldAvailable("Overheat")
      BatteryManager.BATTERY_HEALTH_DEAD -> fieldAvailable("Dead")
      BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> fieldAvailable("Over-voltage")
      BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> fieldAvailable("Unspecified Failure")
      BatteryManager.BATTERY_HEALTH_COLD -> fieldAvailable("Cold")
      else -> fieldStatus(STATUS_OEM_RESTRICTED, "Battery health reported Unknown by HAL")
    }

    val tempRaw = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
    val tempField = if (tempRaw != Int.MIN_VALUE && tempRaw > -500 && tempRaw < 2000) {
      fieldAvailable(tempRaw / 10.0)
    } else {
      fieldStatus(STATUS_OEM_RESTRICTED, "Battery thermal sensor unavailable")
    }

    val voltageRaw = intent.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1)
    val voltageField = if (voltageRaw > 0) {
      fieldAvailable(voltageRaw)
    } else {
      fieldStatus(STATUS_OEM_RESTRICTED, "Battery voltage not reported by HAL")
    }

    val techRaw = intent.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)?.trim()
    val technologyField = if (!techRaw.isNullOrEmpty()) {
      fieldAvailable(techRaw)
    } else {
      fieldStatus(STATUS_OEM_RESTRICTED, "Battery chemistry omitted by firmware")
    }

    val cycleCountField = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 14 (API 34)+")
    } else {
      val count = intent.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1)
      if (count >= 0) fieldAvailable(count)
      else fieldStatus(STATUS_OEM_RESTRICTED, "Cycle count not exposed by battery HAL")
    }

    val isChargingField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      batteryManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
      else -> safeField { fieldAvailable(batteryManager.isCharging) }
    }

    val chargeTimeField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.P ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 9 (API 28)+")
      batteryManager == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
      pluggedRaw == 0 ->
        fieldAvailable("Not charging (Unplugged)")
      else -> safeField {
        val ms = batteryManager.computeChargeTimeRemaining()
        if (ms > 0L) fieldAvailable(ms.toDouble())
        else fieldStatus(STATUS_OEM_RESTRICTED, "Charge time estimate unavailable from HAL")
      }
    }

    val chargeCounterField = if (batteryManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
    } else {
      safeField {
        val v = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
        if (v != Int.MIN_VALUE && v > 0) fieldAvailable(v)
        else fieldStatus(STATUS_OEM_RESTRICTED, "Fuel gauge HAL does not report charge counter")
      }
    }

    val currentNowField = if (batteryManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
    } else {
      safeField {
        val v = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW)
        if (v != Int.MIN_VALUE) fieldAvailable(v)
        else fieldStatus(STATUS_OEM_RESTRICTED, "Fuel gauge HAL does not report instantaneous current")
      }
    }

    val currentAvgField = if (batteryManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
    } else {
      safeField {
        val v = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE)
        if (v != Int.MIN_VALUE) fieldAvailable(v)
        else fieldStatus(STATUS_OEM_RESTRICTED, "Fuel gauge HAL does not report average current")
      }
    }

    val energyCounterField = if (batteryManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "BatteryManager unavailable")
    } else {
      safeField {
        val v = batteryManager.getLongProperty(BatteryManager.BATTERY_PROPERTY_ENERGY_COUNTER)
        if (v != Long.MIN_VALUE && v > 0L) fieldAvailable(v.toDouble())
        else fieldStatus(STATUS_OEM_RESTRICTED, "Fuel gauge HAL does not report energy counter")
      }
    }

    return mapOf(
      "present" to fieldAvailable(true),
      "powerSource" to powerSourceField,
      "health" to healthField,
      "temperatureC" to tempField,
      "voltageMv" to voltageField,
      "technology" to technologyField,
      "cycleCount" to cycleCountField,
      "isCharging" to isChargingField,
      "chargeTimeRemainingMs" to chargeTimeField,
      "chargeCounterMicroAh" to chargeCounterField,
      "currentNowMicroA" to currentNowField,
      "currentAverageMicroA" to currentAvgField,
      "energyCounterNwh" to energyCounterField
    )
  }

  private fun collectDisplay(): Map<String, Any?> {
    val displayManager = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
    val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager

    val display: Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      appContext.currentActivity?.display ?: displayManager?.getDisplay(Display.DEFAULT_DISPLAY)
    } else {
      @Suppress("DEPRECATION")
      displayManager?.getDisplay(Display.DEFAULT_DISPLAY) ?: windowManager?.defaultDisplay
    }

    val metrics = DisplayMetrics()
    if (display != null) {
      @Suppress("DEPRECATION")
      display.getRealMetrics(metrics)
    } else {
      metrics.setTo(context.resources.displayMetrics)
    }

    val refreshRateField = when {
      display == null -> fieldStatus(STATUS_COLLECTION_FAILED, "Display handle unavailable")
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.M -> safeField { fieldAvailable(display.mode.refreshRate.toDouble()) }
      else -> safeField { fieldAvailable(display.refreshRate.toDouble()) }
    }

    val supportedModesField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      display == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "Display handle unavailable")
      else -> safeField {
        val modes = display.supportedModes
          .map { "${it.physicalWidth}×${it.physicalHeight} @ ${it.refreshRate.roundToInt()} Hz" }
          .distinct()
        if (modes.isNotEmpty()) fieldAvailable(modes)
        else fieldStatus(STATUS_OEM_RESTRICTED, "No display modes returned")
      }
    }

    val isHdrField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 8 (API 26)+")
      display == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "Display handle unavailable")
      else -> safeField { fieldAvailable(display.isHdr) }
    }

    val hdrTypesField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.N ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 7 (API 24)+")
      display == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "Display handle unavailable")
      else -> safeField {
        @Suppress("DEPRECATION")
        val types = display.hdrCapabilities?.supportedHdrTypes?.map { type ->
          when (type) {
            Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> "Dolby Vision"
            Display.HdrCapabilities.HDR_TYPE_HDR10 -> "HDR10"
            Display.HdrCapabilities.HDR_TYPE_HLG -> "HLG"
            Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS -> "HDR10+"
            else -> "HDR ($type)"
          }
        } ?: emptyList()
        if (types.isNotEmpty()) fieldAvailable(types)
        else fieldAvailable(listOf("None"))
      }
    }

    val wideGamutField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 8 (API 26)+")
      else -> safeField {
        val supported = display?.isWideColorGamut ?: context.resources.configuration.isScreenWideColorGamut
        fieldAvailable(supported)
      }
    }

    val diagonalField = if (metrics.xdpi > 0f && metrics.ydpi > 0f) {
      val widthInches = metrics.widthPixels / metrics.xdpi.toDouble()
      val heightInches = metrics.heightPixels / metrics.ydpi.toDouble()
      fieldAvailable(sqrt(widthInches.pow(2.0) + heightInches.pow(2.0)))
    } else {
      fieldStatus(STATUS_OEM_RESTRICTED, "Display physical DPI (xdpi/ydpi) unavailable")
    }

    val densityField = if (metrics.densityDpi > 0) {
      fieldAvailable(metrics.densityDpi)
    } else {
      fieldStatus(STATUS_COLLECTION_FAILED, "Display densityDpi unavailable")
    }

    val xdpiField = if (metrics.xdpi > 0f) fieldAvailable(metrics.xdpi.toDouble())
    else fieldStatus(STATUS_OEM_RESTRICTED, "xdpi unavailable")

    val ydpiField = if (metrics.ydpi > 0f) fieldAvailable(metrics.ydpi.toDouble())
    else fieldStatus(STATUS_OEM_RESTRICTED, "ydpi unavailable")

    val systemBrightnessField = safeField {
      val cr = context.contentResolver
      val mode = safeRaw { Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE) }
      val raw = Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS)
      val modeTag = when (mode) {
        Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC -> "Adaptive"
        Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL -> "Manual"
        else -> null
      }
      when {
        raw < 0 -> fieldStatus(
          STATUS_OEM_RESTRICTED,
          "SCREEN_BRIGHTNESS returned negative value ($raw)",
          source = "Android Settings.System",
          isLive = true
        )
        raw <= 255 -> {
          val pct = ((raw / 255.0) * 100.0).roundToInt()
          val modeSuffix = if (modeTag != null) ", $modeTag" else ""
          fieldAvailable("$pct% (Raw $raw/255$modeSuffix)", source = "Android Settings.System", isLive = true)
        }
        else -> {
          val modeSuffix = if (modeTag != null) " ($modeTag)" else ""
          fieldAvailable("OEM scale raw $raw$modeSuffix", source = "Android Settings.System", isLive = true)
        }
      }
    }

    return mapOf(
      "refreshRateHz" to refreshRateField,
      "supportedModes" to supportedModesField,
      "isHdr" to isHdrField,
      "hdrTypes" to hdrTypesField,
      "isWideColorGamut" to wideGamutField,
      "densityDpi" to densityField,
      "xdpi" to xdpiField,
      "ydpi" to ydpiField,
      "estimatedDiagonalInches" to diagonalField,
      "systemBrightness" to systemBrightnessField
    )
  }

  private fun wifiStandardLabel(standard: Int): Map<String, Any?> {
    return when (standard) {
      ScanResult.WIFI_STANDARD_LEGACY -> fieldAvailable("Wi-Fi 1/2/3 (802.11a/b/g)")
      ScanResult.WIFI_STANDARD_11N -> fieldAvailable("Wi-Fi 4 (802.11n)")
      ScanResult.WIFI_STANDARD_11AC -> fieldAvailable("Wi-Fi 5 (802.11ac)")
      ScanResult.WIFI_STANDARD_11AX -> fieldAvailable("Wi-Fi 6 / 6E (802.11ax)")
      7 -> fieldAvailable("Wi-Fi 60 GHz (802.11ad)")
      8 -> fieldAvailable("Wi-Fi 7 (802.11be)")
      else -> fieldStatus(STATUS_OEM_RESTRICTED, "Wi-Fi standard reported Unknown ($standard)")
    }
  }

  private fun collectNetwork(): Map<String, Any?> {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    val hasNetState = hasPermission(Manifest.permission.ACCESS_NETWORK_STATE)
    val hasWifiState = hasPermission(Manifest.permission.ACCESS_WIFI_STATE)
    val hasWifiHw = hasFeature(PackageManager.FEATURE_WIFI)

    if (cm == null || !hasNetState) {
      val reason = if (cm == null) {
        fieldStatus(STATUS_COLLECTION_FAILED, "ConnectivityManager unavailable")
      } else {
        fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_NETWORK_STATE permission")
      }
      return mapOf(
        "interfaceName" to reason,
        "mtu" to reason,
        "dnsServers" to reason,
        "ipv6Addresses" to reason,
        "downstreamKbps" to reason,
        "upstreamKbps" to reason,
        "isMetered" to reason,
        "isVpn" to reason,
        "restrictBackgroundStatus" to reason,
        "wifiStandard" to reason,
        "wifiRssiDbm" to reason,
        "wifiCapabilities" to reason
      )
    }

    val activeNetwork = safeRaw { cm.activeNetwork }
    val linkProps = activeNetwork?.let { safeRaw { cm.getLinkProperties(it) } }
    val caps = activeNetwork?.let { safeRaw { cm.getNetworkCapabilities(it) } }

    fun offlineValue(label: String): Map<String, Any?> = fieldAvailable(label)

    val interfaceField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      linkProps?.interfaceName?.isNotBlank() == true -> fieldAvailable(linkProps.interfaceName!!)
      else -> fieldStatus(STATUS_COLLECTION_FAILED, "LinkProperties interface name unavailable")
    }

    val mtuField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q -> fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 10 (API 29)+")
      linkProps == null -> fieldStatus(STATUS_COLLECTION_FAILED, "LinkProperties unavailable")
      linkProps.mtu > 0 -> fieldAvailable(linkProps.mtu)
      else -> fieldStatus(STATUS_OEM_RESTRICTED, "Interface MTU not reported")
    }

    val dnsField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      linkProps == null -> fieldStatus(STATUS_COLLECTION_FAILED, "LinkProperties unavailable")
      else -> {
        val list = linkProps.dnsServers.mapNotNull { it.hostAddress }
        if (list.isNotEmpty()) fieldAvailable(list) else offlineValue("None configured")
      }
    }

    val ipv6Field = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      linkProps == null -> fieldStatus(STATUS_COLLECTION_FAILED, "LinkProperties unavailable")
      else -> {
        val list = linkProps.linkAddresses
          .map { it.address }
          .filter { it is java.net.Inet6Address && !it.isLoopbackAddress }
          .mapNotNull { it.hostAddress }
        if (list.isNotEmpty()) fieldAvailable(list) else offlineValue("None (IPv4-only link)")
      }
    }

    val downstreamField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      caps != null && caps.linkDownstreamBandwidthKbps > 0 -> fieldAvailable(caps.linkDownstreamBandwidthKbps)
      else -> fieldStatus(STATUS_OEM_RESTRICTED, "Link bandwidth estimate unavailable")
    }

    val upstreamField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      caps != null && caps.linkUpstreamBandwidthKbps > 0 -> fieldAvailable(caps.linkUpstreamBandwidthKbps)
      else -> fieldStatus(STATUS_OEM_RESTRICTED, "Link bandwidth estimate unavailable")
    }

    val meteredField = when {
      activeNetwork == null -> offlineValue("None (Offline)")
      caps != null -> fieldAvailable(!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
      else -> fieldStatus(STATUS_COLLECTION_FAILED, "NetworkCapabilities unavailable")
    }

    val vpnField = when {
      activeNetwork == null -> fieldAvailable(false)
      caps != null -> fieldAvailable(caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
      else -> fieldStatus(STATUS_COLLECTION_FAILED, "NetworkCapabilities unavailable")
    }

    val dataSaverField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      safeField {
        val status = when (cm.restrictBackgroundStatus) {
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED -> "Disabled"
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_WHITELISTED -> "Enabled (App Whitelisted)"
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED -> "Enabled (Restricted)"
          else -> "Unknown"
        }
        fieldAvailable(status)
      }
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 7 (API 24)+")
    }

    val onWifi = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    val wifiInfo: WifiInfo? = if (onWifi && hasWifiState) {
      safeRaw {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          caps?.transportInfo as? WifiInfo ?: run {
            @Suppress("DEPRECATION")
            wifiManager?.connectionInfo
          }
        } else {
          @Suppress("DEPRECATION")
          wifiManager?.connectionInfo
        }
      }
    } else {
      null
    }

    val wifiStandardField = when {
      !hasWifiHw -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no Wi-Fi hardware")
      !hasWifiState -> fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_WIFI_STATE permission")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.R -> fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 11 (API 30)+")
      !onWifi -> offlineValue("Inactive (Not connected to Wi-Fi)")
      wifiInfo == null -> fieldStatus(STATUS_COLLECTION_FAILED, "WifiInfo unavailable")
      else -> wifiStandardLabel(wifiInfo.wifiStandard)
    }

    val wifiRssiField = when {
      !hasWifiHw -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no Wi-Fi hardware")
      !hasWifiState -> fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_WIFI_STATE permission")
      !onWifi -> offlineValue("Inactive (Not connected to Wi-Fi)")
      wifiInfo == null -> fieldStatus(STATUS_COLLECTION_FAILED, "WifiInfo unavailable")
      wifiInfo.rssi == -127 -> fieldStatus(STATUS_OEM_RESTRICTED, "Invalid RSSI (-127 dBm)")
      else -> fieldAvailable(wifiInfo.rssi)
    }

    val wifiCapabilitiesField = when {
      !hasWifiHw -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no Wi-Fi hardware")
      !hasWifiState -> fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_WIFI_STATE permission")
      wifiManager == null -> fieldStatus(STATUS_COLLECTION_FAILED, "WifiManager unavailable")
      else -> safeField("Requires ACCESS_WIFI_STATE permission") {
        val supported = mutableListOf("2.4 GHz")
        if (wifiManager.is5GHzBandSupported) supported.add("5 GHz")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && wifiManager.is6GHzBandSupported) {
          supported.add("6 GHz")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
          wifiManager.isWifiStandardSupported(ScanResult.WIFI_STANDARD_11AC)
        ) {
          supported.add("Wi-Fi 5")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
          wifiManager.isWifiStandardSupported(ScanResult.WIFI_STANDARD_11AX)
        ) {
          supported.add("Wi-Fi 6/6E")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
          wifiManager.isWifiStandardSupported(ScanResult.WIFI_STANDARD_11BE)
        ) {
          supported.add("Wi-Fi 7")
        }
        fieldAvailable(supported.joinToString(", "))
      }
    }

    return mapOf(
      "interfaceName" to interfaceField,
      "mtu" to mtuField,
      "dnsServers" to dnsField,
      "ipv6Addresses" to ipv6Field,
      "downstreamKbps" to downstreamField,
      "upstreamKbps" to upstreamField,
      "isMetered" to meteredField,
      "isVpn" to vpnField,
      "restrictBackgroundStatus" to dataSaverField,
      "wifiStandard" to wifiStandardField,
      "wifiRssiDbm" to wifiRssiField,
      "wifiCapabilities" to wifiCapabilitiesField
    )
  }

  @SuppressLint("MissingPermission")
  private fun collectCellular(): Map<String, Any?> {
    val hasTelephony = hasFeature(PackageManager.FEATURE_TELEPHONY)
    val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager

    if (!hasTelephony || tm == null) {
      val status = if (!hasTelephony) {
        fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no cellular telephony hardware")
      } else {
        fieldStatus(STATUS_COLLECTION_FAILED, "TelephonyManager unavailable")
      }
      return mapOf(
        "activeModemCount" to status,
        "voiceCapable" to status,
        "smsCapable" to status,
        "dataState" to status,
        "isNetworkRoaming" to status,
        "subscriptions" to status,
        "signalDbm" to status,
        "signalLevel" to status,
        "servingCellType" to status,
        "networkOperatorName" to status
      )
    }

    val hasPhoneState = hasPermission(Manifest.permission.READ_PHONE_STATE)
    val hasFineLocation = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)

    val modemCountField = safeField {
      val count = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        tm.activeModemCount
      } else {
        @Suppress("DEPRECATION")
        tm.phoneCount
      }
      fieldAvailable(count)
    }

    val voiceCapableField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
      safeField { fieldAvailable(tm.isVoiceCapable) }
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 5.1 (API 22)+")
    }

    val smsCapableField = safeField { fieldAvailable(tm.isSmsCapable) }

    val dataStateField = safeField("Requires READ_PHONE_STATE permission") {
      val state = when (tm.dataState) {
        TelephonyManager.DATA_CONNECTED -> "Connected"
        TelephonyManager.DATA_CONNECTING -> "Connecting"
        TelephonyManager.DATA_DISCONNECTED -> "Disconnected"
        TelephonyManager.DATA_SUSPENDED -> "Suspended"
        else -> "Unknown"
      }
      fieldAvailable(state)
    }

    val roamingField = safeField("Requires READ_PHONE_STATE permission") {
      fieldAvailable(tm.isNetworkRoaming)
    }

    val operatorNameField = safeField {
      val name = tm.networkOperatorName?.trim()
      if (!name.isNullOrEmpty()) fieldAvailable(name)
      else fieldAvailable("No registered carrier")
    }

    val subscriptionsField = if (!hasPhoneState) {
      fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires READ_PHONE_STATE permission")
    } else {
      safeField("Requires READ_PHONE_STATE permission") {
        val subManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
        val list = subManager?.activeSubscriptionInfoList ?: emptyList()
        val mapped = list.map { info ->
          mapOf(
            "slotIndex" to info.simSlotIndex,
            "displayName" to info.displayName?.toString(),
            "carrierName" to info.carrierName?.toString(),
            "countryIso" to info.countryIso,
            "isEmbedded" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.isEmbedded else null
          )
        }
        fieldAvailable(mapped)
      }
    }

    val signalLevelField = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 9 (API 28)+")
    } else {
      safeField {
        val level = tm.signalStrength?.level
        if (level != null && level >= 0) fieldAvailable(level)
        else fieldAvailable("No signal / No SIM")
      }
    }

    var signalDbmField: Map<String, Any?> = fieldStatus(
      STATUS_PERMISSION_REQUIRED,
      "Requires ACCESS_FINE_LOCATION permission"
    )
    var servingCellField: Map<String, Any?>

    if (hasFineLocation) {
      val cellResult = safeField("Requires ACCESS_FINE_LOCATION permission") {
        val cells = tm.allCellInfo
        val registered = cells?.firstOrNull { it.isRegistered } ?: cells?.firstOrNull()
        var type: String? = null
        var dbm: Int? = null
        when (registered) {
          is CellInfoNr -> {
            type = "5G NR"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
            }
          }
          is CellInfoLte -> {
            type = "4G LTE"
            dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
          is CellInfoTdscdma -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              type = "3G TD-SCDMA"
              dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
            }
          }
          is CellInfoWcdma -> {
            type = "3G WCDMA"
            dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
          is CellInfoCdma -> {
            type = "2G/3G CDMA"
            dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
          is CellInfoGsm -> {
            type = "2G GSM"
            dbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
        }
        fieldAvailable(mapOf("type" to type, "dbm" to dbm))
      }

      if (cellResult["status"] == STATUS_AVAILABLE) {
        @Suppress("UNCHECKED_CAST")
        val parsed = cellResult["value"] as? Map<String, Any?>
        val cellType = parsed?.get("type") as? String
        val dbm = parsed?.get("dbm") as? Int
        servingCellField = if (cellType != null) {
          fieldAvailable(cellType)
        } else {
          fieldAvailable("No registered serving cell")
        }
        signalDbmField = if (dbm != null) {
          fieldAvailable(dbm)
        } else {
          fieldStatus(STATUS_OEM_RESTRICTED, "Serving cell dBm not reported (No SIM or OEM hidden)")
        }
      } else {
        servingCellField = cellResult
        signalDbmField = cellResult
      }
    } else {
      // Fallback: TelephonyManager.dataNetworkType needs READ_PHONE_STATE instead of Fine Location.
      servingCellField = if (hasPhoneState) {
        safeField("Requires ACCESS_FINE_LOCATION or READ_PHONE_STATE") {
          val netTypeLabel = when (tm.dataNetworkType) {
            TelephonyManager.NETWORK_TYPE_NR -> "5G NR (Data)"
            TelephonyManager.NETWORK_TYPE_LTE -> "4G LTE (Data)"
            TelephonyManager.NETWORK_TYPE_HSPAP,
            TelephonyManager.NETWORK_TYPE_HSPA,
            TelephonyManager.NETWORK_TYPE_UMTS -> "3G (Data)"
            TelephonyManager.NETWORK_TYPE_EDGE,
            TelephonyManager.NETWORK_TYPE_GPRS -> "2G (Data)"
            TelephonyManager.NETWORK_TYPE_UNKNOWN -> null
            else -> "Type ${tm.dataNetworkType}"
          }
          if (netTypeLabel != null) fieldAvailable(netTypeLabel)
          else fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_FINE_LOCATION for cell tower info")
        }
      } else {
        fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires ACCESS_FINE_LOCATION (or READ_PHONE_STATE)")
      }
    }

    return mapOf(
      "activeModemCount" to modemCountField,
      "voiceCapable" to voiceCapableField,
      "smsCapable" to smsCapableField,
      "dataState" to dataStateField,
      "isNetworkRoaming" to roamingField,
      "networkOperatorName" to operatorNameField,
      "subscriptions" to subscriptionsField,
      "signalDbm" to signalDbmField,
      "signalLevel" to signalLevelField,
      "servingCellType" to servingCellField
    )
  }

  private fun collectSensors(): Map<String, Any?> {
    val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
      ?: return mapOf(
        "totalCount" to fieldStatus(STATUS_COLLECTION_FAILED, "SensorManager unavailable"),
        "wakeUpCount" to fieldStatus(STATUS_COLLECTION_FAILED, "SensorManager unavailable"),
        "sensors" to fieldStatus(STATUS_COLLECTION_FAILED, "SensorManager unavailable")
      )

    val all = safeRaw { sensorManager.getSensorList(Sensor.TYPE_ALL) }
      ?: return mapOf(
        "totalCount" to fieldStatus(STATUS_COLLECTION_FAILED, "getSensorList failed"),
        "wakeUpCount" to fieldStatus(STATUS_COLLECTION_FAILED, "getSensorList failed"),
        "sensors" to fieldStatus(STATUS_COLLECTION_FAILED, "getSensorList failed")
      )

    val list = all.map { s ->
      mapOf(
        "name" to s.name,
        "vendor" to s.vendor,
        "version" to s.version,
        "type" to s.type,
        "stringType" to s.stringType,
        "powerMa" to s.power.toDouble(),
        "resolution" to s.resolution.toDouble(),
        "maxRange" to s.maximumRange.toDouble(),
        "minDelayUs" to s.minDelay,
        "isWakeUp" to s.isWakeUpSensor
      )
    }
    val wakeUpCount = all.count { it.isWakeUpSensor }

    return mapOf(
      "totalCount" to fieldAvailable(list.size),
      "wakeUpCount" to fieldAvailable(wakeUpCount),
      "sensors" to fieldAvailable(list)
    )
  }

  private fun collectCameras(): Map<String, Any?> {
    val hasCamera = hasFeature(PackageManager.FEATURE_CAMERA_ANY)
    if (!hasCamera) {
      return mapOf(
        "lenses" to fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device reports no camera hardware")
      )
    }

    val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
      ?: return mapOf(
        "lenses" to fieldStatus(STATUS_COLLECTION_FAILED, "CameraManager unavailable")
      )

    val cameras = mutableListOf<Map<String, Any?>>()
    val ids = safeRaw { cameraManager.cameraIdList }
      ?: return mapOf("lenses" to fieldStatus(STATUS_COLLECTION_FAILED, "cameraIdList query failed"))

    for (id in ids) {
      safeRaw {
        val chars = cameraManager.getCameraCharacteristics(id)
        val facing = when (chars.get(CameraCharacteristics.LENS_FACING)) {
          CameraCharacteristics.LENS_FACING_BACK -> "Back"
          CameraCharacteristics.LENS_FACING_FRONT -> "Front"
          CameraCharacteristics.LENS_FACING_EXTERNAL -> "External"
          else -> "Unknown"
        }

        val pixelArray = chars.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE)
        val megapixels = pixelArray?.let { (it.width.toDouble() * it.height.toDouble()) / 1_000_000.0 }

        val physicalSize = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
        val focalLengths = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.map { it.toDouble() } ?: emptyList()
        val apertures = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES)?.map { it.toDouble() } ?: emptyList()

        val hardwareLevel = when (chars.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL)) {
          CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LEGACY -> "Legacy"
          CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LIMITED -> "Limited"
          CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_FULL -> "Full"
          CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_3 -> "Level 3"
          CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_EXTERNAL -> "External"
          else -> "Unknown"
        }

        val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) ?: false
        val oisModes = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION)
        val supportsOis = oisModes?.any { it != CameraCharacteristics.LENS_OPTICAL_STABILIZATION_MODE_OFF } ?: false
        val capabilities = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)?.toSet() ?: emptySet()
        val supportsRaw = capabilities.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_RAW)
        val physicalIds = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          chars.physicalCameraIds.sorted()
        } else {
          emptyList()
        }

        cameras.add(
          mapOf(
            "id" to id,
            "facing" to facing,
            "megapixels" to megapixels,
            "pixelArray" to pixelArray?.let { "${it.width}×${it.height}" },
            "sensorSizeMm" to physicalSize?.let {
              "${String.format(Locale.US, "%.2f", it.width)}×${String.format(Locale.US, "%.2f", it.height)} mm"
            },
            "focalLengthsMm" to focalLengths,
            "apertures" to apertures,
            "hardwareLevel" to hardwareLevel,
            "hasFlash" to hasFlash,
            "supportsOis" to supportsOis,
            "supportsRaw" to supportsRaw,
            "physicalCameraCount" to physicalIds.size
          )
        )
      }
    }

    return mapOf(
      "lenses" to if (cameras.isNotEmpty()) {
        fieldAvailable(cameras)
      } else {
        fieldStatus(STATUS_OEM_RESTRICTED, "No Camera2 lens IDs exposed to standard apps")
      }
    )
  }

  private fun collectMultimedia(): Map<String, Any?> {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val hasAudioOut = hasFeature(PackageManager.FEATURE_AUDIO_OUTPUT)
    val hasMic = hasFeature(PackageManager.FEATURE_MICROPHONE)

    val outputsField = when {
      !hasAudioOut -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "No audio output hardware declared")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M -> fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      audioManager == null -> fieldStatus(STATUS_COLLECTION_FAILED, "AudioManager unavailable")
      else -> safeField {
        val list = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
          .map { "${audioDeviceTypeName(it.type)} (${it.productName})" }
          .distinct()
        fieldAvailable(list)
      }
    }

    val inputsField = when {
      !hasMic -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "No microphone hardware declared")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M -> fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      audioManager == null -> fieldStatus(STATUS_COLLECTION_FAILED, "AudioManager unavailable")
      else -> safeField {
        val list = audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)
          .map { "${audioDeviceTypeName(it.type)} (${it.productName})" }
          .distinct()
        fieldAvailable(list)
      }
    }

    val ringerField = if (audioManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "AudioManager unavailable")
    } else {
      safeField {
        val mode = when (audioManager.ringerMode) {
          AudioManager.RINGER_MODE_NORMAL -> "Normal"
          AudioManager.RINGER_MODE_VIBRATE -> "Vibrate"
          AudioManager.RINGER_MODE_SILENT -> "Silent"
          else -> "Unknown"
        }
        fieldAvailable(mode)
      }
    }

    val mediaVolField = if (audioManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "AudioManager unavailable")
    } else {
      safeField {
        val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (max > 0) fieldAvailable(((audioManager.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max) * 100).roundToInt())
        else fieldStatus(STATUS_OEM_RESTRICTED, "Stream max volume reported zero")
      }
    }

    val outputSampleRateField = if (audioManager == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "AudioManager unavailable")
    } else {
      safeField {
        val rate = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull()
        val frames = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)?.toIntOrNull()
        when {
          rate != null && frames != null -> fieldAvailable("$rate Hz / $frames frames per buffer")
          rate != null -> fieldAvailable("$rate Hz")
          else -> fieldStatus(STATUS_OEM_RESTRICTED, "Audio HAL output rate omitted")
        }
      }
    }

    val codecsField = safeField {
      var hwDecoderCount = 0
      var hwEncoderCount = 0
      val keyCodecs = mutableSetOf<String>()
      val list = MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos
      for (info in list) {
        val isHardware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          info.isHardwareAccelerated
        } else {
          !info.name.startsWith("OMX.google.") && !info.name.startsWith("c2.android.")
        }
        if (isHardware) {
          if (info.isEncoder) hwEncoderCount++ else hwDecoderCount++
          for (type in info.supportedTypes) {
            when {
              type.contains("av01", true) -> keyCodecs.add("AV1")
              type.contains("hevc", true) -> keyCodecs.add("HEVC (H.265)")
              type.contains("avc", true) -> keyCodecs.add("AVC (H.264)")
              type.contains("x-vnd.on2.vp9", true) -> keyCodecs.add("VP9")
            }
          }
        }
      }
      fieldAvailable(
        mapOf(
          "hardwareDecoderCount" to hwDecoderCount,
          "hardwareEncoderCount" to hwEncoderCount,
          "hardwareVideoCodecs" to keyCodecs.sorted()
        )
      )
    }

    val widevineUuid = UUID(-0x121074568629b532L, -0x5c37d8232ae2de13L)
    var widevineLevelField: Map<String, Any?> = fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Widevine DRM scheme unsupported")
    var widevineVendorField: Map<String, Any?> = widevineLevelField
    var widevineVersionField: Map<String, Any?> = widevineLevelField

    if (safeRaw { MediaDrm.isCryptoSchemeSupported(widevineUuid) } == true) {
      val drmResult = safeField {
        val drm = MediaDrm(widevineUuid)
        try {
          val level = drm.getPropertyString("securityLevel")?.takeIf { it.isNotBlank() }
          val vendor = drm.getPropertyString(MediaDrm.PROPERTY_VENDOR)?.takeIf { it.isNotBlank() }
          val version = drm.getPropertyString(MediaDrm.PROPERTY_VERSION)?.takeIf { it.isNotBlank() }
          fieldAvailable(mapOf("level" to level, "vendor" to vendor, "version" to version))
        } finally {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            drm.close()
          } else {
            @Suppress("DEPRECATION")
            drm.release()
          }
        }
      }

      if (drmResult["status"] == STATUS_AVAILABLE) {
        @Suppress("UNCHECKED_CAST")
        val info = drmResult["value"] as? Map<String, Any?>
        val lvl = info?.get("level") as? String
        val vendor = info?.get("vendor") as? String
        val ver = info?.get("version") as? String
        widevineLevelField = if (lvl != null) fieldAvailable(lvl) else fieldStatus(STATUS_OEM_RESTRICTED, "Security level omitted")
        widevineVendorField = if (vendor != null) fieldAvailable(vendor) else fieldStatus(STATUS_OEM_RESTRICTED, "Vendor omitted")
        widevineVersionField = if (ver != null) fieldAvailable(ver) else fieldStatus(STATUS_OEM_RESTRICTED, "Version omitted")
      } else {
        widevineLevelField = drmResult
        widevineVendorField = drmResult
        widevineVersionField = drmResult
      }
    }

    return mapOf(
      "audioOutputs" to outputsField,
      "audioInputs" to inputsField,
      "ringerMode" to ringerField,
      "mediaVolumePercent" to mediaVolField,
      "audioOutputTiming" to outputSampleRateField,
      "codecs" to codecsField,
      "widevineSecurityLevel" to widevineLevelField,
      "widevineVendor" to widevineVendorField,
      "widevineVersion" to widevineVersionField
    )
  }

  private fun audioDeviceTypeName(type: Int): String = when (type) {
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Built-in Speaker"
    AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Wired Headset"
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired Headphones"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth SCO"
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "Bluetooth A2DP"
    AudioDeviceInfo.TYPE_HDMI -> "HDMI"
    AudioDeviceInfo.TYPE_USB_DEVICE -> "USB Audio"
    AudioDeviceInfo.TYPE_USB_HEADSET -> "USB Headset"
    AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Built-in Mic"
    AudioDeviceInfo.TYPE_BLE_HEADSET -> "BLE Audio"
    else -> "Audio Device ($type)"
  }

  private fun collectSecurity(): Map<String, Any?> {
    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager

    val secureField = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M ->
        fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 6 (API 23)+")
      keyguard == null ->
        fieldStatus(STATUS_COLLECTION_FAILED, "KeyguardManager unavailable")
      else -> safeField { fieldAvailable(keyguard.isDeviceSecure) }
    }

    val lockedField = if (keyguard == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "KeyguardManager unavailable")
    } else {
      safeField { fieldAvailable(keyguard.isKeyguardLocked) }
    }

    val encryptionField = if (dpm == null) {
      fieldStatus(STATUS_COLLECTION_FAILED, "DevicePolicyManager unavailable")
    } else {
      safeField {
        @Suppress("DEPRECATION")
        val status = when (dpm.storageEncryptionStatus) {
          DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE -> "Active"
          DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_DEFAULT_KEY -> "Active (Default Key)"
          DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_PER_USER -> "Active (Per-User / FBE)"
          DevicePolicyManager.ENCRYPTION_STATUS_INACTIVE -> "Inactive"
          DevicePolicyManager.ENCRYPTION_STATUS_UNSUPPORTED -> null
          else -> null
        }
        when {
          status != null -> fieldAvailable(status)
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ->
            fieldStatus(STATUS_OEM_RESTRICTED, "API deprecated on Android 13+; see File-based encryption flag")
          else -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Encryption status unsupported")
        }
      }
    }

    val strongBoxField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      fieldAvailable(hasFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE))
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 9 (API 28)+")
    }

    return mapOf(
      "isDeviceSecure" to secureField,
      "isKeyguardLocked" to lockedField,
      "storageEncryptionStatus" to encryptionField,
      "hasStrongBoxKeystore" to strongBoxField
    )
  }

  private fun collectApplication(): Map<String, Any?> {
    val pm = context.packageManager
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      @Suppress("DEPRECATION")
      PackageManager.GET_SIGNATURES
    }

    val pkgInfo: PackageInfo? = safeRaw {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, flags)
      }
    }

    val installerField = safeField {
      val installer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        pm.getInstallSourceInfo(context.packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        pm.getInstallerPackageName(context.packageName)
      }
      if (!installer.isNullOrBlank()) fieldAvailable(installer)
      else fieldAvailable("Direct / Sideloaded (No store installer)")
    }

    val certField = safeField {
      @Suppress("DEPRECATION")
      val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        pkgInfo?.signingInfo?.apkContentsSigners
      } else {
        pkgInfo?.signatures
      }
      val first = signatures?.firstOrNull()
      if (first == null) {
        fieldStatus(STATUS_COLLECTION_FAILED, "Package signing certificate unavailable")
      } else {
        val digest = MessageDigest.getInstance("SHA-256").digest(first.toByteArray())
        fieldAvailable(digest.joinToString(":") { "%02X".format(it) })
      }
    }

    val minSdkField = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      fieldAvailable(context.applicationInfo.minSdkVersion)
    } else {
      fieldStatus(STATUS_UNSUPPORTED_API, "Requires Android 7 (API 24)+")
    }

    return mapOf(
      "targetSdkVersion" to fieldAvailable(context.applicationInfo.targetSdkVersion),
      "minSdkVersion" to minSdkField,
      "installerPackage" to installerField,
      "signingCertSha256" to certField,
      "isSafeModeBoot" to fieldAvailable(pm.isSafeMode)
    )
  }

  private fun collectHardwarePeripherals(): Map<String, Any?> {
    val hasUsbHost = hasFeature(PackageManager.FEATURE_USB_HOST)
    val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
    val usbField = when {
      !hasUsbHost -> fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device does not support USB Host (OTG)")
      usbManager == null -> fieldStatus(STATUS_COLLECTION_FAILED, "UsbManager unavailable")
      else -> safeField {
        val devices = usbManager.deviceList.values.map { dev ->
          val label = listOfNotNull(dev.manufacturerName, dev.productName).joinToString(" ").trim()
          val hexId = String.format(Locale.US, "%04X:%04X", dev.vendorId, dev.productId)
          if (label.isNotEmpty()) "$label ($hexId)" else "USB Device ($hexId)"
        }
        fieldAvailable(devices)
      }
    }

    val nfcAdapter = safeRaw { NfcAdapter.getDefaultAdapter(context) }
    val hasNfcHw = nfcAdapter != null || hasFeature(PackageManager.FEATURE_NFC)
    val nfcEnabledField = when {
      !hasNfcHw || nfcAdapter == null ->
        fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no NFC adapter")
      else -> safeField { fieldAvailable(nfcAdapter.isEnabled) }
    }

    val hasBtHw = hasFeature(PackageManager.FEATURE_BLUETOOTH)
    val bluetoothAdapter = safeRaw {
      (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }
    val btEnabledField = when {
      !hasBtHw || bluetoothAdapter == null ->
        fieldStatus(STATUS_UNSUPPORTED_HARDWARE, "Device has no Bluetooth adapter")
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        !hasPermission(Manifest.permission.BLUETOOTH_CONNECT) ->
        fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires BLUETOOTH_CONNECT (Nearby Devices) permission")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S &&
        !hasPermission(Manifest.permission.BLUETOOTH) ->
        fieldStatus(STATUS_PERMISSION_REQUIRED, "Requires BLUETOOTH permission")
      else -> safeField("Requires BLUETOOTH_CONNECT permission") {
        @SuppressLint("MissingPermission")
        val enabled = bluetoothAdapter.isEnabled
        fieldAvailable(enabled)
      }
    }

    return mapOf(
      "usbDevices" to usbField,
      "nfcPresent" to fieldAvailable(hasNfcHw),
      "nfcEnabled" to nfcEnabledField,
      "bluetoothPresent" to fieldAvailable(hasBtHw || bluetoothAdapter != null),
      "bluetoothEnabled" to btEnabledField
    )
  }
}
