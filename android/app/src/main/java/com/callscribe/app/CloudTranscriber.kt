package com.callscribe.app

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
 * Uses bounded 120s timeout and fast retries so calls never hang indefinitely.
 */
object CloudTranscriber {

    private const val DEFAULT_SERVER = "https://ais-pre-via46bflsx3gpg647ix72q-56306495978.asia-east1.run.app"
    private const val MAX_ATTEMPTS = 3

    fun transcribe(context: Context, audioFile: File): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString("server_url", DEFAULT_SERVER) ?: DEFAULT_SERVER).trimEnd('/')
        val ownerName = (prefs.getString("owner_name", "Sudhanshu Sahu") ?: "Sudhanshu Sahu").ifBlank { "Sudhanshu Sahu" }
        val otherName = extractCallerName(audioFile.nameWithoutExtension, ownerName)
        val endpoint = "$baseUrl/api/transcribe"

        var lastError = "Unable to reach transcription server."
        for (attempt in 1..MAX_ATTEMPTS) {
            try {
                val boundary = "----CallScribe${System.currentTimeMillis()}"
                val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    doInput = true
                    useCaches = false
                    connectTimeout = 25_000
                    readTimeout = 120_000
                    setChunkedStreamingMode(64 * 1024)
                    setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                }

                DataOutputStream(conn.outputStream).use { out ->
                    writeTextField(out, boundary, "ownerName", ownerName)
                    writeTextField(out, boundary, "otherName", otherName)

                    out.writeBytes("--$boundary\r\n")
                    out.writeBytes("Content-Disposition: form-data; name=\"audio\"; filename=\"${audioFile.name}\"\r\n")
                    out.writeBytes("Content-Type: ${guessMime(audioFile.extension)}\r\n\r\n")

                    BufferedInputStream(FileInputStream(audioFile)).use { input ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            out.write(buffer, 0, read)
                        }
                    }
                    out.writeBytes("\r\n--$boundary--\r\n")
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
                    return "No speech detected in ${audioFile.name}."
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
                Thread.sleep(2000L * attempt)
            }
        }
        return "Transcription pending (${audioFile.name})\nError: $lastError\nCheck internet and tap Sync on widget."
    }

    private fun writeTextField(out: DataOutputStream, boundary: String, name: String, value: String) {
        out.writeBytes("--$boundary\r\n")
        out.writeBytes("Content-Disposition: form-data; name=\"$name\"\r\n\r\n")
        out.write(value.toByteArray(Charsets.UTF_8))
        out.writeBytes("\r\n")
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
            .replace(Regex("\\b(call[\\s_-]*recording|call[\\s_-]*rec|recording|record|recorded|voice|audio|aud|phone|incoming|outgoing|unknown|private|number|contact|sim[\\s_-]*\\d?|in|out|from|to|with|am|pm|wa\\d+)\\b", RegexOption.IGNORE_CASE), " | ")
            .replace(Regex("(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[-_ ]?(?:[01]\\d|2[0-3])[0-5]\\d[0-5]\\d(?!\\d)"), " | ")
            .replace(Regex("(?<!\\d)(?:19|20)\\d{2}[-_.](?:0[1-9]|1[0-2])[-_.](?:0[1-9]|[12]\\d|3[01])(?!\\d)"), " | ")
            .replace(Regex("(?<!\\d)(?:0[1-9]|[12]\\d|3[01])[-_.](?:0[1-9]|1[0-2])[-_.](?:19|20)\\d{2}(?!\\d)"), " | ")
            .replace(Regex("(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?!\\d)"), " | ")
            .replace(Regex("(?<![\\d+-])(?:[01]\\d|2[0-3])[-_:][0-5]\\d[-_:][0-5]\\d(?![\\d-])"), " | ")
            .replace(Regex("(?<![\\d+-])(?:[01]\\d|2[0-3])[:_-][0-5]\\d(?![\\d-])"), " | ")
            .replace(Regex("(?<![\\d+-])(?:[01]\\d|2[0-3])[0-5]\\d[0-5]\\d(?![\\d+-])"), " | ")
            .replace(Regex("(?<![\\d+-])\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?![\\d+-])"), " | ")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.isBlank()) return "Caller"

        val nameWords = cleaned
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}\\s]+"), " ")
            .split(Regex("\\s+"))
            .filter { w -> w.any { ch -> ch.isLetter() } && !Regex("^(rec|aud|wa|id|call)\\d*$", RegexOption.IGNORE_CASE).matches(w) }
        if (nameWords.isNotEmpty()) {
            val candidate = nameWords.take(4).joinToString(" ").trim()
            val cLower = candidate.lowercase()
            if (cLower != owner.trim().lowercase() && cLower != "sudhanshu" && cLower != "sudhanshu sahu" && cLower != "सुधांशु" && cLower != "सुधांशु साहू") {
                return candidate
            }
        }

        val segments = cleaned.split("|").map { it.trim() }.filter { it.isNotEmpty() }
        for (seg in segments) {
            val phoneMatches = Regex("\\+?\\d[\\d\\s()-]{6,18}\\d").findAll(seg)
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
                    val firstPart = raw.split(Regex("[(_\\s]")).firstOrNull()?.filter { it.isDigit() } ?: ""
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
