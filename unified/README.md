# Goldpayamak Unified — active product

یک حساب، یک رابط و یک دیتابیس مرکزی برای Android / iPhone / Web.

- Live web: https://goldpayamakbot.ir
- Web/PWA and shared API source: [web-app](web-app/)
- Lightweight Android WebView shell: [android](android/)
- Current test APK: [Goldpayamak-Unified-2.0.0-preview.5.apk](releases/Goldpayamak-Unified-2.0.0-preview.5.apk)
- Previous signed test APKs: [preview.1](releases/Goldpayamak-Unified-2.0.0-preview.1.apk) [preview.2](releases/Goldpayamak-Unified-2.0.0-preview.2.apk) [preview.3](releases/Goldpayamak-Unified-2.0.0-preview.3.apk) and [preview.4](releases/Goldpayamak-Unified-2.0.0-preview.4.apk) (different certificates; cannot be upgraded in place to preview.5)
- SHA-256: [SHA256SUMS](releases/SHA256SUMS)
- Active hosting: [Independent VPS](selfhost/README.md)

The preview.5 APK requests the normal SMS permission on the first explicit send action. A system restriction warning may appear on sideloaded installs; after rejection the Persian guide offers package-specific restricted settings, not an automatic retry loop. The permission request after returning from settings still requires a user acknowledgement. Once granted, an explicit send button issues the send plan directly without a second cost confirmation; an available dual-SIM picker is retained. Android hides and blocks composer links, while web/iPhone retain them. Older shells can send directly if already granted, but require the newer APK for the revised permission flow. The second transfer party is a local record only, including imported history. Native beforeunload cancels unsaved navigation and shows a Persian wait message. If Phone permission is absent, the system default SIM is used.

## Architecture

The production web app and API are deployed on the VPS with Node.js 24, SQLite, mobile-number/password accounts, Docker Compose and Caddy HTTPS. The Android app loads the exact same HTTPS site, uses the same server-side account and transaction database, and adds only native phone capabilities through an origin-restricted WebMessagePort. It does not have a separate business UI or transaction database.

- Transfer and gold records, corrections/cancellations, account roles, allowed names, isolated histories, contacts and reports are developed once in the shared web app.
- A browser/PWA opens the system SMS composer for user-confirmed sending. It cannot send directly from the SIM or receive native delivery callbacks.
- The Android shell can send explicitly approved messages via the device SIM, select a SIM, handle multipart messages and a foreground queue, pick contacts, and print/PDF.
- Each native SMS is claimed from a saved account record on the server before sending. Server CAS prevents duplicate claims; events are scoped to the account and attempt. Results sync when the app is online and authenticated. Carrier delivery receipts may be absent.
- Account sign-in and new records require internet. A confirmed native queue can continue while connectivity is interrupted; results sync later. Manual status overrides are supported without allowing old callbacks to overwrite them.
- Web and server changes take effect in the existing Android shell when the new server content is loaded. A new APK is needed only for changes to native Android functionality, signing, or the trusted HTTPS origin.
- The current APK is a preview using a test certificate and application ID `ir.goldpayamak.unified`. Real phone/SIM, permission, and sign-in testing are required before production distribution. A stable private signing key must be retained for future APK updates.

## Web and server development

Use Node.js 24 (tests use node:sqlite).
```sh
cd web-app
npm test
cd ..
node selfhost/build.mjs
node selfhost/test.mjs
```
The shared API code in `web-app/worker` is reused by the VPS build. The Sites Worker artifact can still be built for compatibility, but the active production deployment is the independent VPS. See [selfhost/README.md](selfhost/README.md) for deployment, authentication, backup and migration instructions. Do not expose the standalone Worker to untrusted identity headers or commit credentials or database exports.

## Build Android (native changes only)

Install JDK 17+ and Android SDK platform 35 + build-tools 35.0.0, then:
```sh
cd android
export JAVA_HOME=/path/to/jdk
export ANDROID_HOME=/path/to/android-sdk
bash build.sh
```

The script verifies the APK signature. For a reproducible update of an installed APK, use the same signing certificate; the fallback preview key is local to the build directory and a newly generated key is not interchangeable. For production, securely supply GP_KEYSTORE, GP_KEY_ALIAS and GP_STORE_PASSWORD. Do not commit the key or credentials. Checked-in APKs are not rebuilt by ordinary web deployments or web CI. Preview.2 adds a package-specific settings shortcut for the SMS permission guide. Preview.1 cannot check permission and shows an upgrade notice; previews 2 and 3 support the web preflight check. Preview.4 adds permission setup and blocks external SMS composer links. The Android Preview workflow creates a test APK artifact only when native files change, or by manual dispatch. Without the original signing key, a fresh test artifact cannot update an installed preview APK; clear any pending SMS queue and verify synchronized data before replacing it.

## Legacy Android

The standalone Android 1.x application is out of active development; its source is preserved in the [legacy archive branch](https://github.com/AmirhosseinShadram/Goldpayamak/tree/legacy-android-1.x). Historical releases remain available. No automatic import of its private Room database or activation licenses is attempted. Export any historical data before uninstalling it.
