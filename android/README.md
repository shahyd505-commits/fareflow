# FareFlow for Android

A small Android app that shows the live web app (https://shahyd505-commits.github.io/fareflow/).
Web releases reach it by themselves. A new APK is only needed when something in this folder changes.

- `MainActivity.java`: the web view, splash and "no connection" screen, photo picker and camera, saving to Downloads, share menu, back button.
- `assets/bridge.js`: adapts the page to the phone. It relies on ids in the web files, so check it if those are renamed.
- `TripService.java`: the floating Start and End buttons, and the same buttons in a notification. Up to two trips can run at once. Its colours come from the app's theme; size and opacity are kept on the phone. It reads the location only at each tap. If FareFlow is closed, it opens the page out of sight for a moment so the trip syncs.
- `TripStore.java`, `TripBridge.java`: trips on the phone, and how `trips.js` in the web app takes them over.
- App id: `mv.fareflow.app`. It is permanent, on phones and on Google Play.

The app keeps its own storage. A driver signs in once and their entries sync from their account.

## Test

Every push that changes this folder builds the app and tries it on an Android 16 emulator (`test/device-test.js` against the live site, `test/trip-test.js` for the trip buttons with the page from the same checkout, run by `.github/workflows/android.yml`).

## Build

Needs JDK 17 or newer, Gradle 8.14 and the Android SDK (platform 36, build tools 36).

1. Put `signing.properties` in this folder. It holds `storeFile`, `storePassword`, `keyAlias` and `keyPassword`.
2. Raise `versionCode` and `versionName` in `app/build.gradle`.
3. Run `gradle assembleRelease` for an APK, or `gradle bundleRelease` for the file Google Play needs.

Every update must be signed with the same key, or phones refuse to install it over the old one.
The key is not in this public repository and must never be added to it.
