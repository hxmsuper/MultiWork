#!/bin/bash
set -euo pipefail
dotnet restore apps/companion
for platform in osx-arm64 win-x64; do
 dotnet publish apps/companion -c Release -r "$platform" --no-restore -p:UseSharedCompilation=false -o "artifacts/$platform"
 node scripts/notices.mjs "$platform"
done
stage=$(mktemp -d)
cp artifacts/osx-arm64/{MultiWork,NOTICES.txt} LICENSE "$stage/"
printf '%s\n' '#!/bin/bash' 'cd "$(dirname "$0")"' 'exec ./MultiWork' > "$stage/Connect.command"
chmod 755 "$stage/Connect.command"
pkgbuild --root "$stage" --install-location "/Applications/MultiWork" --identifier org.multiwork.companion --version 0.4.0 artifacts/MultiWork-macOS-arm64.pkg
cp LICENSE scripts/Install.cmd artifacts/win-x64/
(cd artifacts/win-x64 && zip -q ../MultiWork-Windows-x64.zip MultiWork.exe Install.cmd LICENSE NOTICES.txt)
(cd artifacts && shasum -a 256 MultiWork-macOS-arm64.pkg MultiWork-Windows-x64.zip > SHA256SUMS)
