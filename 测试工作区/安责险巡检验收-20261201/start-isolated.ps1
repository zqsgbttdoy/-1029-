$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$backendModule = Get-ChildItem $root -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'backend\pom.xml') } | Select-Object -First 1
$backendDir = Join-Path $backendModule.FullName 'backend'
$runDir = Join-Path $PSScriptRoot ('runs\' + [Guid]::NewGuid().ToString('N').Substring(0, 12))
New-Item -ItemType Directory -Force -Path $runDir, (Join-Path $runDir 'logs'), (Join-Path $runDir 'uploads') | Out-Null
$mvn = 'C:\tools\apache-maven-3.9.9\bin\mvn.cmd'
Push-Location $backendDir
try {
  & $mvn -o '-Dmaven.compiler.useIncrementalCompilation=false' dependency:build-classpath "-Dmdep.outputFile=$backendDir\target\cp.txt" *> (Join-Path $runDir 'classpath.log')
  if ($LASTEXITCODE -ne 0) { throw 'classpath build failed' }
} finally { Pop-Location }
$cpFile = Join-Path $backendDir 'target\cp.txt'
$classes = Join-Path $backendDir 'target\classes'
foreach ($port in 18240, 18241, 19340) {
  if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "port busy: $port" }
}
$env:SPRING_DATASOURCE_URL = 'jdbc:h2:mem:safetyacceptance;MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=15000'
$env:LOG_PATH = Join-Path $runDir 'logs'
$env:APP_UPLOAD_DIR = Join-Path $runDir 'uploads'
$cp = (Get-Content $cpFile -Raw -Encoding UTF8).Trim()
$java = 'C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot\bin\java.exe'
$backend = Start-Process -FilePath $java -ArgumentList '-cp', ('"' + $classes + ';' + $cp + '"'), 'com.supervision.SupervisionApplication', '--spring.profiles.active=e2e', '--server.port=18240', '--server.address=127.0.0.1' -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'backend.out') -RedirectStandardError (Join-Path $runDir 'backend.err') -WorkingDirectory $backendDir
$env:E2E_BACKEND_PORT = '18240'
$env:E2E_STATIC_PORT = '18241'
$static = Start-Process -FilePath 'node' -ArgumentList 'e2e-static-server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'static.out') -RedirectStandardError (Join-Path $runDir 'static.err')
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$edgeArgs = @('--headless=new', '--remote-debugging-port=19340', '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check', '--disable-gpu', ('--user-data-dir="' + (Join-Path $runDir 'edge-profile') + '"'), 'about:blank')
$browser = Start-Process -FilePath $edge -ArgumentList $edgeArgs -PassThru -RedirectStandardOutput (Join-Path $runDir 'edge.out') -RedirectStandardError (Join-Path $runDir 'edge.err')
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  try {
    $health = Invoke-RestMethod 'http://127.0.0.1:18240/api/auth/login' -Method Post -ContentType 'application/json' -Body '{"username":"admin","password":"123456"}' -TimeoutSec 3
    $browserReady = Invoke-RestMethod 'http://127.0.0.1:19340/json/version' -TimeoutSec 2
    if ($health.code -eq 200 -and $browserReady.Browser) { $ready = $true; break }
  } catch {}
}
if (-not $ready) {
  Get-Content (Join-Path $runDir 'backend.out'), (Join-Path $runDir 'backend.err') -Tail 30 -ErrorAction SilentlyContinue | Write-Host
  throw 'isolated services not ready'
}
@{ runDir = $runDir; backend = $backend.Id; static = $static.Id; browser = $browser.Id; base = 'http://127.0.0.1:18241'; cdp = 'http://127.0.0.1:19340' } | ConvertTo-Json | Tee-Object -FilePath (Join-Path $PSScriptRoot 'run-info.json')
Write-Host "READY run=$runDir backend=$($backend.Id) static=$($static.Id) browser=$($browser.Id)"
