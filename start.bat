@echo off
chcp 65001 >nul
setlocal
if not exist "%~dp0server\skala\launcher.py" goto unpack
set "DATA=%SKALA_HOME%"
if not defined DATA set "DATA=%USERPROFILE%\SkalaSlides"
"%DATA%\venv\Scripts\python.exe" -c "pass" >nul 2>&1
if not errorlevel 1 goto run
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1"
exit /b %errorlevel%

:run
set "PYTHONPYCACHEPREFIX=%DATA%\cache\pyc"
del "%DATA%\address.txt" >nul 2>&1
cd /d "%~dp0server"
start "" "%DATA%\venv\Scripts\pythonw.exe" -X utf8 -m skala %*
for /l %%i in (1,1,45) do (
  if exist "%DATA%\address.txt" goto ready
  ping -n 2 127.0.0.1 >nul
)
goto silent

:ready
set /p URL=<"%DATA%\address.txt"
echo.
echo   Программа открыта в браузере: %URL%
echo   Если браузер не открылся, введите этот адрес сами. Это окно закроется само.
ping -n 5 127.0.0.1 >nul
exit /b 0

:silent
echo.
echo   Программа не ответила за 45 секунд. Запустите её ещё раз.
echo   Если не поможет, запустите install: он починит недостающее.
echo   Журнал лежит здесь: %DATA%\logs
echo.
echo   Нажмите любую клавишу, чтобы закрыть окно.
pause >nul
exit /b 1

:unpack
echo.
echo   Файл запущен прямо из архива, поэтому остальных файлов программы рядом нет.
echo   Закройте это окно, нажмите на архив правой кнопкой, выберите «Извлечь всё»
echo   и запустите этот же файл из новой папки.
echo.
echo   Нажмите любую клавишу, чтобы закрыть окно.
pause >nul
exit /b 1
