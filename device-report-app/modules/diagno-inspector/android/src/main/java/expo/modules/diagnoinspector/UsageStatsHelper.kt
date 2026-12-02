package expo.modules.diagnoinspector

import android.Manifest
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

internal object UsageStatsHelper {
  private const val SOURCE_USAGE_STATS = "Android UsageStatsManager"
  private const val PERMISSION_LABEL = "PACKAGE_USAGE_STATS (Special Usage Access via Settings)"
  private const val EVENT_LOOKBACK_MS = 6L * 3600L * 1000L

  // Constant event type numbers verified across Android API 21..36
  private const val EVENT_ACTIVITY_RESUMED = 1 // UsageEvents.Event.ACTIVITY_RESUMED / MOVE_TO_FOREGROUND
  private const val EVENT_ACTIVITY_PAUSED = 2 // UsageEvents.Event.ACTIVITY_PAUSED / MOVE_TO_BACKGROUND
  private const val EVENT_SCREEN_NON_INTERACTIVE = 16
  private const val EVENT_KEYGUARD_SHOWN = 17
  private const val EVENT_ACTIVITY_STOPPED = 23
  private const val EVENT_DEVICE_SHUTDOWN = 26
  private const val EVENT_DEVICE_STARTUP = 27

  private data class SessionRecord(
    val packageName: String,
    val startMs: Long,
    val endMs: Long,
    val crossedStartBoundary: Boolean,
    val clippedAtEnd: Boolean,
    val closedBySystemEvent: Boolean
  )

  private fun metric(
    value: Any?,
    unit: String?,
    status: String,
    collectionMethod: String,
    timestamp: Long,
    detail: String? = null
  ): Map<String, Any?> = mapOf(
    "value" to value,
    "unit" to unit,
    "source" to SOURCE_USAGE_STATS,
    "timestamp" to timestamp.toDouble(),
    "status" to status,
    "permissionRequirement" to PERMISSION_LABEL,
    "collectionMethod" to collectionMethod,
    "detail" to detail
  )

