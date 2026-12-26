@echo off
chcp 65001 >nul
if not exist "%~dp0scripts\install.ps1" goto unpack
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
exit /b %errorlevel%

:unpack
echo.
echo   Файл запущен прямо из архива, поэтому остальных файлов программы рядом нет.
echo   Закройте это окно, нажмите на архив правой кнопкой, выберите «Извлечь всё»
echo   и запустите этот же файл из новой папки.
echo.
echo   Нажмите любую клавишу, чтобы закрыть окно.
pause >nul
exit /b 1
