package com.pawping.overlay

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean

/**
 * System-server JobScheduler watchdog that survives Recent Apps swipe and device reboots.
 *
 * Responsibilities:
 *  1. If at least one floating bubble is persisted as visible and [FloatingAvatarService] is dead,
 *     revives it via [ContextCompat.startForegroundService] (permitted by `SYSTEM_ALERT_WINDOW`).
 *  2. Even if an aggressive OEM blocks foreground service revival, runs a lightweight background
 *     Supabase buzz check so missed buzzes still vibrate and post heads-up Android notifications.
 */
class OverlayWatchdogJobService : JobService() {

    companion object {
        private const val TAG = "PawPingWatchdogJob"
        const val JOB_ID_REVIVE = 0x9A73
        const val JOB_ID_WATCHDOG = 0x9A74
        private const val PERIODIC_INTERVAL_MS = 15L * 60L * 1000L

        fun scheduleImmediateRevive(context: Context, delayMs: Long = 2_500L) {
            try {
                val appCtx = context.applicationContext
                val scheduler = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val component = ComponentName(appCtx, OverlayWatchdogJobService::class.java)
                val safeDelay = delayMs.coerceAtLeast(1_000L)
                val job = JobInfo.Builder(JOB_ID_REVIVE, component)
                    .setMinimumLatency(safeDelay)
                    .setOverrideDeadline(safeDelay + 4_500L)
                    .build()
                scheduler.schedule(job)
            } catch (e: Exception) {
                Log.w(TAG, "Failed scheduling immediate revive job", e)
            }
        }

        fun schedulePeriodicWatchdog(context: Context) {
            try {
                val appCtx = context.applicationContext
                val scheduler = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                if (Build.VERSION.SDK_INT >= 24 && scheduler.getPendingJob(JOB_ID_WATCHDOG) != null) {
                    return
                }
                val component = ComponentName(appCtx, OverlayWatchdogJobService::class.java)
                val builder = JobInfo.Builder(JOB_ID_WATCHDOG, component)
                    .setPeriodic(PERIODIC_INTERVAL_MS)
                    .setPersisted(true)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                scheduler.schedule(builder.build())
            } catch (e: Exception) {
                Log.w(TAG, "Failed scheduling periodic watchdog job", e)
            }
        }

        fun cancelAllJobs(context: Context) {
            try {
                val appCtx = context.applicationContext
                val scheduler = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                scheduler.cancel(JOB_ID_REVIVE)
                scheduler.cancel(JOB_ID_WATCHDOG)
            } catch (e: Exception) {
                Log.w(TAG, "Failed canceling watchdog jobs", e)
            }
        }
    }

    private val cancelled = AtomicBoolean(false)

    override fun onStartJob(params: JobParameters?): Boolean {
        cancelled.set(false)
        val appCtx = applicationContext
        val wantBubbles = FloatingAvatarService.hasVisiblePersistedBubble(appCtx)
        val hasContext = FloatingAvatarService.hasBuzzContext(appCtx)

        if (!wantBubbles && !hasContext) {
            cancelAllJobs(appCtx)
            jobFinished(params, false)
            return false
        }

        // 1. Revive floating mascot overlay if it should be visible and died
        if (wantBubbles && !FloatingAvatarService.isRunning && Settings.canDrawOverlays(appCtx)) {
            try {
                val intent = Intent(appCtx, FloatingAvatarService::class.java)
                    .setAction(FloatingAvatarService.ACTION_RESTORE)
                ContextCompat.startForegroundService(appCtx, intent)
                Log.i(TAG, "Watchdog revived FloatingAvatarService (jobId=${params?.jobId})")
            } catch (e: Exception) {
                Log.w(TAG, "Watchdog could not start FGS directly; running headless buzz poll", e)
            }
        }

        // 2. If app is closed/backgrounded, also run a quick headless buzz poll so buzzes never go silent
        if (!hasContext || FloatingAvatarService.jsForegroundActive) {
            jobFinished(params, false)
            return false
        }

        Thread(
            {
                try {
                    if (!cancelled.get()) {
                        FloatingAvatarService.pollBuzzesHeadless(appCtx)
                    }
                } catch (e: Exception) {
                    Log.d(TAG, "Headless watchdog poll skipped: ${e.message}")
                } finally {
                    jobFinished(params, false)
                }
            },
            "PawPingWatchdogNet",
        ).apply {
            isDaemon = true
            start()
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        cancelled.set(true)
        return false
    }
}
