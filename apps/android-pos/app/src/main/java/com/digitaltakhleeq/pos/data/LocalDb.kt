package com.digitaltakhleeq.pos.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

/** Offline copy of the shop's catalogue (selling price only; devices never get cost). */
@Entity(tableName = "products", indices = [Index("name")])
data class ProductEntity(
    @PrimaryKey val id: String,
    val name: String,
    val sku: String?,
    val unit: String,
    val decimalQuantity: Boolean,
    val sellingPricePaisa: Long,
    val active: Boolean,
    val syncSeq: Long,
)

@Entity(tableName = "barcodes", indices = [Index("productId")])
data class BarcodeEntity(@PrimaryKey val barcode: String, val productId: String)

@Entity(tableName = "kv")
data class KvEntity(@PrimaryKey val key: String, val value: String)

/**
 * The outbox (ADR-005). A sale is written here before the receipt is shown and stays until the
 * server answers. `payloadJson` is the exact upload body, so retries send the same sale.
 */
@Entity(tableName = "sales", indices = [Index("soldAt"), Index("status")])
data class SaleEntity(
    @PrimaryKey val clientTransactionId: String,
    val receiptNumber: String,
    val cashierMembershipId: String,
    val cashierName: String,
    val soldAt: Long,
    val grandTotalPaisa: Long,
    val tenderedPaisa: Long,
    val itemCount: Int,
    val summary: String,
    val payloadJson: String,
    /** PENDING → SYNCED (accepted or duplicate) or REJECTED. */
    val status: String,
    val serverSaleId: String? = null,
    val flags: String? = null,
    val errors: String? = null,
)

@Dao
interface CatalogDao {
    @Upsert suspend fun upsertProducts(items: List<ProductEntity>)
    @Query("DELETE FROM barcodes WHERE productId IN (:ids)") suspend fun deleteBarcodesFor(ids: List<String>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun insertBarcodes(items: List<BarcodeEntity>)

    @Query(
        """SELECT * FROM products WHERE active = 1 AND (
             name LIKE '%' || :q || '%' ESCAPE '\' OR sku = :raw COLLATE NOCASE
             OR id IN (SELECT productId FROM barcodes WHERE barcode = :raw))
           ORDER BY name LIMIT 50""",
    )
    fun search(q: String, raw: String): Flow<List<ProductEntity>>

    @Query("SELECT p.* FROM products p JOIN barcodes b ON b.productId = p.id WHERE b.barcode = :barcode LIMIT 1")
    suspend fun byBarcode(barcode: String): ProductEntity?

    @Query("SELECT COUNT(*) FROM products WHERE active = 1") fun activeCount(): Flow<Int>
}

@Dao
interface KvDao {
    @Query("SELECT value FROM kv WHERE `key` = :key") suspend fun get(key: String): String?
    @Upsert suspend fun put(item: KvEntity)
}

@Dao
interface SalesDao {
    @Insert suspend fun insert(sale: SaleEntity)

    @Query("SELECT * FROM sales WHERE status = 'PENDING' ORDER BY soldAt LIMIT :limit")
    suspend fun pending(limit: Int): List<SaleEntity>

    @Query("UPDATE sales SET status = :status, serverSaleId = :saleId, flags = :flags, errors = :errors WHERE clientTransactionId = :id")
    suspend fun markResult(id: String, status: String, saleId: String?, flags: String?, errors: String?)

    @Query("SELECT * FROM sales WHERE soldAt >= :from ORDER BY soldAt DESC")
    fun since(from: Long): Flow<List<SaleEntity>>

    @Query("SELECT COUNT(*) FROM sales WHERE status = 'PENDING'") fun pendingCount(): Flow<Int>
    @Query("SELECT COUNT(*) FROM sales WHERE status = 'PENDING'") suspend fun pendingCountNow(): Int
}

@Database(entities = [ProductEntity::class, BarcodeEntity::class, KvEntity::class, SaleEntity::class], version = 1)
abstract class LocalDb : RoomDatabase() {
    abstract fun catalog(): CatalogDao
    abstract fun kv(): KvDao
    abstract fun sales(): SalesDao

    companion object {
        fun open(context: Context): LocalDb =
            Room.databaseBuilder(context, LocalDb::class.java, "dtpos.db").build()
    }
}
