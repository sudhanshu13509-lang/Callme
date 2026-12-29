package com.callscribe.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.media.MediaScannerConnection
import android.os.Build
import android.os.FileObserver
import android.os.IBinder
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors

class FolderWatchService : Service() {

    private var observer: FileObserver? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val thermalQueue = ConcurrentLinkedQueue<String>()
    private val channelId = "callscribe_watch"
    private val doneChannelId = "callscribe_done"
    private var thermalGuard: DeviceThermalGuard? = null
    @Volatile private var pausedForHeat = false
    @Volatile private var stopRequested = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences("callscribe", MODE_PRIVATE)
        if (intent?.action == ACTION_STOP) {
            stopRequested = true
            thermalGuard?.stop()
            prefs.edit().putBoolean("is_watching", false).putBoolean("cooling_down", false).apply()
            CallScribeWidgetUpdater.refreshAll(applicationContext)
            notifyUiUpdated()
            stopSelf()
            return START_NOT_STICKY
        }

        stopRequested = false
        createChannels()
        startForegroundNotification("Watching call recordings")

        if (thermalGuard == null) {
            thermalGuard = DeviceThermalGuard(applicationContext) { overloaded ->
                if (overloaded && !pausedForHeat) {
                    pausedForHeat = true
                    prefs.edit().putBoolean("cooling_down", true).apply()
                    CallScribeWidgetUpdater.refreshAll(applicationContext)
                } else if (!overloaded && pausedForHeat) {
                    pausedForHeat = false
                    prefs.edit().putBoolean("cooling_down", false).apply()
                    CallScribeWidgetUpdater.refreshAll(applicationContext)
                    flushThermalQueue()
                }
            }.also { it.start() }
        }

        val watchPath = intent?.getStringExtra("watch_path")?.trim().takeIf { !it.isNullOrEmpty() }
            ?: CallStore.getSourcePath(applicationContext)
        val outPath = intent?.getStringExtra("output_path")?.trim().takeIf { !it.isNullOrEmpty() }
            ?: CallStore.getOutputPath(applicationContext)

        val watchDir = File(watchPath)
        val outDir = File(outPath).apply { mkdirs() }

        prefs.edit()
            .putString("source_path", watchPath)
            .putString("output_path", outPath)
            .putBoolean("is_watching", true)
            .apply()
        CallScribeWidgetUpdater.refreshAll(applicationContext)

        when (intent?.action) {
            ACTION_TRANSCRIBE_ONE -> {
                val entryId = intent.getStringExtra("entry_id")
                if (!entryId.isNullOrEmpty()) {
                    worker.execute { transcribeEntryById(entryId, outDir) }
                }
            }
            ACTION_RETRY_FAILED -> {
                worker.execute {
                    val items = CallStore.getAll(applicationContext)
                    val failed = items.filter { it.status == "failed" && File(it.sourcePath).exists() && File(it.sourcePath).length() > 0L }
                    for (item in failed) {
                        CallStore.upsert(applicationContext, item.copy(status = "pending", errorMessage = "", progressText = "Queued"))
                    }
                    notifyUiUpdated()
                    processPendingQueue(outDir)
                }
            }
            ACTION_SCAN_ONLY -> {
                val scanAll = intent.getBooleanExtra("scan_all", false)
                worker.execute {
                    CallStore.scanFolderIntoStore(applicationContext, watchPath, scanAll)
                    notifyUiUpdated()
                }
            }
            ACTION_SYNC_NOW -> {
                val scanAll = intent.getBooleanExtra("scan_all", false)
                worker.execute {
                    CallStore.scanFolderIntoStore(applicationContext, watchPath, scanAll)
                    notifyUiUpdated()
                    processPendingQueue(outDir)
                }
            }
            else -> {
                // Default start watching: immediately scan existing files so the user sees recordings right away
                worker.execute {
                    CallStore.scanFolderIntoStore(applicationContext, watchPath, false)
                    notifyUiUpdated()
                }
            }
        }

