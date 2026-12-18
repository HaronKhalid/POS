# Android POS app (Kotlin + Jetpack Compose)

The counter app: one shared phone, cashiers switch by PIN, sells offline, uploads sales exactly once.

## What it does (v0.1)
1. **Setup (once per phone).** The owner enters the server address, signs in with email and password, and picks the shop and branch. The phone is registered as a device. The device key goes into storage encrypted with an Android Keystore key, and the owner's session is signed out again. If the owner has no PIN yet, they choose one here.
2. **PIN screen.** Cashiers tap their name and enter their PIN.
   - **Online:** the server checks the PIN.
   - **Offline:** a local salted check works for anyone who has signed in online on this phone before.
   - **Lockout:** 5 wrong PINs locks that person out for 15 minutes.
3. **Sell.**
   - Find products by searching name, SKU or barcode, or by camera scan (ML Kit, bundled model, works offline).
   - Pieces get +/− buttons.
   - Loose goods (kg, litre…) are sold by quantity or by rupees ("Rs 200 of sugar").
   - Cash checkout with quick note buttons and the change shown large.
4. **Saving and uploading.** Every sale is saved on the phone first, with its receipt number `B01-D01-000001`. It is then uploaded in the background by WorkManager: right away when online, otherwise every 15 minutes. Retries never double-count.
5. **Today's sales** shows what this phone sold and whether each sale is uploaded, flagged for review, or rejected.

The product list syncs from `GET /device/sync/catalog` using the device key, so it stays fresh even when nobody is signed in.

## Run it
Needs Android Studio (or its JDK) and the Android SDK (platform 37).

```bash
# from apps/android-pos
./gradlew testDebugUnitTest assembleDebug     # APK: app/build/outputs/apk/debug/app-debug.apk
```

**On a real phone (same Wi-Fi as the PC running the API):**
1. Start the API on the PC: `pnpm db:up && pnpm dev:api` (repo root).
2. Find the PC's LAN IP (`ipconfig` → IPv4, e.g. `192.168.1.20`). Allow Node.js through Windows Firewall on private networks if asked.
3. Install the APK. On the phone, enable USB debugging and run `adb install -r app/build/outputs/apk/debug/app-debug.apk`, or open the project in Android Studio and press Run.
4. On the setup screen, set the server address to `http://192.168.1.20:3000/api/v1/`.

**Emulator:** the default address `http://10.0.2.2:3000/api/v1/` reaches the PC.

Debug builds allow plain HTTP for local testing. Release builds require HTTPS.

## Tests
- `core/MoneyTest`: the money maths and barcode normalisation, using the same cases as the server's tests.
- `data/LiveApiContractTest`: runs the app's real API client and sale payloads against a running API. It covers the setup flow, the device product feed, three sales built on the phone (accepted, then `duplicate` on retry) and a wrong PIN giving 401.

  ```bash
  POS_API_URL=http://localhost:3000/api/v1/ ./gradlew testDebugUnitTest
  ```

  It's skipped when `POS_API_URL` isn't set (as in CI).

## Not yet
- Printed or shared receipts.
- Quick-create for an unknown barcode (it needs the owner online).
- Discounts at the till.
- Returns.
- Manager screens on the phone: products, stock, staff.
- An "unregister this phone" button.
- Release signing.

## Layout
- `core/`: pure Kotlin business rules (money, cart, barcodes, sale payload), unit-tested.
- `data/`: API client, Room database (catalogue, outbox, counters), Keystore-encrypted settings, PIN session, device setup.
- `ui/`: Compose screens (setup, PIN, sell + scanner, today's sales).
- `PosApp.kt`: manual dependency wiring and the WorkManager sync worker. Hilt was skipped for now (ADR-002 listed it): the app is small enough that plain wiring is simpler.
