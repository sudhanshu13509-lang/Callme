package com.callscribe.app

import android.content.Context
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class CallEntry(
    val id: String,
    val sourcePath: String,
    val originalName: String,
    val pairName: String,
    val callerName: String,
    val ownerName: String,
    val sizeBytes: Long,
    val lastModified: Long,
    val status: String, // "pending" | "processing" | "done" | "failed"
    val progressText: String = "",
    val transcript: String = "",
    val errorMessage: String = "",
    val pdfPath: String = "",
    val pairedAudioPath: String = ""
)

object CallStore {
    const val ACTION_CALLS_UPDATED = "com.callscribe.app.CALLS_UPDATED"
    val AUDIO_EXTS = setOf("m4a", "mp3", "wav", "amr", "awb", "aac", "ogg", "opus", "3gp", "flac")
    private val lock = Any()

    val PRESET_FOLDERS = listOf(
        "MIUI/sound_recorder/call_rec" to "Xiaomi / Redmi / POCO (MIUI)",
        "Recordings/Call" to "Samsung / Android 12+",
        "Music/Recordings/Call Recordings" to "OnePlus / Realme / Oppo",
        "Recordings" to "Google Dialer / General",
        "CallRecordings" to "CallRecordings"
    )

    private fun dbFile(context: Context): File = File(context.filesDir, "callscribe_db.json")

    fun detectBestCallFolder(): String {
        val root = Environment.getExternalStorageDirectory()
        var bestPath = ""
        var bestCount = 0
        for ((rel, _) in PRESET_FOLDERS) {
            val dir = File(root, rel)
            if (dir.exists() && dir.isDirectory) {
                val count = countAudioFilesQuick(dir, 0, 2)
                if (count > bestCount) {
                    bestCount = count
                    bestPath = dir.absolutePath
                }
            }
        }
        if (bestPath.isNotEmpty()) return bestPath
        val miui = File(root, "MIUI/sound_recorder/call_rec")
        if (miui.exists()) return miui.absolutePath
        val rec = File(root, "Recordings/Call")
        if (rec.exists()) return rec.absolutePath
        return miui.absolutePath
    }

    private fun countAudioFilesQuick(dir: File, depth: Int, maxDepth: Int): Int {
        if (depth > maxDepth) return 0
        val list = dir.listFiles() ?: return 0
        var c = 0
        for (f in list) {
            if (f.isFile && f.extension.lowercase(Locale.US) in AUDIO_EXTS) {
                c++
            } else if (f.isDirectory && !f.name.startsWith(".")) {
                c += countAudioFilesQuick(f, depth + 1, maxDepth)
            }
            if (c >= 50) return c
        }
        return c
    }

