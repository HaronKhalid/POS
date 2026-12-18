package com.digitaltakhleeq.pos.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.digitaltakhleeq.pos.AppContainer
import com.digitaltakhleeq.pos.core.Barcodes
import com.digitaltakhleeq.pos.core.CartLine
import com.digitaltakhleeq.pos.core.Checkout
import com.digitaltakhleeq.pos.data.ProductEntity
import com.digitaltakhleeq.pos.data.SaleEntity
import com.digitaltakhleeq.pos.data.StaffMember
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class SellViewModel(private val c: AppContainer, val cashier: StaffMember) : ViewModel() {
    val query = MutableStateFlow("")

    val results: StateFlow<List<ProductEntity>> = query
        .debounce(150)
        .flatMapLatest { q -> if (q.isBlank()) flowOf(emptyList()) else c.catalog.search(q) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val _cart = MutableStateFlow<List<CartLine>>(emptyList())
    val cart = _cart.asStateFlow()
    val totals = _cart.map { Checkout.totals(it) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, Checkout.totals(emptyList()))

    val pendingUploads = c.sales.pendingCount().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), 0)

    /** One-off messages for the snackbar. */
    val messages = MutableStateFlow<String?>(null)

    /** A product with a decimal unit waits here for "how much?" before it enters the cart. */
    val askQuantityFor = MutableStateFlow<Pair<ProductEntity, String?>?>(null)

    fun onProductTapped(p: ProductEntity, barcode: String? = null) {
        if (p.decimalQuantity) askQuantityFor.value = p to barcode else addPieces(p, 1, barcode)
        query.value = ""
    }

    private fun addPieces(p: ProductEntity, count: Int, barcode: String?) = _cart.update { lines ->
        val i = lines.indexOfFirst { it.productId == p.id && it.amountEnteredPaisa == null }
        if (i >= 0) {
            lines.toMutableList().also { it[i] = it[i].copy(quantityMilli = it[i].quantityMilli + count * 1000L) }
        } else {
            lines + CartLine(p.id, p.name, p.unit, p.decimalQuantity, p.sellingPricePaisa, count * 1000L, barcode = barcode)
        }
    }

    fun addMeasured(p: ProductEntity, barcode: String?, quantityMilli: Long?, amountPaisa: Long?) {
        askQuantityFor.value = null
        val line = when {
            amountPaisa != null && amountPaisa > 0 && p.sellingPricePaisa > 0 ->
                CartLine.byAmount(p.id, p.name, p.unit, p.sellingPricePaisa, amountPaisa, barcode)
            quantityMilli != null && quantityMilli > 0 ->
                CartLine(p.id, p.name, p.unit, true, p.sellingPricePaisa, quantityMilli, barcode = barcode)
            else -> return
        }
        _cart.update { it + line }
    }

    fun changeQuantity(index: Int, deltaPieces: Int) = _cart.update { lines ->
        val l = lines[index]
        val q = l.quantityMilli + deltaPieces * 1000L
        if (q <= 0) lines.filterIndexed { i, _ -> i != index }
        else lines.toMutableList().also { it[index] = l.copy(quantityMilli = q) }
    }

    fun remove(index: Int) = _cart.update { lines -> lines.filterIndexed { i, _ -> i != index } }

    fun clear() { _cart.value = emptyList() }

    /** A scanned code: normalise like the server, find it offline, add it. */
    fun onScanned(raw: String) = viewModelScope.launch {
        val code = Barcodes.normalize(raw)
        if (code == null) {
            messages.value = "Invalid barcode $raw"
            return@launch
        }
        val p = c.catalog.byBarcode(code)
        if (p == null || !p.active) {
            messages.value = "Barcode $code is not in the product list. Ask the owner to add it."
        } else {
            onProductTapped(p, code)
            if (!p.decimalQuantity) messages.value = "Added ${p.name}"
        }
    }

    fun charge(tenderedPaisa: Long, onDone: (SaleEntity) -> Unit) = viewModelScope.launch {
        try {
            val sale = c.sales.record(_cart.value, tenderedPaisa, cashier)
            _cart.value = emptyList()
            c.syncSoon()
            onDone(sale)
        } catch (e: IllegalArgumentException) {
            messages.value = e.message
        }
    }

    fun syncNow() {
        c.syncSoon()
        messages.value = "Syncing…"
    }
}
