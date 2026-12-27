#!/bin/bash
set -euo pipefail
dotnet restore apps/companion
for platform in osx-arm64 win-x64; do
 dotnet publish apps/companion -c Release -r "$platform" --no-restore -p:UseSharedCompilation=false -o "artifacts/$platform"
done
mkdir -p artifacts/installer
cp artifacts/osx-arm64/MultiWork artifacts/installer/
printf '%s\n' '#!/bin/bash' 'cd "$(dirname "$0")"' 'exec ./MultiWork' > artifacts/installer/Connect.command
chmod 755 artifacts/installer/Connect.command
cp LICENSE artifacts/installer/LICENSE
pkgbuild --root artifacts/installer --install-location "/Applications/MultiWork" --identifier org.multiwork.companion --version 0.3.0 artifacts/MultiWork-macOS-arm64.pkg
cp LICENSE artifacts/win-x64/LICENSE
cat > artifacts/win-x64/Install.cmd <<'CMD'
@echo off
setlocal
set "DEST=%LOCALAPPDATA%\MultiWork"
if not exist "%DEST%" mkdir "%DEST%"
copy /Y "%~dp0MultiWork.exe" "%DEST%\MultiWork.exe" || exit /b 1
copy /Y "%~dp0LICENSE" "%DEST%\LICENSE" || exit /b 1
echo Installed in "%DEST%"
"%DEST%\MultiWork.exe"
CMD
(cd artifacts/win-x64 && zip -q ../MultiWork-Windows-x64.zip MultiWork.exe Install.cmd LICENSE)
(cd artifacts && shasum -a 256 MultiWork-macOS-arm64.pkg MultiWork-Windows-x64.zip > SHA256SUMS)
