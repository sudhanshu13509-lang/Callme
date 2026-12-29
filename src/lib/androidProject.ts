import JSZip from 'jszip';
import { triggerDownload } from './fileSystem';

/**
 * Generates a complete, ready-to-compile Native Android (Kotlin) Gradle project
 * PLUS a GitHub Actions workflow (.github/workflows/build-apk.yml) that builds
 * an actual downloadable, installable app-debug.apk in the cloud automatically.
 */
export async function downloadMinimalAndroidZip(
  fixedFolderName = 'Recordings/Call',
  serverBaseUrl?: string
): Promise<void> {
  const defaultServerUrl = (
    serverBaseUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '') ||
    'https://ais-pre-via46bflsx3gpg647ix72q-56306495978.asia-east1.run.app'
  ).replace(/\/+$/, '');
  const zip = new JSZip();

  zip.file(
    '.github/workflows/build-apk.yml',
    `name: Build CallScribe APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.11.1'

      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon

      - name: Upload Installable APK
        uses: actions/upload-artifact@v4
        with:
          name: CallScribe-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`
  );

  zip.file(
    'settings.gradle.kts',
    `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "CallScribe"
include(":app")
`
  );

  zip.file(
    'build.gradle.kts',
    `plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`
  );

  zip.file(
    'gradle.properties',
    `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
`
  );

  zip.file(
    'app/build.gradle.kts',
    `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.callscribe.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.callscribe.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
`
  );

  zip.file(
    'app/src/main/res/values/strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">CallScribe</string>
</resources>
`
  );

  zip.file(
    'app/src/main/res/values/themes.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.CallScribe" parent="android:Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">@android:color/black</item>
        <item name="android:statusBarColor">@android:color/black</item>
        <item name="android:navigationBarColor">@android:color/black</item>
    </style>
    <style name="Theme.CallScribe.Black" parent="Theme.CallScribe" />
</resources>
`
  );

  zip.file(
    'app/src/main/res/drawable/ic_launcher.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="36"
    android:viewportHeight="36">
    <path android:fillColor="#0F766E" android:pathData="M0,0h36v36h-36z" />
    <path android:strokeColor="#FFFFFF" android:strokeWidth="1.9" android:strokeLineCap="round"
        android:pathData="M9.5,15 L9.5,21 M13.5,11.5 L13.5,24.5 M17.5,16 L17.5,20" />
    <path android:strokeColor="#99F6E4" android:strokeWidth="1" android:strokeLineCap="round"
        android:pathData="M20.75,11.5 L20.75,24.5" />
    <path android:strokeColor="#FFFFFF" android:strokeWidth="1.8" android:strokeLineCap="round"
        android:pathData="M23.5,13.5 L27.5,13.5 M23.5,18 L27.5,18 M23.5,22.5 L26,22.5" />
</vector>
`
  );

  zip.file(
    'app/src/main/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />

    <application
        android:allowBackup="true"
        android:icon="@drawable/ic_launcher"
        android:label="@string/app_name"
        android:requestLegacyExternalStorage="true"
        android:supportsRtl="true"
        android:theme="@style/Theme.CallScribe">

        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <activity
            android:name=".TranscriptBlackActivity"
            android:exported="false"
            android:theme="@style/Theme.CallScribe.Black" />

        <service
            android:name=".FolderWatchService"
            android:exported="false"
            android:foregroundServiceType="dataSync" />

        <receiver
            android:name=".CallScribeIconWidget"
            android:exported="true"
            android:label="CallScribe Icon">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_icon_info" />
        </receiver>

        <receiver
            android:name=".CallScribeActionWidget"
            android:exported="true"
            android:label="CallScribe Sync">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_action_info" />
        </receiver>
    </application>
</manifest>
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/MainActivity.kt',
    `package com.callscribe.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.File

class MainActivity : Activity() {

    private val prefs by lazy { getSharedPreferences("callscribe", Context.MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val defaultSource = File(Environment.getExternalStorageDirectory(), "${fixedFolderName}").absolutePath
        val defaultOutput = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
            "CallScribe_Paired"
        ).absolutePath

        val sourcePath = prefs.getString("source_path", defaultSource) ?: defaultSource
        val outputPath = prefs.getString("output_path", defaultOutput) ?: defaultOutput

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            setPadding(48, 72, 48, 48)
        }

        val title = TextView(this).apply {
            text = "CallScribe"
            textSize = 22f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#2DD4BF"))
        }

        val sourceLabel = TextView(this).apply {
            text = "Source folder"
            textSize = 12f
            setTextColor(Color.parseColor("#71717A"))
            setPadding(0, 36, 0, 8)
        }

        val sourceInput = EditText(this).apply {
            setText(sourcePath)
            textSize = 13f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#0D0D0F"))
            setPadding(24, 24, 24, 24)
        }

        val outputLabel = TextView(this).apply {
            text = "Output folder"
            textSize = 12f
            setTextColor(Color.parseColor("#71717A"))
            setPadding(0, 24, 0, 8)
        }

        val outputInput = EditText(this).apply {
            setText(outputPath)
            textSize = 13f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#0D0D0F"))
            setPadding(24, 24, 24, 24)
        }

        val defaultServer = "${defaultServerUrl}"
        val serverUrl = prefs.getString("server_url", defaultServer) ?: defaultServer
        val ownerName = prefs.getString("owner_name", "Sudhanshu Sahu") ?: "Sudhanshu Sahu"

        val apiLabel = TextView(this).apply {
            text = "Transcription server"
            textSize = 12f
            setTextColor(Color.parseColor("#71717A"))
            setPadding(0, 24, 0, 8)
        }

        val apiInput = EditText(this).apply {
            setText(serverUrl)
            textSize = 12f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#0D0D0F"))
            setPadding(24, 24, 24, 24)
        }

        val ownerLabel = TextView(this).apply {
            text = "Your name (speaker label)"
            textSize = 12f
            setTextColor(Color.parseColor("#71717A"))
            setPadding(0, 24, 0, 8)
        }

        val ownerInput = EditText(this).apply {
            setText(ownerName)
            textSize = 13f
            setTextColor(Color.parseColor("#2DD4BF"))
            setBackgroundColor(Color.parseColor("#0D0D0F"))
            setPadding(24, 24, 24, 24)
        }

        val permBtn = Button(this).apply {
            text = "Grant All Files Access"
            setBackgroundColor(Color.parseColor("#141418"))
            setTextColor(Color.parseColor("#D4D4D8"))
            setOnClickListener { openStoragePermission() }
        }

        val startBtn = Button(this).apply {
            text = "Start Watching"
            setBackgroundColor(Color.parseColor("#0F766E"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                val src = sourceInput.text.toString().trim()
                val out = outputInput.text.toString().trim()
                val api = apiInput.text.toString().trim().trimEnd('/')
                val owner = ownerInput.text.toString().trim().ifBlank { "Sudhanshu Sahu" }
                prefs.edit()
                    .putString("source_path", src)
                    .putString("output_path", out)
                    .putString("server_url", api)
                    .putString("owner_name", owner)
                    .apply()
                val svc = Intent(this@MainActivity, FolderWatchService::class.java).apply {
                    putExtra("watch_path", src)
                    putExtra("output_path", out)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc)
                } else {
                    startService(svc)
                }
                Toast.makeText(this@MainActivity, "Watching folder", Toast.LENGTH_SHORT).show()
            }
        }

        val stopBtn = Button(this).apply {
            text = "Stop"
            setBackgroundColor(Color.parseColor("#2A1010"))
            setTextColor(Color.parseColor("#FCA5A5"))
            setOnClickListener {
                stopService(Intent(this@MainActivity, FolderWatchService::class.java))
                Toast.makeText(this@MainActivity, "Stopped", Toast.LENGTH_SHORT).show()
            }
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 28, 0, 16)
            addView(startBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = 12
            })
            addView(stopBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = 12
            })
        }

        root.addView(title)
        root.addView(sourceLabel)
        root.addView(sourceInput)
        root.addView(outputLabel)
        root.addView(outputInput)
        root.addView(apiLabel)
        root.addView(apiInput)
        root.addView(ownerLabel)
        root.addView(ownerInput)
        root.addView(btnRow)
        root.addView(permBtn)

        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)
    }

    private fun openStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } else {
            Toast.makeText(this, "Storage permission already active", Toast.LENGTH_SHORT).show()
        }
    }
}
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/FolderWatchService.kt',
    `package com.callscribe.app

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
import java.util.concurrent.Executors

class FolderWatchService : Service() {

    private var observer: FileObserver? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val thermalQueue = java.util.concurrent.ConcurrentLinkedQueue<Pair<File, File>>()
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
            ?: File(Environment.getExternalStorageDirectory(), "${fixedFolderName}").absolutePath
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
                val expectedPdf = File(outDir, "\${buildPairName(source)}.pdf")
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

            val pairedAudio = File(outDir, "$pairName.\${source.extension.lowercase()}")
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
        return "\${clean}_$stamp"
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
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/BlackPdfWriter.kt',
    `package com.callscribe.app

