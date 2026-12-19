package com.digitaltakhleeq.pos.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.digitaltakhleeq.pos.BuildConfig
import com.digitaltakhleeq.pos.container
import com.digitaltakhleeq.pos.data.Branch
import com.digitaltakhleeq.pos.data.DeviceSetup
import com.digitaltakhleeq.pos.data.Membership
import kotlinx.coroutines.launch

/** First run: the owner signs in once and registers this phone to a branch. */
@Composable
fun SetupScreen(onDone: () -> Unit) {
    SecureScreen() // owner password and the one-time device key pass through this screen
    val c = LocalContext.current.container
    val setup = remember { DeviceSetup(c.api, c.store) }
    val scope = rememberCoroutineScope()

    var apiUrl by remember { mutableStateOf(c.store.apiUrl ?: BuildConfig.DEFAULT_API_URL) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    var signedIn by remember { mutableStateOf<DeviceSetup.SignedIn?>(null) }
    var shop by remember { mutableStateOf<Membership?>(null) }
    var branches by remember { mutableStateOf<List<Branch>>(emptyList()) }
    var branch by remember { mutableStateOf<Branch?>(null) }
    var pin by remember { mutableStateOf("") }

    fun run(block: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            try {
                block()
            } catch (e: Exception) {
                error = friendlyError(e)
            } finally {
                busy = false
            }
        }
    }

    suspend fun loadBranches(s: DeviceSetup.SignedIn, m: Membership) {
        branches = setup.branches(s, m)
        shop = m
        if (branches.size == 1) branch = branches.first()
    }

    fun chooseShop(m: Membership) = run { loadBranches(signedIn!!, m) }

    Column(
        Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Set up this phone", style = MaterialTheme.typography.headlineMedium)
        val s = signedIn
        when {
            s == null -> {
                Text("The shop owner signs in once to connect this phone to the shop.")
                OutlinedTextField(apiUrl, { apiUrl = it }, Modifier.fillMaxWidth(), label = { Text("Server address") }, singleLine = true)
                OutlinedTextField(
                    email, { email = it }, Modifier.fillMaxWidth(), label = { Text("Owner email") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                )
                OutlinedTextField(
                    password, { password = it }, Modifier.fillMaxWidth(), label = { Text("Password") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
                Button(
                    onClick = {
                        run {
                            val result = setup.signIn(apiUrl, email, password)
                            signedIn = result
                            when (result.shops.size) {
                                0 -> error = "This account cannot register phones for any shop."
                                1 -> loadBranches(result, result.shops.first())
                            }
                        }
                    },
                    enabled = !busy && email.isNotBlank() && password.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Sign in") }
            }
            shop == null -> {
                Text("Which shop is this phone for?")
                s.shops.forEach { m ->
                    OutlinedButton(onClick = { chooseShop(m) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(m.organization.name) }
                }
            }
            branch == null -> {
                Text("Which branch is this phone in?")
                branches.forEach { b ->
                    OutlinedButton(onClick = { branch = b }, Modifier.fillMaxWidth()) { Text("${b.name} (B%02d)".format(b.code)) }
                }
            }
            else -> {
                val m = shop!!
                Text("Shop: ${m.organization.name}\nBranch: ${branch!!.name}")
                if (!m.hasPin) {
                    Text("Choose your own 4–6 digit PIN. You will use it to open the till on this phone.")
                    OutlinedTextField(
                        pin, { if (it.length <= 6 && it.all(Char::isDigit)) pin = it }, Modifier.fillMaxWidth(),
                        label = { Text("Your PIN") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    )
                }
                Button(
                    onClick = {
                        run {
                            setup.register(s, m, branch!!, if (m.hasPin) null else pin)
                            runCatching { c.catalog.sync() }
                            c.schedulePeriodicSync()
                            onDone()
                        }
                    },
                    enabled = !busy && (m.hasPin || pin.length >= 4),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Register this phone") }
            }
        }
        if (busy) CircularProgressIndicator()
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

fun friendlyError(e: Exception): String = when (e) {
    is com.digitaltakhleeq.pos.data.ApiException -> e.message
    is java.io.IOException -> "Cannot reach the server. Check the internet connection and the server address."
    else -> e.message ?: "Something went wrong"
}
