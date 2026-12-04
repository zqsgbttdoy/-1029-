param([ValidateSet('A','B')][string]$Set = 'A')
$ErrorActionPreference = 'Stop'
# Merge-release browser acceptance 20261202. Boots the CANDIDATE JAR (not target/classes).
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$tw = Split-Path $PSScriptRoot -Parent
$jar = Join-Path $tw 'third-party-20261120\runs\1796189302124\build\supervision-site-management-1.0.0.jar'
if (-not (Test-Path $jar)) { throw 'candidate jar missing' }
$hash = (Get-FileHash $jar -Algorithm SHA256).Hash
if ($hash -notlike '78BDB094*') { throw "jar fingerprint mismatch: $hash" }
if ($Set -eq 'A') { $bp = 18240; $sp = 18241; $cp = 19340 } else { $bp = 18340; $sp = 18341; $cp = 19440 }
$runDir = Join-Path $PSScriptRoot ('runs\' + $Set + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 12))
New-Item -ItemType Directory -Force -Path $runDir, (Join-Path $runDir 'logs'), (Join-Path $runDir 'uploads') | Out-Null
foreach ($port in $bp, $sp, $cp) {
  if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "port busy: $port" }
}
$env:SPRING_DATASOURCE_URL = 'jdbc:h2:mem:mergeaccept' + $Set + ';MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=15000'
$env:LOG_PATH = Join-Path $runDir 'logs'
$env:APP_UPLOAD_DIR = Join-Path $runDir 'uploads'
$java = 'C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot\bin\java.exe'
$backendArgs = @('-jar', ('"' + $jar + '"'), '--spring.profiles.active=e2e', ('--server.port=' + $bp), '--server.address=127.0.0.1')
$backend = Start-Process -FilePath $java -ArgumentList $backendArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'backend.out') -RedirectStandardError (Join-Path $runDir 'backend.err') -WorkingDirectory $runDir
$env:E2E_BACKEND_PORT = [string]$bp
$env:E2E_STATIC_PORT = [string]$sp
$static = Start-Process -FilePath 'node' -ArgumentList 'e2e-static-server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'static.out') -RedirectStandardError (Join-Path $runDir 'static.err')
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$edgeArgs = @('--headless=new', ('--remote-debugging-port=' + $cp), '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check', '--disable-gpu', ('"--user-data-dir=' + (Join-Path $runDir 'edge-profile') + '"'), 'about:blank')
$browser = Start-Process -FilePath $edge -ArgumentList $edgeArgs -PassThru -RedirectStandardOutput (Join-Path $runDir 'edge.out') -RedirectStandardError (Join-Path $runDir 'edge.err')
$ready = $false
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 1
  try {
    $health = Invoke-RestMethod ('http://127.0.0.1:' + $bp + '/api/auth/login') -Method Post -ContentType 'application/json' -Body '{"username":"admin","password":"123456"}' -TimeoutSec 3
    $browserReady = Invoke-RestMethod ('http://127.0.0.1:' + $cp + '/json/version') -TimeoutSec 2
    if ($health.code -eq 200 -and $browserReady.Browser) { $ready = $true; break }
  } catch {}
}
if (-not $ready) {
  Get-Content (Join-Path $runDir 'backend.out'), (Join-Path $runDir 'backend.err') -Tail 40 -ErrorAction SilentlyContinue | Write-Host
  throw 'isolated services not ready'
}
@{ set = $Set; runDir = $runDir; backend = $backend.Id; static = $static.Id; browser = $browser.Id; backendPort = $bp; base = ('http://127.0.0.1:' + $sp); cdp = ('http://127.0.0.1:' + $cp); jarSha256 = $hash } | ConvertTo-Json | Tee-Object -FilePath (Join-Path $PSScriptRoot ('run-info-' + $Set + '.json'))
Write-Host "READY set=$Set run=$runDir backend=$($backend.Id) static=$($static.Id) browser=$($browser.Id)"