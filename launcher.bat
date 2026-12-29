@echo off
rem Support Desk launcher - double-click to start the app and open it in your browser.
rem   launcher.bat        start it (or just open it, if it is already running)
rem   launcher.bat stop   stop the server
setlocal
cd /d "%~dp0"
set "PORT=38280"
set "URL=http://127.0.0.1:%PORT%"
rem A machine-wide PYTHONPATH (Spark) would put its own packages ahead of ours.
set "PYTHONPATH="

if /i "%~1"=="stop" goto :stop

call :is_running
if not errorlevel 1 (
  echo Support Desk is already running.
  goto :open
)
call :port_pid
if defined PID (
  echo Port %PORT% is being used by another program ^(process %PID%^).
  echo Close it, or change PORT in app.py and launcher.bat.
  pause
  exit /b 1
)

rem Use the course environment two folders up; otherwise make one here.
set "PY=%~dp0..\..\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=%~dp0.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo First run: creating the Python environment ...
  where uv >nul 2>nul || (
    echo uv is not installed. Install it from https://docs.astral.sh/uv/ and run this again.
    pause
    exit /b 1
  )
  uv venv .venv --python 3.11 || (pause & exit /b 1)
  uv pip install --python .venv -r requirements.txt || (rmdir /s /q .venv & pause & exit /b 1)
)

echo Starting Support Desk on %URL% ...
start "Support Desk server - close this window to stop" /min cmd /c ""%PY%" app.py || pause"

rem The first start is slow (it loads LangGraph), so wait up to 60 seconds.
for /l %%i in (1,1,60) do (
  call :is_running
  if not errorlevel 1 goto :open
  >nul ping -n 2 127.0.0.1
)
echo The server did not start. Open the minimized "Support Desk server" window to see the error.
pause
exit /b 1

:open
if not defined NO_BROWSER start "" "%URL%"
exit /b 0

:stop
rem Only stop the port's owner after it has identified itself as this app.
call :is_running
if errorlevel 1 (
  echo Support Desk is not running.
  exit /b 0
)
call :port_pid
taskkill /PID %PID% /T /F >nul
if errorlevel 1 (echo Could not stop process %PID%.) else (echo Support Desk stopped.)
exit /b 0

:is_running
curl.exe -s -m 2 "%URL%/api/health" 2>nul | findstr /c:"support-desk" >nul
exit /b %errorlevel%

:port_pid
set "PID="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:%PORT% .*LISTENING"') do set "PID=%%p"
exit /b 0
