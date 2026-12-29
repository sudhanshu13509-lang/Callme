package com.callscribe.app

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
            text = "$title\n\n$transcript"
        }
        scroll.addView(view)
        setContentView(scroll)
    }
}
