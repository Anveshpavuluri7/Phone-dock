package com.phonedock.panel

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkRequest
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray

/**
 * Full-screen desk panel. The UI is the shared HTML panel bundled in assets;
 * it connects to the desktop companion at ws://127.0.0.1:47810 (USB, via
 * `adb reverse`) or over Wi-Fi. This activity only adds what a web page
 * cannot do: keep the screen on, vibrate, rotate, discover computers.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var discovery: Discovery
    private val main = Handler(Looper.getMainLooper())
    private var netCallback: ConnectivityManager.NetworkCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        if (0 != applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) {
            WebView.setWebContentsDebuggingEnabled(true) // chrome://inspect while developing
        }

        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0b0d12"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = true
            // Marks requests as coming from the Phone Dock app (used for USB auto-trust).
            settings.userAgentString = settings.userAgentString + " PhoneDockApp/1.0"
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                // Never navigate away from the bundled panel.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    !request.url.toString().startsWith("file:///android_asset/")
                @Deprecated("Deprecated in Java")
                override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                    !url.startsWith("file:///android_asset/")
            }
            addJavascriptInterface(Bridge(), "PhoneDockNative")
        }
        setContentView(web)
        web.loadUrl("file:///android_asset/panel/index.html")

        discovery = Discovery(this)
        watchNetwork()
        hideSystemBars()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        discovery.start()
        hideSystemBars()
    }

    override fun onPause() {
        discovery.stop()
        web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        netCallback?.let { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) }
        web.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    // Back opens the panel menu instead of closing the dock by accident.
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("window.PhoneDock && PhoneDock.menu()", null)
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
        }
    }

    /** When Wi-Fi comes or goes (e.g. USB unplugged), nudge the panel to reconnect quickly. */
    private fun watchNetwork() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = reconnectSoon()
            override fun onLost(network: Network) = reconnectSoon()
        }
        try {
            cm.registerNetworkCallback(NetworkRequest.Builder().build(), cb)
            netCallback = cb
        } catch (_: Exception) {}
    }

    private fun reconnectSoon() {
        main.postDelayed({ web.evaluateJavascript("window.PhoneDock && PhoneDock.reconnect()", null) }, 1500)
    }

    private fun vibrator(): Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }

    /** Methods callable from the panel's JavaScript as window.PhoneDockNative.*. */
    inner class Bridge {
        @JavascriptInterface
        fun vibrate(patternJson: String) {
            val arr = try { JSONArray(patternJson) } catch (_: Exception) { JSONArray("[80]") }
            // JS pattern is [on, off, on, ...]; Android wants [delay, on, off, ...]
            val timings = LongArray(arr.length() + 1)
            for (i in 0 until arr.length()) timings[i + 1] = arr.optLong(i).coerceIn(0, 5000)
            val v = vibrator() ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createWaveform(timings, -1))
            } else {
                @Suppress("DEPRECATION")
                v.vibrate(timings, -1)
            }
        }

        @JavascriptInterface
        fun getDiscovered(): String = discovery.snapshot()

        @JavascriptInterface
        fun deviceName(): String {
            val custom = try { Settings.Global.getString(contentResolver, "device_name") } catch (_: Exception) { null }
            return custom ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        }

        @JavascriptInterface
        fun setOrientation(o: String) = main.post {
            requestedOrientation = when (o) {
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                "auto" -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
                else -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }
        }.let { }

        @JavascriptInterface
        fun setBrightness(level: Float) = main.post {
            window.attributes = window.attributes.apply { screenBrightness = level.coerceIn(0.01f, 1f) }
        }.let { }

        /** Screen pinning keeps the panel in front; Android asks you to confirm. */
        @JavascriptInterface
        fun pin() = main.post { try { startLockTask() } catch (_: Exception) {} }.let { }

        /** Briefly wake the screen for an alert (if it was dimmed by the system). */
        @JavascriptInterface
        fun wake() {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isInteractive) return
            @Suppress("DEPRECATION")
            val wl = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "phonedock:alert")
            wl.acquire(10_000)
        }
    }
}
