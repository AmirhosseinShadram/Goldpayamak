# Goldpayamak Unified — 2.0.0-preview.1

یک حساب، یک رابط و یک دیتابیس برای Android / iPhone / Web.

- Live web: https://goldpayamakbot.ir
- Web and Worker source: [web-app](web-app/)
- Android source: [android](android/)
- Test APK: [Goldpayamak-Unified-2.0.0-preview.1.apk](releases/Goldpayamak-Unified-2.0.0-preview.1.apk)
- SHA-256: [SHA256SUMS](releases/SHA256SUMS)

## Architecture

The Android app is a native WebView shell for the production HTTPS site. It uses the **same** Sites-authenticated account and D1 rows, not an independent transaction database. No site token, administrator password, production data, or private signing key is included. Native features run through a WebMessagePort restricted to the exact production origin. The browser does not have this bridge.

- Transfer and gold records, corrections/cancellations, account roles, permitted names, isolated histories, contacts and reports all use the existing platform.
- Android sends explicitly approved messages via the device SIM; supports SIM selection, multipart messages, a foreground queue, Android contact picker, and Android print/PDF.
- Each SMS is claimed from the saved account record on the server before the device sends. Server CAS prevents duplicate claims; event callbacks are scoped to the account and attempt. Results are stored on-device until the app is open and authenticated, then synchronized to the existing record. Carrier delivery receipts may be absent.
- A web browser opens the system SMS composer and allows truthful manual delivery/reply registration. Native delivery reports can be manually overridden; old callbacks cannot overwrite that override.
- The existing Android 1.10.47 stays installed because the preview has a different application ID. No automatic import of the older application's private Room database is attempted. Do not uninstall the old app until its data has been exported/migrated.
- Account sign-in and new records currently require internet. A confirmed queue can continue sending while connectivity is interrupted; results sync after the app is reopened online. Offline activation licenses from the old APK are intentionally not used for centralized accounts. The preview does not guarantee offline record creation.
- Real phone/SIM testing and hosted sign-in on Android WebView remain required before production use. The preview APK uses a new test signing certificate, not the old production certificate.

## Build web

Node.js 22+ (tests use node:sqlite).
```sh
cd web-app
npm run build
npm run validate
node tests/accounts.mjs
```
The Worker artifact is dist/server/index.js. The supplied hosting manifest is a template: configure your own Sites project ID; keep the D1 DB binding and the existing database when redeploying the production site. For Sites, the server uses the trusted platform identity headers and GP_OWNER_EMAIL runtime setting. For an independent host, implement a real authenticated reverse proxy/session provider that strips untrusted identity headers and injects verified user IDs (never expose the Worker directly to arbitrary identity headers), and migrate account IDs/data with an explicit backup and restore. Use the drizzle migration for a new empty D1 database only.

## Build Android

Install JDK 17+ and Android SDK platform 35 + build-tools 35.0.0, then:
```sh
cd android
export JAVA_HOME=/path/to/jdk
export ANDROID_HOME=/path/to/android-sdk
bash build.sh
```
The script builds and verifies a separately installable test APK. To sign for production, set GP_KEYSTORE, GP_KEY_ALIAS and GP_STORE_PASSWORD securely. Do not commit those values or the private key. The current APK is installed alongside the old app as ir.goldpayamak.unified. For moving hosting, change the trusted origin in MainActivity.java and rebuild.

## Independent VPS
See [selfhost/README.md](selfhost/README.md) for the independent Node/SQLite login and database, migration, Docker Compose and Caddy HTTPS. The previous Sites deployment is not required after the domain is moved. Do not commit database exports or credentials.
