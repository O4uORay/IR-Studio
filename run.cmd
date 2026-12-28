@echo off
setlocal
pwsh.exe -NoProfile -NonInteractive -File "%~dp0scripts\Build-Local.ps1" -Task run %*
exit /b %ERRORLEVEL%
