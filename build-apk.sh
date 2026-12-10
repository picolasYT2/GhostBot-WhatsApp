#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
root="$PWD"
sdk=${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT to the Android SDK}
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
output=${1:-"$root/Ghost-Bot-0.10.0-Android-arm64.apk"}
key=${GHOST_SIGNING_KEY:-"$root/build/local-signing.p12"}

if [[ "${GHOST_REUSE_BUILD_INPUTS:-0}" == 1 ]]; then
    test -f build/apk-native/lib/arm64-v8a/libghost_node.so
    test -f build/native-assets/ca.pem
    test -f bot/node_modules/@whiskeysockets/baileys/package.json
else
    python3 native.py
    (cd bot && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
fi
mkdir -p build/classes build/dex build/assets
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
with ZipFile('build/assets/bot.zip', 'w', compression=ZIP_DEFLATED, compresslevel=5) as payload:
    bot = Path('bot')
    for folder in ('plugins', 'utils', 'assets', 'update', 'node_modules'):
        for file in (bot / folder).rglob('*'):
            relative = file.relative_to(bot)
            if not file.is_file() or file.is_symlink() or '.bin' in relative.parts or file.suffix in ('.map', '.ts', '.node'):
                continue
            if len(relative.parts) > 1 and relative.parts[:2] == ('node_modules', '@img'):
                continue
            payload.write(file, relative)
    for filename in ('config.js', 'index.js', 'package.json', 'boot.js'):
        payload.write(bot / filename, filename)
    for file in Path('build/native-assets').rglob('*'):
        if file.is_file():
            payload.write(file, Path('native') / file.relative_to('build/native-assets'))
PY
"$tools/aapt2" compile --dir android/res -o build/resources.zip
"$tools/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml --java build \
    --custom-package yt.picolas.ghost.androidapp \
    -A build/assets -A android/assets -0 zip -o build/unsigned.apk build/resources.zip
if command -v javac >/dev/null; then
    compiler=(javac -source 8 -target 8)
else
    compiler=(java -jar "${GHOST_ECJ_JAR:?Install javac or set GHOST_ECJ_JAR}" -8)
fi
"${compiler[@]}" -bootclasspath "$platform:$tools/core-lambda-stubs.jar" -d build/classes \
    build/yt/picolas/ghost/androidapp/R.java android/src/yt/picolas/ghost/androidapp/*.java
(cd build/classes && zip -q -r ../classes.jar .)
"$tools/d8" --lib "$platform" --min-api 28 --output build/dex build/classes.jar
(cd build/dex && zip -q ../unsigned.apk classes.dex)
(cd build/apk-native && zip -q -r -5 ../unsigned.apk lib)
"$tools/zipalign" -P 16 -f 4 build/unsigned.apk build/aligned.apk
export GHOST_SIGNING_PASSWORD=${GHOST_SIGNING_PASSWORD:-android}
if [[ ! -f "$key" ]]; then
    test -z "${GHOST_SIGNING_KEY:-}"
    keytool -genkeypair -noprompt -storetype PKCS12 -keystore "$key" -storepass:env GHOST_SIGNING_PASSWORD \
        -keypass:env GHOST_SIGNING_PASSWORD -alias ghost -keyalg RSA -keysize 3072 -validity 10950 \
        -dname "CN=Picolas Ghost Bot" >/dev/null
fi
"$tools/apksigner" sign --ks "$key" --ks-key-alias "${GHOST_SIGNING_ALIAS:-ghost}" \
    --ks-pass "env:GHOST_SIGNING_PASSWORD" --out "$output" build/aligned.apk
"$tools/apksigner" verify --verbose "$output"
"$tools/zipalign" -c -P 16 4 "$output"
"$tools/aapt2" dump badging "$output" | sed -n '1,12p'
