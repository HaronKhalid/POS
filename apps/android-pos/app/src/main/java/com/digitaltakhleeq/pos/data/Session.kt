package com.digitaltakhleeq.pos.data

import android.os.Build
import com.digitaltakhleeq.pos.BuildConfig
import com.digitaltakhleeq.pos.core.ApiUrlPolicy
import java.io.IOException

sealed interface PinResult {
    data object Ok : PinResult
    data object Wrong : PinResult
    data class Locked(val untilMillis: Long?) : PinResult
    /** Offline and this cashier has never signed in on this phone while online. */
    data object NeedsOnlineFirst : PinResult
    data class Error(val message: String) : PinResult
}

/** Cashier PIN switching (ADR-004): online check when possible, local verifier when offline. */
class StaffSession(private val api: ApiClient, private val store: SecureStore) {

    suspend fun refreshStaff(): List<StaffMember> {
        val key = store.deviceKey ?: return store.staff
        return try {
            api.staff(key).also { store.staff = it }
        } catch (e: IOException) {
            store.staff
        }
    }

    suspend fun signIn(member: StaffMember, pin: String): PinResult {
        store.lockedUntil(member.membershipId)?.let { return PinResult.Locked(it) }
        val key = store.deviceKey ?: return PinResult.Error("This phone is not registered")
        return try {
            api.pinLogin(key, member.membershipId, pin)
            store.savePinVerifier(member.membershipId, pin)
            store.clearPinFailures(member.membershipId)
            PinResult.Ok
        } catch (e: ApiException) {
            when (e.status) {
                401 -> {
                    // Wrong PIN, or the cashier was removed from this branch: drop the offline verifier.
                    store.forgetPin(member.membershipId)
                    store.recordPinFailure(member.membershipId)
                    PinResult.Wrong
                }
                429 -> PinResult.Locked(null)
                else -> PinResult.Error(e.message)
            }
        } catch (e: IOException) {
            if (!store.hasPinVerifier(member.membershipId)) return PinResult.NeedsOnlineFirst
            if (store.checkPin(member.membershipId, pin)) {
                store.clearPinFailures(member.membershipId)
                PinResult.Ok
            } else {
                store.recordPinFailure(member.membershipId)
                PinResult.Wrong
            }
        }
    }
}

/** One-time phone registration by the owner (docs/api/identity.md, "Android sign-in flow"). */
class DeviceSetup(private val api: ApiClient, private val store: SecureStore) {
    data class SignedIn(val tokens: Tokens, val me: Me) {
        /** Shops where this person may register devices. */
        val shops get() = me.memberships.filter { "devices.manage" in it.permissions }
    }

    suspend fun signIn(apiUrl: String, email: String, password: String): SignedIn {
        // Never send the owner's password over plain HTTP in a release build (security review SEC-13).
        ApiUrlPolicy.problem(apiUrl, allowCleartext = BuildConfig.DEBUG)?.let { throw IllegalArgumentException(it) }
        store.apiUrl = apiUrl.trim().let { if (it.endsWith("/")) it else "$it/" }
        val tokens = api.login(email.trim(), password)
        return SignedIn(tokens, api.me(tokens.accessToken))
    }

    suspend fun branches(s: SignedIn, membership: Membership) =
        api.branches(s.tokens.accessToken, membership.organization.id).filter { it.status == "active" }

    /** Registers this phone, keeps the device key, and signs the owner out again. */
    suspend fun register(s: SignedIn, membership: Membership, branch: Branch, ownerPin: String?) {
        val token = s.tokens.accessToken
        val orgId = membership.organization.id
        if (ownerPin != null) api.setMyPin(token, orgId, ownerPin)
        val name = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(40)
        val reg = api.registerDevice(token, orgId, branch.id, name)
        val self = api.deviceSelf(reg.deviceKey)
        store.deviceKey = reg.deviceKey
        store.deviceInfo = DeviceInfo(
            deviceId = self.device.id,
            deviceCode = self.device.code,
            deviceName = self.device.name,
            organizationId = self.organization.id,
            organizationName = self.organization.name,
            branchId = self.branch.id,
            branchCode = self.branch.code,
            branchName = self.branch.name,
        )
        store.staff = api.staff(reg.deviceKey)
        // The owner's own session is not needed on the counter phone.
        runCatching { api.logout(s.tokens.refreshToken) }
    }
}
