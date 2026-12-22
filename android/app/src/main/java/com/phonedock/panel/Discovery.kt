package com.phonedock.panel

import android.content.Context
import android.net.wifi.WifiManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.SocketTimeoutException

/**
 * Listens for the companion's UDP beacons ("PHONEDOCK1 {json}") on the local
 * Wi-Fi so the phone can list computers without typing an IP address.
 */
class Discovery(context: Context) {
    private val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    private var lock: WifiManager.MulticastLock? = null
    private val found = LinkedHashMap<String, Pair<JSONObject, Long>>()
    @Volatile private var running = false
    private var thread: Thread? = null

    fun start() {
        if (running) return
        running = true
        lock = wifi.createMulticastLock("phonedock-discovery").apply {
            setReferenceCounted(false)
            try { acquire() } catch (_: Exception) {}
        }
        thread = Thread {
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    soTimeout = 2000
                    bind(InetSocketAddress(PORT))
                }
                val buf = ByteArray(2048)
                while (running) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        socket.receive(pkt)
                        val text = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                        if (!text.startsWith("PHONEDOCK1 ")) continue
                        val json = JSONObject(text.substring(11))
                        // Trust the packet's source address over what it claims.
                        json.put("ip", pkt.address.hostAddress)
                        synchronized(found) { found[json.optString("ip")] = json to System.currentTimeMillis() }
                    } catch (_: SocketTimeoutException) {
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            } finally {
                socket?.close()
            }
        }.apply { isDaemon = true; name = "phonedock-discovery"; start() }
    }

    fun stop() {
        running = false
        try { lock?.release() } catch (_: Exception) {}
    }

    /** Computers seen in the last 10 seconds, as a JSON array string. */
    fun snapshot(): String {
        val now = System.currentTimeMillis()
        val arr = JSONArray()
        synchronized(found) {
            found.entries.removeAll { now - it.value.second > 10_000 }
            for ((_, v) in found) {
                val o = v.first
                arr.put(JSONObject().put("ip", o.optString("ip")).put("port", o.optInt("port", 47810)).put("name", o.optString("name", "Computer")))
            }
        }
        return arr.toString()
    }

    companion object { const val PORT = 47811 }
}
