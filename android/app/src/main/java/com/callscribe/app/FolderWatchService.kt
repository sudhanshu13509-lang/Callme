package com.callscribe.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.FileObserver
import android.os.IBinder
import androidx.core.app.NotificationCompat
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors

class FolderWatchService : Service() {

    private var observer: FileObserver? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val thermalQueue = ConcurrentLinkedQueue<Pair<File, File>>()
    private val channelId = "callscribe_watch"
    private var thermalGuard: DeviceThermalGuard? = null
    @Volatile private var pausedForHeat = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences("callscribe", MODE_PRIVATE)
        if (intent?.action == "ACTION_STOP") {
            thermalGuard?.stop()
            prefs.edit().putBoolean("is_watching", false).putBoolean("cooling_down", false).apply()
            CallScribeWidgetUpdater.refreshAll(applicationContext)
            stopSelf()
            return START_NOT_STICKY
        }

        startForegroundNotification()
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

        val watchPath = intent?.getStringExtra("watch_path")
            ?: prefs.getString("source_path", null)
            ?: File(Environment.getExternalStorageDirectory(), "Recordings/Call").absolutePath
        val outPath = intent?.getStringExtra("output_path")
            ?: prefs.getString("output_path", null)
            ?: File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "CallScribe_Paired").absolutePath

        val watchDir = File(watchPath)
        val outDir = File(outPath).apply { mkdirs() }

        prefs.edit()
            .putString("source_path", watchPath)
            .putString("output_path", outPath)
            .putBoolean("is_watching", true)
            .apply()
        CallScribeWidgetUpdater.refreshAll(applicationContext)

        if (intent?.action == ACTION_SYNC_NOW) {
            worker.execute { scanExisting(watchDir, outDir) }
        }

        observer?.stopWatching()
        observer = @Suppress("DEPRECATION") object : FileObserver(watchDir.absolutePath, CLOSE_WRITE or MOVED_TO) {
            override fun onEvent(event: Int, path: String?) {
                if (path == null) return
                val source = File(watchDir, path)
                if (!source.isFile || source.extension.lowercase() !in AUDIO_EXTS) return
                enqueueRecording(source, outDir)
            }
        }
        observer?.startWatching()
        return START_STICKY
    }

    private fun enqueueRecording(source: File, outDir: File) {
        if (pausedForHeat || thermalGuard?.isDeviceHotOrBusy() == true) {
            thermalQueue.add(source to outDir)
            pausedForHeat = true
            getSharedPreferences("callscribe", MODE_PRIVATE).edit().putBoolean("cooling_down", true).apply()
            CallScribeWidgetUpdater.refreshAll(applicationContext)
            return
        }
        worker.execute { handleRecording(source, outDir) }
    }

    private fun flushThermalQueue() {
        while (!pausedForHeat) {
            val next = thermalQueue.poll() ?: break
            worker.execute { handleRecording(next.first, next.second) }
        }
    }

    private fun scanExisting(watchDir: File, outDir: File) {
        if (!watchDir.exists()) return
        val files = watchDir.listFiles() ?: return
        for (source in files) {
            if (source.isFile && source.extension.lowercase() in AUDIO_EXTS) {
                val expectedPdf = File(outDir, "${buildPairName(source)}.pdf")
                if (!expectedPdf.exists()) {
                    enqueueRecording(source, outDir)
                }
            }
        }
    }

    private fun handleRecording(source: File, outDir: File) {
        try {
            if (thermalGuard?.isDeviceHotOrBusy() == true) {
                thermalQueue.add(source to outDir)
                pausedForHeat = true
                getSharedPreferences("callscribe", MODE_PRIVATE).edit().putBoolean("cooling_down", true).apply()
                CallScribeWidgetUpdater.refreshAll(applicationContext)
                return
            }
            val pairName = buildPairName(source)
            val transcript = CloudTranscriber.transcribe(applicationContext, source)

            val pairedAudio = File(outDir, "$pairName.${source.extension.lowercase()}")
            val pairedPdf = File(outDir, "$pairName.pdf")

            source.copyTo(pairedAudio, overwrite = true)
            BlackPdfWriter.write(pairedPdf, pairName, pairedAudio.name, transcript)

            MediaScannerConnection.scanFile(
                applicationContext,
                arrayOf(pairedAudio.absolutePath, pairedPdf.absolutePath),
                null,
                null
            )

            val viewIntent = Intent(applicationContext, TranscriptBlackActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra("title", pairName)
                putExtra("transcript", transcript)
            }
            startActivity(viewIntent)
        } catch (_: Exception) {
            // Keep watcher alive on individual file errors
        }
    }

    private fun buildPairName(file: File): String {
        val clean = file.nameWithoutExtension
            .replace(Regex("^(call[\\s_-]*recording|record|aud)[\\s_-]*", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[^\\p{L}\\p{N}_-]+"), "_")
            .trim('_')
            .ifBlank { "Call" }
        val stamp = SimpleDateFormat("yyyy-MM-dd_HH-mm", Locale.US).format(Date(file.lastModified()))
        return "${clean}_$stamp"
    }

    private fun startForegroundNotification() {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "CallScribe Watcher", NotificationManager.IMPORTANCE_LOW)
            )
        }

        val stopIntent = Intent(this, FolderWatchService::class.java).apply { action = "ACTION_STOP" }
        val stopPending = PendingIntent.getService(
            this, 0, stopIntent, PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, channelId)
            .setContentTitle("CallScribe active")
            .setContentText("Watching call recording folder")
            .setSmallIcon(R.drawable.ic_launcher)
            .addAction(0, "Stop", stopPending)
            .setOngoing(true)
            .build()

        startForeground(101, notification)
    }

    override fun onDestroy() {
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
        private val AUDIO_EXTS = setOf("m4a", "mp3", "wav", "amr", "awb", "aac", "ogg", "opus", "3gp")
    }
}
