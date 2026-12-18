package com.digitaltakhleeq.pos.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.SwitchAccount
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.digitaltakhleeq.pos.core.Money
import com.digitaltakhleeq.pos.data.ProductEntity
import com.digitaltakhleeq.pos.data.SaleEntity

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SellScreen(vm: SellViewModel, onSwitchCashier: () -> Unit, onShowSales: () -> Unit) {
    val query by vm.query.collectAsState()
    val results by vm.results.collectAsState()
    val cart by vm.cart.collectAsState()
    val totals by vm.totals.collectAsState()
    val pending by vm.pendingUploads.collectAsState()
    val message by vm.messages.collectAsState()
    val ask by vm.askQuantityFor.collectAsState()
    var scanning by remember { mutableStateOf(false) }
    var checkout by remember { mutableStateOf(false) }
    var lastSale by remember { mutableStateOf<SaleEntity?>(null) }
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(message) {
        message?.let {
            snackbar.showSnackbar(it)
            vm.messages.value = null
        }
    }

    if (scanning) {
        BarcodeScanner(onCode = vm::onScanned, onClose = { scanning = false })
        ask?.let { (p, code) -> MeasureDialog(p, onDismiss = { vm.askQuantityFor.value = null }) { q, a -> vm.addMeasured(p, code, q, a) } }
        return
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Sell", style = MaterialTheme.typography.titleLarge)
                        Text(vm.cashier.fullName, style = MaterialTheme.typography.bodySmall)
                    }
                },
                actions = {
                    IconButton(onClick = vm::syncNow) {
                        BadgedBox(badge = { if (pending > 0) Badge { Text("$pending") } }) {
                            Icon(Icons.Filled.Sync, "Sync now")
                        }
                    }
                    IconButton(onClick = onShowSales) { Icon(Icons.AutoMirrored.Filled.ReceiptLong, "Today's sales") }
                    IconButton(onClick = onSwitchCashier) { Icon(Icons.Filled.SwitchAccount, "Switch cashier") }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            Surface(tonalElevation = 3.dp) {
                Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("${cart.size} item(s)", style = MaterialTheme.typography.bodySmall)
                        Text(Money.display(totals.grandTotalPaisa), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    }
                    if (cart.isNotEmpty()) TextButton(onClick = vm::clear) { Text("Clear") }
                    Button(onClick = { checkout = true }, enabled = cart.isNotEmpty() && totals.grandTotalPaisa > 0) { Text("Charge") }
                }
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { vm.query.value = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Search name, SKU or barcode") },
                    singleLine = true,
                    trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { vm.query.value = "" }) { Icon(Icons.Filled.Close, "Clear") } },
                )
                IconButton(onClick = { scanning = true }) { Icon(Icons.Filled.QrCodeScanner, "Scan") }
            }
            if (results.isNotEmpty()) {
                LazyColumn(Modifier.weight(1f)) {
                    itemsIndexed(results, key = { _, p -> p.id }) { _, p ->
                        ListItem(
                            headlineContent = { Text(p.name) },
                            supportingContent = { Text("${Money.display(p.sellingPricePaisa)} / ${p.unit}") },
                            modifier = Modifier.clickable { vm.onProductTapped(p) },
                        )
                        HorizontalDivider()
                    }
                }
            } else {
                if (cart.isEmpty()) {
                    Text(
                        "Scan a barcode or search for a product to start a sale.",
                        Modifier.padding(24.dp),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
                LazyColumn(Modifier.weight(1f)) {
                    itemsIndexed(cart) { i, line ->
                        ListItem(
                            headlineContent = { Text(line.name) },
                            supportingContent = {
                                val how = line.amountEnteredPaisa?.let { " (${Money.display(it)} worth)" } ?: ""
                                Text("${Money.displayQty(line.quantityMilli)} ${line.unit} × ${Money.display(line.unitPricePaisa)}$how")
                            },
                            trailingContent = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (!line.decimalQuantity) {
                                        IconButton(onClick = { vm.changeQuantity(i, -1) }) { Icon(Icons.Filled.Remove, "One less") }
                                        IconButton(onClick = { vm.changeQuantity(i, 1) }) { Icon(Icons.Filled.Add, "One more") }
                                    } else {
                                        IconButton(onClick = { vm.remove(i) }) { Icon(Icons.Filled.Close, "Remove") }
                                    }
                                    Text(Money.display(line.totalPaisa), fontWeight = FontWeight.SemiBold)
                                }
                            },
                        )
                        HorizontalDivider()
                    }
                }
            }
        }
    }

    ask?.let { (p, code) -> MeasureDialog(p, onDismiss = { vm.askQuantityFor.value = null }) { q, a -> vm.addMeasured(p, code, q, a) } }

    if (checkout) {
        CheckoutDialog(
            totalPaisa = totals.grandTotalPaisa,
            onDismiss = { checkout = false },
            onConfirm = { tendered ->
                checkout = false
                vm.charge(tendered) { lastSale = it }
            },
        )
    }

    lastSale?.let { s ->
        AlertDialog(
            onDismissRequest = { lastSale = null },
            confirmButton = { Button(onClick = { lastSale = null }) { Text("Next customer") } },
            title = { Text("Sale saved") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Receipt ${s.receiptNumber}")
                    Text("Total ${Money.display(s.grandTotalPaisa)}")
                    Text("Received ${Money.display(s.tenderedPaisa)}")
                    Text(
                        "Change ${Money.display(s.tenderedPaisa - s.grandTotalPaisa)}",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )
                }
            },
        )
    }
}