import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import java.io.File
import java.io.FileOutputStream

/** Writes a pure black-background (#000000) PDF transcript with crisp white text. */
object BlackPdfWriter {
    fun write(pdfFile: File, title: String, audioName: String, transcript: String) {
        val doc = PdfDocument()
        val pageW = 595
        val pageH = 842
        val margin = 42

        val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 12f
        }
        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#2DD4BF")
            textSize = 14f
            isFakeBoldText = true
        }
        val metaPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#9CA3AF")
            textSize = 9.5f
        }

        val layout = StaticLayout.Builder
            .obtain(transcript, 0, transcript.length, bodyPaint, pageW - margin * 2)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setLineSpacing(4f, 1.2f)
            .build()

        var line = 0
        var pageNum = 1
        while (line < layout.lineCount || pageNum == 1) {
            val page = doc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create())
            val c = page.canvas
            c.drawColor(Color.BLACK)
            var y = margin.toFloat()

            if (pageNum == 1) {
                c.drawText(title, margin.toFloat(), y + 12f, titlePaint)
                y += 26f
                c.drawText(audioName, margin.toFloat(), y, metaPaint)
                y += 22f
            }

            while (line < layout.lineCount) {
                val h = layout.getLineBottom(line) - layout.getLineTop(line)
                if (y + h > pageH - margin) break
                val text = transcript.substring(layout.getLineStart(line), layout.getLineEnd(line)).trimEnd('\\n')
                c.drawText(text, margin.toFloat(), y + h * 0.8f, bodyPaint)
                y += h
                line++
            }
            doc.finishPage(page)
            pageNum++
            if (layout.lineCount == 0) break
        }
        pdfFile.parentFile?.mkdirs()
        FileOutputStream(pdfFile).use { doc.writeTo(it) }
        doc.close()
    }
}
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/TranscriptBlackActivity.kt',
    `package com.callscribe.app

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView

class TranscriptBlackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val title = intent.getStringExtra("title") ?: "Transcript"
        val transcript = intent.getStringExtra("transcript") ?: ""

        val scroll = ScrollView(this).apply { setBackgroundColor(Color.BLACK) }
        val view = TextView(this).apply {
            setBackgroundColor(Color.BLACK)
            setTextColor(Color.WHITE)
            textSize = 16f
            setPadding(48, 64, 48, 64)
            text = "$title\\n\\n$transcript"
        }
        scroll.addView(view)
        setContentView(scroll)
    }
}
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/CloudTranscriber.kt',
    `package com.callscribe.app

