Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RelayAgentChat"
Name "Relay 多模型聊天室"
OutFile "${BUILD}\Relay-Agent-Chat-3.0.0-Windows-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\RelayAgentChat"
RequestExecutionLevel user
SetCompressor zlib
VIProductVersion "3.0.0.0"
VIAddVersionKey "ProductName" "Relay Agent Chat"
VIAddVersionKey "FileDescription" "Relay Agent Chat Setup"
VIAddVersionKey "FileVersion" "3.0.0"
VIAddVersionKey "LegalCopyright" "2026 jiawei0601"
!define MUI_ICON "Relay.ico"
!define MUI_UNICON "Relay.ico"
!define MUI_WELCOMEPAGE_TEXT "安裝 Relay 3.0 至目前的 Windows 帳號。$\r$\n$\r$\n已內含 Node.js、Python 和 Playwright。請準備至少一個模型 CLI。可安裝 Ollama 並下載文字模型，或登入 Codex、Claude Code 或 Antigravity。$\r$\n$\r$\n若要更新，請先在偏好設定停止本機服務。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Relay.exe"
!define MUI_FINISHPAGE_LINK "使用說明與模型設定"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/jiawei0601/relay-agent-chat#readme"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "TradChinese"
!insertmacro MUI_LANGUAGE "English"

!macro EnsureClosed
  IfFileExists "$INSTDIR\Relay.exe" 0 ready
  ClearErrors
  FileOpen $0 "$INSTDIR\Relay.exe" a
  IfErrors busy
  FileClose $0
  Goto ready
  busy:
    MessageBox MB_OK|MB_ICONSTOP "請先在 Relay 偏好設定停止本機服務，再重試。" /SD IDOK
    SetErrorLevel 2
    Abort
  ready:
!macroend
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "Windows x64 required." /SD IDOK
    Abort
  ${EndIf}
  !insertmacro EnsureClosed
FunctionEnd
Function un.onInit
  !insertmacro EnsureClosed
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  File /r "${BUILD}\app\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Relay Agent Chat.lnk" "$INSTDIR\Relay.exe"
  CreateShortcut "$DESKTOP\Relay Agent Chat.lnk" "$INSTDIR\Relay.exe"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "Relay Agent Chat"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "3.0.0"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\Relay.exe"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "jiawei0601"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetOutPath "$TEMP"
  Delete "$SMPROGRAMS\Relay Agent Chat.lnk"
  Delete "$DESKTOP\Relay Agent Chat.lnk"
  DeleteRegKey HKCU "${REGKEY}"
  !include "${BUILD}\remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
