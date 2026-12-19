package com.digitaltakhleeq.pos.core

import java.net.URI

/**
 * Which server addresses the setup screen accepts. Release builds talk to the API over HTTPS only:
 * the owner's password, the device key and every sale cross the shop's Wi-Fi, which anyone nearby
 * may share or spoof. Debug builds may use plain HTTP for a local development API (10.0.2.2, LAN).
 * The OS enforces the same rule (usesCleartextTraffic="false" in the release manifest); checking
 * here gives the owner a clear message instead of a vague network error.
 */
object ApiUrlPolicy {
    /** Null when the address is acceptable, otherwise a message for the owner. */
    fun problem(url: String, allowCleartext: Boolean): String? {
        val uri = runCatching { URI(url.trim()) }.getOrNull()
            ?: return "Enter a valid server address"
        val host = uri.host
        if (host.isNullOrBlank()) return "Enter a valid server address"
        if (uri.userInfo != null) return "The server address must not contain a user name or password"
        return when (uri.scheme?.lowercase()) {
            "https" -> null
            "http" -> if (allowCleartext) null else "The server address must start with https://"
            else -> "The server address must start with https://"
        }
    }
}
