package com.callscribe.app

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.ContactsContract
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : Activity() {

    private data class PhoneContact(val name: String, val number: String, val callCount: Int = 0)

    private val bgExecutor = Executors.newSingleThreadExecutor()
    private val prefs by lazy { getSharedPreferences("callscribe", Context.MODE_PRIVATE) }

    private var activeTab = "recordings" // "dial" | "contacts" | "recordings" | "setup"
    private var recFilter = "all" // "all" | "done" | "active" | "failed" | "folders"
    private var callerFilter: String? = null
    private var dialNumber = ""
    private var contactSearch = ""
    private var serverStatusText = "Not tested"
    private var serverStatusColor = "#8A8A93"

    private var allEntries: List<CallEntry> = emptyList()
    private var phoneContacts: List<PhoneContact> = emptyList()

    private lateinit var contentHost: FrameLayout
    private lateinit var headerTitle: TextView
    private lateinit var headerSub: TextView
    private val navButtons = HashMap<String, TextView>()

    private val updateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            refreshDataAndUi(false)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Default to Recordings tab if the user already has files or just opened after setup;
        // otherwise start on Keypad/Recordings seamlessly
        activeTab = intent.getStringExtra("tab") ?: "recordings"

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }

        // Minimal OLED Header
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(10))
            setBackgroundColor(Color.BLACK)
        }
        val titleCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        headerTitle = TextView(this).apply {
            text = "CallScribe"
            textSize = 21f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        headerSub = TextView(this).apply {
            text = ""
            textSize = 11.5f
            setTextColor(Color.parseColor("#2DD4BF"))
            setPadding(0, dp(2), 0, 0)
        }
        titleCol.addView(headerTitle)
        titleCol.addView(headerSub)
        header.addView(titleCol, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

        val watchBadge = TextView(this).apply {
            text = "Sync"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#0F766E"))
            setPadding(dp(14), dp(7), dp(14), dp(7))
            setOnClickListener { triggerSyncNow(false) }
        }
        header.addView(watchBadge)
        root.addView(header)

        // Thin Divider
        root.addView(View(this).apply { setBackgroundColor(Color.parseColor("#18181B")) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)))

        // Content Host
        contentHost = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(contentHost, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        // Bottom Navigation Bar
        root.addView(View(this).apply { setBackgroundColor(Color.parseColor("#1C1C21")) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)))

        val navBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#060608"))
            setPadding(dp(4), dp(10), dp(4), dp(14))
        }
        val tabs = listOf(
            "dial" to "Keypad",
            "contacts" to "Contacts",
            "recordings" to "Recordings",
            "setup" to "Setup"
        )
        for ((key, label) in tabs) {
            val btn = TextView(this).apply {
                text = label
                textSize = 12.5f
                gravity = Gravity.CENTER
                setTypeface(typeface, Typeface.BOLD)
                setPadding(dp(4), dp(8), dp(4), dp(8))
                setOnClickListener {
                    callerFilter = null
                    activeTab = key
                    if (key == "contacts") loadPhoneContactsAsync()
                    renderActiveTab()
                }
            }
            navButtons[key] = btn
            navBar.addView(btn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(navBar)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        setContentView(root)

        // Auto-scan immediately if storage permission is active
        if (hasStorageAccess()) {
            scanStorageAsync(false, silent = true)
        }
        loadPhoneContactsAsync()
        refreshDataAndUi(true)
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(CallStore.ACTION_CALLS_UPDATED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.registerReceiver(this, updateReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(updateReceiver, filter)
        }
        refreshDataAndUi(false)
    }

    override fun onStop() {
        super.onStop()
        try { unregisterReceiver(updateReceiver) } catch (_: Exception) {}
    }

    override fun onDestroy() {
        bgExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        loadPhoneContactsAsync()
        if (hasStorageAccess()) {
            scanStorageAsync(false, silent = true)
        }
        renderActiveTab()
    }

    private fun refreshDataAndUi(scanIfEmpty: Boolean) {
        allEntries = CallStore.getAll(this)
        if (scanIfEmpty && allEntries.isEmpty() && hasStorageAccess()) {
            scanStorageAsync(false, silent = true)
        }
        renderActiveTab()
    }

    private fun hasStorageAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun openStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (!Environment.isExternalStorageManager()) {
                val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } else {
                Toast.makeText(this, "All Files Access already active", Toast.LENGTH_SHORT).show()
            }
        } else {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE),
                101
            )
        }
    }

    private fun requestHelperPermissions() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_CONTACTS)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CALL_PHONE)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 102)
        } else {
            Toast.makeText(this, "All permissions already granted", Toast.LENGTH_SHORT).show()
        }
    }

    private fun scanStorageAsync(scanAllDevice: Boolean, silent: Boolean) {
        if (!hasStorageAccess()) {
            if (!silent) {
                Toast.makeText(this, "Grant All Files Access first", Toast.LENGTH_SHORT).show()
                openStoragePermission()
            }
            return
        }
        val sourcePath = CallStore.getSourcePath(this)
        if (!silent) Toast.makeText(this, if (scanAllDevice) "Scanning whole phone…" else "Scanning folder…", Toast.LENGTH_SHORT).show()
        bgExecutor.execute {
            val added = CallStore.scanFolderIntoStore(this, sourcePath, scanAllDevice)
            val total = CallStore.getAll(this).size
            runOnUiThread {
                allEntries = CallStore.getAll(this)
                if (!silent) {
                    val msg = if (added > 0) "Found $added new call(s) · $total total"
                    else if (total > 0) "No new calls · $total saved"
                    else "No audio found — try Scan Phone or change folder"
                    Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                }
                renderActiveTab()
            }
        }
    }

    private fun triggerSyncNow(scanAllDevice: Boolean) {
        if (!hasStorageAccess()) {
            Toast.makeText(this, "Grant All Files Access first", Toast.LENGTH_SHORT).show()
            openStoragePermission()
            return
        }
        val svc = Intent(this, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_SYNC_NOW
            putExtra("watch_path", CallStore.getSourcePath(this@MainActivity))
            putExtra("output_path", CallStore.getOutputPath(this@MainActivity))
            putExtra("scan_all", scanAllDevice)
        }
        startForegroundSafe(svc)
        Toast.makeText(this, "Scanning & transcribing calls…", Toast.LENGTH_SHORT).show()
    }

    private fun retryAllFailed() {
        val svc = Intent(this, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_RETRY_FAILED
        }
        startForegroundSafe(svc)
        Toast.makeText(this, "Retrying failed calls…", Toast.LENGTH_SHORT).show()
    }

    private fun transcribeSingle(entry: CallEntry) {
        val svc = Intent(this, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_TRANSCRIBE_ONE
            putExtra("entry_id", entry.id)
        }
        startForegroundSafe(svc)
        Toast.makeText(this, "Transcribing ${entry.callerName}…", Toast.LENGTH_SHORT).show()
    }

    private fun startForegroundSafe(intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent)
        else startService(intent)
    }

    private fun placePhoneCall(rawNumber: String) {
        val num = rawNumber.trim()
        if (num.isEmpty()) return
        val uri = Uri.parse("tel:${Uri.encode(num)}")
        val canCallDirectly = ContextCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
        try {
            val intent = Intent(if (canCallDirectly) Intent.ACTION_CALL else Intent.ACTION_DIAL, uri)
            startActivity(intent)
        } catch (_: Exception) {
            Toast.makeText(this, "Unable to open phone dialer", Toast.LENGTH_SHORT).show()
        }
    }

    private fun loadPhoneContactsAsync() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            return
        }
        bgExecutor.execute {
            val found = LinkedHashMap<String, PhoneContact>()
            try {
                contentResolver.query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    arrayOf(
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                        ContactsContract.CommonDataKinds.Phone.NUMBER
                    ),
                    null,
                    null,
                    "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC"
                )?.use { c ->
                    var count = 0
                    while (c.moveToNext() && count < 400) {
                        val name = c.getString(0)?.trim().orEmpty()
                        val number = c.getString(1)?.trim().orEmpty()
                        if (name.isNotEmpty() && number.isNotEmpty()) {
                            val key = "${name.lowercase(Locale.US)}|${number.filter { it.isDigit() }.takeLast(10)}"
                            if (!found.containsKey(key)) {
                                found[key] = PhoneContact(name, number)
                                count++
                            }
                        }
                    }
                }
            } catch (_: SecurityException) {
                // Permission revoked
            }
            runOnUiThread {
                phoneContacts = found.values.toList()
                if (activeTab == "contacts" || activeTab == "dial") {
                    renderActiveTab()
                }
            }
        }
    }

    private fun renderActiveTab() {
        val watching = prefs.getBoolean("is_watching", false)
        val doneCount = allEntries.count { it.status == "done" }
        val activeCount = allEntries.count { it.status == "processing" }
        val failedCount = allEntries.count { it.status == "failed" }

        headerTitle.text = when (activeTab) {
            "dial" -> "Keypad"
            "contacts" -> "Contacts"
            "setup" -> "Setup"
            else -> if (callerFilter != null) callerFilter!! else "Recordings"
        }
        headerSub.text = when {
            activeCount > 0 -> "Processing · $doneCount done"
            watching -> "Watching live · ${allEntries.size} calls"
            allEntries.isNotEmpty() -> "$doneCount done · $failedCount failed"
            hasStorageAccess() -> "Ready — tap Scan"
            else -> "Grant storage access to start"
        }

        for ((key, btn) in navButtons) {
            val selected = key == activeTab
            btn.setTextColor(Color.parseColor(if (selected) "#2DD4BF" else "#71717A"))
        }

        contentHost.removeAllViews()
        val view = when (activeTab) {
            "dial" -> buildDialerView()
            "contacts" -> buildContactsView()
            "setup" -> buildSetupView()
            else -> buildRecordingsView()
        }
        contentHost.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    }

    // ─── TAB 1: MINIMAL PHONE DIALER ─────────────────────────────────────────────
    private fun buildDialerView(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM
            setPadding(dp(24), dp(12), dp(24), dp(20))
        }

        val matchLabel = TextView(this).apply {
            textSize = 13f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#2DD4BF"))
            setPadding(0, 0, 0, dp(6))
            val digits = dialNumber.filter { it.isDigit() }
            text = if (digits.length >= 3) {
                val hit = phoneContacts.firstOrNull { it.number.filter { c -> c.isDigit() }.contains(digits) }
                hit?.name ?: ""
            } else ""
        }

        val numberDisplay = TextView(this).apply {
            text = dialNumber.ifEmpty { "Enter number" }
            textSize = if (dialNumber.isEmpty()) 20f else 32f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(if (dialNumber.isEmpty()) "#3F3F46" else "#FFFFFF"))
            setPadding(0, dp(12), 0, dp(22))
        }

        col.addView(matchLabel)
        col.addView(numberDisplay)

        val rows = listOf(
            listOf("1" to "", "2" to "ABC", "3" to "DEF"),
            listOf("4" to "GHI", "5" to "JKL", "6" to "MNO"),
            listOf("7" to "PQRS", "8" to "TUV", "9" to "WXYZ"),
            listOf("*" to "", "0" to "+", "#" to "")
        )

        for (r in rows) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER
                setPadding(0, dp(6), 0, dp(6))
            }
            for ((digit, sub) in r) {
                val keyBox = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    setBackgroundResource(R.drawable.dial_key_bg)
                    setOnClickListener {
                        dialNumber += digit
                        renderActiveTab()
                    }
                    if (digit == "0") {
                        setOnLongClickListener {
                            dialNumber += "+"
                            renderActiveTab()
                            true
                        }
                    }
                }
                val dView = TextView(this).apply {
                    text = digit
                    textSize = 24f
                    setTextColor(Color.WHITE)
                    gravity = Gravity.CENTER
                }
                keyBox.addView(dView)
                if (sub.isNotEmpty()) {
                    keyBox.addView(TextView(this).apply {
                        text = sub
                        textSize = 9.5f
                        setTextColor(Color.parseColor("#71717A"))
                        gravity = Gravity.CENTER
                    })
                }
                row.addView(keyBox, LinearLayout.LayoutParams(dp(74), dp(74)).apply {
                    setMargins(dp(12), 0, dp(12), 0)
                })
            }
            col.addView(row)
        }

        // Bottom Call + Backspace row
        val bottomRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, dp(6))
        }
        val emptyLeft = View(this)
        val callBtn = TextView(this).apply {
            text = "CALL"
            textSize = 15f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundResource(R.drawable.dial_call_bg)
            setOnClickListener {
                if (dialNumber.isNotEmpty()) placePhoneCall(dialNumber)
                else Toast.makeText(this@MainActivity, "Enter a number first", Toast.LENGTH_SHORT).show()
            }
        }
        val backBtn = TextView(this).apply {
            text = if (dialNumber.isEmpty()) "" else "⌫"
            textSize = 22f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#A1A1AA"))
            setOnClickListener {
                if (dialNumber.isNotEmpty()) {
                    dialNumber = dialNumber.dropLast(1)
                    renderActiveTab()
                }
            }
            setOnLongClickListener {
                dialNumber = ""
                renderActiveTab()
                true
            }
        }
        bottomRow.addView(emptyLeft, LinearLayout.LayoutParams(dp(74), dp(74)).apply { setMargins(dp(12), 0, dp(12), 0) })
        bottomRow.addView(callBtn, LinearLayout.LayoutParams(dp(74), dp(74)).apply { setMargins(dp(12), 0, dp(12), 0) })
        bottomRow.addView(backBtn, LinearLayout.LayoutParams(dp(74), dp(74)).apply { setMargins(dp(12), 0, dp(12), 0) })
        col.addView(bottomRow)

        return col
    }

    // ─── TAB 2: CONTACTS + CALLER FOLDERS ────────────────────────────────────────
    private fun buildContactsView(): View {
        val outer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        val search = EditText(this).apply {
            hint = "Search contacts or callers…"
            setHintTextColor(Color.parseColor("#52525B"))
            setTextColor(Color.WHITE)
            textSize = 14f
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            setText(contactSearch)
            setSelection(contactSearch.length)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    contactSearch = s?.toString().orEmpty()
                    renderContactsList(listBoxRef = outer.findViewWithTag("contacts_list"))
                }
            })
        }
        outer.addView(search, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            setMargins(dp(14), dp(12), dp(14), dp(10))
        })

        val scroll = ScrollView(this)
        val listBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            tag = "contacts_list"
            setPadding(dp(14), 0, dp(14), dp(24))
        }
        scroll.addView(listBox)
        outer.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        renderContactsList(listBox)
        return outer
    }

    private fun renderContactsList(listBoxRef: LinearLayout?) {
        val box = listBoxRef ?: return
        box.removeAllViews()

        val q = contactSearch.trim().lowercase(Locale.US)
        val callerCounts = allEntries.groupBy { it.callerName }
        val merged = LinkedHashMap<String, PhoneContact>()

        // Callers with actual recordings first
        for ((name, list) in callerCounts.entries.sortedByDescending { it.value.size }) {
            val numberGuess = name.filter { it.isDigit() || it == '+' }.takeIf { it.length >= 7 } ?: ""
            merged[name.lowercase(Locale.US)] = PhoneContact(name, numberGuess, list.size)
        }
        // Then Android contacts
        for (c in phoneContacts) {
            val key = c.name.lowercase(Locale.US)
            if (!merged.containsKey(key)) {
                merged[key] = c
            } else if (merged[key]!!.number.isEmpty()) {
                merged[key] = merged[key]!!.copy(number = c.number)
            }
        }

        val filtered = merged.values.filter {
            q.isEmpty() || it.name.lowercase(Locale.US).contains(q) || it.number.contains(q)
        }

        if (filtered.isEmpty()) {
            val msg = if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED && allEntries.isEmpty()) {
                "No callers yet.\nTap below to allow Contacts access or scan your call recordings."
            } else {
                "No matching contacts."
            }
            box.addView(TextView(this).apply {
                text = msg
                textSize = 13.5f
                setTextColor(Color.parseColor("#71717A"))
                gravity = Gravity.CENTER
                setPadding(dp(20), dp(36), dp(20), dp(16))
            })
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                box.addView(makeActionButton("Allow Contacts Access", "#0F766E", "#FFFFFF") {
                    requestHelperPermissions()
                }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    setMargins(dp(24), 0, dp(24), 0)
                })
            }
            return
        }

        for (c in filtered.take(150)) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.card_oled)
                setPadding(dp(12), dp(12), dp(12), dp(12))
                setOnClickListener {
                    if (c.callCount > 0) {
                        callerFilter = c.name
                        recFilter = "all"
                        activeTab = "recordings"
                        renderActiveTab()
                    } else if (c.number.isNotEmpty()) {
                        placePhoneCall(c.number)
                    }
                }
            }
            val avatar = TextView(this).apply {
                text = c.name.take(1).uppercase(Locale.US)
                textSize = 15f
                gravity = Gravity.CENTER
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#2DD4BF"))
                setBackgroundResource(R.drawable.dial_key_bg)
            }
            val info = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(12), 0, dp(8), 0)
            }
            info.addView(TextView(this).apply {
                text = c.name
                textSize = 14.5f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            val subText = buildString {
                if (c.callCount > 0) append("${c.callCount} recording(s)")
                if (c.number.isNotEmpty()) {
                    if (isNotEmpty()) append(" · ")
                    append(c.number)
                }
            }
            if (subText.isNotEmpty()) {
                info.addView(TextView(this).apply {
                    text = subText
                    textSize = 11.5f
                    setTextColor(Color.parseColor("#8A8A93"))
                    setPadding(0, dp(2), 0, 0)
                })
            }
            card.addView(avatar, LinearLayout.LayoutParams(dp(40), dp(40)))
            card.addView(info, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            if (c.number.isNotEmpty()) {
                card.addView(makeActionButton("Call", "#162A28", "#2DD4BF") {
                    placePhoneCall(c.number)
                })
            }
            box.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(8)
            })
        }
    }

    // ─── TAB 3: FULL RECORDINGS MANAGER (DONE / ACTIVE / FAILED / FOLDERS) ──────
    private fun buildRecordingsView(): View {
        val outer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        // If storage permission not granted yet, show crystal-clear 1-tap setup banner
        if (!hasStorageAccess()) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.card_oled)
                setPadding(dp(18), dp(22), dp(18), dp(22))
            }
            card.addView(TextView(this).apply {
                text = "Allow Call Recording Access"
                textSize = 17f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            card.addView(TextView(this).apply {
                text = "Grant All Files Access so CallScribe can find, play, transcribe, and create black PDFs from your phone's call recordings."
                textSize = 13f
                setTextColor(Color.parseColor("#9CA3AF"))
                setPadding(0, dp(8), 0, dp(16))
                setLineSpacing(dp(2).toFloat(), 1.2f)
            })
            card.addView(makeActionButton("Grant All Files Access", "#0F766E", "#FFFFFF") {
                openStoragePermission()
            })
            outer.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                setMargins(dp(14), dp(18), dp(14), dp(12))
            })
            return outer
        }

        // Caller filter clear bar
        if (callerFilter != null) {
            val backRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(10), dp(14), dp(2))
            }
            backRow.addView(makeActionButton("← All Recordings", "#141418", "#D4D4D8") {
                callerFilter = null
                renderActiveTab()
            })
            outer.addView(backRow)
        }

        // Action Bar: Scan Folder | Scan Phone | Folder
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(14), dp(10), dp(14), dp(8))
        }
        toolbar.addView(makeActionButton("Scan Folder", "#141418", "#2DD4BF") {
            scanStorageAsync(false, silent = false)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        toolbar.addView(makeActionButton("Scan Phone", "#141418", "#D4D4D8") {
            scanStorageAsync(true, silent = false)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        toolbar.addView(makeActionButton("Folder", "#141418", "#FDE68A") {
            showFolderPresetDialog()
        })
        outer.addView(toolbar)

        val scoped = if (callerFilter != null) allEntries.filter { it.callerName == callerFilter } else allEntries
        val doneList = scoped.filter { it.status == "done" }
        val activeList = scoped.filter { it.status == "processing" || it.status == "pending" }
        val failedList = scoped.filter { it.status == "failed" }

        // Separate sections strip: All | Done | Active | Failed | Folders
        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(2), dp(12), dp(8))
        }
        val filters = listOf(
            Triple("all", "All ${scoped.size}", "#FFFFFF"),
            Triple("done", "Done ${doneList.size}", "#2DD4BF"),
            Triple("active", "Active ${activeList.size}", "#FCD34D"),
            Triple("failed", "Fail ${failedList.size}", "#FCA5A5"),
            Triple("folders", "Folders", "#A1A1AA")
        )
        for ((key, label, colorHex) in filters) {
            val active = recFilter == key
            val tv = TextView(this).apply {
                text = label
                textSize = 11.5f
                gravity = Gravity.CENTER
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor(if (active) colorHex else "#71717A"))
                setBackgroundColor(Color.parseColor(if (active) "#141418" else "#000000"))
                setPadding(dp(6), dp(8), dp(6), dp(8))
                setOnClickListener {
                    recFilter = key
                    renderActiveTab()
                }
            }
            filterRow.addView(tv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        outer.addView(filterRow)

        // Retry All banner on Failed tab
        if (recFilter == "failed" && failedList.isNotEmpty()) {
            val retryRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(dp(14), 0, dp(14), dp(8))
            }
            retryRow.addView(makeActionButton("Retry All Failed (${failedList.size})", "#0F766E", "#FFFFFF") {
                retryAllFailed()
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            outer.addView(retryRow)
        }

        val scroll = ScrollView(this)
        val listBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), 0, dp(14), dp(28))
        }
        scroll.addView(listBox)

        if (recFilter == "folders") {
            val groups = scoped.groupBy { it.callerName }.entries.sortedByDescending { it.value.firstOrNull()?.lastModified ?: 0L }
            if (groups.isEmpty()) {
                addEmptyMessage(listBox, "No recordings found yet.\nTap \"Scan Phone\" above to find all call recordings on your device.")
            } else {
                for ((caller, calls) in groups) {
                    val done = calls.count { it.status == "done" }
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setBackgroundResource(R.drawable.card_oled)
                        setPadding(dp(14), dp(14), dp(14), dp(14))
                        setOnClickListener {
                            callerFilter = caller
                            recFilter = "all"
                            renderActiveTab()
                        }
                    }
                    val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                    col.addView(TextView(this).apply {
                        text = caller
                        textSize = 15f
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                    })
                    col.addView(TextView(this).apply {
                        text = "${calls.size} call(s) · $done transcribed"
                        textSize = 12f
                        setTextColor(Color.parseColor("#8A8A93"))
                        setPadding(0, dp(2), 0, 0)
                    })
                    card.addView(col, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                    card.addView(TextView(this).apply {
                        text = "→"
                        textSize = 18f
                        setTextColor(Color.parseColor("#2DD4BF"))
                    })
                    listBox.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        bottomMargin = dp(8)
                    })
                }
            }
        } else {
            val display = when (recFilter) {
                "done" -> doneList
                "active" -> activeList
                "failed" -> failedList
                else -> scoped
            }
            if (display.isEmpty()) {
                val msg = when (recFilter) {
                    "done" -> "No transcribed calls yet.\nTap Sync at the top-right or open any call to transcribe it."
                    "active" -> "No calls waiting or processing right now."
                    "failed" -> "No failed calls. Everything is clean!"
                    else -> "No recordings found in:\n${CallStore.getSourcePath(this)}\n\nTap \"Scan Phone\" above to automatically search Xiaomi/MIUI, Samsung, OnePlus & Google Dialer folders."
                }
                addEmptyMessage(listBox, msg)
                if (recFilter == "all") {
                    listBox.addView(makeActionButton("Scan Whole Phone Now", "#0F766E", "#FFFFFF") {
                        scanStorageAsync(true, silent = false)
                    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        setMargins(dp(18), dp(8), dp(18), 0)
                    })
                }
            } else {
                for (entry in display) {
                    listBox.addView(buildRecordingCard(entry),
                        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                            bottomMargin = dp(9)
                        })
                }
            }
        }

        outer.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        return outer
    }

    private fun buildRecordingCard(entry: CallEntry): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setOnClickListener {
                startActivity(Intent(this@MainActivity, TranscriptBlackActivity::class.java).apply {
                    putExtra("entry_id", entry.id)
                })
            }
        }

        val topRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        topRow.addView(TextView(this).apply {
            text = entry.callerName
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

        val (statusText, statusHex) = when (entry.status) {
            "done" -> "Done" to "#2DD4BF"
            "processing" -> "Processing…" to "#FCD34D"
            "failed" -> "Failed" to "#FCA5A5"
            else -> "New" to "#A1A1AA"
        }
        topRow.addView(TextView(this).apply {
            text = statusText
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(statusHex))
        })
        card.addView(topRow)

        card.addView(TextView(this).apply {
            text = "${CallStore.formatDate(entry.lastModified)} · ${CallStore.formatSize(entry.sizeBytes)}"
            textSize = 11.5f
            setTextColor(Color.parseColor("#8A8A93"))
            setPadding(0, dp(3), 0, 0)
        })

        val previewText = when {
            entry.status == "done" && entry.transcript.isNotBlank() -> entry.transcript.replace("\n", " ").take(110)
            entry.status == "failed" && entry.errorMessage.isNotBlank() -> entry.errorMessage
            entry.status == "processing" -> entry.progressText.ifBlank { "Transcribing…" }
            else -> entry.originalName
        }
        card.addView(TextView(this).apply {
            text = previewText
            textSize = 12.5f
            setTextColor(Color.parseColor(if (entry.status == "failed") "#FCA5A5" else "#B4B4BC"))
            setPadding(0, dp(5), 0, dp(8))
            maxLines = 2
        })

        val btnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        btnRow.addView(makeActionButton(
            if (entry.status == "done") "Play / Read" else "Open / Play",
            "#16161B",
            "#FFFFFF"
        ) {
            startActivity(Intent(this@MainActivity, TranscriptBlackActivity::class.java).apply {
                putExtra("entry_id", entry.id)
            })
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })

        if (entry.status != "processing") {
            val actionLabel = when (entry.status) {
                "done" -> "Re-run"
                "failed" -> "Retry"
                else -> "Transcribe"
            }
            btnRow.addView(makeActionButton(actionLabel, "#0F766E", "#FFFFFF") {
                transcribeSingle(entry)
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        card.addView(btnRow)
        return card
    }

    // ─── TAB 4: COMPACT SETUP & PERMISSIONS ─────────────────────────────────────
    private fun buildSetupView(): View {
        val scroll = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(32))
        }

        // Permissions Card
        val permCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        permCard.addView(sectionTitle("Permissions"))
        val storageOk = hasStorageAccess()
        permCard.addView(TextView(this).apply {
            text = if (storageOk) "All Files Access: Active" else "All Files Access: Needed"
            textSize = 13f
            setTextColor(Color.parseColor(if (storageOk) "#2DD4BF" else "#FCD34D"))
            setPadding(0, dp(6), 0, dp(10))
        })
        val permRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        permRow.addView(makeActionButton(if (storageOk) "Storage OK" else "Allow Storage", "#141418", "#FFFFFF") {
            openStoragePermission()
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        permRow.addView(makeActionButton("Contacts / Call", "#141418", "#2DD4BF") {
            requestHelperPermissions()
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        permCard.addView(permRow)
        root.addView(permCard, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })

        // Folders Card
        val folderCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        folderCard.addView(sectionTitle("Call Recording Folder"))
        val sourceInput = EditText(this).apply {
            setText(CallStore.getSourcePath(this@MainActivity))
            textSize = 12.5f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#141418"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }
        folderCard.addView(sourceInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            setMargins(0, dp(8), 0, dp(8))
        })
        val presetRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        presetRow.addView(makeActionButton("Auto-Detect", "#0F766E", "#FFFFFF") {
            val found = CallStore.detectBestCallFolder()
            sourceInput.setText(found)
            prefs.edit().putString("source_path", found).apply()
            Toast.makeText(this, "Set: $found", Toast.LENGTH_LONG).show()
            scanStorageAsync(false, silent = false)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        presetRow.addView(makeActionButton("Choose Preset", "#141418", "#FDE68A") {
            showFolderPresetDialog()
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        folderCard.addView(presetRow)

        folderCard.addView(TextView(this).apply {
            text = "Output folder (paired audio + black PDF)"
            textSize = 11.5f
            setTextColor(Color.parseColor("#71717A"))
            setPadding(0, dp(14), 0, dp(6))
        })
        val outputInput = EditText(this).apply {
            setText(CallStore.getOutputPath(this@MainActivity))
            textSize = 12.5f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#141418"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }
        folderCard.addView(outputInput)
        root.addView(folderCard, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })

        // Server & Speaker Card
        val serverCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        serverCard.addView(sectionTitle("Speaker & Transcription Server"))
        val ownerInput = EditText(this).apply {
            setText(CallStore.getOwnerName(this@MainActivity))
            textSize = 13f
            setTextColor(Color.parseColor("#2DD4BF"))
            setBackgroundColor(Color.parseColor("#141418"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }
        serverCard.addView(ownerInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            setMargins(0, dp(8), 0, dp(8))
        })
        val serverInput = EditText(this).apply {
            setText(CloudTranscriber.getServerUrl(this@MainActivity))
            textSize = 12f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#141418"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }
        serverCard.addView(serverInput)

        val statusTv = TextView(this).apply {
            text = "Server: $serverStatusText"
            textSize = 12f
            setTextColor(Color.parseColor(serverStatusColor))
            setPadding(0, dp(8), 0, dp(8))
        }
        serverCard.addView(statusTv)

        val saveRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        saveRow.addView(makeActionButton("Save Settings", "#0F766E", "#FFFFFF") {
            val src = sourceInput.text.toString().trim()
            val out = outputInput.text.toString().trim()
            val api = serverInput.text.toString().trim().trimEnd('/')
            val owner = ownerInput.text.toString().trim().ifBlank { "Sudhanshu Sahu" }
            prefs.edit()
                .putString("source_path", src)
                .putString("output_path", out)
                .putString("server_url", api)
                .putString("owner_name", owner)
                .apply()
            Toast.makeText(this, "Saved", Toast.LENGTH_SHORT).show()
            scanStorageAsync(false, silent = false)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        saveRow.addView(makeActionButton("Test Server", "#141418", "#D4D4D8") {
            val api = serverInput.text.toString().trim()
            serverStatusText = "Testing…"
            serverStatusColor = "#FCD34D"
            statusTv.text = "Server: Testing…"
            bgExecutor.execute {
                val (ok, msg) = CloudTranscriber.testHealth(api)
                runOnUiThread {
                    serverStatusText = msg
                    serverStatusColor = if (ok) "#2DD4BF" else "#FCA5A5"
                    renderActiveTab()
                }
            }
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        serverCard.addView(saveRow)
        root.addView(serverCard, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })

        // Background Watcher + Web App Card
        val watchCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_oled)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        val isWatching = prefs.getBoolean("is_watching", false)
        watchCard.addView(sectionTitle("Background Auto-Watch"))
        watchCard.addView(TextView(this).apply {
            text = if (isWatching) "Active — watching new calls in background" else "Stopped"
            textSize = 12.5f
            setTextColor(Color.parseColor(if (isWatching) "#2DD4BF" else "#8A8A93"))
            setPadding(0, dp(4), 0, dp(10))
        })
        val watchRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        watchRow.addView(Button(this).apply {
            text = "Start Watch"
            setBackgroundColor(Color.parseColor("#0F766E"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                startForegroundSafe(Intent(this@MainActivity, FolderWatchService::class.java).apply {
                    action = FolderWatchService.ACTION_SYNC_NOW
                    putExtra("watch_path", CallStore.getSourcePath(this@MainActivity))
                    putExtra("output_path", CallStore.getOutputPath(this@MainActivity))
                })
                Toast.makeText(this@MainActivity, "Watching & scanning calls", Toast.LENGTH_SHORT).show()
                renderActiveTab()
            }
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        watchRow.addView(Button(this).apply {
            text = "Stop"
            setBackgroundColor(Color.parseColor("#2A1010"))
            setTextColor(Color.parseColor("#FCA5A5"))
            setOnClickListener {
                startService(Intent(this@MainActivity, FolderWatchService::class.java).apply {
                    action = FolderWatchService.ACTION_STOP
                })
                Toast.makeText(this@MainActivity, "Stopped", Toast.LENGTH_SHORT).show()
                renderActiveTab()
            }
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        watchCard.addView(watchRow)

        watchCard.addView(makeActionButton("Open Google Drive / AI Web App", "#141418", "#99F6E4") {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(CloudTranscriber.getServerUrl(this))))
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(10)
        })
        root.addView(watchCard)

        scroll.addView(root)
        return scroll
    }

    private fun showFolderPresetDialog() {
        val ext = Environment.getExternalStorageDirectory()
        val labels = CallStore.PRESET_FOLDERS.map { "${it.second}\n${it.first}" }
            .plus("Scan Whole Phone (All Folders)")
            .toTypedArray()
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Select Call Recording Folder")
            .setItems(labels) { _, which ->
                if (which < CallStore.PRESET_FOLDERS.size) {
                    val path = File(ext, CallStore.PRESET_FOLDERS[which].first).absolutePath
                    prefs.edit().putString("source_path", path).apply()
                    Toast.makeText(this, "Folder set: $path", Toast.LENGTH_SHORT).show()
                    scanStorageAsync(false, silent = false)
                } else {
                    scanStorageAsync(true, silent = false)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun addEmptyMessage(container: LinearLayout, message: String) {
        container.addView(TextView(this).apply {
            text = message
            textSize = 13.5f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#8A8A93"))
            setPadding(dp(20), dp(42), dp(20), dp(14))
            setLineSpacing(dp(3).toFloat(), 1.25f)
        })
    }

    private fun sectionTitle(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Color.WHITE)
    }

    private fun makeActionButton(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 12.5f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(fgHex))
            setBackgroundColor(Color.parseColor(bgHex))
            setPadding(dp(12), dp(9), dp(12), dp(9))
            setOnClickListener { onClick() }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
