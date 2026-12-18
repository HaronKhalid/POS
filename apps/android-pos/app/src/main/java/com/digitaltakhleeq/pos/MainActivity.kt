package com.digitaltakhleeq.pos

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewmodel.compose.viewModel
import com.digitaltakhleeq.pos.data.StaffMember
import com.digitaltakhleeq.pos.ui.PinScreen
import com.digitaltakhleeq.pos.ui.PosTheme
import com.digitaltakhleeq.pos.ui.SalesScreen
import com.digitaltakhleeq.pos.ui.SellScreen
import com.digitaltakhleeq.pos.ui.SellViewModel
import com.digitaltakhleeq.pos.ui.SetupScreen

/**
 * Screens: Setup (once per phone) → PIN (who is selling) → Sell ⇄ Today's sales.
 * The signed-in cashier lives only in memory: a restarted app asks for the PIN again.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val c = container
        setContent {
            PosTheme {
                Surface(Modifier.fillMaxSize().safeDrawingPadding()) {
                    var registered by remember { mutableStateOf(c.store.isRegistered) }
                    var cashier by remember { mutableStateOf<StaffMember?>(null) }
                    var showSales by remember { mutableStateOf(false) }

                    val who = cashier
                    when {
                        !registered -> SetupScreen(onDone = { registered = true })
                        who == null -> PinScreen(onSignedIn = { cashier = it })
                        showSales -> {
                            BackHandler { showSales = false }
                            SalesScreen(onBack = { showSales = false })
                        }
                        else -> {
                            val vm: SellViewModel = viewModel(key = who.membershipId) { SellViewModel(c, who) }
                            SellScreen(vm, onSwitchCashier = { cashier = null }, onShowSales = { showSales = true })
                        }
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (container.store.isRegistered) container.syncSoon()
    }
}
