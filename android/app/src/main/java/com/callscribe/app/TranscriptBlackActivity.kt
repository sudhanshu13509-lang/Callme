package com.callscribe.app

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

class TranscriptBlackActivity : Activity() {

    private var entryId: String = ""
    private var currentEntry: CallEntry? = null
    private var player: MediaPlayer? = null
    private var playbackSpeed = 1.0f
    private val uiHandler = Handler(Looper.getMainLooper())
    private var isSeeking = false

    private lateinit var titleView: TextView
    private lateinit var metaView: TextView
    private lateinit var statusView: TextView
    private lateinit var transcriptBox: LinearLayout
    private lateinit var playBtn: TextView
    private lateinit var speedBtn: TextView
    private lateinit var timeView: TextView
    private lateinit var seekBar: SeekBar
    private lateinit var transcribeBtn: TextView
    private lateinit var sharePdfBtn: TextView

    private val progressTicker = object : Runnable {
        override fun run() {
            val p = player
            if (p != null && p.isPlaying && !isSeeking) {
                seekBar.progress = p.currentPosition
                timeView.text = "${CallStore.formatDuration(p.currentPosition)} / ${CallStore.formatDuration(p.duration)}"
                uiHandler.postDelayed(this, 300)
            }
        }
    }

    private val updateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            loadAndRender()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        entryId = intent.getStringExtra("entry_id") ?: ""

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }

        // Top Bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(10))
            setBackgroundColor(Color.BLACK)
        }
        val backBtn = makeChip("← Back", "#141418", "#D4D4D8") { finish() }
        val spacer = View(this)
        val copyBtn = makeChip("Copy", "#141418", "#D4D4D8") { copyTranscript() }
        sharePdfBtn = makeChip("Share PDF", "#0F766E", "#FFFFFF") { sharePdfOrAudio(true) }
        topBar.addView(backBtn)
        topBar.addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))
        topBar.addView(copyBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            marginEnd = dp(8)
        })
        topBar.addView(sharePdfBtn)
        root.addView(topBar)

        // Header Info
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(2), dp(18), dp(12))
        }
        titleView = TextView(this).apply {
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        metaView = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#8A8A93"))
            setPadding(0, dp(3), 0, 0)
        }
        statusView = TextView(this).apply {
            textSize = 12f
            setPadding(0, dp(6), 0, 0)
        }
        header.addView(titleView)
        header.addView(metaView)
        header.addView(statusView)
        root.addView(header)

        // Audio Player Card
        val playerCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        val playerTop = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        playBtn = makeChip("▶ Play", "#0F766E", "#FFFFFF") { togglePlayPause() }
        timeView = TextView(this).apply {
            text = "0:00 / 0:00"
            textSize = 12f
            setTextColor(Color.parseColor("#A1A1AA"))
            setPadding(dp(12), 0, 0, 0)
        }
        speedBtn = makeChip("1x", "#1A1A20", "#2DD4BF") { cycleSpeed() }
        playerTop.addView(playBtn)
        playerTop.addView(timeView, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        playerTop.addView(speedBtn)

        seekBar = SeekBar(this).apply {
            setPadding(0, dp(10), 0, 0)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser && player != null) {
                        timeView.text = "${CallStore.formatDuration(progress)} / ${CallStore.formatDuration(player?.duration ?: 0)}"
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) { isSeeking = true }
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    isSeeking = false
                    player?.seekTo(sb?.progress ?: 0)
                }
            })
        }
        playerCard.addView(playerTop)
        playerCard.addView(seekBar)
        root.addView(playerCard, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            setMargins(dp(16), 0, dp(16), dp(12))
        })

        // Action row (Transcribe / Share Audio)
        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(16), 0, dp(16), dp(12))
        }
        transcribeBtn = makeChip("Transcribe / Retry", "#141418", "#2DD4BF") { startTranscribe() }
        val shareAudioBtn = makeChip("Share Audio", "#141418", "#D4D4D8") { sharePdfOrAudio(false) }
        actionRow.addView(transcribeBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        actionRow.addView(shareAudioBtn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(actionRow)

        // Scrollable Speaker-Above-Text Transcript
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.BLACK) }
        transcriptBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(4), dp(16), dp(36))
        }
        scroll.addView(transcriptBox)
        root.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        setContentView(root)
        loadAndRender()
        preparePlayer()
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(CallStore.ACTION_CALLS_UPDATED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.registerReceiver(this, updateReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(updateReceiver, filter)
        }
    }

    override fun onStop() {
        super.onStop()
        try { unregisterReceiver(updateReceiver) } catch (_: Exception) {}
    }

    override fun onDestroy() {
        uiHandler.removeCallbacks(progressTicker)
        player?.release()
        player = null
        super.onDestroy()
    }

    private fun loadAndRender() {
        val entry = if (entryId.isNotEmpty()) CallStore.getById(this, entryId) else null
        currentEntry = entry
        if (entry == null) {
            titleView.text = intent.getStringExtra("title") ?: "Transcript"
            renderTranscriptTurns(intent.getStringExtra("transcript") ?: "Recording not found.", "Sudhanshu Sahu")
            return
        }

        titleView.text = entry.callerName
        metaView.text = "${CallStore.formatDate(entry.lastModified)} · ${CallStore.formatSize(entry.sizeBytes)} · ${entry.originalName}"

        when (entry.status) {
            "done" -> {
                statusView.text = "✓ Transcribed · Ready"
                statusView.setTextColor(Color.parseColor("#2DD4BF"))
                transcribeBtn.text = "Re-transcribe"
                sharePdfBtn.visibility = View.VISIBLE
            }
            "processing" -> {
                statusView.text = entry.progressText.ifBlank { "Transcribing…" }
                statusView.setTextColor(Color.parseColor("#FCD34D"))
                transcribeBtn.text = "Working…"
                sharePdfBtn.visibility = View.GONE
            }
            "failed" -> {
                statusView.text = "Failed: ${entry.errorMessage.ifBlank { "Tap Retry" }}"
                statusView.setTextColor(Color.parseColor("#FCA5A5"))
                transcribeBtn.text = "Retry Now"
                sharePdfBtn.visibility = View.GONE
            }
            else -> {
                statusView.text = "Not transcribed yet — tap Transcribe Now"
                statusView.setTextColor(Color.parseColor("#A1A1AA"))
                transcribeBtn.text = "Transcribe Now"
                sharePdfBtn.visibility = View.GONE
            }
        }

        if (entry.transcript.isNotBlank()) {
            renderTranscriptTurns(entry.transcript, entry.ownerName)
        } else {
            transcriptBox.removeAllViews()
            val empty = TextView(this).apply {
                text = when (entry.status) {
                    "processing" -> "Listening to this call and building the speaker-labeled transcript…"
                    "failed" -> "Transcription did not finish.\n\nReason: ${entry.errorMessage}\n\nYou can still play the audio above or tap Retry Now."
                    else -> "Tap \"Transcribe Now\" above to convert this call recording into a speaker-labeled black PDF transcript."
                }
                textSize = 14f
                setTextColor(Color.parseColor("#8A8A93"))
                setPadding(dp(8), dp(24), dp(8), dp(8))
                setLineSpacing(dp(4).toFloat(), 1.25f)
            }
            transcriptBox.addView(empty)
        }
    }

    private fun renderTranscriptTurns(transcript: String, ownerName: String) {
        transcriptBox.removeAllViews()
        val turns = BlackPdfWriter.parseTurns(transcript, ownerName)
        for (turn in turns) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(6), 0, dp(10))
            }
            val rail = View(this).apply {
                val color = if (turn.speaker.isEmpty()) "#3F3F46" else if (turn.isOwner) "#2DD4BF" else "#F59E0B"
                setBackgroundColor(Color.parseColor(color))
            }
            row.addView(rail, LinearLayout.LayoutParams(dp(3), LinearLayout.LayoutParams.MATCH_PARENT).apply {
                marginEnd = dp(12)
            })
            val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            if (turn.speaker.isNotEmpty()) {
                val spk = TextView(this).apply {
                    text = turn.speaker
                    textSize = 12f
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(Color.parseColor(if (turn.isOwner) "#2DD4BF" else "#FDE68A"))
                }
                col.addView(spk)
            }
            val body = TextView(this).apply {
                text = turn.text
                textSize = 15f
                setTextColor(Color.parseColor("#F4F4F5"))
                setPadding(0, dp(3), 0, 0)
                setLineSpacing(dp(3).toFloat(), 1.25f)
                setTextIsSelectable(true)
            }
            col.addView(body)
            row.addView(col, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            transcriptBox.addView(row)
        }
    }

    private fun preparePlayer() {
        val path = currentEntry?.pairedAudioPath?.takeIf { it.isNotEmpty() && File(it).exists() }
            ?: currentEntry?.sourcePath
            ?: return
        val file = File(path)
        if (!file.exists() || file.length() == 0L) return
        try {
            player?.release()
            player = MediaPlayer().apply {
                setDataSource(file.absolutePath)
                prepare()
                setOnCompletionListener {
                    playBtn.text = "▶ Play"
                    seekBar.progress = 0
                    timeView.text = "0:00 / ${CallStore.formatDuration(duration)}"
                    uiHandler.removeCallbacks(progressTicker)
                }
            }
            seekBar.max = player?.duration ?: 0
            timeView.text = "0:00 / ${CallStore.formatDuration(player?.duration ?: 0)}"
        } catch (_: Exception) {
            timeView.text = "Audio unavailable"
        }
    }

    private fun togglePlayPause() {
        val p = player ?: run {
            preparePlayer()
            player
        } ?: return
        if (p.isPlaying) {
            p.pause()
            playBtn.text = "▶ Play"
            uiHandler.removeCallbacks(progressTicker)
        } else {
            p.start()
            playBtn.text = "⏸ Pause"
            uiHandler.post(progressTicker)
        }
    }

    private fun cycleSpeed() {
        playbackSpeed = when {
            playbackSpeed < 1.25f -> 1.5f
            playbackSpeed < 1.75f -> 2.0f
            else -> 1.0f
        }
        speedBtn.text = if (playbackSpeed == 1.0f) "1x" else if (playbackSpeed == 1.5f) "1.5x" else "2x"
        player?.let { p ->
            try {
                p.playbackParams = p.playbackParams.setSpeed(playbackSpeed)
            } catch (_: Exception) {}
        }
    }

    private fun startTranscribe() {
        val entry = currentEntry ?: return
        val svc = Intent(this, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_TRANSCRIBE_ONE
            putExtra("entry_id", entry.id)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(svc)
        else startService(svc)
        Toast.makeText(this, "Transcribing…", Toast.LENGTH_SHORT).show()
    }

    private fun copyTranscript() {
        val entry = currentEntry ?: return
        if (entry.transcript.isBlank()) {
            Toast.makeText(this, "Nothing to copy yet", Toast.LENGTH_SHORT).show()
            return
        }
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText(entry.callerName, CallStore.formatShareText(entry)))
        Toast.makeText(this, "Transcript copied", Toast.LENGTH_SHORT).show()
    }

    private fun sharePdfOrAudio(wantPdf: Boolean) {
        val entry = currentEntry ?: return
        val targetPath = if (wantPdf) {
            entry.pdfPath.takeIf { it.isNotEmpty() && File(it).exists() } ?: run {
                if (entry.transcript.isBlank()) {
                    Toast.makeText(this, "Transcribe first to create PDF", Toast.LENGTH_SHORT).show()
                    return
                }
                val out = File(CallStore.getOutputPath(this), "${entry.pairName}.pdf")
                try {
                    BlackPdfWriter.write(out, entry.callerName, entry.originalName, entry.transcript, entry.ownerName)
                    CallStore.upsert(this, entry.copy(pdfPath = out.absolutePath))
                    out.absolutePath
                } catch (_: Exception) {
                    Toast.makeText(this, "Could not create PDF", Toast.LENGTH_SHORT).show()
                    return
                }
            }
        } else {
            entry.pairedAudioPath.takeIf { it.isNotEmpty() && File(it).exists() } ?: entry.sourcePath
        }

        val file = File(targetPath)
        if (!file.exists()) {
            Toast.makeText(this, "File not found", Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            val mime = if (wantPdf) "application/pdf" else "audio/*"
            val share = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, entry.callerName)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(share, if (wantPdf) "Share PDF / Save to Drive" else "Share Audio"))
        } catch (e: Exception) {
            Toast.makeText(this, "Share failed: ${e.message}", Toast.LENGTH_SHORT).show()
        }
    }

    private fun makeChip(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 13f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(fgHex))
            setBackgroundColor(Color.parseColor(bgHex))
            setPadding(dp(14), dp(9), dp(14), dp(9))
            setOnClickListener { onClick() }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
