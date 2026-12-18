package com.digitaltakhleeq.pos.core

/**
 * The checkout calculation. Must match the server exactly (apps/api/src/modules/sales/sale-math.ts),
 * otherwise the server rejects the sale:
 *
 *   line subtotal = round_half_up(quantity × unit price)   — or exactly the entered amount (sell-by-amount)
 *   line total    = subtotal − discount
 *   grand total   = Σ line totals (no tax in the MVP)
 *   cash payment  = grand total; change = tendered − grand total
 */
data class CartLine(
    val productId: String,
    val name: String,
    val unit: String,
    val decimalQuantity: Boolean,
    val unitPricePaisa: Long,
    val quantityMilli: Long,
    /** Set when the customer asked for "Rs X worth"; the quantity is derived from it. */
    val amountEnteredPaisa: Long? = null,
    val discountPaisa: Long = 0,
    val barcode: String? = null,
) {
    val subtotalPaisa: Long get() = amountEnteredPaisa ?: Money.lineAmount(quantityMilli, unitPricePaisa)
    val totalPaisa: Long get() = subtotalPaisa - discountPaisa

    companion object {
        fun byAmount(
            productId: String,
            name: String,
            unit: String,
            unitPricePaisa: Long,
            amountPaisa: Long,
            barcode: String? = null,
        ) = CartLine(
            productId = productId,
            name = name,
            unit = unit,
            decimalQuantity = true,
            unitPricePaisa = unitPricePaisa,
            quantityMilli = Money.quantityForAmount(amountPaisa, unitPricePaisa),
            amountEnteredPaisa = amountPaisa,
            barcode = barcode,
        )
    }
}

data class CartTotals(
    val subtotalPaisa: Long,
    val discountPaisa: Long,
    val grandTotalPaisa: Long,
)

object Checkout {
    fun totals(lines: List<CartLine>): CartTotals {
        val subtotal = lines.sumOf { it.subtotalPaisa }
        val discount = lines.sumOf { it.discountPaisa }
        return CartTotals(subtotal, discount, subtotal - discount)
    }

    /** Problems that would make the server reject the sale; empty when it can be charged. */
    fun validate(lines: List<CartLine>, tenderedPaisa: Long): List<String> = buildList {
        if (lines.isEmpty()) add("The cart is empty")
        lines.forEach { l ->
            if (l.quantityMilli <= 0) add("${l.name}: quantity must be more than zero")
            if (!l.decimalQuantity && l.quantityMilli % 1000 != 0L) add("${l.name}: whole quantities only")
            if (l.discountPaisa > l.subtotalPaisa) add("${l.name}: discount is larger than the line")
        }
        val total = totals(lines).grandTotalPaisa
        if (lines.isNotEmpty() && total <= 0) add("Total must be more than zero")
        if (tenderedPaisa < total) add("Cash received is less than the total")
    }
}
