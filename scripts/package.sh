#!/bin/bash
set -euo pipefail
npm run build
dotnet restore apps/companion
dotnet publish apps/companion -c Release -r osx-arm64 --no-restore -p:UseSharedCompilation=false -o artifacts/osx-arm64
node scripts/notices.mjs osx-arm64
stage=$(mktemp -d)
app="$stage/MultiWork.app/Contents"
bin="$app/MacOS"
mkdir -p "$bin" "$app/Resources"
node scripts/bundle.mjs osx-arm64 "$bin"
node scripts/gui.mjs osx-arm64
cp artifacts/osx-arm64/{MultiWork,node,hapi,cloudflared} "$bin/"
cp -R artifacts/osx-arm64/{NOTICES.txt,RUNTIME-NOTICES.txt,LICENSE,desktop.cjs,apps,dist} "$app/Resources/"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>org.multiwork.desktop</string>
<key>CFBundleName</key><string>MultiWork</string>
<key>CFBundleExecutable</key><string>MultiWork</string>
<key>CFBundleVersion</key><string>0.13.0</string>
<key>CFBundleShortVersionString</key><string>0.13.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Info.plist"
codesign --force --sign - "$stage/MultiWork.app"
codesign --verify --deep --strict "$stage/MultiWork.app"
printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array/></plist>' > artifacts/fixed.plist
pkgbuild --component-plist artifacts/fixed.plist --root "$stage" --install-location /Applications --identifier org.multiwork.desktop --version 0.13.0 artifacts/MultiWork-macOS-arm64.pkg
shasum -a 256 artifacts/MultiWork-macOS-arm64.pkg
