# Android POS app (Kotlin + Jetpack Compose)

Not yet generated — requires Android Studio and the Android SDK on the dev machine.

## Setup (once)
1. Install the latest stable **Android Studio** (includes the SDK and a JDK).
2. In Android Studio: **New Project → Empty Activity (Compose)**
   - Name: `Digital Takhleeq POS`
   - Package: `com.digitaltakhleeq.pos`
   - Location: this folder (`apps/android-pos`)
   - Language: Kotlin · Build config: Kotlin DSL + version catalog
   - Minimum SDK: API 26 (Android 8.0) — covers low-end phones still in use in Pakistan.
3. Let Gradle sync, run on a physical phone once, then ask Claude to continue Milestone 0b (architecture skeleton, Hilt, Room, CI).

See `docs/adr/002-native-kotlin-android.md`.
