package com.vibeaudio.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class SafeNetGuardTest {
    @Test
    fun blocksPrivateLoopbackCgnatUlaNat64AndMappedIpv4() {
        val blocked = listOf(
            "127.0.0.1",
            "10.0.0.1",
            "172.16.5.4",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fc00::1",
            "fd12:3456::1",
            "64:ff9b::127.0.0.1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.10"
        )
        for (ip in blocked) {
            val addr = InetAddress.getByName(ip)
            assertTrue("Expected blocked IP: $ip", SafeNetGuard.isDisallowedAddress(addr))
        }
    }

    @Test
    fun allowsPublicIpv4AndIpv6() {
        val allowed = listOf("1.1.1.1", "8.8.8.8", "2606:4700:4700::1111")
        for (ip in allowed) {
            val addr = InetAddress.getByName(ip)
            assertFalse("Expected allowed public IP: $ip", SafeNetGuard.isDisallowedAddress(addr))
        }
    }
}