        setupObserver(watchDir, outDir)
        return START_STICKY
    }

    private fun setupObserver(watchDir: File, outDir: File) {
        observer?.stopWatching()
        if (!watchDir.exists() || !watchDir.isDirectory) return
        observer = @Suppress("DEPRECATION") object : FileObserver(watchDir.absolutePath, CLOSE_WRITE or MOVED_TO) {
            override fun onEvent(event: Int, path: String?) {
                if (path == null || stopRequested) return
                val source = File(watchDir, path)
                if (!source.isFile || source.extension.lowercase(Locale.US) !in CallStore.AUDIO_EXTS) return
                worker.execute {
                    CallStore.scanFolderIntoStore(applicationContext, watchDir.absolutePath, false)
                    notifyUiUpdated()
                    val entry = CallStore.getAll(applicationContext).firstOrNull { it.sourcePath == source.absolutePath }
                    if (entry != null && entry.status == "pending") {
                        enqueueOrRun(entry.id, outDir)
                    }
                }
            }
        }
        observer?.startWatching()
    }

    private fun enqueueOrRun(entryId: String, outDir: File) {
        if (pausedForHeat || thermalGuard?.isDeviceHotOrBusy() == true) {
            thermalQueue.add(entryId)
            pausedForHeat = true
            getSharedPreferences("callscribe", MODE_PRIVATE).edit().putBoolean("cooling_down", true).apply()
            CallScribeWidgetUpdater.refreshAll(applicationContext)
            return
        }
        transcribeEntryById(entryId, outDir)
    }

    private fun flushThermalQueue() {
        val outDir = File(CallStore.getOutputPath(applicationContext)).apply { mkdirs() }
        worker.execute {
            while (!pausedForHeat && !stopRequested) {
                val id = thermalQueue.poll() ?: break
                transcribeEntryById(id, outDir)
            }
        }
    }

    private fun processPendingQueue(outDir: File) {
        val pending = CallStore.getAll(applicationContext)
            .filter { it.status == "pending" }
            .sortedByDescending { it.lastModified }
        for (item in pending) {
            if (stopRequested) break
            if (pausedForHeat || thermalGuard?.isDeviceHotOrBusy() == true) {
                thermalQueue.add(item.id)
                pausedForHeat = true
                getSharedPreferences("callscribe", MODE_PRIVATE).edit().putBoolean("cooling_down", true).apply()
                CallScribeWidgetUpdater.refreshAll(applicationContext)
                break
            }
            transcribeEntryById(item.id, outDir)
        }
        updateForegroundNotification("Watching call recordings")
    }

    private fun transcribeEntryById(entryId: String, outDir: File) {
        val entry = CallStore.getById(applicationContext, entryId) ?: return
        val source = File(entry.sourcePath)
        if (!source.exists() || source.length() == 0L) {
            CallStore.upsert(
                applicationContext,
                entry.copy(status = "failed", progressText = "", errorMessage = "Audio file missing or 0 bytes.")
            )
            notifyUiUpdated()
            return
        }

        CallStore.upsert(
            applicationContext,
            entry.copy(status = "processing", progressText = "Transcribing…", errorMessage = "")
        )
        notifyUiUpdated()
        updateForegroundNotification("Transcribing ${entry.callerName}…")

        val outcome = CloudTranscriber.transcribeDetailed(applicationContext, source, entry.callerName)
        if (outcome.ok) {
            val pairedAudio = File(outDir, "${entry.pairName}.${source.extension.lowercase(Locale.US)}")
            val pairedPdf = File(outDir, "${entry.pairName}.pdf")
            try {
                if (!pairedAudio.exists()) {
                    source.copyTo(pairedAudio, overwrite = false)
                }
            } catch (_: Exception) {
                // Keep original audio path if copy fails
            }
            val finalAudioPath = if (pairedAudio.exists()) pairedAudio.absolutePath else source.absolutePath
            try {
                BlackPdfWriter.write(
                    pairedPdf,
                    entry.callerName,
                    "${CallStore.formatDate(entry.lastModified)} · ${source.name}",
                    outcome.transcript,
                    entry.ownerName
                )
                MediaScannerConnection.scanFile(
                    applicationContext,
                    arrayOf(finalAudioPath, pairedPdf.absolutePath),
                    null,
                    null
                )
            } catch (_: Exception) {
                // Transcript still saved in CallStore even if PDF write fails
            }

            val updated = entry.copy(
                status = "done",
                progressText = "",
                transcript = outcome.transcript,
                errorMessage = "",
                pdfPath = if (pairedPdf.exists()) pairedPdf.absolutePath else "",
                pairedAudioPath = finalAudioPath
            )
            CallStore.upsert(applicationContext, updated)
            notifyUiUpdated()
            postDoneNotification(updated)
        } else {
            CallStore.upsert(
                applicationContext,
                entry.copy(
                    status = "failed",
                    progressText = "",
                    errorMessage = outcome.error
                )
            )
            notifyUiUpdated()
        }
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(channelId, "CallScribe Watcher", NotificationManager.IMPORTANCE_LOW)
            )
            nm.createNotificationChannel(
                NotificationChannel(doneChannelId, "Completed Transcripts", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
    }

    private fun buildNotification(text: String) = NotificationCompat.Builder(this, channelId)
        .setContentTitle("CallScribe active")
        .setContentText(text)
        .setSmallIcon(R.drawable.ic_launcher)
        .setContentIntent(
            PendingIntent.getActivity(
                this,
                1,
                Intent(this, MainActivity::class.java).apply { addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP) },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        )
        .addAction(
            0,
            "Stop",
            PendingIntent.getService(
                this,
                0,
                Intent(this, FolderWatchService::class.java).apply { action = ACTION_STOP },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        )
        .setOngoing(true)
        .build()

    private fun startForegroundNotification(text: String) {
        startForeground(101, buildNotification(text))
    }

    private fun updateForegroundNotification(text: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(101, buildNotification(text))
    }

    private fun postDoneNotification(entry: CallEntry) {
        val openIntent = Intent(this, TranscriptBlackActivity::class.java).apply {
            putExtra("entry_id", entry.id)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val pi = PendingIntent.getActivity(
            this,
            entry.id.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val n = NotificationCompat.Builder(this, doneChannelId)
            .setContentTitle("${entry.callerName} · Transcript Ready")
            .setContentText(entry.transcript.take(90))
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(entry.id.hashCode(), n)
    }

    private fun notifyUiUpdated() {
        sendBroadcast(Intent(CallStore.ACTION_CALLS_UPDATED).setPackage(packageName))
    }

    override fun onDestroy() {
        stopRequested = true
        thermalGuard?.stop()
        getSharedPreferences("callscribe", MODE_PRIVATE)
            .edit()
            .putBoolean("is_watching", false)
            .putBoolean("cooling_down", false)
            .apply()
        CallScribeWidgetUpdater.refreshAll(applicationContext)
        observer?.stopWatching()
        worker.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_SYNC_NOW = "ACTION_SYNC_NOW"
        const val ACTION_SCAN_ONLY = "ACTION_SCAN_ONLY"
        const val ACTION_RETRY_FAILED = "ACTION_RETRY_FAILED"
        const val ACTION_TRANSCRIBE_ONE = "ACTION_TRANSCRIBE_ONE"
        const val ACTION_STOP = "ACTION_STOP"
    }
}
