@echo off
rem Clear PowerShell 7's module path so Windows PowerShell finds its own modules
setlocal
set "PSModulePath="
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
