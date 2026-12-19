package com.digitaltakhleeq.pos.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.digitaltakhleeq.pos.container
import com.digitaltakhleeq.pos.data.PinResult
import com.digitaltakhleeq.pos.data.StaffMember
import com.digitaltakhleeq.pos.data.StaffSession
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/** Who is at the counter? Tap your name, enter your PIN. */
@Composable
fun PinScreen(onSignedIn: (StaffMember) -> Unit) {
    SecureScreen() // no screenshots or screen recording of PIN entry
    val c = LocalContext.current.container
    val session = remember { StaffSession(c.api, c.store) }
    val scope = rememberCoroutineScope()
    var staff by remember { mutableStateOf(c.store.staff) }
    var selected by remember { mutableStateOf<StaffMember?>(null) }
    var pin by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { staff = session.refreshStaff() }

    fun submit(member: StaffMember, value: String) {
        busy = true
        scope.launch {
            val r = session.signIn(member, value)
            busy = false
            pin = ""
            when (r) {
                PinResult.Ok -> onSignedIn(member)
                PinResult.Wrong -> message = "Wrong PIN"
                is PinResult.Locked -> message = "Too many wrong PINs. Try again" +
                    (r.untilMillis?.let { " after " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it)) } ?: " later") + "."
                PinResult.NeedsOnlineFirst -> message = "No internet. ${member.fullName} must sign in once while online on this phone."
                is PinResult.Error -> message = r.message
            }
        }
    }

    Column(Modifier.fillMaxSize().padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(c.store.deviceInfo?.organizationName ?: "", style = MaterialTheme.typography.titleLarge)
        Text(c.store.deviceInfo?.branchName ?: "", style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(16.dp))
        val member = selected
        if (member == null) {
            Text("Who is selling?", style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(12.dp))
            if (staff.isEmpty()) {
                Text(
                    "No staff with a PIN yet. The owner adds cashiers with a PIN from the owner app or API.",
                    textAlign = TextAlign.Center,
                )
            }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                items(staff, key = { it.membershipId }) { s ->
                    Card(onClick = { selected = s; message = null }, modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(16.dp)) {
                            Text(s.fullName, style = MaterialTheme.typography.titleMedium)
                            Text(s.roleKey.replaceFirstChar { it.uppercase() }, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        } else {
            Text(member.fullName, style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(12.dp))
            Text("●".repeat(pin.length).ifEmpty { "Enter PIN" }, fontSize = 28.sp)
            Spacer(Modifier.height(12.dp))
            PinPad(
                enabled = !busy,
                onDigit = { d -> if (pin.length < 6) pin += d },
                onBack = { pin = pin.dropLast(1) },
                onOk = { if (pin.length >= 4) submit(member, pin) },
            )
            TextButton(onClick = { selected = null; pin = ""; message = null }) { Text("Not you?") }
        }
        if (busy) CircularProgressIndicator(Modifier.size(32.dp))
        message?.let { Text(it, color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center) }
    }
}

@Composable
private fun PinPad(enabled: Boolean, onDigit: (Char) -> Unit, onBack: () -> Unit, onOk: () -> Unit) {
    val rows = listOf("123", "456", "789")
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { d -> Key(d.toString(), enabled) { onDigit(d) } }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Key("⌫", enabled, onBack)
            Key("0", enabled) { onDigit('0') }
            Box(Modifier.size(80.dp, 64.dp)) {
                Button(onClick = onOk, enabled = enabled, modifier = Modifier.fillMaxSize()) { Text("OK") }
            }
        }
    }
}

@Composable
private fun Key(label: String, enabled: Boolean, onClick: () -> Unit) {
    FilledTonalButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(80.dp, 64.dp)) {
        Text(label, fontSize = 22.sp)
    }
}
