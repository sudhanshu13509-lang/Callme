package com.callscribe.app

import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import java.io.File
import java.io.FileOutputStream

/**
 * Writes a pure black-background (#000000) A4 PDF with the finalized speaker-above-text layout:
 * Owner speaker in teal (#2DD4BF) and caller speaker in amber (#FDE68A), each with a colored left rail.
 */
object BlackPdfWriter {

    data class Turn(val speaker: String, val text: String, val isOwner: Boolean)

    fun parseTurns(transcript: String, ownerName: String): List<Turn> {
        val ownerLower = ownerName.trim().lowercase()
        val lines = transcript.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val turns = mutableListOf<Turn>()
        val headerRegex = Regex("^([^:：]{1,42})[:：]\\s*(.*)$")

        for (line in lines) {
            val m = headerRegex.matchEntire(line)
            if (m != null) {
                val spk = m.groupValues[1].trim()
                val rest = m.groupValues[2].trim()
                val sLower = spk.lowercase()
                val isOwner = sLower == ownerLower ||
                    sLower.contains("sudhanshu") ||
                    sLower.contains("सुधांशु") ||
                    sLower == "me" ||
                    sLower == "you"
                turns.add(Turn(spk, rest, isOwner))
            } else if (turns.isNotEmpty()) {
                val prev = turns.removeAt(turns.lastIndex)
                val joined = if (prev.text.isEmpty()) line else "${prev.text}\n$line"
                turns.add(prev.copy(text = joined))
            } else {
                turns.add(Turn("", line, false))
            }
        }
        return turns
    }

    fun write(
        pdfFile: File,
        title: String,
        audioName: String,
        transcript: String,
        ownerName: String = "Sudhanshu Sahu"
    ) {
        val doc = PdfDocument()
        val pageW = 595
        val pageH = 842
        val margin = 40f
        val railW = 3f
        val contentX = margin + 12f
        val contentW = (pageW - margin - contentX).toInt()

        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 15f
            isFakeBoldText = true
        }
        val metaPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#9CA3AF")
            textSize = 9.5f
        }
        val ownerPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#2DD4BF")
            textSize = 10.5f
            isFakeBoldText = true
        }
        val otherPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FDE68A")
            textSize = 10.5f
            isFakeBoldText = true
        }
        val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#F4F4F5")
            textSize = 11.5f
        }
        val railPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        val dividerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#222226")
            strokeWidth = 1f
        }

        val turns = parseTurns(transcript, ownerName)
        var pageNum = 1
        var page = doc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create())
        var c = page.canvas
        c.drawColor(Color.BLACK)

        var y = margin
        c.drawText(title, margin, y + 14f, titlePaint)
        y += 24f
        c.drawText(audioName, margin, y + 8f, metaPaint)
        y += 18f
        c.drawLine(margin, y, pageW - margin, y, dividerPaint)
        y += 18f

        fun newPage() {
            doc.finishPage(page)
            pageNum++
            page = doc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create())
            c = page.canvas
            c.drawColor(Color.BLACK)
            y = margin
        }

        for (turn in turns) {
            val layout = StaticLayout.Builder
                .obtain(turn.text.ifEmpty { " " }, 0, turn.text.ifEmpty { " " }.length, bodyPaint, contentW)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setLineSpacing(3f, 1.18f)
                .build()

            val speakerH = if (turn.speaker.isNotEmpty()) 16f else 0f
            val blockH = speakerH + layout.height + 10f
            if (y + blockH > pageH - margin && y > margin + 40f) {
                newPage()
            }

            val topY = y
            val railColor = if (turn.speaker.isEmpty()) Color.parseColor("#3F3F46")
                else if (turn.isOwner) Color.parseColor("#2DD4BF")
                else Color.parseColor("#F59E0B")
            railPaint.color = railColor

            if (turn.speaker.isNotEmpty()) {
                c.drawText(turn.speaker, contentX, y + 10f, if (turn.isOwner) ownerPaint else otherPaint)
                y += 16f
            }

            c.save()
            c.translate(contentX, y)
            layout.draw(c)
            c.restore()
            y += layout.height.toFloat()

            c.drawRect(margin, topY, margin + railW, y, railPaint)
            y += 14f
        }

        doc.finishPage(page)
        pdfFile.parentFile?.mkdirs()
        FileOutputStream(pdfFile).use { doc.writeTo(it) }
        doc.close()
    }
}
