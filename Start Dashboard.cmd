@echo off
cd /d "%~dp0"
title Local Outlook Dashboard
tasklist /FI "IMAGENAME eq OUTLOOK.EXE" | find /I "OUTLOOK.EXE" >nul
if errorlevel 1 start "" outlook.exe /recycle
node server.mjs
if errorlevel 1 pause
