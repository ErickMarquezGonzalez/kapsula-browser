; Instalador de Kapsula para Windows (NSIS). Se compila con build/make-installer.js a partir de dist/win-unpacked.
; Instalación por usuario (sin permisos de administrador) en %LOCALAPPDATA%\Programs\Kapsula.
Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define APP "Kapsula"
!define EXE "Kapsula.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\dev.nerdx.kapsula"
!define CLIENT_KEY "Software\Clients\StartMenuInternet\Kapsula"

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
BrandingText "Kapsula ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=3082 "ProductName" "Kapsula"
VIAddVersionKey /LANG=3082 "FileDescription" "Instalador de Kapsula"
VIAddVersionKey /LANG=3082 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=3082 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=3082 "LegalCopyright" "Kapsula"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir Kapsula"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SpanishInternational"

Var Relaunch

Function .onInit
  ; Actualización automática: Kapsula lanza «Kapsula-Setup.exe /S [/RELAUNCH]» y se cierra.
  StrCpy $Relaunch 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/RELAUNCH" $R1
  IfErrors +2 0
  StrCpy $Relaunch 1
FunctionEnd

Function CloseRunning
  ; Kapsula debe estar cerrado para reemplazar sus archivos.
  IfSilent 0 interactive
  ; En silencio (actualización): se espera hasta 30 s a que Kapsula termine de cerrarse y luego se fuerza.
  StrCpy $1 0
  wait:
  FindWindow $0 "Chrome_WidgetWin_1" "Kapsula"
  StrCmp $0 0 gone
  IntOp $1 $1 + 1
  IntCmp $1 60 force
  Sleep 500
  Goto wait
  force:
  nsExec::Exec 'taskkill /F /T /IM ${EXE}'
  Pop $0
  gone:
  Sleep 1500 ; los procesos hijos (renderizadores) sueltan los archivos
  nsExec::Exec 'taskkill /F /T /IM ${EXE}'
  Pop $0
  Return
  interactive:
  retry:
  FindWindow $0 "Chrome_WidgetWin_1" "Kapsula"
  StrCmp $0 0 done
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Cierra Kapsula para continuar." IDRETRY retry
  Abort
  done:
FunctionEnd

Section "Kapsula" SecMain
  Call CloseRunning
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRCDIR}\*.*"
  WriteUninstaller "$INSTDIR\Desinstalar Kapsula.exe"

  CreateShortCut "$SMPROGRAMS\Kapsula.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  ; Al actualizar en silencio no se vuelve a crear el acceso del escritorio si el usuario lo borró.
  IfSilent +2 0
  CreateShortCut "$DESKTOP\Kapsula.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  ; Programas y características
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "Kapsula"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "nerdx"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Desinstalar Kapsula.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" $0

  ; Registro como navegador (Configuración → Aplicaciones predeterminadas)
  WriteRegStr HKCU "${CLIENT_KEY}" "" "Kapsula"
  WriteRegStr HKCU "${CLIENT_KEY}\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${CLIENT_KEY}\shell\open\command" "" '"$INSTDIR\${EXE}"'
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities" "ApplicationName" "Kapsula"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities" "ApplicationDescription" "Navegador con contenedores, sin anuncios ni rastreo"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\URLAssociations" "http" "KapsulaURL"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\URLAssociations" "https" "KapsulaURL"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\FileAssociations" ".htm" "KapsulaHTML"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\FileAssociations" ".html" "KapsulaHTML"
  WriteRegStr HKCU "${CLIENT_KEY}\Capabilities\StartMenu" "StartMenuInternet" "Kapsula"
  WriteRegStr HKCU "Software\RegisteredApplications" "Kapsula" "${CLIENT_KEY}\Capabilities"
  WriteRegStr HKCU "Software\Classes\KapsulaURL" "" "Enlace web de Kapsula"
  WriteRegStr HKCU "Software\Classes\KapsulaURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\KapsulaURL\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Classes\KapsulaURL\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "Software\Classes\KapsulaHTML" "" "Documento HTML de Kapsula"
  WriteRegStr HKCU "Software\Classes\KapsulaHTML\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Classes\KapsulaHTML\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  StrCmp $Relaunch 1 0 +2
  Exec '"$INSTDIR\${EXE}"'
SectionEnd

Function un.onInit
  FindWindow $0 "Chrome_WidgetWin_1" "Kapsula"
  StrCmp $0 0 +3
  MessageBox MB_OK|MB_ICONEXCLAMATION "Cierra Kapsula antes de desinstalarlo."
  Abort
FunctionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\Kapsula.lnk"
  Delete "$DESKTOP\Kapsula.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${CLIENT_KEY}"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Kapsula"
  DeleteRegKey HKCU "Software\Classes\KapsulaURL"
  DeleteRegKey HKCU "Software\Classes\KapsulaHTML"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Los datos del usuario (%APPDATA%\Kapsula) se conservan.
SectionEnd
