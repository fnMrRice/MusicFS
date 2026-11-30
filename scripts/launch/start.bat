@echo off
setlocal EnableExtensions DisableDelayedExpansion
title MusicFS
pushd "%~dp0"
if errorlevel 1 goto location_error

if exist ".incomplete" (
    echo ERROR: This package is incomplete. Build a new package first.
    goto failed
)
if not exist "bin\musicfs.exe" (
    echo ERROR: bin\musicfs.exe is missing. Run start.bat from the package directory.
    goto failed
)
if not exist "web\index.html" (
    echo ERROR: web\index.html is missing. Build a complete package first.
    goto failed
)
if exist "configs\server.yaml" goto config_ready
if not exist "configs\server.example.yaml" (
    echo ERROR: configs\server.example.yaml is missing.
    goto failed
)
copy /y "configs\server.example.yaml" "configs\server.yaml" >nul
if errorlevel 1 goto failed
echo Created configs\server.yaml. Select music directories in Web settings after startup.

:config_ready
for %%I in ("configs\server.yaml") do set "config_attributes=%%~aI"
if /i "%config_attributes:~0,1%"=="d" (
    echo ERROR: configs\server.yaml must be a regular file.
    goto failed
)
if defined MUSICFS_ACCESS_TOKEN goto start_server
set "token_file=configs\access-token.txt"
if not exist "%token_file%" if exist "configs\admin-token.txt" set "token_file=configs\admin-token.txt"
if exist "%token_file%" goto load_token
set "token_temp=configs\.access-token-%RANDOM%-%RANDOM%.tmp"
"bin\musicfs.exe" token >"%token_temp%"
if errorlevel 1 goto token_failed
set /p "MUSICFS_ACCESS_TOKEN=" <"%token_temp%"
if not defined MUSICFS_ACCESS_TOKEN goto token_failed
ren "%token_temp%" "access-token.txt" >nul 2>&1
if errorlevel 1 (
    if not exist "%token_file%" goto token_failed
    del /q "%token_temp%" >nul 2>&1
)

:load_token
set "MUSICFS_ACCESS_TOKEN="
set /p "MUSICFS_ACCESS_TOKEN=" <"%token_file%"
if not defined MUSICFS_ACCESS_TOKEN (
    echo ERROR: Token file is empty. Supply a valid access token.
    goto failed
)
clip <"%token_file%"
if errorlevel 1 (
    echo Clipboard unavailable. Read your login token from %token_file%.
) else (
    echo Login token copied to clipboard. Paste it into the Web login page.
)

:start_server
echo Starting MusicFS. Default page: http://127.0.0.1:8080
echo Use the address in configs\server.yaml if you changed the listener.
echo Keep this window open. Press Ctrl+C to stop the server.
"bin\musicfs.exe" serve --config "configs\server.yaml" %*
if errorlevel 1 goto failed
popd
exit /b 0

:token_failed
if defined token_temp del /q "%token_temp%" >nul 2>&1
echo ERROR: Failed to generate or save an access token.
goto failed

:failed
echo MusicFS could not start. Review the error above.
pause
popd
exit /b 1

:location_error
echo ERROR: Cannot open the package directory.
pause
exit /b 1
