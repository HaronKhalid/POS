package com.digitaltakhleeq.pos.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

val ApiJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
}

/** The server answered with an error envelope. Network failures are plain IOExceptions. */
class ApiException(val status: Int, val code: String, override val message: String) : Exception(message)

@Serializable data class Tokens(val accessToken: String, val refreshToken: String, val expiresIn: Int)
@Serializable data class OrgRef(val id: String, val name: String)
@Serializable data class RoleRef(val key: String, val name: String)
@Serializable data class Membership(
    val membershipId: String,
    val organization: OrgRef,
    val role: RoleRef,
    val permissions: List<String>,
    val allBranches: Boolean,
    val branchIds: List<String>,
    val hasPin: Boolean,
)
@Serializable data class UserRef(val id: String, val fullName: String, val email: String? = null)
@Serializable data class Me(val user: UserRef, val memberships: List<Membership>)
@Serializable data class Branch(val id: String, val code: Int, val name: String, val status: String)
@Serializable data class RegisteredDevice(val id: String, val code: Int, val name: String)
@Serializable data class RegisterDeviceResponse(val device: RegisteredDevice, val deviceKey: String)
@Serializable data class DeviceSelf(val device: RegisteredDevice, val organization: OrgRef, val branch: BranchRef)
@Serializable data class BranchRef(val id: String, val code: Int, val name: String)
@Serializable data class CatalogProduct(
    val id: String,
    val name: String,
    val sku: String? = null,
    val unit: String,
    val decimalQuantity: Boolean,
    val sellingPrice: String,
    val status: String,
    val barcodes: List<String>,
    val syncSeq: Long,
)
@Serializable data class CatalogPage(val products: List<CatalogProduct>, val cursor: Long, val hasMore: Boolean)
@Serializable data class SaleResult(
    val clientTransactionId: String? = null,
    val status: String,
    val saleId: String? = null,
    val flags: List<String> = emptyList(),
    val errors: List<String> = emptyList(),
)
@Serializable data class UploadResponse(val results: List<SaleResult>)
@Serializable private data class ErrorBody(val error: ErrorDetail)
@Serializable private data class ErrorDetail(val code: String, val message: String)

/** Thin JSON client for the POS API (see the docs/api folder). All calls are blocking-free suspend functions. */
class ApiClient(private val baseUrl: () -> String) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json".toMediaType()

    private suspend fun <T> call(
        method: String,
        path: String,
        body: JsonElement? = null,
        headers: Map<String, String> = emptyMap(),
        parse: KSerializer<T>?,
    ): T? = withContext(Dispatchers.IO) {
        val url = baseUrl().trimEnd('/') + "/" + path.trimStart('/')
        val builder = Request.Builder().url(url)
        headers.forEach { (k, v) -> builder.header(k, v) }
        val reqBody = body?.toString()?.toRequestBody(jsonType)
        builder.method(method, reqBody ?: if (method == "POST" || method == "PUT") "".toRequestBody(jsonType) else null)
        http.newCall(builder.build()).execute().use { res ->
            val text = res.body.string()
            if (!res.isSuccessful) {
                val err = runCatching { ApiJson.decodeFromString(ErrorBody.serializer(), text).error }.getOrNull()
                throw ApiException(res.code, err?.code ?: "HTTP_${res.code}", err?.message ?: "Server error ${res.code}")
            }
            if (parse == null || text.isBlank()) null else ApiJson.decodeFromString(parse, text)
        }
    }

    private fun bearer(token: String) = mapOf("Authorization" to "Bearer $token")
    private fun device(key: String) = mapOf("X-Device-Key" to key)

    // --- Owner setup (signed in with email + password) --------------------------------------------
    suspend fun login(email: String, password: String): Tokens = call(
        "POST", "auth/login",
        buildJsonObject { put("email", email); put("password", password) },
        parse = Tokens.serializer(),
    )!!

    suspend fun me(token: String): Me = call("GET", "auth/me", headers = bearer(token), parse = Me.serializer())!!

    suspend fun branches(token: String, orgId: String): List<Branch> =
        call("GET", "organizations/$orgId/branches", headers = bearer(token), parse = ListSerializer(Branch.serializer()))!!

    suspend fun registerDevice(token: String, orgId: String, branchId: String, name: String): RegisterDeviceResponse = call(
        "POST", "organizations/$orgId/devices",
        buildJsonObject { put("branchId", branchId); put("name", name) },
        bearer(token), RegisterDeviceResponse.serializer(),
    )!!

    suspend fun setMyPin(token: String, orgId: String, pin: String) {
        call("PUT", "organizations/$orgId/me/pin", buildJsonObject { put("pin", pin) }, bearer(token), parse = null as KSerializer<Unit>?)
    }

    suspend fun logout(refreshToken: String) {
        call("POST", "auth/logout", buildJsonObject { put("refreshToken", refreshToken) }, parse = null as KSerializer<Unit>?)
    }

    // --- Device (X-Device-Key) --------------------------------------------------------------------
    suspend fun deviceSelf(key: String): DeviceSelf = call("GET", "device", headers = device(key), parse = DeviceSelf.serializer())!!

    suspend fun staff(key: String): List<StaffMember> =
        call("GET", "device/staff", headers = device(key), parse = ListSerializer(StaffMember.serializer()))!!

    /** Checks a cashier's PIN on the server. The tokens are not kept: the device key does the syncing. */
    suspend fun pinLogin(key: String, membershipId: String, pin: String): Tokens = call(
        "POST", "auth/pin-login",
        buildJsonObject { put("membershipId", membershipId); put("pin", pin) },
        device(key), Tokens.serializer(),
    )!!

    suspend fun catalog(key: String, since: Long, limit: Int = 500): CatalogPage =
        call("GET", "device/sync/catalog?since=$since&limit=$limit", headers = device(key), parse = CatalogPage.serializer())!!

    suspend fun uploadSales(key: String, sales: List<JsonObject>): UploadResponse = call(
        "POST", "device/sales",
        buildJsonObject { putJsonArray("sales") { sales.forEach { add(it) } } },
        device(key), UploadResponse.serializer(),
    )!!

    companion object {
        fun isNetworkError(e: Throwable) = e is IOException
    }
}
