package expo.modules.diagnoinspector

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File

internal object PackageInventoryHelper {
  private const val ICON_SIZE_PX = 48
  private const val SOURCE_PACKAGE_MANAGER = "Android PackageManager"

  private fun metric(
    value: Any?,
    unit: String?,
    status: String,
    permissionRequirement: String,
    collectionMethod: String,
    timestamp: Long,
    detail: String? = null
  ): Map<String, Any?> = mapOf(
    "value" to value,
    "unit" to unit,
    "source" to SOURCE_PACKAGE_MANAGER,
    "timestamp" to timestamp.toDouble(),
    "status" to status,
    "permissionRequirement" to permissionRequirement,
    "collectionMethod" to collectionMethod,
    "detail" to detail
  )

  private fun hasQueryAllPackagesDeclaration(context: Context, pm: PackageManager): Boolean {
    return try {
      val selfPkg = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(
          context.packageName,
          PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong())
        )
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
      }
      selfPkg.requestedPermissions?.any { it == "android.permission.QUERY_ALL_PACKAGES" } == true
    } catch (_: Throwable) {
      false
    }
  }

  private fun categoryLabel(category: Int): String? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return when (category) {
      ApplicationInfo.CATEGORY_GAME -> "Game"
      ApplicationInfo.CATEGORY_AUDIO -> "Audio"
      ApplicationInfo.CATEGORY_VIDEO -> "Video"
      ApplicationInfo.CATEGORY_IMAGE -> "Image"
      ApplicationInfo.CATEGORY_SOCIAL -> "Social"
      ApplicationInfo.CATEGORY_NEWS -> "News"
      ApplicationInfo.CATEGORY_MAPS -> "Maps"
      ApplicationInfo.CATEGORY_PRODUCTIVITY -> "Productivity"
      ApplicationInfo.CATEGORY_ACCESSIBILITY -> "Accessibility"
      else -> null
    }
  }

  private fun enabledSettingLabel(pm: PackageManager, packageName: String, enabledFlag: Boolean): String {
    return try {
      when (pm.getApplicationEnabledSetting(packageName)) {
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> "Enabled (Explicit)"
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED -> "Disabled"
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER -> "Disabled by User"
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED -> "Disabled Until Used"
        PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> if (enabledFlag) "Enabled (Default)" else "Disabled (Manifest)"
        else -> if (enabledFlag) "Enabled" else "Disabled"
      }
    } catch (_: Throwable) {
      if (enabledFlag) "Enabled" else "Disabled"
    }
  }

  private fun drawableToDataUri(drawable: Drawable?): String? {
    if (drawable == null) return null
    return try {
      val rawBitmap = if (drawable is BitmapDrawable && drawable.bitmap != null && !drawable.bitmap.isRecycled) {
        drawable.bitmap
      } else {
        val w = drawable.intrinsicWidth.takeIf { it > 0 }?.coerceAtMost(96) ?: ICON_SIZE_PX
        val h = drawable.intrinsicHeight.takeIf { it > 0 }?.coerceAtMost(96) ?: ICON_SIZE_PX
        val created = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(created)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.draw(canvas)
        created
      }

      val scaled = if (rawBitmap.width != ICON_SIZE_PX || rawBitmap.height != ICON_SIZE_PX) {
        Bitmap.createScaledBitmap(rawBitmap, ICON_SIZE_PX, ICON_SIZE_PX, true)
      } else {
        rawBitmap
      }

      val out = ByteArrayOutputStream()
      scaled.compress(Bitmap.CompressFormat.PNG, 90, out)
      val bytes = out.toByteArray()
      "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    } catch (_: Throwable) {
      null
    }
  }

  private fun measurePublicApkBytes(appInfo: ApplicationInfo): Double? {
    val paths = linkedSetOf<String>()
    val basePath = appInfo.publicSourceDir ?: appInfo.sourceDir
    if (!basePath.isNullOrBlank()) {
      paths.add(basePath)
    }
    appInfo.splitPublicSourceDirs?.forEach { split ->
      if (!split.isNullOrBlank()) paths.add(split)
    }
    if (paths.isEmpty()) return null

    var totalBytes = 0L
    var anyReadable = false
    for (path in paths) {
      try {
        val file = File(path)
        if (file.exists() && file.canRead()) {
          val len = file.length()
          if (len > 0L) {
            totalBytes += len
            anyReadable = true
          }
        }
      } catch (_: SecurityException) {
        // Skip unreadable APK path under Android filesystem confinement.
      } catch (_: Throwable) {
        // Skip inaccessible file entry.
      }
    }
    return if (anyReadable && totalBytes > 0L) totalBytes.toDouble() else null
  }

  private fun readInstallerInfo(pm: PackageManager, packageName: String): Map<String, Any?> {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val info = pm.getInstallSourceInfo(packageName)
        mapOf(
          "installingPackage" to info.installingPackageName,
          "initiatingPackage" to info.initiatingPackageName,
          "originatingPackage" to info.originatingPackageName
        )
      } else {
        @Suppress("DEPRECATION")
        val installer = pm.getInstallerPackageName(packageName)
        mapOf(
          "installingPackage" to installer,
          "initiatingPackage" to null,
          "originatingPackage" to null
        )
      }
    } catch (_: Throwable) {
      mapOf(
        "installingPackage" to null,
        "initiatingPackage" to null,
        "originatingPackage" to null
      )
    }
  }

  private fun readPackageInfoCompat(pm: PackageManager, packageName: String): PackageInfo? {
    val flagsLong = PackageManager.GET_PERMISSIONS.toLong() or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) PackageManager.MATCH_DISABLED_COMPONENTS.toLong() else 0L)

    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flagsLong))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(packageName, flagsLong.toInt())
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun readAppRecord(
    pm: PackageManager,
    pkgInfo: PackageInfo,
    includeIcons: Boolean
  ): Map<String, Any?>? {
    val appInfo = pkgInfo.applicationInfo ?: return null
    val packageName = pkgInfo.packageName ?: return null
    val appName = try {
      pm.getApplicationLabel(appInfo)?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: packageName
    } catch (_: Throwable) {
      packageName
    }

    val isSystemFlag = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
    val isUpdatedSystemApp = (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
    val classification = when {
      isUpdatedSystemApp -> "updated_system"
      isSystemFlag -> "system"
      else -> "user"
    }

    val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      pkgInfo.longVersionCode.toDouble()
    } else {
      @Suppress("DEPRECATION")
      pkgInfo.versionCode.toDouble()
    }

    val minSdkVersion = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      appInfo.minSdkVersion.takeIf { it > 0 }
    } else {
      null
    }

    val reqNames = pkgInfo.requestedPermissions
    val reqFlags = pkgInfo.requestedPermissionsFlags
    val permissionsList = mutableListOf<Map<String, Any?>>()
    var grantedCount = 0
    var flagsAccessible = false
    if (reqNames != null) {
      for (i in reqNames.indices) {
        val permName = reqNames[i] ?: continue
        val granted: Boolean? = if (reqFlags != null && i < reqFlags.size) {
          flagsAccessible = true
          val isGranted = (reqFlags[i] and PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0
          if (isGranted) grantedCount += 1
          isGranted
        } else {
          null
        }
        permissionsList.add(mapOf("name" to permName, "granted" to granted))
      }
    }

    val iconUri = if (includeIcons) {
      drawableToDataUri(try {
        pm.getApplicationIcon(appInfo)
      } catch (_: Throwable) {
        null
      })
    } else {
      null
    }

    val apkPath = appInfo.publicSourceDir ?: appInfo.sourceDir
    val apkSizeBytes = measurePublicApkBytes(appInfo)
    val installer = readInstallerInfo(pm, packageName)
    val category = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) categoryLabel(appInfo.category) else null

    return mapOf(
      "appName" to appName,
      "packageName" to packageName,
      "iconUri" to iconUri,
      "versionName" to pkgInfo.versionName?.trim()?.takeIf { it.isNotEmpty() },
      "versionCode" to versionCode,
      "firstInstallTime" to pkgInfo.firstInstallTime.takeIf { it > 0L }?.toDouble(),
      "lastUpdateTime" to pkgInfo.lastUpdateTime.takeIf { it > 0L }?.toDouble(),
      "classification" to classification,
      "isSystemApp" to isSystemFlag,
      "isUpdatedSystemApp" to isUpdatedSystemApp,
      "isUserApp" to !isSystemFlag,
      "enabled" to appInfo.enabled,
      "enabledState" to enabledSettingLabel(pm, packageName, appInfo.enabled),
      "targetSdkVersion" to appInfo.targetSdkVersion.takeIf { it > 0 },
      "minSdkVersion" to minSdkVersion,
      "category" to category,
      "installingPackage" to installer["installingPackage"],
      "initiatingPackage" to installer["initiatingPackage"],
      "originatingPackage" to installer["originatingPackage"],
      "apkPublicPath" to apkPath,
      "apkSizeBytes" to apkSizeBytes,
      "requestedPermissionsCount" to permissionsList.size,
      "grantedPermissionsCount" to if (flagsAccessible) grantedCount else null,
      "permissions" to permissionsList
    )
  }

  fun collectInstalledApps(context: Context, includeIcons: Boolean = true): Map<String, Any?> {
    val now = System.currentTimeMillis()
    val pm = context.packageManager
    val hasQueryAll = hasQueryAllPackagesDeclaration(context, pm)

    val visiblePackages = linkedMapOf<String, PackageInfo>()
    if (hasQueryAll) {
      val flagsLong = PackageManager.GET_PERMISSIONS.toLong() or
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) PackageManager.MATCH_DISABLED_COMPONENTS.toLong() else 0L)
      val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(flagsLong))
      } else {
        @Suppress("DEPRECATION")
        pm.getInstalledPackages(flagsLong.toInt())
      }
      for (pkg in list) {
        val name = pkg.packageName ?: continue
        visiblePackages[name] = pkg
      }
    } else {
      val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      val resolveFlagsLong =
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) PackageManager.MATCH_DISABLED_COMPONENTS.toLong() else 0L) or
          (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PackageManager.MATCH_ALL.toLong() else 0L)

      val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(launcherIntent, PackageManager.ResolveInfoFlags.of(resolveFlagsLong))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(launcherIntent, resolveFlagsLong.toInt())
      }

      val candidates = linkedSetOf<String>()
      candidates.add(context.packageName)
      for (item in resolved) {
        val pkgName = item.activityInfo?.packageName
        if (!pkgName.isNullOrBlank()) {
          candidates.add(pkgName)
        }
      }

      for (pkgName in candidates) {
        val info = readPackageInfoCompat(pm, pkgName) ?: continue
        visiblePackages[pkgName] = info
      }
    }

    val apps = visiblePackages.values
      .mapNotNull { readAppRecord(pm, it, includeIcons) }
      .sortedBy { (it["appName"] as? String ?: "").lowercase() }

    val userCount = apps.count { it["isUserApp"] == true }
    val systemCount = apps.count { it["isSystemApp"] == true }
    val enabledCount = apps.count { it["enabled"] == true }
    val disabledCount = apps.count { it["enabled"] == false }

    val coverageStatus = if (hasQueryAll) "available" else "partial_data"
    val coverageLabel = if (hasQueryAll) {
      "Complete — All installed packages (QUERY_ALL_PACKAGES declared)"
    } else {
      "Partial — Launcher-visible user & system apps via <queries> (MAIN/LAUNCHER); Android 11+ excludes background-only system packages"
    }
    val permissionReq = if (hasQueryAll) {
      "QUERY_ALL_PACKAGES (Declared in manifest; restricted on Google Play)"
    } else {
      "Targeted <queries> intent (ACTION_MAIN + CATEGORY_LAUNCHER; Play-compliant)"
    }
    val collectionMethod = if (hasQueryAll) {
      "PackageManager.getInstalledPackages"
    } else {
      "PackageManager.queryIntentActivities + getPackageInfo"
    }

    return mapOf(
      "timestamp" to now.toDouble(),
      "hasQueryAllPackages" to hasQueryAll,
      "coverageStatus" to coverageStatus,
      "coverageLabel" to coverageLabel,
      "permissionRequirement" to permissionReq,
      "collectionMethod" to collectionMethod,
      "source" to SOURCE_PACKAGE_MANAGER,
      "metrics" to mapOf(
        "visibleCount" to metric(
          value = apps.size,
          unit = "apps",
          status = coverageStatus,
          permissionRequirement = permissionReq,
          collectionMethod = collectionMethod,
          timestamp = now,
          detail = coverageLabel
        ),
        "userCount" to metric(
          value = userCount,
          unit = "apps",
          status = coverageStatus,
          permissionRequirement = permissionReq,
          collectionMethod = collectionMethod,
          timestamp = now
        ),
        "systemCount" to metric(
          value = systemCount,
          unit = "apps",
          status = coverageStatus,
          permissionRequirement = permissionReq,
          collectionMethod = collectionMethod,
          timestamp = now,
          detail = if (hasQueryAll) null else "Includes only system apps that declare a LAUNCHER activity"
        ),
        "enabledCount" to metric(
          value = enabledCount,
          unit = "apps",
          status = coverageStatus,
          permissionRequirement = permissionReq,
          collectionMethod = collectionMethod,
          timestamp = now
        ),
        "disabledCount" to metric(
          value = disabledCount,
          unit = "apps",
          status = coverageStatus,
          permissionRequirement = permissionReq,
          collectionMethod = collectionMethod,
          timestamp = now
        )
      ),
      "apps" to apps
    )
  }
}
