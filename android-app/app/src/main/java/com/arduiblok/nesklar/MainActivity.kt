package com.arduiblok.nesklar

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.hoho.android.usbserial.util.SerialInputOutputManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

class MainActivity : AppCompatActivity(), SerialInputOutputManager.Listener {

    companion object {
        private const val ACTION_USB_PERMISSION = "com.arduiblok.nesklar.USB_PERMISSION"
    }

    private lateinit var webView: WebView
    private lateinit var usbManager: UsbManager

    private var serialPort: UsbSerialPort? = null
    private var usbConnection: UsbDeviceConnection? = null
    private var ioManager: SerialInputOutputManager? = null

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionDriver: UsbSerialDriver? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback ?: return@registerForActivityResult
        fileUploadCallback = null
        val results = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(results)
    }

    private val usbPermissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (ACTION_USB_PERMISSION != intent.action) return
            val driver = pendingPermissionDriver
            pendingPermissionDriver = null
            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            if (granted && driver != null) {
                notifyDeviceSelected(driver.device)
            } else {
                notifyDeviceError("Izin USB OTG ditolak oleh pengguna.", cancelled = false)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager

        val filter = IntentFilter(ACTION_USB_PERMISSION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(usbPermissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(usbPermissionReceiver, filter)
        }

        webView = WebView(this)
        setContentView(webView)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(AndroidUsbBridge(), "ArduiBlokAndroidUSB")

        webView.webViewClient = object : WebViewClient() {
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
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.startsWith("http://") || url.startsWith("https://")) {
                try {
                    val request = DownloadManager.Request(Uri.parse(url))
                    val filename = URLUtil.guessFileName(url, contentDisposition, mimetype)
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
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        webView.loadUrl(getString(R.string.arduiblok_url))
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