import android.content.Context
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

/**
 * Real HTTPS multipart transcription client calling CallScribe's /api/transcribe endpoint.
 * Supports unlimited audio processing time (readTimeout = 0) with patient retries and
 * automatic speaker naming (Sudhanshu + caller name extracted from file name).
 */
object CloudTranscriber {

    private const val DEFAULT_SERVER = "${defaultServerUrl}"
    private const val MAX_ATTEMPTS = 5

    fun transcribe(context: Context, audioFile: File): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString("server_url", DEFAULT_SERVER) ?: DEFAULT_SERVER).trimEnd('/')
        val ownerName = (prefs.getString("owner_name", "Sudhanshu Sahu") ?: "Sudhanshu Sahu").ifBlank { "Sudhanshu Sahu" }
        val otherName = extractCallerName(audioFile.nameWithoutExtension, ownerName)
        val endpoint = "$baseUrl/api/transcribe"

        var lastError = "Unable to reach transcription server."
        for (attempt in 1..MAX_ATTEMPTS) {
            try {
                val boundary = "----CallScribe\${System.currentTimeMillis()}"
                val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    doInput = true
                    useCaches = false
                    connectTimeout = 30_000
                    readTimeout = 0 // No artificial time limit for long call recordings
                    setChunkedStreamingMode(64 * 1024)
                    setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                }

                DataOutputStream(conn.outputStream).use { out ->
                    writeTextField(out, boundary, "ownerName", ownerName)
                    writeTextField(out, boundary, "otherName", otherName)

                    out.writeBytes("--$boundary\\r\\n")
                    out.writeBytes("Content-Disposition: form-data; name=\\"audio\\"; filename=\\"\${audioFile.name}\\"\\r\\n")
                    out.writeBytes("Content-Type: \${guessMime(audioFile.extension)}\\r\\n\\r\\n")

                    BufferedInputStream(FileInputStream(audioFile)).use { input ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            out.write(buffer, 0, read)
                        }
                    }
                    out.writeBytes("\\r\\n--$boundary--\\r\\n")
                    out.flush()
                }

                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val body = if (stream != null) {
                    BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
                } else ""
                conn.disconnect()

                if (code in 200..299) {
                    val json = JSONObject(body)
                    val text = json.optString("transcript", "").trim()
                    if (text.isNotEmpty()) return text
                    return "No speech detected in \${audioFile.name}."
                } else {
                    val errMsg = try {
                        JSONObject(body).optString("error", "HTTP $code")
                    } catch (_: Exception) {
                        "HTTP $code"
                    }
                    lastError = errMsg
                    if (code !in listOf(408, 429, 500, 502, 503, 504)) break
                }
            } catch (e: Exception) {
                lastError = e.message ?: "Network error"
            }

            if (attempt < MAX_ATTEMPTS) {
                Thread.sleep(2500L * attempt)
            }
        }
        return "Transcription pending (\${audioFile.name})\\nError: $lastError\\nCheck internet and tap Sync on widget."
    }

    private fun writeTextField(out: DataOutputStream, boundary: String, name: String, value: String) {
        out.writeBytes("--$boundary\\r\\n")
        out.writeBytes("Content-Disposition: form-data; name=\\"$name\\"\\r\\n\\r\\n")
        out.write(value.toByteArray(Charsets.UTF_8))
        out.writeBytes("\\r\\n")
    }

    private fun guessMime(ext: String): String = when (ext.lowercase()) {
        "m4a", "mp4" -> "audio/mp4"
        "wav", "wave" -> "audio/wav"
        "ogg", "opus" -> "audio/ogg"
        "amr" -> "audio/amr"
        "awb" -> "audio/amr-wb"
        "3gp", "3gpp" -> "audio/3gpp"
        "aac" -> "audio/aac"
        "flac" -> "audio/flac"
        else -> "audio/mpeg"
    }

    private fun extractCallerName(base: String, owner: String): String {
        val cleaned = base
            .replace(Regex("\\\\b(call[\\\\s_-]*recording|call[\\\\s_-]*rec|recording|record|recorded|voice|audio|aud|phone|incoming|outgoing|unknown|private|number|contact|sim[\\\\s_-]*\\\\d?|in|out|from|to|with|am|pm|wa\\\\d+)\\\\b", RegexOption.IGNORE_CASE), " | ")
            .replace(Regex("(?<!\\\\d)(?:19|20)\\\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\\\d|3[01])[-_ ]?(?:[01]\\\\d|2[0-3])[0-5]\\\\d[0-5]\\\\d(?!\\\\d)"), " | ")
            .replace(Regex("(?<!\\\\d)(?:19|20)\\\\d{2}[-_.](?:0[1-9]|1[0-2])[-_.](?:0[1-9]|[12]\\\\d|3[01])(?!\\\\d)"), " | ")
            .replace(Regex("(?<!\\\\d)(?:0[1-9]|[12]\\\\d|3[01])[-_.](?:0[1-9]|1[0-2])[-_.](?:19|20)\\\\d{2}(?!\\\\d)"), " | ")
            .replace(Regex("(?<!\\\\d)(?:19|20)\\\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\\\d|3[01])(?!\\\\d)"), " | ")
            .replace(Regex("(?<![\\\\d+-])(?:[01]\\\\d|2[0-3])[-_:][0-5]\\\\d[-_:][0-5]\\\\d(?![\\\\d-])"), " | ")
            .replace(Regex("(?<![\\\\d+-])(?:[01]\\\\d|2[0-3])[:_-][0-5]\\\\d(?![\\\\d-])"), " | ")
            .replace(Regex("(?<![\\\\d+-])(?:[01]\\\\d|2[0-3])[0-5]\\\\d[0-5]\\\\d(?![\\\\d+-])"), " | ")
            .replace(Regex("(?<![\\\\d+-])\\\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\\\d|3[01])(?![\\\\d+-])"), " | ")
            .replace(Regex("\\\\s+"), " ")
            .trim()
        if (cleaned.isBlank()) return "Caller"

        val nameWords = cleaned
            .replace(Regex("[^\\\\p{L}\\\\p{M}\\\\p{N}\\\\s]+"), " ")
            .split(Regex("\\\\s+"))
            .filter { w -> w.any { ch -> ch.isLetter() } && !Regex("^(rec|aud|wa|id|call)\\\\d*$", RegexOption.IGNORE_CASE).matches(w) }
        if (nameWords.isNotEmpty()) {
            val candidate = nameWords.take(4).joinToString(" ").trim()
            val cLower = candidate.lowercase()
            if (cLower != owner.trim().lowercase() && cLower != "sudhanshu" && cLower != "sudhanshu sahu" && cLower != "सुधांशु" && cLower != "सुधांशु साहू") {
                return candidate
            }
        }

        val segments = cleaned.split("|").map { it.trim() }.filter { it.isNotEmpty() }
        for (seg in segments) {
            val phoneMatches = Regex("\\\\+?\\\\d[\\\\d\\\\s()-]{6,18}\\\\d").findAll(seg)
            for (m in phoneMatches) {
                val raw = m.value.trim()
                val hasPlus = raw.startsWith("+")
                val digits = raw.filter { it.isDigit() }
                if (digits.length in 7..15) {
                    return when {
                        hasPlus -> "+$digits"
                        digits.length == 11 && digits.startsWith("0") -> digits.drop(1)
                        digits.length == 12 && digits.startsWith("91") -> "+$digits"
                        else -> digits
                    }
                }
                if (digits.length > 15) {
                    val firstPart = raw.split(Regex("[(_\\\\s]")).firstOrNull()?.filter { it.isDigit() } ?: ""
                    return if (firstPart.length in 7..15) firstPart else digits.takeLast(10)
                }
            }
        }

        val fallbackDigits = cleaned.filter { it.isDigit() }
        if (fallbackDigits.length >= 7) {
            return if (fallbackDigits.length > 12) fallbackDigits.takeLast(10) else fallbackDigits
        }
        return "Caller"
    }
}
`
  );

  zip.file(
    'app/src/main/res/drawable/widget_bg.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#0D0D0F" />
    <stroke android:width="1dp" android:color="#26262B" />
    <corners android:radius="18dp" />
</shape>
`
  );

  zip.file(
    'app/src/main/res/drawable/widget_btn_teal.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#0F766E" />
    <corners android:radius="10dp" />
</shape>
`
  );

  zip.file(
    'app/src/main/res/drawable/widget_btn_dark.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#1A1A20" />
    <stroke android:width="1dp" android:color="#2E2E36" />
    <corners android:radius="10dp" />
</shape>
`
  );

  zip.file(
    'app/src/main/res/layout/widget_icon.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_icon_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg"
    android:padding="8dp">

    <ImageView
        android:layout_width="36dp"
        android:layout_height="36dp"
        android:layout_gravity="center"
        android:contentDescription="Sync CallScribe"
        android:src="@drawable/ic_launcher" />
</FrameLayout>
`
  );

  zip.file(
    'app/src/main/res/layout/widget_action.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg"
    android:gravity="center_vertical"
    android:orientation="horizontal"
    android:padding="12dp">

    <ImageView
        android:id="@+id/widget_open_icon"
        android:layout_width="32dp"
        android:layout_height="32dp"
        android:contentDescription="Open CallScribe"
        android:src="@drawable/ic_launcher" />

    <LinearLayout
        android:layout_width="0dp"
        android:layout_height="wrap_content"
        android:layout_marginStart="10dp"
        android:layout_weight="1"
        android:orientation="vertical">

        <TextView
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="CallScribe"
            android:textColor="#FFFFFF"
            android:textSize="13sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/widget_status_text"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="Tap Sync to resume"
            android:textColor="#2DD4BF"
            android:textSize="11sp" />
    </LinearLayout>

    <TextView
        android:id="@+id/widget_btn_resume"
        android:layout_width="wrap_content"
        android:layout_height="34dp"
        android:layout_marginEnd="6dp"
        android:background="@drawable/widget_btn_dark"
        android:gravity="center"
        android:paddingLeft="12dp"
        android:paddingRight="12dp"
        android:text="Resume"
        android:textColor="#F4F4F5"
        android:textSize="12sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/widget_btn_sync"
        android:layout_width="wrap_content"
        android:layout_height="34dp"
        android:background="@drawable/widget_btn_teal"
        android:gravity="center"
        android:paddingLeft="12dp"
        android:paddingRight="12dp"
        android:text="Sync"
        android:textColor="#FFFFFF"
        android:textSize="12sp"
        android:textStyle="bold" />
</LinearLayout>
`
  );

  zip.file(
    'app/src/main/res/xml/widget_icon_info.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:initialLayout="@layout/widget_icon"
    android:minWidth="48dp"
    android:minHeight="48dp"
    android:resizeMode="none"
    android:updatePeriodMillis="0"
    android:widgetCategory="home_screen" />
`
  );

  zip.file(
    'app/src/main/res/xml/widget_action_info.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:initialLayout="@layout/widget_action"
    android:minWidth="250dp"
    android:minHeight="56dp"
    android:resizeMode="horizontal"
    android:updatePeriodMillis="0"
    android:widgetCategory="home_screen" />
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/CallScribeWidgets.kt',
    `package com.callscribe.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.widget.RemoteViews

object CallScribeWidgetUpdater {
    fun buildSyncPendingIntent(context: Context, requestCode: Int): PendingIntent {
        val intent = Intent(context, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_SYNC_NOW
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(context, requestCode, intent, flags)
        } else {
            PendingIntent.getService(context, requestCode, intent, flags)
        }
    }

    fun buildOpenPendingIntent(context: Context, requestCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, requestCode, intent, flags)
    }

    fun refreshAll(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val watching = prefs.getBoolean("is_watching", false)
        val cooling = prefs.getBoolean("cooling_down", false)

        val iconIds = mgr.getAppWidgetIds(ComponentName(context, CallScribeIconWidget::class.java))
        for (id in iconIds) {
            val rv = RemoteViews(context.packageName, R.layout.widget_icon)
            rv.setOnClickPendingIntent(R.id.widget_icon_root, buildSyncPendingIntent(context, 100 + id))
            mgr.updateAppWidget(id, rv)
        }

        val actionIds = mgr.getAppWidgetIds(ComponentName(context, CallScribeActionWidget::class.java))
        for (id in actionIds) {
            val rv = RemoteViews(context.packageName, R.layout.widget_action)
            val statusLabel = when {
                cooling -> "Cooling down — auto-resumes"
                watching -> "Watching live"
                else -> "Paused — tap Resume"
            }
            rv.setTextViewText(R.id.widget_status_text, statusLabel)
            rv.setTextColor(R.id.widget_status_text, Color.parseColor(if (watching && !cooling) "#2DD4BF" else "#FCD34D"))
            rv.setOnClickPendingIntent(R.id.widget_open_icon, buildOpenPendingIntent(context, 200 + id))
            rv.setOnClickPendingIntent(R.id.widget_btn_resume, buildSyncPendingIntent(context, 300 + id))
            rv.setOnClickPendingIntent(R.id.widget_btn_sync, buildSyncPendingIntent(context, 400 + id))
            mgr.updateAppWidget(id, rv)
        }
    }
}

class CallScribeIconWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        CallScribeWidgetUpdater.refreshAll(context)
    }
}

class CallScribeActionWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        CallScribeWidgetUpdater.refreshAll(context)
    }
}
`
  );

  zip.file(
    'app/src/main/java/com/callscribe/app/DeviceThermalGuard.kt',
    `package com.callscribe.app

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

/**
 * Monitors real Android hardware thermal status, battery temperature, and RAM pressure.
 * Automatically pauses transcription when the phone overheats (>= 42C or SEVERE thermal state)
 * or when heavy apps reduce free RAM below 15%, then auto-resumes once cool (<= 38.5C) and free.
 */
class DeviceThermalGuard(
    private val context: Context,
    private val onStateChanged: (overloaded: Boolean) -> Unit
) {
    private val handler = Handler(Looper.getMainLooper())
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    private val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    private var thermalLevel = 0
    private var lastOverloaded = false
    private var thermalListener: Any? = null

    private val checker = object : Runnable {
        override fun run() {
            val overloaded = isDeviceHotOrBusy()
            if (overloaded != lastOverloaded) {
                lastOverloaded = overloaded
                onStateChanged(overloaded)
            }
            handler.postDelayed(this, 8_000L)
        }
    }

    fun start() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                thermalLevel = status
                val overloaded = isDeviceHotOrBusy()
                if (overloaded != lastOverloaded) {
                    lastOverloaded = overloaded
                    onStateChanged(overloaded)
                }
            }
            thermalListener = listener
            powerManager.addThermalStatusListener(listener)
        }
        handler.post(checker)
    }

    fun stop() {
        handler.removeCallbacks(checker)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            (thermalListener as? PowerManager.OnThermalStatusChangedListener)?.let {
                powerManager.removeThermalStatusListener(it)
            }
        }
    }

    fun isDeviceHotOrBusy(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalLevel >= PowerManager.THERMAL_STATUS_SEVERE) {
            return true
        }
        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val tempTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
        val tempC = tempTenths / 10f
        if (lastOverloaded && tempC > 38.5f) return true
        if (!lastOverloaded && tempC >= 42.0f) return true

        val memInfo = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memInfo)
        val availRatio = if (memInfo.totalMem > 0) memInfo.availMem.toDouble() / memInfo.totalMem else 1.0
        if (memInfo.lowMemory) return true
        if (lastOverloaded && availRatio < 0.22) return true
        if (!lastOverloaded && availRatio < 0.15) return true

        return false
    }
}
`
  );

  zip.file(
    'README_HINDI.md',
    `# CallScribe Android APK बनाने का तरीका

