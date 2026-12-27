@echo off
setlocal
set "DEST=%LOCALAPPDATA%\MultiWork"
if not exist "%DEST%" mkdir "%DEST%"
copy /Y "%~dp0MultiWork.exe" "%DEST%\MultiWork.exe" || exit /b 1
copy /Y "%~dp0LICENSE" "%DEST%\LICENSE" || exit /b 1
copy /Y "%~dp0NOTICES.txt" "%DEST%\NOTICES.txt" || exit /b 1
copy /Y "%~dp0hapi.exe" "%DEST%\hapi.exe" || exit /b 1
copy /Y "%~dp0RustDesk.exe" "%DEST%\RustDesk.exe" || exit /b 1
echo Installed in "%DEST%"
"%DEST%\MultiWork.exe"
