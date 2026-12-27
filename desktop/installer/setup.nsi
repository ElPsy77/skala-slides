; Установщик настольной версии, NSIS 3. Собирает его: python desktop/build.py setup
; Ставит программу для одного человека, без прав администратора. Презентации лежат отдельно, в SkalaSlides.
; Передают при сборке: VERSION, NUMBERS (четыре числа), SOURCE (папка версии), OUTFILE.
; С ключом REMOVER нужна только программа удаления: она едет в папке версии, и обновление кладёт её на место прежней.

Unicode true
!ifdef QUICK ; для проб: собирается за секунды, но весит больше
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
!endif
RequestExecutionLevel user
ManifestDPIAware true

!include MUI2.nsh
!include LogicLib.nsh
!include WinVer.nsh
!include x64.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SkalaSlides"
!define PAGE "https://github.com/ElPsy77/skala-slides"

Name "Скала"
Caption "Установка «Скалы»"
UninstallCaption "Удаление «Скалы»"
OutFile "${OUTFILE}"
!ifdef REMOVER
  !uninstfinalize 'copy /y "%1" "${REMOVER}" >nul' = 0
!endif
InstallDir "$LOCALAPPDATA\Programs\Skala"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
BrandingText " "
VIProductVersion "${NUMBERS}"
VIAddVersionKey /LANG=1049 "ProductName" "Скала"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка «Скалы»"
VIAddVersionKey /LANG=1049 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "LegalCopyright" "MIT, ${PAGE}"

Var Data        ; папка с презентациями
Var ModelsBox   ; галочки при удалении
Var SettingsBox
Var CopiesBox
Var Models      ; и что в них отмечено
Var Settings
Var Copies
Var Known       ; что уже есть на компьютере
Var Next        ; что будет при первом запуске

!define MUI_ICON "..\icons\icon.ico"
!define MUI_UNICON "..\icons\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "side.bmp"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Прервать установку «Скалы»?"

!define MUI_WELCOMEPAGE_TITLE "Установка «Скалы»"
!define MUI_WELCOMEPAGE_TEXT "Программа слушает запись песни и делает слайды с текстом для проектора.$\r$\n$\r$\nУстановка займёт около минуты. Права администратора не нужны.$\r$\n$\r$\n$Known"
!insertmacro MUI_PAGE_WELCOME

!define MUI_DIRECTORYPAGE_TEXT_TOP "Папку можно не менять. Здесь будет лежать сама программа, около 200 МБ. Презентации и записи лежат отдельно: $Data"
!define MUI_PAGE_HEADER_TEXT "Папка программы"
!define MUI_PAGE_HEADER_SUBTEXT "Куда установить «Скалу»."
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "«Скала» установлена"
!define MUI_FINISHPAGE_TEXT "Дальше открывайте её ярлыком на рабочем столе или из меню «Пуск».$\r$\n$\r$\n$Next"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Skala.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть «Скалу»"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Ярлык на рабочем столе"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_PAGE_FINISH

UninstPage custom un.Ask un.Answered
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"

; --- установка -------------------------------------------------------------------

!macro FindData
  ReadEnvStr $Data SKALA_HOME
  ${If} $Data == ""
    StrCpy $Data "$PROFILE\SkalaSlides"
  ${EndIf}
!macroend

; Просит открытую программу закрыться: она сама сохранит правки и остановит свой сервер.
!macro CloseProgram un
Function ${un}CloseProgram
  again:
  ${IfNot} ${FileExists} "$INSTDIR\Skala.exe"
    Return
  ${EndIf}
  ExecWait '"$INSTDIR\Skala.exe" --close' $0
  ${If} $0 <> 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "«Скала» сейчас открыта. Закройте её и нажмите «Повтор». Если идёт показ, сначала закончите его." /SD IDCANCEL IDRETRY again
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd
!macroend
!insertmacro CloseProgram ""
!insertmacro CloseProgram "un."

Function .onInit
  !insertmacro FindData
  ${IfNot} ${RunningX64}
  ${OrIf} ${IsNativeARM64}
    MessageBox MB_OK|MB_ICONSTOP "«Скале» нужна обычная 64-битная Windows 11 (процессор Intel или AMD)." /SD IDOK
    Quit
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "«Скале» нужна Windows 11." /SD IDOK
    Quit
  ${EndIf}
  ; TODO: пройти проверку на Windows 10 и убрать этот вопрос: docs/ROADMAP.md, раздел 4
  ${IfNot} ${AtLeastBuild} 22000
    MessageBox MB_YESNO|MB_ICONQUESTION "«Скала» проверена на Windows 11. На этой версии Windows она может не заработать. Всё равно установить?" /SD IDYES IDYES go
    Quit
    go:
  ${EndIf}
  StrCpy $Known "Презентации и записи будут лежать в папке$\r$\n$Data"
  StrCpy $Next "При первом запуске программа предложит скачать модель, которая слушает песни. Это нужно один раз."
  ${If} ${FileExists} "$Data\models\gigaam-multilingual-v2\multilingual_v2_rnnt_encoder.int8.onnx"
    StrCpy $Known "«Скала» на этом компьютере уже была: презентации и модель распознавания на месте, скачивать их снова не придётся."
    StrCpy $Next "Презентации и модель, которая слушает песни, уже на месте: можно сразу добавлять песню."
  ${EndIf}
FunctionEnd

