package com.digitaltakhleeq.pos.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.digitaltakhleeq.pos.container
import com.digitaltakhleeq.pos.core.Money
import com.digitaltakhleeq.pos.data.SalesRepository
import java.text.DateFormat
import java.util.Date

/** Today's sales on this phone, with their upload status. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SalesScreen(onBack: () -> Unit) {
    SecureScreen() // the day's takings stay off screenshots and the Recents thumbnail
    val c = LocalContext.current.container
    val from = remember { SalesRepository.startOfToday() }
    val sales by remember { c.sales.since(from) }.collectAsState(initial = emptyList())
    val time = remember { DateFormat.getTimeInstance(DateFormat.SHORT) }
    val total = sales.sumOf { it.grandTotalPaisa }
    val pending = sales.count { it.status == "PENDING" }
    val rejected = sales.count { it.status == "REJECTED" }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Today's sales") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
                actions = { TextButton(onClick = { c.syncSoon() }) { Text("Sync now") } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Column(Modifier.padding(16.dp)) {
                Text(Money.display(total), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text("${sales.size} sale(s) on this phone · $pending waiting to upload" + if (rejected > 0) " · $rejected need attention" else "")
            }
            HorizontalDivider()
            LazyColumn {
                items(sales, key = { it.clientTransactionId }) { s ->
                    val status = when (s.status) {
                        "PENDING" -> "Waiting to upload"
                        "REJECTED" -> "Not accepted: ${s.errors ?: ""}"
                        else -> if (s.flags.isNullOrEmpty()) "Uploaded" else "Uploaded · review: ${s.flags.replace(",", ", ").replace("_", " ")}"
                    }
                    ListItem(
                        overlineContent = { Text("${s.receiptNumber} · ${time.format(Date(s.soldAt))} · ${s.cashierName}") },
                        headlineContent = { Text(s.summary, maxLines = 2) },
                        supportingContent = {
                            Text(
                                status,
                                color = if (s.status == "REJECTED") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        },
                        trailingContent = { Text(Money.display(s.grandTotalPaisa), fontWeight = FontWeight.SemiBold) },
                    )
                    HorizontalDivider()
                }
            }
        }
    }
}
