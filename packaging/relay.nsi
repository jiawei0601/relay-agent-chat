Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!define VERSION "3.1.0"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RelayAgentChat"
Name "Relay 多模型聊天室"
OutFile "${BUILD}\Relay-Agent-Chat-${VERSION}-Windows-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\RelayAgentChat"
RequestExecutionLevel user
SetCompressor zlib
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Relay Agent Chat"
VIAddVersionKey "FileDescription" "Relay Agent Chat Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "2026 jiawei0601"
!define MUI_ICON "Relay.ico"
!define MUI_UNICON "Relay.ico"
!define MUI_WELCOMEPAGE_TEXT "安裝 Relay ${VERSION} 至目前的 Windows 帳號。$\r$\n$\r$\n已內含 Node.js、Python 和 Playwright。請準備至少一個模型 CLI。可安裝 Ollama 並下載文字模型，或登入 Codex、Claude Code 或 Antigravity。$\r$\n$\r$\n網頁功能另需 Chrome 或 Edge。升級前請先在偏好設定停止本機服務。安裝會保留聊天紀錄與 Agent 設定。"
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

!macro Fail code reason
  MessageBox MB_OK|MB_ICONSTOP "${reason}" /SD IDOK
  SetErrorLevel ${code}
  Abort
!macroend

; Never append data. Request a writable handle to catch in-use executables.
!macro CheckFile file
  ${If} ${FileExists} "$INSTDIR\${file}"
    ClearErrors
    FileOpen $0 "$INSTDIR\${file}" a
    ${If} ${Errors}
      !insertmacro Fail 2 "無法更新 ${file}。請先在 Relay 偏好設定停止本機服務，並確認檔案可寫入。"
    ${EndIf}
    FileClose $0
  ${EndIf}
!macroend

!macro EnsureClosed
  !insertmacro CheckFile "Relay.exe"
  !insertmacro CheckFile "node.exe"
  !insertmacro CheckFile "runtime\python.exe"
  !insertmacro CheckFile "runtime\playwright\driver\node.exe"
!macroend

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${IsNativeAMD64}
    !insertmacro Fail 3 "需要 Windows 10 或更新版本的 x64 系統。"
  ${EndIf}
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  SetRegView 32
  ${If} $0 < 393295
    !insertmacro Fail 4 "請先安裝 .NET Framework 4.6 或更新版本。"
  ${EndIf}
  !insertmacro EnsureClosed
  ClearErrors
  CreateDirectory "$INSTDIR"
  IfErrors denied
  GetTempFileName $0 "$INSTDIR"
  IfErrors denied
  Delete "$0"
  IfErrors denied
  StrCpy $0 "$INSTDIR"
  System::Call 'kernel32::GetDiskFreeSpaceExW(w r0, *l .r1, p 0, p 0) i.r2'
  StrCmp $2 0 denied
  System::Int64Op $1 < 536870912
  Pop $2
  ${If} $2 != 0
    !insertmacro Fail 6 "安裝磁碟至少需要 512 MiB 可用空間。"
  ${EndIf}
  Return
  denied:
    !insertmacro Fail 5 "無法存取安裝資料夾或檢查可用空間，請確認權限。$\r$\n$INSTDIR"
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
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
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
