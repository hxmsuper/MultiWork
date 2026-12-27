#!/bin/bash
set -euo pipefail
dotnet restore apps/companion
for platform in osx-arm64 win-x64; do
 dotnet publish apps/companion -c Release -r "$platform" --no-restore -p:UseSharedCompilation=false -o "artifacts/$platform"
 node scripts/notices.mjs "$platform"
done
stage=$(mktemp -d)
node scripts/bundle.mjs osx-arm64 "$stage"
node scripts/bundle.mjs win-x64
cp artifacts/osx-arm64/{MultiWork,hapi,NOTICES.txt} LICENSE "$stage/"
printf '%s\n' '#!/bin/bash' 'cd "$(dirname "$0")"' 'exec ./MultiWork' > "$stage/Connect.command"
chmod 755 "$stage/Connect.command"
printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array/></plist>' > artifacts/fixed.plist
pkgbuild --component-plist artifacts/fixed.plist --root "$stage" --install-location "/Applications/MultiWork" --identifier org.multiwork.companion --version 0.8.0 artifacts/MultiWork-macOS-arm64.pkg
cp LICENSE scripts/Install.cmd artifacts/win-x64/
(cd artifacts/win-x64 && zip -q ../MultiWork-Windows-x64.zip MultiWork.exe hapi.exe RustDesk.exe Install.cmd LICENSE NOTICES.txt)
(cd artifacts && shasum -a 256 MultiWork-macOS-arm64.pkg MultiWork-Windows-x64.zip > SHA256SUMS)
