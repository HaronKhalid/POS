package com.digitaltakhleeq.pos.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

/** AES-GCM with a key that never leaves the Android Keystore. Output: base64(iv ‖ ciphertext). */
private object KeystoreCipher {
    private const val ALIAS = "dtpos_main"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    fun encrypt(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        return Base64.encodeToString(c.iv + c.doFinal(plain.toByteArray()), Base64.NO_WRAP)
    }

    fun decrypt(encoded: String): String? = runCatching {
        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        String(c.doFinal(bytes, 12, bytes.size - 12))
    }.getOrNull()
}

@Serializable
data class DeviceInfo(
    val deviceId: String,
    val deviceCode: Int,
    val deviceName: String,
    val organizationId: String,
    val organizationName: String,
    val branchId: String,
    val branchCode: Int,
    val branchName: String,
)

@Serializable
data class StaffMember(val membershipId: String, val fullName: String, val roleKey: String)

/**
 * Small on-device settings. Secrets (device key, PIN verifiers) are encrypted with the Keystore key.
 * Nothing here is backed up (data_extraction_rules.xml).
 */
class SecureStore(context: Context) {
    private val prefs = context.getSharedPreferences("dtpos", Context.MODE_PRIVATE)

    var apiUrl: String?
        get() = prefs.getString("api_url", null)
        set(v) = prefs.edit().putString("api_url", v).apply()

    var deviceKey: String?
        get() = prefs.getString("device_key", null)?.let(KeystoreCipher::decrypt)
        set(v) = prefs.edit().putString("device_key", v?.let(KeystoreCipher::encrypt)).apply()

    var deviceInfo: DeviceInfo?
        get() = prefs.getString("device_info", null)?.let { runCatching { ApiJson.decodeFromString(DeviceInfo.serializer(), it) }.getOrNull() }
        set(v) = prefs.edit().putString("device_info", v?.let { ApiJson.encodeToString(DeviceInfo.serializer(), it) }).apply()

    /** Last staff list from the server, so the PIN screen works offline. */
    var staff: List<StaffMember>
        get() = prefs.getString("staff", null)
            ?.let { runCatching { ApiJson.decodeFromString(ListSerializer(StaffMember.serializer()), it) }.getOrNull() }
            ?: emptyList()
        set(v) = prefs.edit().putString("staff", ApiJson.encodeToString(ListSerializer(StaffMember.serializer()), v)).apply()

    val isRegistered: Boolean get() = deviceInfo != null && deviceKey != null

    // --- Offline PIN (ADR-004) ------------------------------------------------------------------
    // After a cashier signs in online on this phone, a salted PBKDF2 verifier of the PIN is kept
    // (encrypted), so switching cashier keeps working offline. The server's PIN hash never leaves it.

    fun savePinVerifier(membershipId: String, pin: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val value = Base64.encodeToString(salt, Base64.NO_WRAP) + ":" + Base64.encodeToString(pbkdf2(pin, salt), Base64.NO_WRAP)
        prefs.edit().putString("pin_$membershipId", KeystoreCipher.encrypt(value)).apply()
    }

    fun hasPinVerifier(membershipId: String) = prefs.contains("pin_$membershipId")

    fun checkPin(membershipId: String, pin: String): Boolean {
        val stored = prefs.getString("pin_$membershipId", null)?.let(KeystoreCipher::decrypt) ?: return false
        val (salt, hash) = stored.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
        return MessageDigest.isEqual(pbkdf2(pin, salt), hash)
    }

    fun forgetPin(membershipId: String) = prefs.edit().remove("pin_$membershipId").apply()

    /** Local lockout, mirrors the server: 5 wrong PINs → 15 minutes. Returns lock end or null. */
    fun lockedUntil(membershipId: String): Long? =
        prefs.getLong("pinlock_$membershipId", 0).takeIf { it > System.currentTimeMillis() }

    fun recordPinFailure(membershipId: String) {
        val fails = prefs.getInt("pinfail_$membershipId", 0) + 1
        val e = prefs.edit()
        if (fails >= 5) {
            e.putLong("pinlock_$membershipId", System.currentTimeMillis() + 15 * 60_000).putInt("pinfail_$membershipId", 0)
        } else {
            e.putInt("pinfail_$membershipId", fails)
        }
        e.apply()
    }

    fun clearPinFailures(membershipId: String) =
        prefs.edit().remove("pinfail_$membershipId").remove("pinlock_$membershipId").apply()

    /** Unregister this phone: removes the device key and every cached secret. */
    fun clearDevice() = prefs.edit().clear().apply()

    private fun pbkdf2(pin: String, salt: ByteArray): ByteArray =
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(pin.toCharArray(), salt, 60_000, 256))
            .encoded
}