    fun getSourcePath(context: Context): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val saved = prefs.getString("source_path", null)?.trim()
        if (!saved.isNullOrEmpty()) return saved
        val detected = detectBestCallFolder()
        prefs.edit().putString("source_path", detected).apply()
        return detected
    }

    fun getOutputPath(context: Context): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val fallback = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
            "CallScribe_Paired"
        ).absolutePath
        return prefs.getString("output_path", fallback)?.trim().takeIf { !it.isNullOrEmpty() } ?: fallback
    }

    fun getOwnerName(context: Context): String {
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        return prefs.getString("owner_name", "Sudhanshu Sahu")?.trim().takeIf { !it.isNullOrEmpty() }
            ?: "Sudhanshu Sahu"
    }

    fun getAll(context: Context): List<CallEntry> = synchronized(lock) {
        val file = dbFile(context)
        if (!file.exists()) return emptyList()
        return try {
            val arr = JSONArray(file.readText(Charsets.UTF_8))
            val out = ArrayList<CallEntry>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                out.add(
                    CallEntry(
                        id = o.optString("id"),
                        sourcePath = o.optString("sourcePath"),
                        originalName = o.optString("originalName"),
                        pairName = o.optString("pairName"),
                        callerName = o.optString("callerName", "Caller"),
                        ownerName = o.optString("ownerName", "Sudhanshu Sahu"),
                        sizeBytes = o.optLong("sizeBytes", 0L),
                        lastModified = o.optLong("lastModified", 0L),
                        status = o.optString("status", "pending"),
                        progressText = o.optString("progressText", ""),
                        transcript = o.optString("transcript", ""),
                        errorMessage = o.optString("errorMessage", ""),
                        pdfPath = o.optString("pdfPath", ""),
                        pairedAudioPath = o.optString("pairedAudioPath", "")
                    )
                )
            }
            out.sortedByDescending { it.lastModified }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun getById(context: Context, id: String): CallEntry? {
        return getAll(context).firstOrNull { it.id == id }
    }

    fun saveAll(context: Context, items: List<CallEntry>) = synchronized(lock) {
        val arr = JSONArray()
        for (it in items.sortedByDescending { item -> item.lastModified }) {
            arr.put(
                JSONObject().apply {
                    put("id", it.id)
                    put("sourcePath", it.sourcePath)
                    put("originalName", it.originalName)
                    put("pairName", it.pairName)
                    put("callerName", it.callerName)
                    put("ownerName", it.ownerName)
                    put("sizeBytes", it.sizeBytes)
                    put("lastModified", it.lastModified)
                    put("status", it.status)
                    put("progressText", it.progressText)
                    put("transcript", it.transcript)
                    put("errorMessage", it.errorMessage)
                    put("pdfPath", it.pdfPath)
                    put("pairedAudioPath", it.pairedAudioPath)
                }
            )
        }
        dbFile(context).writeText(arr.toString(), Charsets.UTF_8)
    }

    fun upsert(context: Context, entry: CallEntry) = synchronized(lock) {
        val list = getAll(context).toMutableList()
        val idx = list.indexOfFirst { it.id == entry.id || it.sourcePath == entry.sourcePath }
        if (idx >= 0) {
            list[idx] = entry
        } else {
            list.add(0, entry)
        }
        saveAll(context, list)
    }

    fun buildPairName(file: File): String {
        val clean = file.nameWithoutExtension
            .replace(Regex("^(call[\\s_-]*recording|record|aud)[\\s_-]*", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[^\\p{L}\\p{N}_-]+"), "_")
            .trim('_')
            .ifBlank { "Call" }
        val stamp = SimpleDateFormat("yyyy-MM-dd_HH-mm", Locale.US).format(Date(file.lastModified()))
        return "${clean}_$stamp"
    }

    /**
     * Recursively scans a folder (or whole phone storage if scanAllDevice = true)
     * and adds any newly discovered audio files into CallStore.
     */
    fun scanFolderIntoStore(
        context: Context,
        folderPath: String,
        scanAllDevice: Boolean = false
    ): Int {
        val owner = getOwnerName(context)
        val outPath = getOutputPath(context)
        val outDir = File(outPath)
        val existing = getAll(context).toMutableList()
        val byPath = existing.associateBy { it.sourcePath }.toMutableMap()

        val roots = if (scanAllDevice) {
            val ext = Environment.getExternalStorageDirectory()
            PRESET_FOLDERS.map { File(ext, it.first) }
                .plus(listOf(File(ext, "Download"), File(ext, "Music"), File(ext, "Documents"), File(ext, "SoundRecorder")))
                .filter { it.exists() && it.isDirectory }
                .distinctBy { it.absolutePath }
        } else {
            listOf(File(folderPath)).filter { it.exists() && it.isDirectory }
        }

        val discovered = ArrayList<File>()
        val seenPaths = HashSet<String>()
        for (root in roots) {
            collectAudioRecursive(root, outDir.absolutePath, 0, 4, discovered, seenPaths)
        }

        var added = 0
        for (f in discovered.sortedByDescending { it.lastModified() }.take(300)) {
            if (byPath.containsKey(f.absolutePath)) continue
            val pairName = buildPairName(f)
            val caller = CloudTranscriber.extractCallerName(f.nameWithoutExtension, owner)
            val existingPdf = File(outDir, "$pairName.pdf")
            val entry = CallEntry(
                id = "call_${f.absolutePath.hashCode().toUInt()}_${f.lastModified()}",
                sourcePath = f.absolutePath,
                originalName = f.name,
                pairName = pairName,
                callerName = caller,
                ownerName = owner,
                sizeBytes = f.length(),
                lastModified = f.lastModified(),
                status = if (f.length() == 0L) "failed" else "pending",
                errorMessage = if (f.length() == 0L) "Empty 0-byte audio file" else "",
                pdfPath = if (existingPdf.exists()) existingPdf.absolutePath else ""
            )
            existing.add(entry)
            byPath[f.absolutePath] = entry
            added++
        }

        if (added > 0) {
            saveAll(context, existing)
        }
        return added
    }

    private fun collectAudioRecursive(
        dir: File,
        skipDirPath: String,
        depth: Int,
        maxDepth: Int,
        out: MutableList<File>,
        seen: MutableSet<String>
    ) {
        if (depth > maxDepth) return
        val abs = dir.absolutePath
        if (abs == skipDirPath || abs.contains("/Android/data") || abs.contains("/Android/obb")) return
        val files = dir.listFiles() ?: return
        for (f in files) {
            if (f.name.startsWith(".")) continue
            if (f.isDirectory) {
                collectAudioRecursive(f, skipDirPath, depth + 1, maxDepth, out, seen)
            } else if (f.isFile && f.extension.lowercase(Locale.US) in AUDIO_EXTS) {
                if (seen.add(f.absolutePath)) {
                    out.add(f)
                }
            }
        }
    }

    fun formatSize(bytes: Long): String {
        if (bytes < 1024L) return "${bytes}B"
        val kb = bytes / 1024.0
        if (kb < 1024.0) return String.format(Locale.US, "%.0f KB", kb)
        return String.format(Locale.US, "%.1f MB", kb / 1024.0)
    }

    fun formatDate(millis: Long): String {
        if (millis <= 0L) return ""
        return SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(Date(millis))
    }

    fun formatDuration(ms: Int): String {
        val totalSec = (ms / 1000).coerceAtLeast(0)
        val m = totalSec / 60
        val s = totalSec % 60
        return String.format(Locale.US, "%d:%02d", m, s)
    }

    fun formatShareText(entry: CallEntry): String {
        val sb = StringBuilder()
        sb.append(entry.callerName).append(" · ").append(formatDate(entry.lastModified)).append("\n\n")
        sb.append(entry.transcript.ifBlank { "No transcript available yet." })
        return sb.toString()
    }
}
