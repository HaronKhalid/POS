package com.digitaltakhleeq.pos.core

import java.math.BigInteger

/**
 * Exact money and quantity arithmetic, identical to the server (apps/api/src/common/money.ts, ADR-006).
 * Money is Long paisa (1 PKR = 100 paisa); quantities are Long thousandths ("1.250" = 1250).
 * Products are computed with BigInteger so they never overflow. Rounding is half-up. Never Double.
 */
object Money {
    private val MONEY = Regex("""^(0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$""")
    private val QTY = Regex("""^(0|[1-9]\d{0,8})(?:\.(\d{1,3}))?$""")

    fun parsePaisa(text: String): Long? {
        val m = MONEY.matchEntire(text.trim()) ?: return null
        return m.groupValues[1].toLong() * 100 + m.groupValues[2].padEnd(2, '0').toLong()
    }

    fun parseMilli(text: String): Long? {
        val m = QTY.matchEntire(text.trim()) ?: return null
        return m.groupValues[1].toLong() * 1000 + m.groupValues[2].padEnd(3, '0').toLong()
    }

    /** Wire format: "250.50". */
    fun formatPaisa(paisa: Long): String {
        val neg = paisa < 0
        val abs = if (neg) -paisa else paisa
        return (if (neg) "-" else "") + "${abs / 100}." + (abs % 100).toString().padStart(2, '0')
    }

    /** Wire format: "1.250". */
    fun formatMilli(milli: Long): String {
        val neg = milli < 0
        val abs = if (neg) -milli else milli
        return (if (neg) "-" else "") + "${abs / 1000}." + (abs % 1000).toString().padStart(3, '0')
    }

    /** For people: "Rs 1,250" or "Rs 99.50". */
    fun display(paisa: Long): String {
        val neg = paisa < 0
        val abs = if (neg) -paisa else paisa
        val rupees = "%,d".format(abs / 100)
        val p = abs % 100
        return (if (neg) "-" else "") + "Rs " + rupees + if (p == 0L) "" else "." + p.toString().padStart(2, '0')
    }

    /** For people: "2", "1.25". */
    fun displayQty(milli: Long): String {
        val whole = milli / 1000
        val frac = milli % 1000
        return if (frac == 0L) whole.toString() else "$whole." + frac.toString().padStart(3, '0').trimEnd('0')
    }

    private fun divHalfUp(numerator: BigInteger, denominator: BigInteger): Long {
        require(numerator.signum() >= 0 && denominator.signum() > 0)
        val two = BigInteger.TWO
        return numerator.multiply(two).add(denominator).divide(denominator.multiply(two)).toLong()
    }

    /** quantity × unit price, rounded half-up to the paisa. */
    fun lineAmount(quantityMilli: Long, unitPricePaisa: Long): Long =
        divHalfUp(BigInteger.valueOf(quantityMilli).multiply(BigInteger.valueOf(unitPricePaisa)), BigInteger.valueOf(1000))

    /** Sell-by-amount: Rs 200 at Rs 160/kg → 1.250 kg. */
    fun quantityForAmount(amountPaisa: Long, unitPricePaisa: Long): Long {
        require(unitPricePaisa > 0) { "Unit price must be positive to sell by amount" }
        return divHalfUp(
            BigInteger.valueOf(amountPaisa).multiply(BigInteger.valueOf(1000)),
            BigInteger.valueOf(unitPricePaisa),
        )
    }
}
