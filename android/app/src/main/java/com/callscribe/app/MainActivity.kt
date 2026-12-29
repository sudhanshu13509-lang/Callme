package com.callscribe.app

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

        val defaultSource = File(Environment.getExternalStorageDirectory(), "Recordings/Call").absolutePath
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

        val defaultServer = "https://ais-pre-via46bflsx3gpg647ix72q-56306495978.asia-east1.run.app"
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
