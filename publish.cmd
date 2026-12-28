@echo off
setlocal
pwsh.exe -NoProfile -NonInteractive -File "%~dp0scripts\Build-Local.ps1" -Task publish %*
exit /b %ERRORLEVEL%
