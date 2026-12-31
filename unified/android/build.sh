#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to Android SDK}"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 17+}"
# Production builds must use the owner-controlled, pinned signing key.
: "${GP_KEYSTORE:?Set the permanent release keystore}" "${GP_KEY_ALIAS:?Set GP_KEY_ALIAS}" "${GP_STORE_PASSWORD:?Set GP_STORE_PASSWORD}" "${GP_EXPECTED_CERT_SHA256:?Set the release certificate SHA-256}"
expected="${GP_EXPECTED_CERT_SHA256,,}"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid certificate SHA-256." >&2; exit 1; }
if [[ -f release-certificate.sha256 ]]; then
  [[ "$expected" == "$(tr -d '[:space:]' < release-certificate.sha256)" ]] || { echo "Release certificate pin mismatch." >&2; exit 1; }
fi
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$ANDROID_HOME"; TOOLS="$SDK/build-tools/35.0.0"; PLATFORM="$SDK/platforms/android-35/android.jar"
mkdir -p build/classes build/dex
"$TOOLS/aapt2" compile --dir app/src/main/res -o build/resources.zip
"$TOOLS/aapt2" link -I "$PLATFORM" --manifest app/src/main/AndroidManifest.xml -o build/resources.apk build/resources.zip
"$JAVA_HOME/bin/javac" --release 8 -classpath "$PLATFORM" -d build/classes $(find app/src/main/java -name '*.java')
"$TOOLS/d8" --min-api 23 --lib "$PLATFORM" --output build/dex $(find build/classes -name '*.class')
cp build/resources.apk build/unaligned.apk
(cd build/dex && zip -q ../unaligned.apk classes.dex)
"$TOOLS/zipalign" -f 4 build/unaligned.apk build/unsigned.apk
APK=build/Goldpayamak-Unified-2.0.0.apk
rm -f "$APK"
"$TOOLS/apksigner" sign --ks "$GP_KEYSTORE" --ks-key-alias "$GP_KEY_ALIAS" --ks-pass env:GP_STORE_PASSWORD --key-pass env:GP_STORE_PASSWORD --out "$APK" build/unsigned.apk
if ! verification=$("$TOOLS/apksigner" verify --verbose --print-certs "$APK"); then
  rm -f "$APK"; exit 1
fi
printf '%s\n' "$verification"
actual=$(printf '%s\n' "$verification" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')
if [[ "${actual,,}" != "$expected" ]]; then
  echo "Release certificate mismatch; refusing to publish." >&2
  rm -f "$APK"; exit 1
fi
