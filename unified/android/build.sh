#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to Android SDK}"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 17+}"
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
if [[ -n "${GP_KEYSTORE:-}" ]]; then
 : "${GP_KEY_ALIAS:?Set GP_KEY_ALIAS}" "${GP_STORE_PASSWORD:?Set GP_STORE_PASSWORD}"
 "$TOOLS/apksigner" sign --ks "$GP_KEYSTORE" --ks-key-alias "$GP_KEY_ALIAS" --ks-pass env:GP_STORE_PASSWORD --key-pass env:GP_STORE_PASSWORD --out build/Goldpayamak-Unified-2.0.0-preview.1.apk build/unsigned.apk
else
 mkdir -p build/signing
 if [[ ! -e build/signing/preview.jks ]]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore build/signing/preview.jks -storepass android -keypass android -alias preview -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Goldpayamak Preview"
 fi
 "$TOOLS/apksigner" sign --ks build/signing/preview.jks --ks-key-alias preview --ks-pass pass:android --key-pass pass:android --out build/Goldpayamak-Unified-2.0.0-preview.1.apk build/unsigned.apk
fi
"$TOOLS/apksigner" verify --verbose build/Goldpayamak-Unified-2.0.0-preview.1.apk
