#!/usr/bin/env bash
# Run only on the project owner's server. Never print or commit the signing secrets.
set -euo pipefail
umask 077
repo=AmirhosseinShadram/Goldpayamak
branch=ccr-ea8595ef-ie61sm
dir="$HOME/.goldpayamak-signing"
key="$dir/goldpayamak-release.p12"
password="$dir/password"
alias=goldpayamak
for tool in gh keytool openssl sha256sum base64; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. Install gh, openjdk-17-jre-headless and openssl first." >&2; exit 1; }
done
if ! gh auth status --hostname github.com >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key
fi
# Confirm repository secret access before generating anything.
names=$(gh secret list --repo "$repo" | awk '{print $1}')
mkdir -p "$dir"
chmod 700 "$dir"
if [[ ! -e "$key" && ! -e "$password" ]]; then
  if grep -q '^GP_ANDROID_' <<< "$names"; then
    echo "Android signing secrets already exist but no local key was found. Stop; do not replace the existing key." >&2
    exit 1
  fi
  openssl rand -hex 32 > "$password"
  keytool -genkeypair -storetype PKCS12 -keystore "$key" -alias "$alias" \
    -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Goldpayamak Android Release" \
    -storepass:file "$password" -keypass:file "$password"
elif [[ ! -f "$key" || ! -f "$password" ]]; then
  echo "Incomplete key backup. Stop; do not replace or regenerate it." >&2
  exit 1
fi
chmod 600 "$key" "$password"
fingerprint=$(keytool -exportcert -storetype PKCS12 -alias "$alias" -keystore "$key" -storepass:file "$password" | sha256sum | awk '{print $1}')
[[ "$fingerprint" =~ ^[0-9a-f]{64}$ ]] || exit 1
pin="$(dirname "$0")/release-certificate.sha256"
if [[ -f "$pin" && "$fingerprint" != "$(tr -d '[:space:]' < "$pin")" ]]; then
  echo "Local key does not match the published release certificate. Stop." >&2; exit 1
fi
# Each secret is encrypted by GitHub CLI; its value is never printed.
base64 -w0 "$key" | gh secret set GP_ANDROID_KEYSTORE_B64 --repo "$repo"
printf '%s' "$alias" | gh secret set GP_ANDROID_KEY_ALIAS --repo "$repo"
printf '%s' "$(cat "$password")" | gh secret set GP_ANDROID_STORE_PASSWORD --repo "$repo"
printf '%s' "$fingerprint" | gh secret set GP_ANDROID_CERT_SHA256 --repo "$repo"
printf 'Release certificate SHA-256 (public): %s\n' "$fingerprint"
printf 'Keep a secure backup of %s and its password. Never share their contents.\n' "$dir"
gh workflow run android-preview.yml --ref "$branch" --repo "$repo"
echo "Release build requested. Signing files remain private on this server."
