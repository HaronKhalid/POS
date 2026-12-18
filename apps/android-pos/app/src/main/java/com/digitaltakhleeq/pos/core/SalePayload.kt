package com.digitaltakhleeq.pos.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

/** The upload body for one sale, exactly as POST /device/sales expects (docs/api/sales-inventory.md). */
object SalePayload {
    /** Always with seconds, milliseconds and offset: 2026-12-18T22:40:00.000+05:00. */
    private val WIRE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSXXX")

    fun receiptNumber(branchCode: Int, deviceCode: Int, sequence: Long) =
        "B%02d-D%02d-%06d".format(branchCode, deviceCode, sequence)

    fun build(
        clientTransactionId: String,
        receiptNumber: String,
        cashierMembershipId: String,
        soldAt: OffsetDateTime,
        lines: List<CartLine>,
        tenderedPaisa: Long,
    ): JsonObject {
        val totals = Checkout.totals(lines)
        return buildJsonObject {
            put("clientTransactionId", clientTransactionId)
            put("receiptNumber", receiptNumber)
            put("cashierMembershipId", cashierMembershipId)
            put("soldAt", soldAt.format(WIRE_TIME))
            putJsonArray("items") {
                lines.forEach { l ->
                    add(
                        buildJsonObject {
                            put("productId", l.productId)
                            l.barcode?.let { put("barcode", it) }
                            put("quantity", Money.formatMilli(l.quantityMilli))
                            put("unitPrice", Money.formatPaisa(l.unitPricePaisa))
                            l.amountEnteredPaisa?.let { put("amountEntered", Money.formatPaisa(it)) }
                            put("discountAmount", Money.formatPaisa(l.discountPaisa))
                        },
                    )
                }
            }
            putJsonArray("payments") {
                add(
                    buildJsonObject {
                        put("method", "cash")
                        put("amount", Money.formatPaisa(totals.grandTotalPaisa))
                        put("tendered", Money.formatPaisa(tenderedPaisa))
                    },
                )
            }
            putJsonObject("totals") {
                put("subtotal", Money.formatPaisa(totals.subtotalPaisa))
                put("discountTotal", Money.formatPaisa(totals.discountPaisa))
                put("taxTotal", "0.00")
                put("grandTotal", Money.formatPaisa(totals.grandTotalPaisa))
                put("paidTotal", Money.formatPaisa(totals.grandTotalPaisa))
                put("changeDue", Money.formatPaisa(tenderedPaisa - totals.grandTotalPaisa))
            }
        }
    }
}
