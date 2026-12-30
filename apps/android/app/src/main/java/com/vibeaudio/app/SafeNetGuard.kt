package com.vibeaudio.app

import okhttp3.Dns
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException

/**
 * Shared public-network SSRF guard for OkHttp clients (`VibeDownloaderPlugin`, `VibeAudioWidgets`).
 * Blocks loopback, RFC1918, link-local, CGNAT (`100.64.0.0/10`), IPv6 ULA (`fc00::/7`),
 * 6to4, Teredo, NAT64 (`64:ff9b::/96`), IPv4-mapped/compatible IPv6, and multicast at DNS resolution time
 * so the validated `InetAddress` is passed straight to the socket (eliminates DNS-rebinding TOCTOU).
 */
object SafeNetGuard {
    fun isDisallowedAddress(addr: InetAddress): Boolean {
        if (addr.isLoopbackAddress || addr.isAnyLocalAddress || addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress || addr.isMulticastAddress
        ) return true
        val bytes = addr.address
        return when (addr) {
            is Inet4Address -> {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16
                b0 == 0 || b0 == 10 || b0 == 127 ||
                    (b0 == 100 && b1 in 64..127) ||
                    (b0 == 169 && b1 == 254) ||
                    (b0 == 172 && b1 in 16..31) ||
                    (b0 == 192 && b1 == 168)
            }
            is Inet6Address -> {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // fc00::/7 (Unique Local Address), 2002::/16 (6to4), 2001:0000::/32 (Teredo)
                if ((b0 and 0xFE) == 0xFC) return true
                if (b0 == 0x20 && b1 == 0x02) return true
                if (b0 == 0x20 && b1 == 0x01 && bytes[2] == 0.toByte() && bytes[3] == 0.toByte()) return true
                // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64) — also reject embedded private IPv4
                if (b0 == 0x00 && b1 == 0x64 && bytes[2] == 0xFF.toByte() && bytes[3] == 0x9B.toByte()) return true
                // ::ffff:a.b.c.d IPv4-mapped IPv6 and ::a.b.c.d IPv4-compatible IPv6
                val prefixZero = (0 until 10).all { bytes[it] == 0.toByte() }
                val isV4Mapped = prefixZero && bytes[10] == 0xFF.toByte() && bytes[11] == 0xFF.toByte()
                val isV4Compat = prefixZero && bytes[10] == 0.toByte() && bytes[11] == 0.toByte()
                if (isV4Mapped || isV4Compat) {
                    val v4 = InetAddress.getByAddress(bytes.copyOfRange(12, 16))
                    return isDisallowedAddress(v4)
                }
                false
            }
            else -> true
        }
    }

    val publicOnlyDns: Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val clean = hostname.trim().trimEnd('.').lowercase()
            if (clean.isEmpty() || clean == "localhost" || clean.endsWith(".local")) {
                throw UnknownHostException("Local host requests are blocked")
            }
            val resolved = Dns.SYSTEM.lookup(clean)
            val filtered = resolved.filter { !isDisallowedAddress(it) }
            if (filtered.isEmpty()) {
                throw UnknownHostException("Private network target blocked")
            }
            return filtered
        }
    }
}