  fun hasUsageAccess(context: Context): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      @Suppress("DEPRECATION")
      appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return if (mode == AppOpsManager.MODE_DEFAULT) {
      context.checkCallingOrSelfPermission(Manifest.permission.PACKAGE_USAGE_STATS) == PackageManager.PERMISSION_GRANTED
    } else {
      mode == AppOpsManager.MODE_ALLOWED
    }
  }

  fun getUsageAccessStatus(context: Context): Map<String, Any?> {
    val now = System.currentTimeMillis()
    val granted = hasUsageAccess(context)
    return mapOf(
      "granted" to granted,
      "status" to if (granted) "available" else "permission_required",
      "source" to SOURCE_USAGE_STATS,
      "permissionRequirement" to PERMISSION_LABEL,
      "collectionMethod" to "AppOpsManager.OPSTR_GET_USAGE_STATS check",
      "timestamp" to now.toDouble(),
      "detail" to if (granted) {
        "Usage Access granted"
      } else {
        "Usage Access is not granted. Enable Diagno in Android Usage Access settings to inspect screen time and app usage."
      }
    )
  }

  fun openUsageAccessSettings(context: Context): Boolean {
    val packageUriIntent = Intent(
      Settings.ACTION_USAGE_ACCESS_SETTINGS,
      Uri.fromParts("package", context.packageName, null)
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    try {
      context.startActivity(packageUriIntent)
      return true
    } catch (_: Throwable) {
      // Some OEMs (including certain ColorOS/OxygenOS builds) reject package URI extras; fall back cleanly.
    }

    return try {
      val fallbackIntent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(fallbackIntent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun mergeIntervals(intervals: List<Pair<Long, Long>>): List<Pair<Long, Long>> {
    if (intervals.isEmpty()) return emptyList()
    val sorted = intervals.sortedWith(compareBy<Pair<Long, Long>> { it.first }.thenBy { it.second })
    val merged = mutableListOf<Pair<Long, Long>>()
    var currentStart = sorted[0].first
    var currentEnd = sorted[0].second
    for (i in 1 until sorted.size) {
      val (nextStart, nextEnd) = sorted[i]
      if (nextStart <= currentEnd) {
        currentEnd = max(currentEnd, nextEnd)
      } else {
        merged.add(currentStart to currentEnd)
        currentStart = nextStart
        currentEnd = nextEnd
      }
    }
    merged.add(currentStart to currentEnd)
    return merged
  }

  private fun resolveAppMeta(pm: PackageManager, packageName: String): Map<String, Any?> {
    return try {
      val appInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.getApplicationInfo(packageName, 0)
      }
      val label = pm.getApplicationLabel(appInfo)?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: packageName
      val isSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
      mapOf(
        "appName" to label,
        "isSystemApp" to isSystem,
        "visibleInPackageManager" to true
      )
    } catch (_: Throwable) {
      mapOf(
        "appName" to packageName,
        "isSystemApp" to null,
        "visibleInPackageManager" to false
      )
    }
  }

  private fun splitSessionByLocalDay(startMs: Long, endMs: Long, dayTotals: MutableMap<String, MutableList<Pair<Long, Long>>>) {
    val cal = java.util.Calendar.getInstance()
    val formatter = SimpleDateFormat("yyyy-MM-dd", Locale.US)
    var cursor = startMs
    while (cursor < endMs) {
      cal.timeInMillis = cursor
      cal.set(java.util.Calendar.HOUR_OF_DAY, 23)
      cal.set(java.util.Calendar.MINUTE, 59)
      cal.set(java.util.Calendar.SECOND, 59)
      cal.set(java.util.Calendar.MILLISECOND, 999)
      val dayEnd = min(endMs, cal.timeInMillis + 1L)
      val dayKey = formatter.format(Date(cursor))
      val list = dayTotals.getOrPut(dayKey) { mutableListOf() }
      if (dayEnd > cursor) {
        list.add(cursor to dayEnd)
      }
      cursor = dayEnd
    }
  }

  fun collectScreenTimeReport(context: Context, rawBeginMs: Long, rawEndMs: Long): Map<String, Any?> {
    val now = System.currentTimeMillis()
    val beginMs = max(0L, rawBeginMs)
    val endMs = min(now, max(beginMs + 1L, rawEndMs))

    if (!hasUsageAccess(context)) {
      return mapOf(
        "timestamp" to now.toDouble(),
        "granted" to false,
        "status" to "permission_required",
        "beginTime" to beginMs.toDouble(),
        "endTime" to endMs.toDouble(),
        "detail" to "Usage Access permission is required to inspect app foreground usage and screen time.",
        "metrics" to mapOf(
          "totalScreenTimeMs" to metric(
            value = null,
            unit = "ms",
            status = "permission_required",
            collectionMethod = "UsageStatsManager.queryEvents + queryUsageStats",
            timestamp = now
          )
        ),
        "apps" to emptyList<Any>(),
        "dailyTotals" to emptyList<Any>(),
        "sessions" to emptyList<Any>()
      )
    }

    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
      ?: return mapOf(
        "timestamp" to now.toDouble(),
        "granted" to true,
        "status" to "collection_failed",
        "beginTime" to beginMs.toDouble(),
        "endTime" to endMs.toDouble(),
        "detail" to "UsageStatsManager system service unavailable",
        "metrics" to mapOf(
          "totalScreenTimeMs" to metric(
            value = null,
            unit = "ms",
            status = "collection_failed",
            collectionMethod = "Context.USAGE_STATS_SERVICE",
            timestamp = now,
            detail = "UsageStatsManager unavailable"
          )
        ),
        "apps" to emptyList<Any>(),
        "dailyTotals" to emptyList<Any>(),
        "sessions" to emptyList<Any>()
      )

    // 1. Android-aggregated UsageStats (covers multi-week windows cleanly even when detailed events pruned)
    val usageStatsList = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, beginMs, endMs) ?: emptyList()
    val aggregatedByPkg = mutableMapOf<String, Long>()
    val firstSeenByPkg = mutableMapOf<String, Long>()
    val lastUsedByPkg = mutableMapOf<String, Long>()
    for (stat in usageStatsList) {
      val pkg = stat.packageName ?: continue
      // Android returns overlapping bucket edges; only merge non-zero foreground reports cleanly
      val fg = stat.totalTimeInForeground
      if (fg > 0L) {
        aggregatedByPkg[pkg] = (aggregatedByPkg[pkg] ?: 0L) + fg
      }
      if (stat.firstTimeStamp > 0L) {
        val prevFirst = firstSeenByPkg[pkg]
        if (prevFirst == null || stat.firstTimeStamp < prevFirst) {
          firstSeenByPkg[pkg] = stat.firstTimeStamp
        }
      }
      if (stat.lastTimeUsed > 0L) {
        val prevLast = lastUsedByPkg[pkg]
        if (prevLast == null || stat.lastTimeUsed > prevLast) {
          lastUsedByPkg[pkg] = stat.lastTimeUsed
        }
      }
    }

    // 2. Event-based session derivation (look back across midnight boundary; avoids multi-activity double counting)
    val lookbackStart = max(0L, beginMs - EVENT_LOOKBACK_MS)
    val usageEvents = usm.queryEvents(lookbackStart, endMs)
    if (usageEvents == null) {
      return mapOf(
        "timestamp" to now.toDouble(),
        "granted" to true,
        "status" to "unavailable",
        "beginTime" to beginMs.toDouble(),
        "endTime" to endMs.toDouble(),
        "detail" to "Usage events unavailable right now (device may be locked after reboot).",
        "metrics" to mapOf(
          "totalScreenTimeMs" to metric(
            value = null,
            unit = "ms",
            status = "unavailable",
            collectionMethod = "UsageStatsManager.queryEvents",
            timestamp = now,
            detail = "UsageEvents returned null (locked or credential-encrypted storage unready)"
          )
        ),
        "apps" to emptyList<Any>(),
        "dailyTotals" to emptyList<Any>(),
        "sessions" to emptyList<Any>()
      )
    }

    val activeActivities = mutableMapOf<String, MutableSet<String>>()
    val openSessionStart = mutableMapOf<String, Long>()
    val sessions = mutableListOf<SessionRecord>()
    var earliestEventTs: Long? = null
    val event = UsageEvents.Event()

    fun closePackage(pkg: String, closeTs: Long, closedBySystem: Boolean, clippedAtEnd: Boolean) {
      activeActivities.remove(pkg)
      val rawStart = openSessionStart.remove(pkg) ?: return
      if (closeTs <= rawStart) return
      val clippedStart = max(beginMs, rawStart)
      val clippedEnd = min(endMs, closeTs)
      if (clippedEnd > clippedStart) {
        sessions.add(
          SessionRecord(
            packageName = pkg,
            startMs = clippedStart,
            endMs = clippedEnd,
            crossedStartBoundary = rawStart < beginMs,
            clippedAtEnd = clippedAtEnd,
            closedBySystemEvent = closedBySystem
          )
        )
      }
    }

    fun closeAllOpen(closeTs: Long, closedBySystem: Boolean, clippedAtEnd: Boolean) {
      val openPkgs = openSessionStart.keys.toList()
      for (pkg in openPkgs) {
        closePackage(pkg, closeTs, closedBySystem, clippedAtEnd)
      }
    }

    while (usageEvents.hasNextEvent()) {
      usageEvents.getNextEvent(event)
      val ts = event.timeStamp
      if (earliestEventTs == null || ts < earliestEventTs) {
        earliestEventTs = ts
      }
      val pkg = event.packageName
      val cls = event.className ?: ""

      when (event.eventType) {
        EVENT_ACTIVITY_RESUMED -> {
          if (!pkg.isNullOrBlank()) {
            val actSet = activeActivities.getOrPut(pkg) { mutableSetOf() }
            actSet.add("$pkg|$cls")
            if (!openSessionStart.containsKey(pkg)) {
              openSessionStart[pkg] = ts
            }
          }
        }
        EVENT_ACTIVITY_PAUSED, EVENT_ACTIVITY_STOPPED -> {
          if (!pkg.isNullOrBlank()) {
            val actSet = activeActivities[pkg]
            if (actSet != null) {
              if (cls.isNotEmpty()) {
                actSet.remove("$pkg|$cls")
              } else {
                actSet.clear()
              }
              if (actSet.isEmpty()) {
                closePackage(pkg, ts, closedBySystem = false, clippedAtEnd = false)
              }
            }
          }
        }
        EVENT_SCREEN_NON_INTERACTIVE, EVENT_KEYGUARD_SHOWN, EVENT_DEVICE_SHUTDOWN -> {
          closeAllOpen(ts, closedBySystem = true, clippedAtEnd = false)
        }
        EVENT_DEVICE_STARTUP -> {
          // Discard any stale unclosed open session left before an unexpected shutdown/crash
          activeActivities.clear()
          openSessionStart.clear()
        }
      }
    }

    // Close still-active sessions at window end
    closeAllOpen(endMs, closedBySystem = false, clippedAtEnd = true)

    val allIntervals = mutableListOf<Pair<Long, Long>>()
    val intervalsByPkg = mutableMapOf<String, MutableList<Pair<Long, Long>>>()
    val sessionCountByPkg = mutableMapOf<String, Int>()
    val eventFirstTsByPkg = mutableMapOf<String, Long>()
    val eventLastTsByPkg = mutableMapOf<String, Long>()
    val dailyRawIntervals = mutableMapOf<String, MutableList<Pair<Long, Long>>>()

    for (session in sessions) {
      val interval = session.startMs to session.endMs
      allIntervals.add(interval)
      intervalsByPkg.getOrPut(session.packageName) { mutableListOf() }.add(interval)
      sessionCountByPkg[session.packageName] = (sessionCountByPkg[session.packageName] ?: 0) + 1
      val prevFirst = eventFirstTsByPkg[session.packageName]
      if (prevFirst == null || session.startMs < prevFirst) {
        eventFirstTsByPkg[session.packageName] = session.startMs
      }
      val prevLast = eventLastTsByPkg[session.packageName]
      if (prevLast == null || session.endMs > prevLast) {
        eventLastTsByPkg[session.packageName] = session.endMs
      }
      splitSessionByLocalDay(session.startMs, session.endMs, dailyRawIntervals)
    }

    val mergedAll = mergeIntervals(allIntervals)
    val eventTotalScreenTimeMs = mergedAll.sumOf { it.second - it.first }
    val androidAggTotalMs = aggregatedByPkg.values.sum()

    // Event log retention window check: if range starts significantly earlier than earliest retained event
    val eventRetentionLimited =
      (earliestEventTs != null && earliestEventTs > beginMs + 12L * 3600L * 1000L) ||
        ((endMs - beginMs) > 9L * 24L * 3600L * 1000L && sessions.isEmpty() && androidAggTotalMs > 0L)

    val eventStatus = if (eventRetentionLimited) "partial_data" else "available"
    val pm = context.packageManager

    val allPackages = (intervalsByPkg.keys + aggregatedByPkg.keys).toSet()
    val appEntries = allPackages.mapNotNull { pkg ->
      val pkgIntervals = mergeIntervals(intervalsByPkg[pkg].orEmpty())
      val eventDurationMs = pkgIntervals.sumOf { it.second - it.first }
      val androidDurationMs = aggregatedByPkg[pkg] ?: 0L
      if (eventDurationMs <= 0L && androidDurationMs <= 0L) {
        return@mapNotNull null
      }
      val meta = resolveAppMeta(pm, pkg)
      val firstFg = eventFirstTsByPkg[pkg] ?: firstSeenByPkg[pkg]
      val lastUsed = eventLastTsByPkg[pkg] ?: lastUsedByPkg[pkg]
      val primaryDuration = if (eventDurationMs > 0L && !eventRetentionLimited) eventDurationMs else max(eventDurationMs, androidDurationMs)

      mapOf(
        "packageName" to pkg,
        "appName" to meta["appName"],
        "isSystemApp" to meta["isSystemApp"],
        "visibleInPackageManager" to meta["visibleInPackageManager"],
        "durationMs" to primaryDuration.toDouble(),
        "eventDurationMs" to eventDurationMs.toDouble(),
        "androidUsageStatsDurationMs" to androidDurationMs.toDouble(),
        "durationSource" to if (eventDurationMs > 0L && !eventRetentionLimited) {
          "Calculated by Diagno (UsageEvents sessions)"
        } else {
          "Android-provided (UsageStatsManager.INTERVAL_DAILY)"
        },
        "sessionCount" to (sessionCountByPkg[pkg] ?: 0),
        "firstForegroundTime" to firstFg?.toDouble(),
        "lastUsedTime" to lastUsed?.toDouble()
      )
    }.sortedByDescending { (it["durationMs"] as? Double) ?: 0.0 }

    val dailyTotals = dailyRawIntervals.entries
      .sortedBy { it.key }
      .map { (dateStr, rawList) ->
        val dayMerged = mergeIntervals(rawList)
        val dayMs = dayMerged.sumOf { it.second - it.first }
        mapOf(
          "date" to dateStr,
          "durationMs" to dayMs.toDouble(),
          "sessionCount" to rawList.size
        )
      }

    val recentSessions = sessions
      .sortedByDescending { it.startMs }
      .take(150)
      .map { rec ->
        val meta = resolveAppMeta(pm, rec.packageName)
        mapOf(
          "packageName" to rec.packageName,
          "appName" to meta["appName"],
          "startTime" to rec.startMs.toDouble(),
          "endTime" to rec.endMs.toDouble(),
          "durationMs" to (rec.endMs - rec.startMs).toDouble(),
          "crossedMidnightOrWindow" to rec.crossedStartBoundary,
          "clippedAtEnd" to rec.clippedAtEnd,
          "closedBySystemEvent" to rec.closedBySystemEvent
        )
      }

    val effectiveTotalMs = if (!eventRetentionLimited || eventTotalScreenTimeMs > 0L) {
      eventTotalScreenTimeMs
    } else {
      androidAggTotalMs
    }

    return mapOf(
      "timestamp" to now.toDouble(),
      "granted" to true,
      "status" to eventStatus,
      "beginTime" to beginMs.toDouble(),
      "endTime" to endMs.toDouble(),
      "eventRetentionLimited" to eventRetentionLimited,
      "earliestRetainedEventTime" to earliestEventTs?.toDouble(),
      "metrics" to mapOf(
        "totalScreenTimeMs" to metric(
          value = effectiveTotalMs.toDouble(),
          unit = "ms",
          status = eventStatus,
          collectionMethod = if (!eventRetentionLimited) {
            "Calculated by Diagno from UsageStatsManager.queryEvents (deduplicated merged foreground intervals)"
          } else {
            "Partial events + Android UsageStatsManager.queryUsageStats (older events pruned by Android OS)"
          },
          timestamp = now,
          detail = if (eventRetentionLimited) {
            "Android retains detailed UsageEvents for ~7-10 days; older dates rely on Android UsageStats aggregates"
          } else {
            null
          }
        ),
        "totalSessions" to metric(
          value = sessions.size,
          unit = "sessions",
          status = eventStatus,
          collectionMethod = "Calculated by Diagno from UsageEvents (ACTIVITY_RESUMED / ACTIVITY_PAUSED / screen lock / reboot)",
          timestamp = now
        ),
        "activeAppsCount" to metric(
          value = appEntries.size,
          unit = "apps",
          status = eventStatus,
          collectionMethod = "UsageStatsManager",
          timestamp = now
        ),
        "androidUsageStatsTotalMs" to metric(
          value = androidAggTotalMs.toDouble(),
          unit = "ms",
          status = "available",
          collectionMethod = "Android-provided UsageStatsManager.queryUsageStats(INTERVAL_DAILY)",
          timestamp = now
        )
      ),
      "apps" to appEntries,
      "dailyTotals" to dailyTotals,
      "sessions" to recentSessions
    )
  }
}
