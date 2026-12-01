package expo.modules.diagnoinspector

import android.Manifest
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
import android.hardware.usb.UsbManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaCodecList
import android.media.MediaDrm
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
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
import android.system.Os
import android.telephony.CellInfoGsm
import android.telephony.CellInfoLte
import android.telephony.CellInfoNr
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
import java.util.UUID
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

class DiagnoInspectorModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DiagnoInspector")

    AsyncFunction("collectAllDiagnosticsAsync") Coroutine { ->
      mapOf(
        "identityAndOs" to safeBlock { collectIdentityAndOs() },
        "cpuAndMemory" to safeBlock { collectCpuAndMemory() },
        "storage" to safeBlock { collectStorage() },
        "battery" to safeBlock { collectBattery() },
        "display" to safeBlock { collectDisplay() },
        "network" to safeBlock { collectNetwork() },
        "cellular" to safeBlock { collectCellular() },
        "sensors" to safeBlock { collectSensors() },
        "cameras" to safeBlock { collectCameras() },
        "multimedia" to safeBlock { collectMultimedia() },
        "security" to safeBlock { collectSecurity() },
        "application" to safeBlock { collectApplication() },
        "hardware" to safeBlock { collectHardwarePeripherals() }
      )
    }
  }

  private inline fun <T> safeBlock(block: () -> T): T? {
    return try {
      block()
    } catch (_: Throwable) {
      null
    }
  }

  private fun hasPermission(permission: String): Boolean {
    return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
  }

  private fun collectIdentityAndOs(): Map<String, Any?> {
    val uname = safeBlock { Os.uname() }
    val radioVersion = safeBlock { Build.getRadioVersion() }?.takeIf { it.isNotBlank() }

    return mapOf(
      "board" to Build.BOARD,
      "hardware" to Build.HARDWARE,
      "bootloader" to Build.BOOTLOADER,
      "radioVersion" to radioVersion,
      "sku" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SKU else null,
      "odmSku" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.ODM_SKU else null,
      "socManufacturer" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MANUFACTURER else null,
      "socModel" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MODEL else null,
      "securityPatch" to Build.VERSION.SECURITY_PATCH,
      "codename" to Build.VERSION.CODENAME,
      "incremental" to Build.VERSION.INCREMENTAL,
      "buildType" to Build.TYPE,
      "buildTags" to Build.TAGS,
      "javaVmVersion" to safeBlock { System.getProperty("java.vm.version") },
      "kernelSysname" to uname?.sysname,
      "kernelRelease" to uname?.release,
      "kernelMachine" to uname?.machine,
      "kernelVersion" to uname?.version
    )
  }

  private fun collectCpuAndMemory(): Map<String, Any?> {
    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager

    val thermalStatusLabel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && powerManager != null) {
      when (powerManager.currentThermalStatus) {
        PowerManager.THERMAL_STATUS_NONE -> "None (Normal)"
        PowerManager.THERMAL_STATUS_LIGHT -> "Light"
        PowerManager.THERMAL_STATUS_MODERATE -> "Moderate"
        PowerManager.THERMAL_STATUS_SEVERE -> "Severe"
        PowerManager.THERMAL_STATUS_CRITICAL -> "Critical"
        PowerManager.THERMAL_STATUS_EMERGENCY -> "Emergency"
        PowerManager.THERMAL_STATUS_SHUTDOWN -> "Shutdown"
        else -> "Unknown"
      }
    } else {
      null
    }

    val thermalHeadroom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && powerManager != null) {
      safeBlock {
        val v = powerManager.getThermalHeadroom(0)
        if (!v.isNaN() && v.isFinite()) v.toDouble() else null
      }
    } else {
      null
    }

    var totalMem: Double? = null
    var availMem: Double? = null
    var usedMem: Double? = null
    var lowMemory: Boolean? = null
    var threshold: Double? = null
    var isLowRamDevice: Boolean? = null

    if (activityManager != null) {
      val memInfo = ActivityManager.MemoryInfo()
      activityManager.getMemoryInfo(memInfo)
      totalMem = memInfo.totalMem.toDouble()
      availMem = memInfo.availMem.toDouble()
      usedMem = (memInfo.totalMem - memInfo.availMem).coerceAtLeast(0L).toDouble()
      lowMemory = memInfo.lowMemory
      threshold = memInfo.threshold.toDouble()
      isLowRamDevice = activityManager.isLowRamDevice
    }

    val debugMem = Debug.MemoryInfo()
    Debug.getMemoryInfo(debugMem)

    return mapOf(
      "cpuCoreCount" to Runtime.getRuntime().availableProcessors(),
      "thermalStatus" to thermalStatusLabel,
      "thermalHeadroom" to thermalHeadroom,
      "totalMemBytes" to totalMem,
      "availMemBytes" to availMem,
      "usedMemBytes" to usedMem,
      "lowMemory" to lowMemory,
      "lowMemThresholdBytes" to threshold,
      "isLowRamDevice" to isLowRamDevice,
      "processPssKb" to debugMem.totalPss
    )
  }

  private fun collectStorage(): Map<String, Any?> {
    val rootStat = safeBlock { StatFs(Environment.getRootDirectory().absolutePath) }
    val systemTotalBytes = rootStat?.let { (it.blockCountLong * it.blockSizeLong).toDouble() }
    val systemFreeBytes = rootStat?.let { (it.availableBlocksLong * it.blockSizeLong).toDouble() }

    val storageManager = context.getSystemService(Context.STORAGE_SERVICE) as? StorageManager
    val volumes = mutableListOf<Map<String, Any?>>()
    if (storageManager != null) {
      for (vol in storageManager.storageVolumes) {
        val dir = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) vol.directory else null
        val volStat = if (dir != null && vol.state == Environment.MEDIA_MOUNTED) {
          safeBlock { StatFs(dir.absolutePath) }
        } else {
          null
        }
        volumes.add(
          mapOf(
            "description" to vol.getDescription(context),
            "isPrimary" to vol.isPrimary,
            "isRemovable" to vol.isRemovable,
            "isEmulated" to vol.isEmulated,
            "state" to vol.state,
            "totalBytes" to volStat?.let { (it.blockCountLong * it.blockSizeLong).toDouble() },
            "freeBytes" to volStat?.let { (it.availableBlocksLong * it.blockSizeLong).toDouble() }
          )
        )
      }
    }

    var appBytes: Double? = null
    var dataBytes: Double? = null
    var cacheBytes: Double? = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      safeBlock {
        val statsManager = context.getSystemService(Context.STORAGE_STATS_SERVICE) as? StorageStatsManager
        val stats = statsManager?.queryStatsForPackage(
          StorageManager.UUID_DEFAULT,
          context.packageName,
          Process.myUserHandle()
        )
        if (stats != null) {
          appBytes = stats.appBytes.toDouble()
          dataBytes = stats.dataBytes.toDouble()
          cacheBytes = stats.cacheBytes.toDouble()
        }
      }
    }

    return mapOf(
      "systemTotalBytes" to systemTotalBytes,
      "systemFreeBytes" to systemFreeBytes,
      "volumes" to volumes,
      "appBytes" to appBytes,
      "dataBytes" to dataBytes,
      "cacheBytes" to cacheBytes
    )
  }

  private fun collectBattery(): Map<String, Any?> {
    val batteryManager = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val intent = context.applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))

    val plugged = intent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)?.let { value ->
      when (value) {
        BatteryManager.BATTERY_PLUGGED_AC -> "AC Adapter"
        BatteryManager.BATTERY_PLUGGED_USB -> "USB"
        BatteryManager.BATTERY_PLUGGED_WIRELESS -> "Wireless"
        BatteryManager.BATTERY_PLUGGED_DOCK -> "Dock"
        0 -> "Unplugged"
        else -> "Other"
      }
    }

    val health = intent?.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)?.let { value ->
      when (value) {
        BatteryManager.BATTERY_HEALTH_GOOD -> "Good"
        BatteryManager.BATTERY_HEALTH_OVERHEAT -> "Overheat"
        BatteryManager.BATTERY_HEALTH_DEAD -> "Dead"
        BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "Over-voltage"
        BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "Unspecified Failure"
        BatteryManager.BATTERY_HEALTH_COLD -> "Cold"
        else -> "Unknown"
      }
    }

    val tempRaw = intent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE) ?: Int.MIN_VALUE
    val temperatureC = if (tempRaw != Int.MIN_VALUE && tempRaw > -500 && tempRaw < 2000) tempRaw / 10.0 else null

    val voltageRaw = intent?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1) ?: -1
    val voltageMv = if (voltageRaw > 0) voltageRaw else null

    val technology = intent?.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)?.takeIf { it.isNotBlank() }

    val cycleCount = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && intent != null) {
      intent.getIntExtra("android.os.extra.CYCLE_COUNT", -1).takeIf { it >= 0 }
    } else {
      null
    }

    val chargeCounterMicroAh = batteryManager
      ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
      ?.takeIf { it > 0 && it != Int.MIN_VALUE }

    val currentNowMicroA = batteryManager
      ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW)
      ?.takeIf { it != Int.MIN_VALUE }

    val currentAvgMicroA = batteryManager
      ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE)
      ?.takeIf { it != Int.MIN_VALUE }

    val energyCounterNwh = batteryManager
      ?.getLongProperty(BatteryManager.BATTERY_PROPERTY_ENERGY_COUNTER)
      ?.takeIf { it > 0 && it != Long.MIN_VALUE }
      ?.toDouble()

    return mapOf(
      "powerSource" to plugged,
      "health" to health,
      "temperatureC" to temperatureC,
      "voltageMv" to voltageMv,
      "technology" to technology,
      "cycleCount" to cycleCount,
      "chargeCounterMicroAh" to chargeCounterMicroAh,
      "currentNowMicroA" to currentNowMicroA,
      "currentAverageMicroA" to currentAvgMicroA,
      "energyCounterNwh" to energyCounterNwh
    )
  }

  private fun collectDisplay(): Map<String, Any?> {
    val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    @Suppress("DEPRECATION")
    val display: Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      appContext.currentActivity?.display ?: windowManager?.defaultDisplay
    } else {
      windowManager?.defaultDisplay
    }

    val metrics = DisplayMetrics()
    if (display != null) {
      @Suppress("DEPRECATION")
      display.getRealMetrics(metrics)
    } else {
      metrics.setTo(context.resources.displayMetrics)
    }

    val currentMode = display?.mode
    val refreshRateHz = currentMode?.refreshRate?.toDouble() ?: display?.refreshRate?.toDouble()
    val supportedModes = display?.supportedModes
      ?.map { "${it.physicalWidth}×${it.physicalHeight} @ ${it.refreshRate.roundToInt()} Hz" }
      ?.distinct()
      ?: emptyList()

    val isHdr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && display != null) display.isHdr else null
    val hdrTypes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && display != null) {
      @Suppress("DEPRECATION")
      display.hdrCapabilities?.supportedHdrTypes?.map { type ->
        when (type) {
          Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> "Dolby Vision"
          Display.HdrCapabilities.HDR_TYPE_HDR10 -> "HDR10"
          Display.HdrCapabilities.HDR_TYPE_HLG -> "HLG"
          Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS -> "HDR10+"
          else -> "HDR ($type)"
        }
      } ?: emptyList()
    } else {
      emptyList()
    }

    val isWideColorGamut = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.resources.configuration.isScreenWideColorGamut
    } else {
      null
    }

    val diagonalInches = if (metrics.xdpi > 0f && metrics.ydpi > 0f) {
      val widthInches = metrics.widthPixels / metrics.xdpi.toDouble()
      val heightInches = metrics.heightPixels / metrics.ydpi.toDouble()
      sqrt(widthInches.pow(2.0) + heightInches.pow(2.0))
    } else {
      null
    }

    return mapOf(
      "refreshRateHz" to refreshRateHz,
      "supportedModes" to supportedModes,
      "isHdr" to isHdr,
      "hdrTypes" to hdrTypes,
      "isWideColorGamut" to isWideColorGamut,
      "densityDpi" to metrics.densityDpi,
      "xdpi" to metrics.xdpi.toDouble(),
      "ydpi" to metrics.ydpi.toDouble(),
      "estimatedDiagonalInches" to diagonalInches
    )
  }

  private fun collectNetwork(): Map<String, Any?> {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return emptyMap()

    val activeNetwork = cm.activeNetwork
    val linkProps = if (activeNetwork != null) cm.getLinkProperties(activeNetwork) else null
    val caps = if (activeNetwork != null) cm.getNetworkCapabilities(activeNetwork) else null

    val dnsServers = linkProps?.dnsServers?.mapNotNull { it.hostAddress } ?: emptyList()
    val ipv6Addresses = linkProps?.linkAddresses
      ?.map { it.address }
      ?.filter { it is java.net.Inet6Address && !it.isLoopbackAddress }
      ?.mapNotNull { it.hostAddress }
      ?: emptyList()

    val mtu = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      linkProps?.mtu?.takeIf { it > 0 }
    } else {
      null
    }

    var wifiStandard: String? = null
    var wifiRssi: Int? = null
    if (caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true && hasPermission(Manifest.permission.ACCESS_WIFI_STATE)) {
      val wifiInfo: WifiInfo? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        caps.transportInfo as? WifiInfo ?: run {
          @Suppress("DEPRECATION")
          (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)?.connectionInfo
        }
      } else {
        @Suppress("DEPRECATION")
        (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)?.connectionInfo
      }

      if (wifiInfo != null) {
        wifiRssi = wifiInfo.rssi.takeIf { it != -127 }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          wifiStandard = when (wifiInfo.wifiStandard) {
            1 -> "Wi-Fi 1/2/3 (Legacy)"
            4 -> "Wi-Fi 4 (802.11n)"
            5 -> "Wi-Fi 5 (802.11ac)"
            6 -> "Wi-Fi 6 (802.11ax)"
            7 -> "Wi-Fi 6E / 7 (802.11be)"
            else -> null
          }
        }
      }
    }

    return mapOf(
      "interfaceName" to linkProps?.interfaceName,
      "mtu" to mtu,
      "dnsServers" to dnsServers,
      "ipv6Addresses" to ipv6Addresses,
      "downstreamKbps" to caps?.linkDownstreamBandwidthKbps?.takeIf { it > 0 },
      "upstreamKbps" to caps?.linkUpstreamBandwidthKbps?.takeIf { it > 0 },
      "isMetered" to caps?.let { !it.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) },
      "isVpn" to caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
      "wifiStandard" to wifiStandard,
      "wifiRssiDbm" to wifiRssi
    )
  }

  private fun collectCellular(): Map<String, Any?> {
    val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
      ?: return emptyMap()

    val hasPhoneState = hasPermission(Manifest.permission.READ_PHONE_STATE)
    val hasFineLocation = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)

    val modemCount = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      tm.activeModemCount
    } else {
      @Suppress("DEPRECATION")
      tm.phoneCount
    }

    val dataState = when (tm.dataState) {
      TelephonyManager.DATA_CONNECTED -> "Connected"
      TelephonyManager.DATA_CONNECTING -> "Connecting"
      TelephonyManager.DATA_DISCONNECTED -> "Disconnected"
      TelephonyManager.DATA_SUSPENDED -> "Suspended"
      else -> "Unknown"
    }

    val subscriptions = mutableListOf<Map<String, Any?>>()
    if (hasPhoneState) {
      safeBlock {
        val subManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
        @Suppress("MissingPermission")
        val list = subManager?.activeSubscriptionInfoList ?: emptyList()
        for (info in list) {
          subscriptions.add(
            mapOf(
              "slotIndex" to info.simSlotIndex,
              "displayName" to info.displayName?.toString(),
              "carrierName" to info.carrierName?.toString(),
              "countryIso" to info.countryIso,
              "isEmbedded" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.isEmbedded else null
            )
          )
        }
      }
    }

    var signalDbm: Int? = null
    var signalLevel: Int? = null
    var servingCellType: String? = null
    if (hasFineLocation) {
      safeBlock {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          val sig = tm.signalStrength
          signalLevel = sig?.level
        }
        @Suppress("MissingPermission")
        val cells = tm.allCellInfo
        val registered = cells?.firstOrNull { it.isRegistered } ?: cells?.firstOrNull()
        when (registered) {
          is CellInfoNr -> {
            servingCellType = "5G NR"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              signalDbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
            }
          }
          is CellInfoLte -> {
            servingCellType = "4G LTE"
            signalDbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
          is CellInfoWcdma -> {
            servingCellType = "3G WCDMA"
            signalDbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
          is CellInfoGsm -> {
            servingCellType = "2G GSM"
            signalDbm = registered.cellSignalStrength.dbm.takeIf { it in -160..-20 }
          }
        }
      }
    }

    return mapOf(
      "activeModemCount" to modemCount,
      "isNetworkRoaming" to tm.isNetworkRoaming,
      "dataState" to dataState,
      "networkOperatorName" to tm.networkOperatorName?.takeIf { it.isNotBlank() },
      "subscriptions" to subscriptions,
      "signalDbm" to signalDbm,
      "signalLevel" to signalLevel,
      "servingCellType" to servingCellType,
      "hasPhoneStatePermission" to hasPhoneState,
      "hasFineLocationPermission" to hasFineLocation
    )
  }

  private fun collectSensors(): Map<String, Any?> {
    val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
      ?: return mapOf("totalCount" to 0, "sensors" to emptyList<Map<String, Any?>>())

    val list = sensorManager.getSensorList(Sensor.TYPE_ALL).map { s ->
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

    return mapOf(
      "totalCount" to list.size,
      "sensors" to list
    )
  }

  private fun collectCameras(): List<Map<String, Any?>> {
    val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
      ?: return emptyList()

    val cameras = mutableListOf<Map<String, Any?>>()
    for (id in cameraManager.cameraIdList) {
      safeBlock {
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

        cameras.add(
          mapOf(
            "id" to id,
            "facing" to facing,
            "megapixels" to megapixels,
            "pixelArray" to pixelArray?.let { "${it.width}×${it.height}" },
            "sensorSizeMm" to physicalSize?.let { "${String.format(java.util.Locale.US, "%.2f", it.width)}×${String.format(java.util.Locale.US, "%.2f", it.height)} mm" },
            "focalLengthsMm" to focalLengths,
            "apertures" to apertures,
            "hardwareLevel" to hardwareLevel,
            "hasFlash" to hasFlash,
            "supportsOis" to supportsOis,
            "supportsRaw" to supportsRaw
          )
        )
      }
    }
    return cameras
  }

  private fun collectMultimedia(): Map<String, Any?> {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val outputs = mutableListOf<String>()
    val inputs = mutableListOf<String>()

    if (audioManager != null) {
      for (dev in audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
        outputs.add("${audioDeviceTypeName(dev.type)} (${dev.productName})")
      }
      for (dev in audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
        inputs.add("${audioDeviceTypeName(dev.type)} (${dev.productName})")
      }
    }

    val ringerMode = audioManager?.ringerMode?.let {
      when (it) {
        AudioManager.RINGER_MODE_NORMAL -> "Normal"
        AudioManager.RINGER_MODE_VIBRATE -> "Vibrate"
        AudioManager.RINGER_MODE_SILENT -> "Silent"
        else -> "Unknown"
      }
    }

    val mediaVolPct = audioManager?.let {
      val max = it.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      if (max > 0) ((it.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max) * 100).roundToInt() else null
    }

    var hwDecoderCount = 0
    var hwEncoderCount = 0
    val keyCodecs = mutableSetOf<String>()
    safeBlock {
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
    }

    var widevineLevel: String? = null
    var widevineVendor: String? = null
    var widevineVersion: String? = null
    safeBlock {
      val widevineUuid = UUID(-0x121074568629b532L, -0x5c37d8232ae2de13L)
      if (MediaDrm.isCryptoSchemeSupported(widevineUuid)) {
        val drm = MediaDrm(widevineUuid)
        try {
          widevineLevel = drm.getPropertyString("securityLevel")
          widevineVendor = drm.getPropertyString(MediaDrm.PROPERTY_VENDOR)
          widevineVersion = drm.getPropertyString(MediaDrm.PROPERTY_VERSION)
        } finally {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            drm.close()
          } else {
            @Suppress("DEPRECATION")
            drm.release()
          }
        }
      }
    }

    return mapOf(
      "audioOutputs" to outputs.distinct(),
      "audioInputs" to inputs.distinct(),
      "ringerMode" to ringerMode,
      "mediaVolumePercent" to mediaVolPct,
      "hardwareDecoderCount" to hwDecoderCount,
      "hardwareEncoderCount" to hwEncoderCount,
      "hardwareVideoCodecs" to keyCodecs.sorted(),
      "widevineSecurityLevel" to widevineLevel,
      "widevineVendor" to widevineVendor,
      "widevineVersion" to widevineVersion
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

    val encryptionStatus = dpm?.storageEncryptionStatus?.let {
      when (it) {
        DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE -> "Active"
        DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_DEFAULT_KEY -> "Active (Default Key)"
        DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_PER_USER -> "Active (Per-User / FBE)"
        DevicePolicyManager.ENCRYPTION_STATUS_INACTIVE -> "Inactive"
        DevicePolicyManager.ENCRYPTION_STATUS_UNSUPPORTED -> "Unsupported"
        else -> "Unknown"
      }
    }

    val strongBoxSupported = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
    } else {
      false
    }

    return mapOf(
      "isDeviceSecure" to keyguard?.isDeviceSecure,
      "isKeyguardLocked" to keyguard?.isKeyguardLocked,
      "storageEncryptionStatus" to encryptionStatus,
      "hasStrongBoxKeystore" to strongBoxSupported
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

    val pkgInfo: PackageInfo? = safeBlock {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, flags)
      }
    }

    val installer = safeBlock {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        pm.getInstallSourceInfo(context.packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        pm.getInstallerPackageName(context.packageName)
      }
    }

    val certSha256 = safeBlock {
      val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        pkgInfo?.signingInfo?.apkContentsSigners
      } else {
        @Suppress("DEPRECATION")
        pkgInfo?.signatures
      }
      val first = signatures?.firstOrNull() ?: return@safeBlock null
      val digest = MessageDigest.getInstance("SHA-256").digest(first.toByteArray())
      digest.joinToString(":") { "%02X".format(it) }
    }

    return mapOf(
      "targetSdkVersion" to context.applicationInfo.targetSdkVersion,
      "minSdkVersion" to if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) context.applicationInfo.minSdkVersion else null,
      "installerPackage" to installer,
      "signingCertSha256" to certSha256
    )
  }

  private fun collectHardwarePeripherals(): Map<String, Any?> {
    val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
    val usbDevices = safeBlock {
      usbManager?.deviceList?.values?.map { dev ->
        val label = listOfNotNull(dev.manufacturerName, dev.productName).joinToString(" ").trim()
        val hexId = String.format(java.util.Locale.US, "%04X:%04X", dev.vendorId, dev.productId)
        if (label.isNotEmpty()) "$label ($hexId)" else "USB Device ($hexId)"
      }
    } ?: emptyList()

    val nfcAdapter = safeBlock { NfcAdapter.getDefaultAdapter(context) }
    val bluetoothAdapter = safeBlock {
      (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }

    return mapOf(
      "usbDeviceCount" to usbDevices.size,
      "usbDevices" to usbDevices,
      "nfcPresent" to (nfcAdapter != null),
      "nfcEnabled" to nfcAdapter?.isEnabled,
      "bluetoothPresent" to (bluetoothAdapter != null),
      "bluetoothEnabled" to safeBlock { bluetoothAdapter?.isEnabled }
    )
  }
}
