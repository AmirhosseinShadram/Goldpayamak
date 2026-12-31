# Goldpayamak Unified — active product

یک حساب، یک رابط و یک دیتابیس مرکزی برای Android / iPhone / Web.

- Live web: https://goldpayamakbot.ir
- Web/PWA and shared API source: [web-app](web-app/)
- Lightweight Android WebView shell: [android](android/)
- Current release APK: [Goldpayamak-Unified-2.0.0.apk](releases/Goldpayamak-Unified-2.0.0.apk) (permanently signed)
- Previous signed test APKs: [preview.1](releases/Goldpayamak-Unified-2.0.0-preview.1.apk) [preview.2](releases/Goldpayamak-Unified-2.0.0-preview.2.apk) [preview.3](releases/Goldpayamak-Unified-2.0.0-preview.3.apk) [preview.4](releases/Goldpayamak-Unified-2.0.0-preview.4.apk) and [preview.5](releases/Goldpayamak-Unified-2.0.0-preview.5.apk) (test certificates; cannot be upgraded in place to 2.0.0)
- SHA-256: [SHA256SUMS](releases/SHA256SUMS)
- Active hosting: [Independent VPS](selfhost/README.md)

The 2.0.0 release has the same behavior as preview.5. It requests the normal SMS permission on the first explicit send action. A system restriction warning may appear on sideloaded installs; after rejection the Persian guide offers package-specific restricted settings, not an automatic retry loop. The permission request after returning from settings still requires a user acknowledgement. Once granted, an explicit send button issues the send plan directly without a second cost confirmation; an available dual-SIM picker is retained. Android hides and blocks composer links, while web/iPhone retain them. Older shells can send directly if already granted, but require the newer APK for the revised permission flow. The second transfer party is a local record only, including imported history. Native beforeunload cancels unsaved navigation and shows a Persian wait message. If Phone permission is absent, the system default SIM is used.

## Architecture

The production web app and API are deployed on the VPS with Node.js 24, SQLite, mobile-number/password accounts, Docker Compose and Caddy HTTPS. The Android app loads the exact same HTTPS site, uses the same server-side account and transaction database, and adds only native phone capabilities through an origin-restricted WebMessagePort. It does not have a separate business UI or transaction database.

- Transfer and gold records, corrections/cancellations, account roles, allowed names, isolated histories, contacts and reports are developed once in the shared web app.
- A browser/PWA opens the system SMS composer for user-confirmed sending. It cannot send directly from the SIM or receive native delivery callbacks.
- The Android shell can send explicitly approved messages via the device SIM, select a SIM, handle multipart messages and a foreground queue, pick contacts, and print/PDF.
- Each native SMS is claimed from a saved account record on the server before sending. Server CAS prevents duplicate claims; events are scoped to the account and attempt. Results sync when the app is online and authenticated. Carrier delivery receipts may be absent.
- Account sign-in and new records require internet. A confirmed native queue can continue while connectivity is interrupted; results sync later. Manual status overrides are supported without allowing old callbacks to overwrite them.
- Web and server changes take effect in the existing Android shell when the new server content is loaded. A new APK is needed only for changes to native Android functionality, signing, or the trusted HTTPS origin.
- The current release uses the owner-controlled permanent certificate and application ID `ir.goldpayamak.unified`. The built APK certificate matches the release pin. Test actual phone/SIM sending and sign-in after the one-time transition from preview, before wider distribution. Retain the private signing key and password securely for all future APK updates.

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

The final 2.0.0 APK uses the permanent project-owned signing certificate. On the owner's server, with GitHub CLI and JRE 17 installed:

```sh
bash unified/android/setup-release-signing.sh
```

The script creates the key once in a private directory outside the repository, registers encrypted GitHub Actions secrets, and requests the manual Android Release workflow. Repeated use reuses the same key; it refuses to recreate a missing key when existing signing secrets are present. Back up the key and password privately. Never commit or send either. Release builds require all signing credentials plus the expected public certificate SHA-256 and reject certificate mismatch; there is no random test-key fallback. Web/server deployments do not build an APK. The 2.0.0 APK has been verified against the owner certificate and published. The public certificate SHA-256 is pinned in `android/release-certificate.sha256`. A one-time clean install is required when replacing the differently signed preview, after syncing data and clearing the SMS queue.

For manual native builds, install JDK 17+ and SDK platform/build-tools 35.0.0, and securely supply `GP_KEYSTORE`, `GP_KEY_ALIAS`, `GP_STORE_PASSWORD`, and `GP_EXPECTED_CERT_SHA256` to `bash unified/android/build.sh`. Do not put credentials in source control.


## Legacy Android

The standalone Android 1.x application is out of active development; its source is preserved in the [legacy archive branch](https://github.com/AmirhosseinShadram/Goldpayamak/tree/legacy-android-1.x). Historical releases remain available. No automatic import of its private Room database or activation licenses is attempted. Export any historical data before uninstalling it.
