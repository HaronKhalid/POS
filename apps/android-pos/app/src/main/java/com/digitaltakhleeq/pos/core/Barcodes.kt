package com.digitaltakhleeq.pos.core

/**
 * Same normalisation as the server (apps/api/src/modules/catalog/barcode.ts): EAN-13/EAN-8/UPC-A
 * need a valid check digit, UPC-A becomes its 13-digit form, leading zeros are kept.
 * Returns null for an invalid code.
 */
object Barcodes {
    private val PRINTABLE = Regex("^[\\x21-\\x7e]{1,64}$")

    fun hasValidGtinCheckDigit(digits: String): Boolean {
        var sum = 0
        val body = digits.dropLast(1)
        for (i in body.indices) {
            val d = body[body.length - 1 - i] - '0'
            sum += if (i % 2 == 0) d * 3 else d
        }
        return (10 - sum % 10) % 10 == digits.last() - '0'
    }

    fun normalize(input: String): String? {
        val value = input.trim()
        if (!PRINTABLE.matches(value)) return null
        if (value.all { it.isDigit() } && value.length in setOf(8, 12, 13)) {
            if (!hasValidGtinCheckDigit(value)) return null
            return if (value.length == 12) "0$value" else value
        }
        return value
    }
}
