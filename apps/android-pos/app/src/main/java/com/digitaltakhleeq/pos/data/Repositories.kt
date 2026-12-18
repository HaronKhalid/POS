package com.digitaltakhleeq.pos.data

import androidx.room.withTransaction
import com.digitaltakhleeq.pos.core.CartLine
import com.digitaltakhleeq.pos.core.Checkout
import com.digitaltakhleeq.pos.core.Money
import com.digitaltakhleeq.pos.core.SalePayload
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.UUID

/** Keeps the offline catalogue in step with the server's change feed (docs/api/catalog.md). */
class CatalogRepository(private val db: LocalDb, private val api: ApiClient, private val store: SecureStore) {
    private val mutex = Mutex()

    suspend fun sync() = mutex.withLock {
        val key = store.deviceKey ?: return@withLock
        var cursor = db.kv().get(CURSOR)?.toLong() ?: 0L
        while (true) {
            val page = api.catalog(key, cursor)
            db.withTransaction {
                if (page.products.isNotEmpty()) {
                    db.catalog().upsertProducts(
                        page.products.map {
                            ProductEntity(
                                id = it.id,
                                name = it.name,
                                sku = it.sku,
                                unit = it.unit,
                                decimalQuantity = it.decimalQuantity,
                                sellingPricePaisa = Money.parsePaisa(it.sellingPrice) ?: 0,
                                active = it.status == "active",
                                syncSeq = it.syncSeq,
                            )
                        },
                    )
                    db.catalog().deleteBarcodesFor(page.products.map { it.id })
                    db.catalog().insertBarcodes(page.products.flatMap { p -> p.barcodes.map { BarcodeEntity(it, p.id) } })
                }
                // The cursor is saved with the rows it covers: a crash never skips a change.
                db.kv().put(KvEntity(CURSOR, page.cursor.toString()))
            }
            cursor = page.cursor
            if (!page.hasMore) break
        }
    }

    fun search(text: String) = db.catalog().search(
        q = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_"),
        raw = text.trim(),
    )

    suspend fun byBarcode(code: String) = db.catalog().byBarcode(code)

    companion object { private const val CURSOR = "catalog_cursor" }
}

/** Records sales into the outbox and uploads them exactly once (docs/api/sales-inventory.md). */
class SalesRepository(private val db: LocalDb, private val api: ApiClient, private val store: SecureStore) {
    private val uploadMutex = Mutex()

    /** Saves the sale locally (the receipt is real from this moment) and returns it. */
    suspend fun record(lines: List<CartLine>, tenderedPaisa: Long, cashier: StaffMember): SaleEntity {
        val problems = Checkout.validate(lines, tenderedPaisa)
        require(problems.isEmpty()) { problems.joinToString("\n") }
        val info = requireNotNull(store.deviceInfo)
        val totals = Checkout.totals(lines)
        val id = UUID.randomUUID().toString()
        val soldAt = OffsetDateTime.now(ZoneId.systemDefault())

        return db.withTransaction {
            // Receipt counter lives in the same transaction as the sale: never reused, never skipped twice.
            val next = (db.kv().get(RECEIPT_SEQ)?.toLong() ?: 0L) + 1
            db.kv().put(KvEntity(RECEIPT_SEQ, next.toString()))
            val receipt = SalePayload.receiptNumber(info.branchCode, info.deviceCode, next)
            val payload = SalePayload.build(id, receipt, cashier.membershipId, soldAt, lines, tenderedPaisa)
            val sale = SaleEntity(
                clientTransactionId = id,
                receiptNumber = receipt,
                cashierMembershipId = cashier.membershipId,
                cashierName = cashier.fullName,
                soldAt = soldAt.toInstant().toEpochMilli(),
                grandTotalPaisa = totals.grandTotalPaisa,
                tenderedPaisa = tenderedPaisa,
                itemCount = lines.size,
                summary = lines.joinToString(", ") { "${it.name} × ${Money.displayQty(it.quantityMilli)}" }.take(300),
                payloadJson = payload.toString(),
                status = "PENDING",
            )
            db.sales().insert(sale)
            sale
        }
    }

    /** Uploads everything pending, 50 at a time. Network errors propagate so the worker retries. */
    suspend fun uploadPending() = uploadMutex.withLock {
        val key = store.deviceKey ?: return@withLock
        while (true) {
            val batch = db.sales().pending(50)
            if (batch.isEmpty()) break
            val res = api.uploadSales(key, batch.map { ApiJson.decodeFromString(JsonObject.serializer(), it.payloadJson) })
            res.results.zip(batch).forEach { (r, sale) ->
                when (r.status) {
                    "accepted", "duplicate" -> db.sales().markResult(
                        sale.clientTransactionId, "SYNCED", r.saleId, r.flags.joinToString(",").ifEmpty { null }, null,
                    )
                    else -> db.sales().markResult(
                        sale.clientTransactionId, "REJECTED", null, null, r.errors.joinToString("\n"),
                    )
                }
            }
            if (batch.size < 50) break
        }
    }

    fun since(fromMillis: Long) = db.sales().since(fromMillis)
    fun pendingCount() = db.sales().pendingCount()

    companion object {
        private const val RECEIPT_SEQ = "receipt_seq"
        fun startOfToday(): Long =
            Instant.now().atZone(ZoneId.systemDefault()).toLocalDate().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
    }
}