यह फ़ाइल एक पूरा Android Kotlin प्रोजेक्ट (.zip) है, जिसमें **दो असली Home-Screen Widgets** भी शामिल हैं:
- **CallScribe Icon Widget (1×1)**: होम स्क्रीन पर सामान्य आइकन — 1 टैप में पॉज़ हुआ वॉचर चालू कर नए कॉल स्कैन और सिंक करता है।
- **CallScribe Sync Bar (4×1)**: लाइव स्टेटस (\`Watching live\` / \`Paused\`) + सीधे **Resume**, **Sync**, और **Open** बटन।

## तरीका 1 (सबसे आसान — GitHub से APK डाउनलोड)
1. इस ZIP को Extract करें और एक नए GitHub repository में अपलोड करें।
2. **Actions** टैब में \`Build CallScribe APK\` अपने-आप चलेगा।
3. 2 मिनट बाद **CallScribe-APK** डाउनलोड करके सीधे फ़ोन में इंस्टॉल करें।

## तरीका 2 (Android Studio)
1. ZIP को Extract कर Android Studio में खोलें।
2. **Build > Build Bundle(s) / APK(s) > Build APK(s)** चुनें।
3. \`app-debug.apk\` को फ़ोन में इंस्टॉल करें और *All Files Access* चालू करें।

## होम स्क्रीन पर विजेट कैसे जोड़ें
फ़ोन की होम स्क्रीन पर खाली जगह को दबाकर रखें → **Widgets** → **CallScribe** चुनें → **CallScribe Icon** या **CallScribe Sync** ड्रैग करके लगा दें।
`
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, 'CallScribe-Android-APK-Project.zip');
}
