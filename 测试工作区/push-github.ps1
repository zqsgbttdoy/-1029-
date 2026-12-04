$ErrorActionPreference = 'Continue'
$softDir = -join ([char]0x8F6F,[char]0x4EF6,[char]0x4E0B,[char]0x8F7D)
$git = "D:\$softDir\Git\cmd\git.exe"
$ssl = "D:/$softDir/Git/ucrt64/etc/ssl/certs/ca-bundle.crt"
Set-Location (Split-Path $PSScriptRoot -Parent)

# 1) verify committed message bytes (terminal rendering is GBK, so dump raw to file)
node -e "const{execFileSync}=require('child_process');const fs=require('fs');const g='D:/" + $softDir + "/Git/cmd/git.exe';fs.writeFileSync(process.env.APPDATA + '/../Local/Temp/last-commit-msg.txt',execFileSync(g,['log','-1','--format=%B']))"
Write-Output "MSG_DUMP_EXIT=$LASTEXITCODE"
Get-Content -Raw -Encoding UTF8 (Join-Path $env:TEMP "last-commit-msg.txt")
# code points of the first line: encoding-independent proof the message stored correctly
node -e 'const fs=require("fs");const s=fs.readFileSync(process.env.TEMP+"/last-commit-msg.txt","utf8").split("\n")[0];console.log("LEN="+s.length);console.log([...s].map(c=>c.codePointAt(0).toString(16)).join(" "))'

# 2) push to GitHub (origin)
& $git -c http.sslCAInfo=$ssl push origin main 2>&1 | ForEach-Object { $_.ToString() }
Write-Output "PUSH_EXIT=$LASTEXITCODE"

# 3) confirm remote head equals local head
$local = & $git rev-parse HEAD
$remote = (& $git -c http.sslCAInfo=$ssl ls-remote --heads origin main) -split "`t" | Select-Object -First 1
Write-Output "LOCAL =$local"
Write-Output "REMOTE=$remote"
if ($local -eq $remote) { Write-Output "PUSH_VERIFIED=OK" } else { Write-Output "PUSH_VERIFIED=MISMATCH" }