/** Loose goods: "how many kg?" or "how many rupees' worth?". */
@Composable
private fun MeasureDialog(p: ProductEntity, onDismiss: () -> Unit, onAdd: (quantityMilli: Long?, amountPaisa: Long?) -> Unit) {
    var byAmount by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    val qty = if (byAmount) null else Money.parseMilli(text)
    val amount = if (byAmount) Money.parsePaisa(text) else null
    val preview = when {
        qty != null && qty > 0 -> Money.display(Money.lineAmount(qty, p.sellingPricePaisa))
        amount != null && amount > 0 && p.sellingPricePaisa > 0 ->
            "${Money.displayQty(Money.quantityForAmount(amount, p.sellingPricePaisa))} ${p.unit}"
        else -> ""
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(p.name) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("${Money.display(p.sellingPricePaisa)} per ${p.unit}")
                SingleChoiceSegmentedButtonRow {
                    SegmentedButton(!byAmount, { byAmount = false; text = "" }, SegmentedButtonDefaults.itemShape(0, 2)) { Text("By ${p.unit}") }
                    SegmentedButton(byAmount, { byAmount = true; text = "" }, SegmentedButtonDefaults.itemShape(1, 2)) { Text("By rupees") }
                }
                OutlinedTextField(
                    text, { text = it.trim() },
                    label = { Text(if (byAmount) "Amount (Rs)" else "Quantity (${p.unit})") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                )
                Text(preview, style = MaterialTheme.typography.titleMedium)
            }
        },
        confirmButton = {
            Button(onClick = { onAdd(qty, amount) }, enabled = (qty ?: 0) > 0 || (amount ?: 0) > 0) { Text("Add") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Cash only in the MVP. Quick buttons for the common notes. */
@Composable
private fun CheckoutDialog(totalPaisa: Long, onDismiss: () -> Unit, onConfirm: (Long) -> Unit) {
    var text by remember { mutableStateOf("") }
    val tendered = if (text.isBlank()) totalPaisa else Money.parsePaisa(text)
    val notes = listOf(totalPaisa) + listOf(10_000L, 50_000L, 100_000L, 500_000L)
        .map { note -> ((totalPaisa + note - 1) / note) * note }
        .filter { it > totalPaisa }
        .distinct()
        .take(3)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Total ${Money.display(totalPaisa)}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    text, { text = it.trim() },
                    label = { Text("Cash received (blank = exact)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    notes.forEach { n ->
                        AssistChip(onClick = { text = Money.formatPaisa(n).removeSuffix(".00") }, label = { Text(Money.display(n)) })
                    }
                }
                Spacer(Modifier.width(4.dp))
                when {
                    tendered == null -> Text("Enter an amount like 500 or 499.50", color = MaterialTheme.colorScheme.error)
                    tendered < totalPaisa -> Text("Less than the total", color = MaterialTheme.colorScheme.error)
                    else -> Text("Change ${Money.display(tendered - totalPaisa)}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                }
            }
        },
        confirmButton = {
            Button(onClick = { tendered?.let(onConfirm) }, enabled = tendered != null && tendered >= totalPaisa) { Text("Paid in cash") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Back") } },
    )
}
