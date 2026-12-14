package com.arduiblok.nesklar

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.Dialog
import android.app.DownloadManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.text.InputType
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.hoho.android.usbserial.util.SerialInputOutputManager
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity(), SerialInputOutputManager.Listener {

    companion object {
        private const val ACTION_USB_PERMISSION = "com.arduiblok.nesklar.USB_PERMISSION"
        private const val PREFS_NAME = "arduiblok_server_prefs"
        private const val KEY_SERVER_MODE = "server_mode"
        private const val KEY_BACKUP_HOST = "backup_host"
        private const val KEY_BACKUP_PORT = "backup_port"
        private const val KEY_BACKUP_URL = "backup_url"
        private const val KEY_DARK_THEME = "is_dark_theme"
        private const val MODE_MAIN = "main"
        private const val MODE_BACKUP = "backup"
        private const val KEY_STORAGE_PROMPTED = "storage_prompted"
        private const val ROOT_FOLDER_NAME = "ArduiBlok"
        private const val GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/teukuazharpsh/ArduiBlok/releases/latest"
    }

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private lateinit var usbManager: UsbManager
    private var fullscreenView: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var webFullscreenActive = false
    private var lastBackPressedAt = 0L
    private var lastLoadedUrl: String = ""
    private var pendingSaveFilename: String? = null
    private var pendingSaveBase64: String? = null
    private var pendingInstallApkFile: File? = null

    private var serialPort: UsbSerialPort? = null
    private var usbConnection: UsbDeviceConnection? = null
    private var ioManager: SerialInputOutputManager? = null

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionDriver: UsbSerialDriver? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback ?: return@registerForActivityResult
        fileUploadCallback = null
        val results = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(results)
    }

    private val legacyStoragePermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val ok = grants.values.any { it } || hasStoragePermission()
        if (ok) {
            ensureArduiBlokFolders()
            flushPendingFileSave()
        }
    }

    private val manageStorageLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        if (hasStoragePermission()) {
            ensureArduiBlokFolders()
            saveServerConfigToFile()
            flushPendingFileSave()
        }
    }

    private val cameraPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingWebPermissionRequest ?: return@registerForActivityResult
        pendingWebPermissionRequest = null
        if (granted) {
            req.grant(req.resources)
        } else {
            req.deny()
            Toast.makeText(this, "Izin kamera diperlukan untuk scan QR absensi.", Toast.LENGTH_SHORT).show()
        }
    }

    private val nativeQrScanLauncher = registerForActivityResult(ScanContract()) { result ->
        val contents = result?.contents
        runOnUiThread {
            if (!contents.isNullOrBlank()) {
                val quoted = JSONObject.quote(contents)
                webView.evaluateJavascript(
                    "if(window.__arduiblokOnAndroidQrScanned){window.__arduiblokOnAndroidQrScanned(true,$quoted);}",
                    null
                )
            } else {
                val msg = JSONObject.quote("Pemindaian QR dibatalkan.")
                webView.evaluateJavascript(
                    "if(window.__arduiblokOnAndroidQrScanned){window.__arduiblokOnAndroidQrScanned(false,$msg);}",
                    null
                )
            }
        }
    }

    private val manageUnknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val apk = pendingInstallApkFile ?: return@registerForActivityResult
        pendingInstallApkFile = null
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
            installApkFile(apk)
        } else {
            Toast.makeText(this, "Izin instalasi aplikasi diperlukan untuk memperbarui.", Toast.LENGTH_LONG).show()
        }
    }

    private val usbPermissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                ACTION_USB_PERMISSION -> {
                    val driver = pendingPermissionDriver
                    pendingPermissionDriver = null
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    if (granted && driver != null) {
                        notifyDeviceSelected(driver.device)
                    } else {
                        notifyDeviceError("Izin USB OTG ditolak oleh pengguna.", cancelled = false)
                    }
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    closeUsbSerial()
                    runOnUiThread {
                        webView.evaluateJavascript(
                            "if(window.__arduiblokOnAndroidUsbDetached){window.__arduiblokOnAndroidUsbDetached();}",
                            null
                        )
                    }
                }
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    runOnUiThread {
                        webView.evaluateJavascript(
                            "if(window.__arduiblokOnAndroidUsbAttached){window.__arduiblokOnAndroidUsbAttached();}",
                            null
                        )
                    }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager

        val filter = IntentFilter().apply {
            addAction(ACTION_USB_PERMISSION)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(usbPermissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(usbPermissionReceiver, filter)
        }

        // Root container: WebView + wadah untuk "custom view" (HTML5 Fullscreen).
        // Tanpa wadah ini, permintaan fullscreen dari halaman web tidak punya tempat
        // untuk ditampilkan sehingga requestFullscreen() selalu gagal di WebView.
        rootLayout = FrameLayout(this)
        webView = WebView(this)
        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootLayout)

        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        // useWideViewPort: hormati <meta viewport> halaman.
        // loadWithOverviewMode HARUS false: bila true, WebView mem-zoom-out seluruh
        // halaman saat ada satu elemen yang lebih lebar dari layar, sehingga tata letak
        // mobile tampak mengecil/bergeser (tidak terjadi di Chrome Android).
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = false
        // Kunci skala teks agar pengaturan "Ukuran font" sistem tidak memperbesar teks
        // dan merusak tinggi header/tombol pada layout mobile.
        settings.textZoom = 100
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(AndroidUsbBridge(), "ArduiBlokAndroidUSB")
        webView.addJavascriptInterface(AndroidUiBridge(), "ArduiBlokAndroidUI")
        webView.addJavascriptInterface(AndroidStorageBridge(), "ArduiBlokAndroidStorage")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    view.evaluateJavascript(
                        "(function(){var t=(document.title||'').toLowerCase();var b=(document.body&&document.body.innerText||'').toLowerCase();if(t.indexOf('bad gateway')!==-1||t.indexOf('502')!==-1||t.indexOf('504')!==-1||t.indexOf('521')!==-1||t.indexOf('522')!==-1||t.indexOf('524')!==-1||t.indexOf('530')!==-1||(b.indexOf('cloudflare')!==-1&&b.indexOf('error code')!==-1)){return 'CF_ERR';}return localStorage.getItem('arduiblok_theme')||'light';})()"
                    ) { res ->
                        if (res != null && res.contains("CF_ERR")) {
                            showOfflineServerPage()
                        } else {
                            if (res != null) {
                                getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                                    .edit()
                                    .putBoolean(KEY_DARK_THEME, res.contains("dark"))
                                    .apply()
                            }
                            injectBlobDownloadInterceptor()
                        }
                    }
                } else {
                    injectBlobDownloadInterceptor()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    true
                } catch (_: Exception) {
                    false
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    view.stopLoading()
                    view.post { showOfflineServerPage() }
                }
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                if (request.isForMainFrame && errorResponse.statusCode >= 500) {
                    view.stopLoading()
                    view.post { showOfflineServerPage() }
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("ArduiBlok")
                    .setMessage(message ?: "")
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Konfirmasi ArduiBlok")
                    .setMessage(message ?: "")
                    .setPositiveButton("Ya") { _, _ -> result?.confirm() }
                    .setNegativeButton("Batal") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                runOnUiThread {
                    val wantsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (!wantsCamera) {
                        request.grant(request.resources)
                        return@runOnUiThread
                    }
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) ==
                        PackageManager.PERMISSION_GRANTED
                    ) {
                        request.grant(request.resources)
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        cameraPermLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                return try {
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(Intent.createChooser(intent, "Pilih File Program / Desain"))
                    true
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            }

            // ── HTML5 Fullscreen Bridge ───────────────────────────────────────
            // WebView TIDAK menampilkan fullscreen sendiri: setiap
            // element.requestFullscreen() dari halaman web diteruskan ke sini.
            // Tanpa dua override di bawah, tombol "⛶ Fullscreen" di simulator
            // tidak berefek sama sekali di dalam APK.
            override fun onShowCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
                if (callback == null) return
                if (webFullscreenActive) {
                    // Sudah ada tampilan fullscreen aktif, tolak permintaan baru.
                    callback.onCustomViewHidden()
                    return
                }
                webFullscreenActive = true
                fullscreenCallback = callback
                // Sebagian implementasi WebView meneruskan WebView itu sendiri
                // sebagai custom view; jangan dipindah-pindah parent-nya.
                if (view != null && view !== webView) {
                    val parent = view.parent as? ViewGroup
                    if (parent != null && parent !== rootLayout) {
                        parent.removeView(view)
                    }
                    fullscreenView = view
                    rootLayout.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    )
                    webView.visibility = View.GONE
                }
                enterImmersiveMode()
            }

            override fun onHideCustomView() {
                exitWebFullscreen()
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                handleBlobOrDataDownload(url, contentDisposition, mimetype)
            } else if (url.startsWith("http://") || url.startsWith("https://")) {
                try {
                    val filename = URLUtil.guessFileName(url, contentDisposition, mimetype)
                    val request = DownloadManager.Request(Uri.parse(url))
                    request.setMimeType(mimetype)
                    request.addRequestHeader("User-Agent", userAgent)
                    request.setTitle(filename)
                    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
                    val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(request)
                    Toast.makeText(this, "Mengunduh $filename...", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this, "Gagal mengunduh: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Tombol Back saat fullscreen: keluar dari fullscreen dulu,
                // jangan menavigasi riwayat halaman.
                if (webFullscreenActive) {
                    exitWebFullscreen()
                    return
                }
                if (webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressedAt <= 2000L) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                } else {
                    lastBackPressedAt = now
                    Toast.makeText(this@MainActivity, "Tekan tombol Back sekali lagi untuk keluar dari ArduiBlok", Toast.LENGTH_SHORT).show()
                }
            }
        })

        if (hasStoragePermission()) {
            ensureArduiBlokFolders()
            loadServerConfigFromFileIfNeeded()
        } else {
            promptStoragePermissionOnce()
        }

        loadSelectedServer()
        checkAppUpdate(manual = false)
    }

    // ── Fullscreen Bridge: helper tampilan layar penuh ─────────────────────────
    private fun enterImmersiveMode() {
        WindowInsetsControllerCompat(window, rootLayout).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun exitImmersiveMode() {
        WindowInsetsControllerCompat(window, rootLayout).show(WindowInsetsCompat.Type.systemBars())
    }

    private fun exitWebFullscreen() {
        val view = fullscreenView
        val callback = fullscreenCallback
        val wasActive = webFullscreenActive
        fullscreenView = null
        fullscreenCallback = null
        webFullscreenActive = false
        if (view != null) {
            rootLayout.removeView(view)
            webView.visibility = View.VISIBLE
        }
        callback?.onCustomViewHidden()
        if (wasActive) {
            exitImmersiveMode()
            // Sinkronkan state halaman: pastikan tidak tertinggal di mode fullscreen.
            webView.evaluateJavascript(
                "(function(){try{if(document.fullscreenElement||document.webkitFullscreenElement){" +
                    "var f=document.exitFullscreen||document.webkitExitFullscreen;if(f)f.call(document);}}catch(e){}})()",
                null
            )
        }
    }

    private fun getActiveServerMode(): String {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_SERVER_MODE, MODE_MAIN) ?: MODE_MAIN
    }

    private fun getActiveServerUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return when (getActiveServerMode()) {
            MODE_BACKUP -> {
                val backup = prefs.getString(KEY_BACKUP_URL, "")?.trim().orEmpty()
                if (backup.startsWith("http://") || backup.startsWith("https://")) backup
                else getString(R.string.arduiblok_url)
            }
            else -> getString(R.string.arduiblok_url)
        }
    }

    private fun getActiveServerLabel(): String {
        return when (getActiveServerMode()) {
            MODE_BACKUP -> "Server Cadangan"
            else -> "Server Utama"
        }
    }

    private fun loadSelectedServer() {
        lastLoadedUrl = getActiveServerUrl()
        webView.loadUrl(lastLoadedUrl)
    }

    private data class DialogPalette(
        val bgCard: Int,
        val bgInner: Int,
        val bgBtnSec: Int,
        val border: Int,
        val textPrimary: Int,
        val textSecondary: Int,
        val textMuted: Int,
        val accent: Int,
        val accentText: Int,
        val activeBg: Int,
        val activeSub: Int,
        val progressBg: Int
    )

    private fun isAppDarkTheme(): Boolean {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_DARK_THEME, false)
    }

    private fun getDialogPalette(): DialogPalette {
        return if (isAppDarkTheme()) {
            DialogPalette(
                bgCard = Color.parseColor("#0F172A"),
                bgInner = Color.parseColor("#1E293B"),
                bgBtnSec = Color.parseColor("#1E293B"),
                border = Color.parseColor("#334155"),
                textPrimary = Color.parseColor("#F8FAFC"),
                textSecondary = Color.parseColor("#CBD5E1"),
                textMuted = Color.parseColor("#94A3B8"),
                accent = Color.parseColor("#0D9488"),
                accentText = Color.parseColor("#2DD4BF"),
                activeBg = Color.parseColor("#134E4A"),
                activeSub = Color.parseColor("#99F6E4"),
                progressBg = Color.parseColor("#334155")
            )
        } else {
            DialogPalette(
                bgCard = Color.parseColor("#FFFFFF"),
                bgInner = Color.parseColor("#F8FAFC"),
                bgBtnSec = Color.parseColor("#F1F5F9"),
                border = Color.parseColor("#CBD5E1"),
                textPrimary = Color.parseColor("#0F172A"),
                textSecondary = Color.parseColor("#334155"),
                textMuted = Color.parseColor("#64748B"),
                accent = Color.parseColor("#0D9488"),
                accentText = Color.parseColor("#0D9488"),
                activeBg = Color.parseColor("#F0FDFA"),
                activeSub = Color.parseColor("#0F766E"),
                progressBg = Color.parseColor("#E2E8F0")
            )
        }
    }

    private fun showServerSelectorDialog() {
        val pal = getDialogPalette()
        val currentMode = getActiveServerMode()
        val dialog = Dialog(this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(18))
            background = GradientDrawable().apply {
                setColor(pal.bgCard)
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), pal.border)
            }
        }

        // Header
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(14) }
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(12) }
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleCol.addView(TextView(this).apply {
            text = "Pilih Server ArduiBlok"
            textSize = 16f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textPrimary)
        })
        titleCol.addView(TextView(this).apply {
            text = "Aplikasi Android v${getInstalledVersionName()}"
            textSize = 12f
            setTextColor(pal.textMuted)
        })
        header.addView(logo)
        header.addView(titleCol)
        card.addView(header)

        fun buildServerOptionCard(title: String, subtitle: String, active: Boolean, onClick: () -> Unit): LinearLayout {
            return LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(12), dp(14), dp(12))
                background = GradientDrawable().apply {
                    setColor(if (active) pal.activeBg else pal.bgInner)
                    cornerRadius = dp(12).toFloat()
                    setStroke(dp(if (active) 2 else 1), if (active) pal.accent else pal.border)
                }
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(10) }

                val textCol = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                }
                textCol.addView(TextView(this@MainActivity).apply {
                    text = title
                    textSize = 14f
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(pal.textPrimary)
                })
                textCol.addView(TextView(this@MainActivity).apply {
                    text = subtitle
                    textSize = 11.5f
                    setTextColor(if (active) pal.activeSub else pal.textMuted)
                })

                val badge = TextView(this@MainActivity).apply {
                    text = if (active) "AKTIF" else "PILIH"
                    textSize = 11f
                    setTypeface(null, Typeface.BOLD)
                    setPadding(dp(10), dp(4), dp(10), dp(4))
                    setTextColor(if (active) Color.WHITE else pal.textSecondary)
                    background = GradientDrawable().apply {
                        setColor(if (active) pal.accent else pal.border)
                        cornerRadius = dp(99).toFloat()
                    }
                }
                addView(textCol)
                addView(badge)
                setOnClickListener { onClick() }
            }
        }

        card.addView(
            buildServerOptionCard(
                "🌐 Server Utama",
                "Server cloud resmi ArduiBlok",
                currentMode != MODE_BACKUP
            ) {
                getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_SERVER_MODE, MODE_MAIN)
                    .apply()
                saveServerConfigToFile()
                dialog.dismiss()
                Toast.makeText(this, "Beralih ke Server Utama", Toast.LENGTH_SHORT).show()
                loadSelectedServer()
            }
        )

        card.addView(
            buildServerOptionCard(
                "🖥️ Server Cadangan",
                "Gunakan IP / URL & Port server lokal Anda",
                currentMode == MODE_BACKUP
            ) {
                dialog.dismiss()
                showBackupServerDialog()
            }
        )

        // Footer buttons
        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        val btnCheckUpd = TextView(this).apply {
            text = "🔄 Cek Update"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.accentText)
            setPadding(dp(14), dp(9), dp(14), dp(9))
            background = GradientDrawable().apply {
                setColor(pal.activeBg)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), pal.accent)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(10) }
            setOnClickListener {
                dialog.dismiss()
                checkAppUpdate(manual = true)
            }
        }
        val btnClose = TextView(this).apply {
            text = "Tutup"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textSecondary)
            setPadding(dp(16), dp(9), dp(16), dp(9))
            background = GradientDrawable().apply {
                setColor(pal.bgBtnSec)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), pal.border)
            }
            setOnClickListener { dialog.dismiss() }
        }
        btnRow.addView(btnCheckUpd)
        btnRow.addView(btnClose)
        card.addView(btnRow)

        dialog.setContentView(card)
        dialog.window?.setLayout((resources.displayMetrics.widthPixels * 0.90).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT)
        dialog.show()
    }

    private fun showBackupServerDialog() {
        val pal = getDialogPalette()
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedHost = prefs.getString(KEY_BACKUP_HOST, "") ?: ""
        val savedPort = prefs.getString(KEY_BACKUP_PORT, "") ?: ""

        val dialog = Dialog(this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(18))
            background = GradientDrawable().apply {
                setColor(pal.bgCard)
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), pal.border)
            }
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(14) }
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(12) }
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        titleCol.addView(TextView(this).apply {
            text = "Pengaturan Server Cadangan"
            textSize = 15.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textPrimary)
        })
        titleCol.addView(TextView(this).apply {
            text = "Masukkan alamat IP / URL dan Port lokal"
            textSize = 11.5f
            setTextColor(pal.textMuted)
        })
        header.addView(logo)
        header.addView(titleCol)
        card.addView(header)

        fun styleThemedInput(et: EditText) {
            et.setTextColor(pal.textPrimary)
            et.setHintTextColor(pal.textMuted)
            et.textSize = 13.5f
            et.setPadding(dp(12), dp(10), dp(12), dp(10))
            et.background = GradientDrawable().apply {
                setColor(pal.bgInner)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), pal.border)
            }
        }

        card.addView(TextView(this).apply {
            text = "URL / IP Server Cadangan"
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textSecondary)
            setPadding(0, 0, 0, dp(6))
        })
        val inputHost = EditText(this).apply {
            hint = "Contoh: 192.168.0.181"
            setText(savedHost)
            setSingleLine(true)
            styleThemedInput(this)
        }
        card.addView(inputHost)

        card.addView(TextView(this).apply {
            text = "Port (Opsional)"
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textSecondary)
            setPadding(0, dp(12), 0, dp(6))
        })
        val inputPort = EditText(this).apply {
            hint = "Contoh: 3000"
            inputType = InputType.TYPE_CLASS_NUMBER
            setText(savedPort)
            setSingleLine(true)
            styleThemedInput(this)
        }
        card.addView(inputPort)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(18) }
        }
        val btnCancel = TextView(this).apply {
            text = "Batal"
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textSecondary)
            setPadding(dp(16), dp(10), dp(16), dp(10))
            background = GradientDrawable().apply {
                setColor(pal.bgBtnSec)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), pal.border)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(10) }
            setOnClickListener { dialog.dismiss() }
        }
        val btnSave = TextView(this).apply {
            text = "Simpan & Muat"
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(dp(18), dp(10), dp(18), dp(10))
            background = GradientDrawable().apply {
                setColor(pal.accent)
                cornerRadius = dp(10).toFloat()
            }
            setOnClickListener {
                val rawHost = inputHost.text.toString().trim().trimEnd('/')
                val rawPort = inputPort.text.toString().trim()
                if (rawHost.isEmpty()) {
                    Toast.makeText(this@MainActivity, "URL / IP Server Cadangan tidak boleh kosong.", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }

                var finalUrl = rawHost
                if (!finalUrl.startsWith("http://") && !finalUrl.startsWith("https://")) {
                    finalUrl = "http://$finalUrl"
                }
                if (rawPort.isNotEmpty()) {
                    val uri = Uri.parse(finalUrl)
                    val hostOnly = uri.host ?: rawHost
                    val scheme = uri.scheme ?: "http"
                    finalUrl = "$scheme://$hostOnly:$rawPort"
                }

                prefs.edit()
                    .putString(KEY_SERVER_MODE, MODE_BACKUP)
                    .putString(KEY_BACKUP_HOST, rawHost)
                    .putString(KEY_BACKUP_PORT, rawPort)
                    .putString(KEY_BACKUP_URL, finalUrl)
                    .apply()
                saveServerConfigToFile()
                dialog.dismiss()
                Toast.makeText(this@MainActivity, "Beralih ke Server Cadangan", Toast.LENGTH_SHORT).show()
                loadSelectedServer()
            }
        }
        btnRow.addView(btnCancel)
        btnRow.addView(btnSave)
        card.addView(btnRow)

        dialog.setContentView(card)
        dialog.window?.setLayout((resources.displayMetrics.widthPixels * 0.90).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT)
        dialog.show()
    }

    private fun showOfflineServerPage() {
        val label = getActiveServerLabel()
        val html = """
            <!DOCTYPE html>
            <html>
            <head>
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <style>
                body { margin:0; font-family: sans-serif; background:#0F172A; color:#E2E8F0; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; box-sizing:border-box; }
                .card { max-width:360px; width:100%; background:#1E293B; border:1px solid #334155; border-radius:16px; padding:24px; text-align:center; }
                h2 { margin:0 0 8px; font-size:18px; color:#F8FAFC; }
                p { margin:0 0 20px; font-size:13px; color:#94A3B8; line-height:1.5; }
                .btn { display:block; width:100%; padding:12px; border:none; border-radius:10px; font-size:14px; font-weight:600; cursor:pointer; margin-bottom:10px; }
                .btn-primary { background:#0D9488; color:#FFFFFF; }
                .btn-secondary { background:#334155; color:#E2E8F0; margin-bottom:0; }
              </style>
            </head>
            <body>
              <div class="card">
                <h2>Tidak Dapat Terhubung</h2>
                <p><strong>$label</strong> sedang tidak merespons atau jaringan Anda terputus. Silakan coba lagi atau pindah ke server lain.</p>
                <button class="btn btn-primary" onclick="ArduiBlokAndroidUI.openServerSelector()">Ganti Server</button>
                <button class="btn btn-secondary" onclick="ArduiBlokAndroidUI.reloadServer()">Coba Muat Ulang</button>
              </div>
            </body>
            </html>
        """.trimIndent()
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
    }

    inner class AndroidUiBridge {
        @JavascriptInterface
        fun openServerSelector() {
            runOnUiThread { showServerSelectorDialog() }
        }

        @JavascriptInterface
        fun reloadServer() {
            runOnUiThread { loadSelectedServer() }
        }

        @JavascriptInterface
        fun startQrScan() {
            runOnUiThread {
                val options = ScanOptions().apply {
                    setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    setPrompt("Arahkan kamera ke QR Code Absensi Admin")
                    setBeepEnabled(true)
                    setOrientationLocked(false)
                }
                nativeQrScanLauncher.launch(options)
            }
        }

        @JavascriptInterface
        fun setThemeMode(isDark: Boolean) {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_DARK_THEME, isDark)
                .apply()
        }
    }

    private fun hasStoragePermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    private fun promptStoragePermissionOnce() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_STORAGE_PROMPTED, false)) return
        prefs.edit().putBoolean(KEY_STORAGE_PROMPTED, true).apply()
        requestStoragePermissionWithDialog()
    }

    private fun requestStoragePermissionWithDialog() {
        if (hasStoragePermission()) {
            ensureArduiBlokFolders()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Izin Penyimpanan ArduiBlok")
            .setMessage("Izinkan akses penyimpanan agar ArduiBlok dapat menyimpan file program (.tazp, .hex, .bin), desain robot, dan konfigurasi ke folder /ArduiBlok di penyimpanan utama HP Anda.")
            .setPositiveButton("Izinkan") { _, _ ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    try {
                        val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                            data = Uri.parse("package:$packageName")
                        }
                        manageStorageLauncher.launch(intent)
                    } catch (_: Exception) {
                        manageStorageLauncher.launch(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                    }
                } else {
                    legacyStoragePermLauncher.launch(
                        arrayOf(
                            Manifest.permission.READ_EXTERNAL_STORAGE,
                            Manifest.permission.WRITE_EXTERNAL_STORAGE
                        )
                    )
                }
            }
            .setNegativeButton("Nanti", null)
            .show()
    }

    private fun getArduiBlokRootDir(): File {
        return File(Environment.getExternalStorageDirectory(), ROOT_FOLDER_NAME)
    }

    private fun ensureArduiBlokFolders() {
        if (!hasStoragePermission()) return
        try {
            val root = getArduiBlokRootDir()
            File(root, "program").mkdirs()
            File(root, "desain-robot").mkdirs()
            File(root, "config").mkdirs()
        } catch (_: Exception) {}
    }

    private fun saveServerConfigToFile() {
        if (!hasStoragePermission()) return
        try {
            ensureArduiBlokFolders()
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val json = JSONObject().apply {
                put("serverMode", prefs.getString(KEY_SERVER_MODE, MODE_MAIN))
                put("backupHost", prefs.getString(KEY_BACKUP_HOST, ""))
                put("backupPort", prefs.getString(KEY_BACKUP_PORT, ""))
                put("backupUrl", prefs.getString(KEY_BACKUP_URL, ""))
            }
            val cfgFile = File(File(getArduiBlokRootDir(), "config"), "server_config.json")
            cfgFile.writeText(json.toString(2))
        } catch (_: Exception) {}
    }

    private fun loadServerConfigFromFileIfNeeded() {
        if (!hasStoragePermission()) return
        try {
            val cfgFile = File(File(getArduiBlokRootDir(), "config"), "server_config.json")
            if (!cfgFile.exists()) {
                saveServerConfigToFile()
                return
            }
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (prefs.getString(KEY_BACKUP_URL, "").isNullOrEmpty()) {
                val json = JSONObject(cfgFile.readText())
                prefs.edit()
                    .putString(KEY_SERVER_MODE, json.optString("serverMode", MODE_MAIN))
                    .putString(KEY_BACKUP_HOST, json.optString("backupHost", ""))
                    .putString(KEY_BACKUP_PORT, json.optString("backupPort", ""))
                    .putString(KEY_BACKUP_URL, json.optString("backupUrl", ""))
                    .apply()
            }
        } catch (_: Exception) {}
    }

    private fun resolveSubfolderForFile(filename: String): String {
        val lower = filename.lowercase()
        return when {
            lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") ||
                lower.endsWith(".svg") || lower.endsWith(".webp") || lower.contains("robot") -> "desain-robot"
            lower.endsWith(".json") && lower.contains("config") -> "config"
            else -> "program"
        }
    }

    private fun saveFileToArduiBlokStorage(rawFilename: String, dataUrlOrBase64: String) {
        val safeName = rawFilename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "arduiblok_file.bin" }
        val base64Part = if (dataUrlOrBase64.contains(",")) {
            dataUrlOrBase64.substringAfter(",")
        } else {
            dataUrlOrBase64
        }

        if (!hasStoragePermission()) {
            pendingSaveFilename = safeName
            pendingSaveBase64 = base64Part
            runOnUiThread { requestStoragePermissionWithDialog() }
            return
        }

        try {
            ensureArduiBlokFolders()
            val subfolder = resolveSubfolderForFile(safeName)
            val targetDir = File(getArduiBlokRootDir(), subfolder)
            targetDir.mkdirs()
            val targetFile = File(targetDir, safeName)
            val bytes = Base64.decode(base64Part, Base64.DEFAULT)
            FileOutputStream(targetFile).use { it.write(bytes) }
            runOnUiThread {
                Toast.makeText(
                    this,
                    "Tersimpan di ArduiBlok/$subfolder/$safeName",
                    Toast.LENGTH_LONG
                ).show()
            }
        } catch (e: Exception) {
            runOnUiThread {
                Toast.makeText(this, "Gagal menyimpan file: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun flushPendingFileSave() {
        val name = pendingSaveFilename ?: return
        val data = pendingSaveBase64 ?: return
        pendingSaveFilename = null
        pendingSaveBase64 = null
        saveFileToArduiBlokStorage(name, data)
    }

    private fun injectBlobDownloadInterceptor() {
        val js = """
            (function() {
              if (window.__arduiblokBlobHooked) return;
              window.__arduiblokBlobHooked = true;
              var origClick = HTMLAnchorElement.prototype.click;
              HTMLAnchorElement.prototype.click = function() {
                try {
                  var href = this.getAttribute('href') || this.href || '';
                  var dl = this.getAttribute('download') || this.download || '';
                  if (dl) window.__arduiblokLastDownloadName = dl;
                  if (window.ArduiBlokAndroidStorage && (href.indexOf('blob:') === 0 || href.indexOf('data:') === 0)) {
                    var anchor = this;
                    var args = arguments;
                    var fname = dl || ('arduiblok_' + Date.now() + '.bin');
                    if (href.indexOf('data:') === 0) {
                      window.ArduiBlokAndroidStorage.saveBase64File(fname, href);
                      return;
                    }
                    fetch(href).then(function(r) { return r.blob(); }).then(function(blob) {
                      var reader = new FileReader();
                      reader.onloadend = function() {
                        if (reader.result) {
                          window.ArduiBlokAndroidStorage.saveBase64File(fname, reader.result);
                        }
                      };
                      reader.readAsDataURL(blob);
                    }).catch(function() {
                      origClick.apply(anchor, args);
                    });
                    return;
                  }
                } catch (e) {}
                return origClick.apply(this, arguments);
              };
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    private fun handleBlobOrDataDownload(url: String, contentDisposition: String?, mimetype: String?) {
        val guessed = URLUtil.guessFileName(url, contentDisposition, mimetype)
        val js = """
            (function() {
              var u = ${JSONObject.quote(url)};
              var fname = window.__arduiblokLastDownloadName || ${JSONObject.quote(guessed)};
              if (!window.ArduiBlokAndroidStorage) return;
              if (u.indexOf('data:') === 0) {
                window.ArduiBlokAndroidStorage.saveBase64File(fname, u);
                return;
              }
              fetch(u).then(function(r) { return r.blob(); }).then(function(blob) {
                var reader = new FileReader();
                reader.onloadend = function() {
                  if (reader.result) {
                    window.ArduiBlokAndroidStorage.saveBase64File(fname, reader.result);
                  }
                };
                reader.readAsDataURL(blob);
              });
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    inner class AndroidStorageBridge {
        @JavascriptInterface
        fun saveBase64File(filename: String, dataUrlOrBase64: String) {
            saveFileToArduiBlokStorage(filename, dataUrlOrBase64)
        }
    }

    // ── In-App OTA Self-Update via GitHub Releases ────────────
    private fun getInstalledVersionName(): String {
        return try {
            val pInfo = packageManager.getPackageInfo(packageName, 0)
            pInfo.versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }
    }

    private fun isNewerVersion(remoteRaw: String, localRaw: String): Boolean {
        val rParts = remoteRaw.trimStart('v', 'V').split('.').map { it.toIntOrNull() ?: 0 }
        val lParts = localRaw.trimStart('v', 'V').split('.').map { it.toIntOrNull() ?: 0 }
        val maxLen = maxOf(rParts.size, lParts.size)
        for (i in 0 until maxLen) {
            val r = if (i < rParts.size) rParts[i] else 0
            val l = if (i < lParts.size) lParts[i] else 0
            if (r > l) return true
            if (r < l) return false
        }
        return false
    }

    private fun checkAppUpdate(manual: Boolean) {
        if (manual) {
            Toast.makeText(this, "Memeriksa pembaruan aplikasi...", Toast.LENGTH_SHORT).show()
        }
        thread {
            try {
                val conn = (URL(GITHUB_LATEST_RELEASE_API).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 6000
                    readTimeout = 6000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "ArduiBlok-Android")
                }
                if (conn.responseCode != 200) {
                    if (manual) {
                        runOnUiThread {
                            Toast.makeText(this, "Belum ada rilis update di GitHub.", Toast.LENGTH_SHORT).show()
                        }
                    }
                    return@thread
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(body)
                val remoteTag = json.optString("tag_name", "").trim()
                val remoteVer = remoteTag.trimStart('v', 'V')
                val localVer = getInstalledVersionName()
                val assets = json.optJSONArray("assets")
                var apkUrl = ""
                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val asset = assets.optJSONObject(i) ?: continue
                        val name = asset.optString("name", "")
                        if (name.endsWith(".apk", ignoreCase = true)) {
                            apkUrl = asset.optString("browser_download_url", "")
                            break
                        }
                    }
                }

                if (remoteVer.isNotEmpty() && apkUrl.isNotEmpty() && isNewerVersion(remoteVer, localVer)) {
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed) {
                            showStyledUpdateDialog(localVer, remoteVer, apkUrl)
                        }
                    }
                } else if (manual) {
                    runOnUiThread {
                        Toast.makeText(this, "Aplikasi sudah versi terbaru (v$localVer).", Toast.LENGTH_SHORT).show()
                    }
                }
            } catch (e: Exception) {
                if (manual) {
                    runOnUiThread {
                        Toast.makeText(this, "Gagal memeriksa update: ${e.message}", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun showStyledUpdateDialog(localVer: String, remoteVer: String, apkUrl: String) {
        val pal = getDialogPalette()
        val dialog = Dialog(this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(18))
            background = GradientDrawable().apply {
                setColor(pal.bgCard)
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), pal.border)
            }
        }

        // Header dengan Logo + Judul
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply {
                marginEnd = dp(12)
            }
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = "Update Aplikasi Tersedia"
            textSize = 16.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textPrimary)
        }
        val subTv = TextView(this).apply {
            text = "ArduiBlok Studio"
            textSize = 12f
            setTextColor(pal.textMuted)
        }
        titleCol.addView(titleTv)
        titleCol.addView(subTv)
        header.addView(logo)
        header.addView(titleCol)
        card.addView(header)

        // Kartu Perbandingan Versi
        val verBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(pal.bgInner)
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), pal.border)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(14)
                bottomMargin = dp(12)
            }
        }

        fun makeVerRow(label: String, value: String, highlight: Boolean): LinearLayout {
            return LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(3), 0, dp(3))
                val lTv = TextView(this@MainActivity).apply {
                    text = label
                    textSize = 13f
                    setTextColor(pal.textSecondary)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                }
                val vTv = TextView(this@MainActivity).apply {
                    text = value
                    textSize = 12.5f
                    setTypeface(null, Typeface.BOLD)
                    setPadding(dp(10), dp(3), dp(10), dp(3))
                    if (highlight) {
                        setTextColor(Color.WHITE)
                        background = GradientDrawable().apply {
                            setColor(pal.accent)
                            cornerRadius = dp(99).toFloat()
                        }
                    } else {
                        setTextColor(pal.textMuted)
                    }
                }
                addView(lTv)
                addView(vTv)
            }
        }

        verBox.addView(makeVerRow("Versi Terpasang", "v$localVer", false))
        verBox.addView(makeVerRow("Versi Terbaru", "v$remoteVer", true))
        card.addView(verBox)

        val descTv = TextView(this).apply {
            text = "Perbarui aplikasi sekarang untuk mendapatkan fitur dan perbaikan terbaru tanpa menghapus data Anda."
            textSize = 13f
            setTextColor(pal.textSecondary)
            setLineSpacing(dp(2).toFloat(), 1f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(16)
            }
        }
        card.addView(descTv)

        // Tombol Aksi
        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }
        val btnLater = TextView(this).apply {
            text = "Nanti"
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textSecondary)
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(10), dp(16), dp(10))
            background = GradientDrawable().apply {
                setColor(pal.bgBtnSec)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), pal.border)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(10) }
            setOnClickListener { dialog.dismiss() }
        }
        val btnUpdate = TextView(this).apply {
            text = "Update Sekarang"
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(dp(18), dp(10), dp(18), dp(10))
            background = GradientDrawable().apply {
                setColor(pal.accent)
                cornerRadius = dp(10).toFloat()
            }
            setOnClickListener {
                dialog.dismiss()
                downloadAndInstallApk(apkUrl, remoteVer)
            }
        }
        btnRow.addView(btnLater)
        btnRow.addView(btnUpdate)
        card.addView(btnRow)

        dialog.setContentView(card)
        dialog.window?.setLayout((resources.displayMetrics.widthPixels * 0.90).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT)
        dialog.show()
    }

    private fun downloadAndInstallApk(apkUrl: String, versionName: String) {
        val pal = getDialogPalette()
        val progressDialog = Dialog(this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setCancelable(false)
        }
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(20), dp(22), dp(22))
            background = GradientDrawable().apply {
                setColor(pal.bgCard)
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), pal.border)
            }
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) }
        }
        val titleTv = TextView(this).apply {
            text = "Mengunduh ArduiBlok v$versionName"
            textSize = 15.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.textPrimary)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        header.addView(logo)
        header.addView(titleTv)

        val statusText = TextView(this).apply {
            text = "Menyiapkan unduhan (0%)..."
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(pal.accentText)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        }
        val progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            isIndeterminate = false
            progressTintList = ColorStateList.valueOf(pal.accent)
            progressBackgroundTintList = ColorStateList.valueOf(pal.progressBg)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        container.addView(header)
        container.addView(statusText)
        container.addView(progressBar)

        progressDialog.setContentView(container)
        progressDialog.window?.setLayout((resources.displayMetrics.widthPixels * 0.88).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT)
        progressDialog.show()

        thread {
            try {
                val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "ArduiBlok-update.apk")
                if (apkFile.exists()) apkFile.delete()

                val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true
                    connectTimeout = 15000
                    readTimeout = 30000
                    setRequestProperty("User-Agent", "ArduiBlok-Android")
                }
                val totalBytes = conn.contentLengthLong
                var downloaded = 0L
                conn.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        val buf = ByteArray(8192)
                        var read: Int
                        while (input.read(buf).also { read = it } != -1) {
                            output.write(buf, 0, read)
                            downloaded += read
                            if (totalBytes > 0) {
                                val pct = ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 100)
                                runOnUiThread {
                                    progressBar.progress = pct
                                    statusText.text = "Mengunduh ArduiBlok v$versionName ($pct%)..."
                                }
                            }
                        }
                    }
                }

                runOnUiThread {
                    if (progressDialog.isShowing) progressDialog.dismiss()
                    installApkFile(apkFile)
                }
            } catch (e: Exception) {
                runOnUiThread {
                    if (progressDialog.isShowing) progressDialog.dismiss()
                    Toast.makeText(this, "Gagal mengunduh update: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun installApkFile(apkFile: File) {
        if (!apkFile.exists()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingInstallApkFile = apkFile
            AlertDialog.Builder(this)
                .setTitle("Izin Instalasi Diperlukan")
                .setMessage("Izinkan ArduiBlok untuk memasang pembaruan aplikasi di Pengaturan HP Anda.")
                .setPositiveButton("Buka Pengaturan") { _, _ ->
                    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    manageUnknownSourcesLauncher.launch(intent)
                }
                .setNegativeButton("Batal", null)
                .show()
            return
        }

        val apkUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(installIntent)
    }

    override fun onDestroy() {
        closeUsbSerial()
        try {
            unregisterReceiver(usbPermissionReceiver)
        } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun onNewData(data: ByteArray) {
        if (data.isEmpty()) return
        val b64 = Base64.encodeToString(data, Base64.NO_WRAP)
        runOnUiThread {
            webView.evaluateJavascript(
                "if(window.__arduiblokOnAndroidSerialData){window.__arduiblokOnAndroidSerialData('${b64}');}",
                null
            )
        }
    }

    override fun onRunError(e: Exception) {
        runOnUiThread {
            closeUsbSerial()
        }
    }

    private fun closeUsbSerial() {
        try {
            ioManager?.listener = null
            ioManager?.stop()
        } catch (_: Exception) {}
        ioManager = null

        try {
            serialPort?.close()
        } catch (_: Exception) {}
        serialPort = null

        try {
            usbConnection?.close()
        } catch (_: Exception) {}
        usbConnection = null
    }

    private fun notifyDeviceSelected(device: UsbDevice) {
        val payload = JSONObject().apply {
            put("ok", true)
            put("device", deviceToJson(device))
        }.toString()
        evalDeviceCallback(payload)
    }

    private fun notifyDeviceError(message: String, cancelled: Boolean) {
        val payload = JSONObject().apply {
            put("ok", false)
            put("error", message)
            put("cancelled", cancelled)
        }.toString()
        evalDeviceCallback(payload)
    }

    private fun evalDeviceCallback(jsonPayload: String) {
        val quoted = JSONObject.quote(jsonPayload)
        runOnUiThread {
            webView.evaluateJavascript(
                "if(window.__arduiblokOnAndroidDeviceSelected){window.__arduiblokOnAndroidDeviceSelected($quoted);}",
                null
            )
        }
    }

    private fun deviceToJson(device: UsbDevice): JSONObject {
        return JSONObject().apply {
            put("deviceId", device.deviceId)
            put("vendorId", device.vendorId)
            put("productId", device.productId)
            put("name", device.productName ?: "USB Serial (${device.vendorId}:${device.productId})")
        }
    }

    private fun requestPermissionForDriver(driver: UsbSerialDriver) {
        if (usbManager.hasPermission(driver.device)) {
            notifyDeviceSelected(driver.device)
            return
        }
        pendingPermissionDriver = driver
        val permIntent = Intent(ACTION_USB_PERMISSION).apply {
            setPackage(packageName)
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE
        } else {
            0
        }
        val pi = PendingIntent.getBroadcast(this, 0, permIntent, flags)
        usbManager.requestPermission(driver.device, pi)
    }

    inner class AndroidUsbBridge {

        @JavascriptInterface
        fun listDevices(): String {
            val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
            val arr = JSONArray()
            for (driver in drivers) {
                if (usbManager.hasPermission(driver.device)) {
                    arr.put(deviceToJson(driver.device))
                }
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun requestDevice() {
            runOnUiThread {
                val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
                if (drivers.isEmpty()) {
                    notifyDeviceError(
                        "Tidak ada board USB (CH340/CP2102/FTDI/Arduino) yang terdeteksi lewat OTG.",
                        cancelled = false
                    )
                    return@runOnUiThread
                }
                if (drivers.size == 1) {
                    requestPermissionForDriver(drivers[0])
                    return@runOnUiThread
                }
                val labels = drivers.map { d ->
                    val name = d.device.productName ?: "USB Serial"
                    "$name (VID:${d.device.vendorId} PID:${d.device.productId})"
                }.toTypedArray()

                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Pilih Perangkat USB OTG")
                    .setItems(labels) { _, which ->
                        requestPermissionForDriver(drivers[which])
                    }
                    .setOnCancelListener {
                        notifyDeviceError("Pemilihan perangkat USB dibatalkan.", cancelled = true)
                    }
                    .show()
            }
        }

        @JavascriptInterface
        fun openDevice(deviceId: Int, baudRate: Int): String {
            return try {
                closeUsbSerial()
                val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
                val driver = drivers.firstOrNull { it.device.deviceId == deviceId } ?: drivers.firstOrNull()
                    ?: return JSONObject().apply {
                        put("ok", false)
                        put("error", "Perangkat USB tidak ditemukan.")
                    }.toString()

                if (!usbManager.hasPermission(driver.device)) {
                    return JSONObject().apply {
                        put("ok", false)
                        put("error", "Izin USB OTG belum diberikan.")
                    }.toString()
                }

                val conn = usbManager.openDevice(driver.device)
                    ?: return JSONObject().apply {
                        put("ok", false)
                        put("error", "Gagal membuka koneksi USB ke perangkat.")
                    }.toString()

                val port = driver.ports.firstOrNull()
                    ?: run {
                        conn.close()
                        return JSONObject().apply {
                            put("ok", false)
                            put("error", "Port serial tidak tersedia pada perangkat ini.")
                        }.toString()
                    }

                port.open(conn)
                port.setParameters(
                    if (baudRate > 0) baudRate else 115200,
                    8,
                    UsbSerialPort.STOPBITS_1,
                    UsbSerialPort.PARITY_NONE
                )

                usbConnection = conn
                serialPort = port

                val manager = SerialInputOutputManager(port, this@MainActivity)
                ioManager = manager
                manager.start()

                JSONObject().apply { put("ok", true) }.toString()
            } catch (e: Exception) {
                closeUsbSerial()
                JSONObject().apply {
                    put("ok", false)
                    put("error", e.message ?: "Gagal membuka port USB serial.")
                }.toString()
            }
        }

        @JavascriptInterface
        fun setSignals(dtr: Boolean, rts: Boolean): Boolean {
            val port = serialPort ?: return false
            return try {
                port.dtr = dtr
                port.rts = rts
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun writeBase64(b64: String): Boolean {
            val port = serialPort ?: return false
            return try {
                val data = Base64.decode(b64, Base64.DEFAULT)
                if (data.isNotEmpty()) {
                    port.write(data, 2000)
                }
                true
            } catch (_: IOException) {
                false
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun closeDevice() {
            closeUsbSerial()
        }
    }
}
