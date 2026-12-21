@echo off
REM Puts a "Sysmon Dashboard" shortcut with the program icon on your desktop.
REM The shortcut starts start.bat and asks Windows for administrator rights.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sysmon Dashboard.lnk'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($p); $s.TargetPath='%~dp0start.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0static\img\favicon.ico'; $s.Description='Sysmon Dashboard'; $s.Save(); $b=[IO.File]::ReadAllBytes($p); $b[0x15]=$b[0x15] -bor 0x20; [IO.File]::WriteAllBytes($p,$b)"
if errorlevel 1 (
  echo Could not create the shortcut.
) else (
  echo The shortcut "Sysmon Dashboard" is on your desktop.
)
pause