Section
  Call CloseProgram
  SetDetailsPrint textonly
  DetailPrint "Копирую программу…"
  SetDetailsPrint none
  ; Папка версии появляется сразу целой: оборванная установка не испортит прежнюю версию.
  RMDir /r "$INSTDIR\versions\.${VERSION}.part"
  SetOutPath "$INSTDIR\versions\.${VERSION}.part"
  !ifndef REMOVER
    File /r "${SOURCE}\*.*"
  !endif
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\versions\${VERSION}"
  ClearErrors
  Rename "$INSTDIR\versions\.${VERSION}.part" "$INSTDIR\versions\${VERSION}"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "Не получилось записать файлы. Возможно, их держит антивирус. Перезагрузите компьютер и запустите установку ещё раз. Презентации на месте." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  File "/oname=Skala.exe" "${SOURCE}\launcher.exe"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; Запоминает рабочую версию и кладёт ярлык в меню «Пуск».
  ExecWait '"$INSTDIR\Skala.exe" --installed ${VERSION}' $0
  ${If} $0 <> 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Программа установлена, но ярлык не создался. Открывайте её файлом $INSTDIR\Skala.exe" /SD IDOK
  ${EndIf}

  WriteRegStr HKCU "${KEY}" "DisplayName" "Скала"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Skala.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "ElPsy77"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "${PAGE}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0
SectionEnd

Function DesktopShortcut
  ExecWait '"$INSTDIR\Skala.exe" --installed ${VERSION} --desktop'
FunctionEnd

; --- удаление ----------------------------------------------------------------------

Function un.onInit
  !insertmacro FindData
FunctionEnd

; Презентации, записи и картинки остаются всегда. Остальное только по отдельной просьбе.
Function un.Ask
  !insertmacro MUI_HEADER_TEXT "Удаление «Скалы»" "Программа исчезнет, презентации останутся."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 34u "Презентации, записи песен и картинки останутся в папке$\r$\n$Data$\r$\nЕсли установить «Скалу» снова, всё будет на своих местах."
  Pop $0
  ${NSD_CreateLabel} 0 42u 100% 10u "Удалить вместе с программой ещё и:"
  Pop $0
  ${NSD_CreateCheckbox} 8u 56u 95% 12u "модель распознавания, около 1 ГБ: потом её придётся скачивать снова"
  Pop $ModelsBox
  ${NSD_CreateCheckbox} 8u 71u 95% 12u "настройки программы"
  Pop $SettingsBox
  ${NSD_CreateCheckbox} 8u 86u 95% 12u "резервные копии: прежние версии презентаций"
  Pop $CopiesBox
  ${NSD_CreateLabel} 0 106u 100% 20u "Если вы открываете «Скалу» ещё и в браузере файлом start, модель нужна и там."
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Удалить"
  nsDialogs::Show
FunctionEnd

Function un.Answered
  ; Сами галочки не затираем: после «Нет» человек вернётся к ним и ответит ещё раз.
  ${NSD_GetState} $ModelsBox $Models
  ${NSD_GetState} $SettingsBox $Settings
  ${NSD_GetState} $CopiesBox $Copies
  ${If} $Copies == ${BST_CHECKED}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Прежние версии презентаций уйдут в корзину Windows. Сами презентации останутся. Убрать копии?" IDYES yes
    Abort
    yes:
  ${EndIf}
FunctionEnd

Section "Uninstall"
  Call un.CloseProgram
  SetDetailsPrint none
  ; Копии убираем первыми: в корзину их кладёт сама программа. Не вышло: они остаются, стирать их навсегда нельзя.
  ${If} $Copies == ${BST_CHECKED}
    ClearErrors
    ExecWait '"$INSTDIR\Skala.exe" --recycle "$Data\backups" "$Data\update-copies"' $0
    ${If} ${Errors}
    ${OrIf} $0 <> 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "Прежние версии презентаций не поместились в корзину Windows и остались на месте, в папке$\r$\n$Data$\r$\n$\r$\nЕсли они не нужны, удалите из неё сами папки backups и update-copies." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; Удаляем только папки версий: человек мог положить рядом что-то своё.
  FindFirst $0 $1 "$INSTDIR\versions\*"
  ${DoWhile} $1 != ""
    ${If} $1 != "."
    ${AndIf} $1 != ".."
      ${If} ${FileExists} "$INSTDIR\versions\$1\files.json"
      ${OrIf} ${FileExists} "$INSTDIR\versions\$1\Skala.exe"
        RMDir /r "$INSTDIR\versions\$1"
      ${EndIf}
    ${EndIf}
    FindNext $0 $1
  ${Loop}
  FindClose $0
  RMDir "$INSTDIR\versions"
  Delete "$INSTDIR\Skala.exe"
  Delete "$INSTDIR\Skala.new.exe"
  Delete "$INSTDIR\skala-*.tmp"
  Delete "$INSTDIR\state.json"
  Delete "$INSTDIR\state.json.new"
  Delete "$INSTDIR\why.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Скала.lnk"
  Delete "$DESKTOP\Скала.lnk"
  DeleteRegKey HKCU "${KEY}"

  ${If} $Models == ${BST_CHECKED}
    RMDir /r "$Data\models"
    RMDir /r "$Data\gpu"
  ${EndIf}
  ${If} $Settings == ${BST_CHECKED}
    Delete "$Data\desktop.json"
    RMDir /r "$Data\webview"
    RMDir /r "$Data\updates"
  ${EndIf}
SectionEnd
