@echo off
cd /d "%~dp0"
if not exist node_modules\electron\package.json call npm install --no-fund --no-audit
if not exist node_modules\electron\dist\electron.exe call node node_modules\electron\install.js
if not exist node_modules\electron\dist\electron.exe powershell -NoProfile -Command "$z = Get-ChildItem \"$env:LOCALAPPDATA\electron\Cache\" -Recurse -Filter 'electron-v*-win32-x64.zip' | Select-Object -First 1; Expand-Archive -LiteralPath $z.FullName -DestinationPath 'node_modules\electron\dist' -Force; Set-Content -NoNewline -Path 'node_modules\electron\path.txt' -Value 'electron.exe'"
start "" "node_modules\electron\dist\electron.exe" .
