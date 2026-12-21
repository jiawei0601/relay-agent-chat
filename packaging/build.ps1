# Build with PowerShell 7, signed Node.js 26.14.0 x64 and Python 3.12 x64.
param([string]$Cache=(Join-Path $env:TEMP 'relay-dist-310'))
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$src=Split-Path $PSScriptRoot
$build=Join-Path $Cache ([guid]::NewGuid().ToString())
$app=Join-Path $build 'app'
$runtime=Join-Path $app 'runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
Write-Host "Build: $build"
function Get-CheckedArchive($name,$url,$hash) {
    $zip=Join-Path $Cache $name
    if (!(Test-Path -LiteralPath $zip)) {Invoke-WebRequest $url -OutFile $zip}
    if((Get-FileHash $zip).Hash -ne $hash){throw "Checksum mismatch: $name"}
    return $zip
}
$nsis=Get-CheckedArchive 'nsis.zip' 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip' 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8'
$py=Get-CheckedArchive 'python.zip' 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
tar.exe -xf $nsis -C $build
tar.exe -xf $py -C $runtime
Add-Content "$runtime/python312._pth" -Encoding ascii -Value ([Environment]::NewLine+'..')
$wheels=Join-Path $build 'wheels'
python -m pip install --disable-pip-version-check --no-compile --only-binary=:all: --target $wheels playwright==1.65.3 greenlet==3.5.6
foreach($name in @('playwright','greenlet','playwright-1.65.3.dist-info','greenlet-3.5.6.dist-info')){
    Copy-Item -LiteralPath (Join-Path $wheels $name) -Destination $runtime -Recurse
}
$node=(Get-Command node.exe).Source
if((Get-FileHash $node).Hash -ne '14C768F33959DD5678C37BE4D8C31784F6821DEDD3B7FE49831858D6D1345623'){throw 'Use official Node.js v26.14.0 x64'}
Copy-Item $node -Destination $app
Invoke-WebRequest https://raw.githubusercontent.com/nodejs/node/v26.14.0/LICENSE -OutFile "$app/node-LICENSE.txt"
Copy-Item "$build/nsis-3.13/COPYING" "$app/nsis-LICENSE.txt"
foreach($name in @('LICENSE','README.md','preview.png','chat.mjs','collaboration.mjs','network.mjs','providers.mjs','server.mjs','workspace.mjs','web_worker.py','search.py','updates.mjs')){
    Copy-Item -LiteralPath (Join-Path $src $name) -Destination $app
}
New-Item -ItemType Directory "$app/public" | Out-Null
foreach($name in @('app.js','art.js','index.html','logo.svg','project.css','project.js','routing.js','style.css')){
    Copy-Item -LiteralPath (Join-Path "$src/public" $name) -Destination "$app/public"
}
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /utf8output /codepage:65001 "/win32icon:$PSScriptRoot\Relay.ico" "/out:$app\Relay.exe" "$PSScriptRoot\Launcher.cs"
$manifest=foreach($entry in (Get-ChildItem $app -Recurse -Force | Sort-Object FullName -Descending)){
    $rel=$entry.FullName.Substring($app.Length+1).Replace('$','$$')
    if($entry.PSIsContainer){'RMDir "$INSTDIR\'+$rel+'"'}else{'Delete "$INSTDIR\'+$rel+'"'}
}
Set-Content "$build/remove.nsh" -Value $manifest -Encoding utf8BOM
& "$build/nsis-3.13/Bin/makensis.exe" /V2 /INPUTCHARSET UTF8 "/DBUILD=$build" "$PSScriptRoot\relay.nsi"
$setup=Get-Item "$build/*Setup.exe"
if(!$setup){throw 'Installer missing'}
Set-Content "$($setup.FullName).sha256" -Encoding ascii -Value ((Get-FileHash $setup).Hash.ToLower()+'  '+$setup.Name)
Write-Host $setup.FullName
