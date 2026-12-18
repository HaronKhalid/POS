package com.digitaltakhleeq.pos.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same cases as the server's money.spec.ts and sale-math.spec.ts: phone and server must agree. */
class MoneyTest {
    @Test
    fun parsesAndFormatsExactly() {
        assertEquals(25000L, Money.parsePaisa("250"))
        assertEquals(25050L, Money.parsePaisa("250.5"))
        assertEquals(1L, Money.parsePaisa("0.01"))
        assertNull(Money.parsePaisa("1.234"))
        assertNull(Money.parsePaisa("-1"))
        assertNull(Money.parsePaisa("01"))
        assertEquals("250.50", Money.formatPaisa(25050))
        assertEquals("0.05", Money.formatPaisa(5))
        assertEquals(1250L, Money.parseMilli("1.25"))
        assertEquals("1.250", Money.formatMilli(1250))
    }

    @Test
    fun lineAmountsRoundHalfUpWithoutDrift() {
        assertEquals(30L, Money.lineAmount(3000, 10)) // 3 × 0.10 = 0.30 exactly
        assertEquals(13329L, Money.lineAmount(1333, 9999)) // 133.28667 → 133.29
        assertEquals(1L, Money.lineAmount(5, 100)) // 0.005 → 0.01
        assertEquals(0L, Money.lineAmount(4, 100))
        // Largest values never overflow.
        assertEquals(99_999_999_999_999L, Money.lineAmount(1000, 99_999_999_999_999L))
    }

    @Test
    fun sellsByAmount() {
        assertEquals("1.250", Money.formatMilli(Money.quantityForAmount(20000, 16000)))
        assertEquals("0.333", Money.formatMilli(Money.quantityForAmount(10000, 30000)))
    }

    @Test
    fun displaysForPeople() {
        assertEquals("Rs 1,250", Money.display(125000))
        assertEquals("Rs 99.50", Money.display(9950))
        assertEquals("1.25", Money.displayQty(1250))
        assertEquals("2", Money.displayQty(2000))
    }

    @Test
    fun scratchpadReceipt() {
        val lines = listOf(
            CartLine("m", "Milk", "piece", false, 25000, 2000),
            CartLine("b", "Biscuits", "piece", false, 8000, 3000),
        )
        assertEquals(CartTotals(74000, 0, 74000), Checkout.totals(lines))
        assertTrue(Checkout.validate(lines, 80000).isEmpty())
        assertEquals(listOf("Cash received is less than the total"), Checkout.validate(lines, 70000))
    }

    @Test
    fun sellByAmountLineIsExactlyTheAmount() {
        val l = CartLine.byAmount("s", "Sugar", "kg", 30000, 10000)
        assertEquals(333L, l.quantityMilli)
        assertEquals(10000L, l.totalPaisa) // Rs 100, not 99.90
    }

    @Test
    fun refusesFractionalPieces() {
        val l = CartLine("m", "Milk", "piece", false, 25000, 500)
        assertEquals(listOf("Milk: whole quantities only"), Checkout.validate(listOf(l), 100000))
    }
}

class BarcodesTest {
    @Test
    fun normalisesLikeTheServer() {
        assertEquals("0036000291452", Barcodes.normalize("036000291452")) // UPC-A → 13 digits
        assertEquals("0012345678905", Barcodes.normalize("0012345678905"))
        assertEquals("96385074", Barcodes.normalize(" 96385074 "))
        assertNull(Barcodes.normalize("4006381333932")) // bad check digit
        assertEquals("SHOP-0001", Barcodes.normalize("SHOP-0001"))
        assertNull(Barcodes.normalize("AB CD"))
    }
}
