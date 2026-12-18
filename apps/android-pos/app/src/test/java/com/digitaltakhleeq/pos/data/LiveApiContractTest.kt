package com.digitaltakhleeq.pos.data

import com.digitaltakhleeq.pos.core.Barcodes
import com.digitaltakhleeq.pos.core.CartLine
import com.digitaltakhleeq.pos.core.Money
import com.digitaltakhleeq.pos.core.SalePayload
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.time.OffsetDateTime
import java.util.UUID

/**
 * The phone's API client and sale payloads against a real, running API: the phone and the server
 * must agree on every field and every paisa. Runs only when POS_API_URL is set, e.g.
 *   POS_API_URL=http://localhost:3000/api/v1/ ./gradlew testDebugUnitTest
 */
class LiveApiContractTest {
    private val base = System.getenv("POS_API_URL")
    private val http = OkHttpClient()

    private fun raw(path: String, body: JsonObject, token: String? = null): JsonObject {
        val req = Request.Builder()
            .url(base!!.trimEnd('/') + "/" + path)
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .apply { token?.let { header("Authorization", "Bearer $it") } }
            .build()
        http.newCall(req).execute().use { res ->
            val text = res.body.string()
            check(res.isSuccessful) { "$path → ${res.code}: $text" }
            return ApiJson.parseToJsonElement(text).jsonObject
        }
    }

    @Test
    fun phoneBuiltSalesAreAcceptedExactlyOnce() = runBlocking {
        assumeTrue("set POS_API_URL to run against a live API", !base.isNullOrBlank())
        val api = ApiClient { base!! }
        val email = "android-contract-${UUID.randomUUID()}@example.test"
        raw("auth/register", buildJsonObject {
            put("fullName", "Contract Owner"); put("email", email); put("password", "contract-pass-1"); put("shopName", "Contract Store")
        })

        // The owner setup flow, as the app does it.
        val tokens = api.login(email, "contract-pass-1")
        val me = api.me(tokens.accessToken)
        val shop = me.memberships.single { "devices.manage" in it.permissions }
        val branch = api.branches(tokens.accessToken, shop.organization.id).single()
        api.setMyPin(tokens.accessToken, shop.organization.id, "2580")
        val reg = api.registerDevice(tokens.accessToken, shop.organization.id, branch.id, "Contract phone")
        val self = api.deviceSelf(reg.deviceKey)
        val cashier = api.staff(reg.deviceKey).single()
        api.pinLogin(reg.deviceKey, cashier.membershipId, "2580")

        fun product(body: JsonObject) = raw("organizations/${shop.organization.id}/products", body, tokens.accessToken)["id"]!!.jsonPrimitive.content
        val milk = product(buildJsonObject {
            put("name", "Milk"); put("unit", "piece"); put("sellingPrice", "250")
            putJsonArray("barcodes") { add(kotlinx.serialization.json.JsonPrimitive("036000291452")) }
        })
        val sugar = product(buildJsonObject { put("name", "Sugar"); put("unit", "kg"); put("sellingPrice", "160") })
        val dates = product(buildJsonObject { put("name", "Dates"); put("unit", "kg"); put("sellingPrice", "99.99") })

        // Catalogue feed with the device key, and offline barcode normalisation agreeing with the server.
        val page = api.catalog(reg.deviceKey, 0)
        assertEquals(setOf("Milk", "Sugar", "Dates"), page.products.map { it.name }.toSet())
        assertEquals(listOf(Barcodes.normalize("036000291452")), page.products.single { it.name == "Milk" }.barcodes)

        val lines = listOf(
            CartLine(milk, "Milk", "piece", false, 25000, 2000, barcode = "0036000291452"),
            CartLine.byAmount(sugar, "Sugar", "kg", 16000, 20000), // Rs 200 → 1.250 kg
            CartLine(dates, "Dates", "kg", true, 9999, 1333), // 1.333 kg × 99.99 = 133.29 (half-up)
        )
        val sales = (1L..3L).map { n ->
            SalePayload.build(
                UUID.randomUUID().toString(),
                SalePayload.receiptNumber(self.branch.code, self.device.code, n),
                cashier.membershipId,
                OffsetDateTime.now(),
                lines,
                tenderedPaisa = 100_000,
            )
        }
        assertEquals("833.29", sales[0]["totals"]!!.jsonObject["grandTotal"]!!.jsonPrimitive.content)

        val first = api.uploadSales(reg.deviceKey, sales)
        assertEquals(first.results.toString(), listOf("accepted", "accepted", "accepted"), first.results.map { it.status })
        // Stock was never entered, so the server accepts the sales but flags negative stock.
        assertEquals(listOf("negative_stock"), first.results[0].flags)

        val retry = api.uploadSales(reg.deviceKey, sales)
        assertEquals(listOf("duplicate", "duplicate", "duplicate"), retry.results.map { it.status })
        assertEquals(first.results.map { it.saleId }, retry.results.map { it.saleId })

        // A wrong PIN is a 401 the app understands.
        val wrong = runCatching { api.pinLogin(reg.deviceKey, cashier.membershipId, "0000") }.exceptionOrNull()
        assertEquals(401, (wrong as ApiException).status)
        assertEquals("Rs 833.29", Money.display(833_29))
    }
}
