@echo off
setlocal
title Sysmon Dashboard
cd /d "%~dp0"

REM Starts Sysmon Dashboard. Double-click this file.
REM Administrator rights are needed to read the Sysmon log and to apply a configuration.

net session >nul 2>&1
if %errorlevel%==0 goto :admin_ok
echo.
echo  Sysmon Dashboard needs administrator rights to read the Sysmon log
echo  and to apply a configuration. Without them you can still use the
echo  Configuration page.
echo.
choice /c YN /n /m " Restart as administrator? [Y/N] "
if errorlevel 2 goto :admin_ok
if "%~1"=="" (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
) else (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
)
exit /b
:admin_ok

if exist ".venv\Scripts\python.exe" goto :have_venv

set "PY="
py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1 && set "PY=py -3"
if not defined PY python -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1 && set "PY=python"
if defined PY goto :make_venv
echo.
echo  Python 3.10 or newer is required.
echo  Install it from https://www.python.org/downloads/ and tick
echo  "Add python.exe to PATH" in the installer. Then start this file again.
echo.
pause
exit /b 1

:make_venv
echo First start: creating a private Python environment...
%PY% -m venv .venv
if not exist ".venv\Scripts\python.exe" (
  echo Could not create the Python environment.
  pause
  exit /b 1
)

:have_venv
".venv\Scripts\python.exe" -c "import flask" >nul 2>&1
if %errorlevel%==0 goto :run
echo Installing the requirements ^(needs an internet connection, once^)...
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
if errorlevel 1 (
  echo Could not install the requirements. Check your internet connection.
  pause
  exit /b 1
)

:run
set "SYSMON_DASHBOARD_LAUNCHER=start.bat"
".venv\Scripts\python.exe" app.py %*
rem Exit code 75 = the dashboard asks for a restart (after an update or going back to the previous version).
if errorlevel 75 if not errorlevel 76 goto :restart
echo.
echo Sysmon Dashboard has stopped.
pause
exit /b

:restart
echo.
echo Restarting Sysmon Dashboard...
set "SYSMON_DASHBOARD_RESTARTED=1"
goto :run
