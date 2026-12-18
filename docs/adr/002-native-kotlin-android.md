# ADR-002: Native Kotlin Android

**Date:** 2026-12-18 · **Status:** Accepted

## Context
The phone is the scanner, terminal and printer host. Needs reliable camera scanning, Bluetooth ESC/POS printing, durable background sync, and good performance on low-end devices.

## Decision
Kotlin + Jetpack Compose, CameraX + ML Kit barcode scanning, Room, WorkManager, Hilt, Kotlin Coroutines/Flow, Android Keystore. Single `:app` module first; split into feature modules only when build times or boundaries justify it.

## Alternatives
Flutter / React Native (one codebase for iOS later, but Bluetooth printing and background sync need native plugins anyway; iOS is out of MVP scope).

## Consequences
iOS would be a separate effort later. Best access to Android hardware APIs.
