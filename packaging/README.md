# Windows x64 安裝檔

在乾淨的 Windows x64 環境執行。使用 PowerShell 7.4+、官方 Node.js 26.14.0 x64、Python 3.12 x64（含 pip）、Windows 內建的 .NET Framework C# 編譯器和 tar.exe。

```powershell
pwsh -File .\packaging\build.ps1
```

每次會在暫存資料夾下建立新的輸出目錄。安裝程式使用 NSIS 3.13，採用明確的原始碼檔案清單。Node 執行檔與兩份下載的 ZIP 都會驗證 SHA-256。Python 套件放在獨立的暫存目錄，安裝程式不會設定系統 PATH。發版只上傳 Setup.exe 和同名 .sha256。版本號變更時一併更新安裝指令稿、啟動器及下載連結。

驗收時請使用未安裝 Relay 的 Windows 帳號。確認安裝、捷徑、啟動、瀏覽器頁面與內建網頁工具，再從偏好設定停止服務。解除安裝後應保留 %LOCALAPPDATA%\RelayChat 資料及所有非安裝檔。
