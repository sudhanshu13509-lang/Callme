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

data class TranscribeOutcome(
    val ok: Boolean,
    val transcript: String = "",
    val error: String = ""
)

/**
 * Real HTTPS multipart transcription client calling CallScribe's /api/transcribe endpoint.
 * Uses bounded 120s timeout and fast retries so calls never hang indefinitely.
 */
object CloudTranscriber {

    const val DEFAULT_SERVER = "https://ais-pre-via46bflsx3gpg647ix72q-56306495978.asia-east1.run.app"
    private const val MAX_ATTEMPTS = 3

    fun getServerUrl(context: Context): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        return (prefs.getString("server_url", DEFAULT_SERVER) ?: DEFAULT_SERVER).trim().trimEnd('/')
            .ifBlank { DEFAULT_SERVER }
    }

    fun testHealth(baseUrl: String): Pair<Boolean, String> {
        return try {
            val clean = baseUrl.trim().trimEnd('/')
            val conn = (URL("$clean/api/health").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10_000
                readTimeout = 10_000
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
            conn.disconnect()
            if (code in 200..299) {
                val json = JSONObject(body)
                val ok = json.optBoolean("ok", false)
                val hasKey = json.optBoolean("hasApiKey", false)
                if (ok && hasKey) true to "Connected · Ready"
                else if (ok) false to "Server online · API key missing"
                else false to "Server error"
            } else {
                false to "HTTP $code"
            }
        } catch (e: Exception) {
            false to (e.message ?: "Offline")
        }
    }

    fun transcribeDetailed(context: Context, audioFile: File, callerOverride: String? = null): TranscribeOutcome {
        if (!audioFile.exists() || audioFile.length() == 0L) {
            return TranscribeOutcome(false, error = "Audio file missing or 0 bytes.")
        }
        val baseUrl = getServerUrl(context)
        val ownerName = CallStore.getOwnerName(context)
        val otherName = callerOverride?.takeIf { it.isNotBlank() && it != "Caller" }
            ?: extractCallerName(audioFile.nameWithoutExtension, ownerName)
        val endpoint = "$baseUrl/api/transcribe"

        var lastError = "Unable to reach server."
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
                    return if (text.isNotEmpty()) {
                        TranscribeOutcome(true, transcript = text)
                    } else {
                        TranscribeOutcome(false, error = "No speech detected in this recording.")
                    }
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
                try {
                    Thread.sleep(2000L * attempt)
                } catch (_: InterruptedException) {
                    return TranscribeOutcome(false, error = "Cancelled")
                }
            }
        }
        return TranscribeOutcome(false, error = lastError)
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

    fun extractCallerName(base: String, owner: String): String {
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
