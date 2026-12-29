package com.callscribe.app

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
                val text = transcript.substring(layout.getLineStart(line), layout.getLineEnd(line)).trimEnd('\n')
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
