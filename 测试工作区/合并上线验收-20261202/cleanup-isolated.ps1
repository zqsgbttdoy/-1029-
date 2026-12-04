# Task#6 step5: stop isolated processes by run-info PIDs (verify identity first), then re-check ports.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logPath = Join-Path $here '..\..\logs\merge-release-browser-20261202.log'
$lines = @()
function Log([string]$m) { $script:lines += $m; Write-Host $m }
Log ("==== cleanup @ " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " ====")
$infos = @()
foreach ($f in @('run-info-A.json', 'run-info-B.json')) {
  $infos += (Get-Content (Join-Path $here $f) -Encoding UTF8 -Raw | ConvertFrom-Json)
}
$targets = @()
foreach ($i in $infos) {
  $targets += @{ pid = [int]$i.backend; kind = 'java';   marker = 'supervision-site-management-1.0.0.jar'; set = $i.set }
  $targets += @{ pid = [int]$i.static;  kind = 'node';   marker = 'e2e-static-server'; set = $i.set }
  $targets += @{ pid = [int]$i.browser; kind = 'msedge'; marker = ('runs\' + $i.set + '-'); set = $i.set }
}
foreach ($t in $targets) {
  $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $t.pid) -ErrorAction SilentlyContinue
  if (-not $p) { Log ("SKIP set=" + $t.set + " pid=" + $t.pid + " already gone"); continue }
  $nameOk = $p.Name -like ($t.kind + '*')
  $cmdOk = $p.CommandLine -and $p.CommandLine.Contains($t.marker)
  if ($nameOk -and $cmdOk) {
    Log ("KILL set=" + $t.set + " pid=" + $t.pid + " name=" + $p.Name + " identity-verified")
    & taskkill /T /F /PID $t.pid 2>&1 | ForEach-Object { Log ("  " + $_) }
  } else {
    Log ("REFUSE set=" + $t.set + " pid=" + $t.pid + " name=" + $p.Name + " nameOk=" + $nameOk + " cmdOk=" + $cmdOk + " (identity mismatch, NOT killed)")
  }
}
# sweep any leftover edge children bound to our profile dirs only
foreach ($i in $infos) {
  $marker = 'edge-profile'
  $runMark = ($i.runDir -replace '\\', '\\')
  $left = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($i.runDir) }
  foreach ($l in $left) {
    Log ("SWEEP set=" + $i.set + " leftover edge pid=" + $l.ProcessId)
    & taskkill /T /F /PID $l.ProcessId 2>&1 | ForEach-Object { Log ("  " + $_) }
  }
}
Start-Sleep -Seconds 2
# port re-check
$isoPorts = @(18240, 18241, 19340, 18340, 18341, 19440)
$net = netstat -ano | Select-String 'LISTENING'
foreach ($port in $isoPorts) {
  $hit = $net | Select-String (':' + $port + '\s')
  if ($hit) { Log ("ISOLATED-PORT " + $port + " STILL LISTENING: " + ($hit -join ' | ')) } else { Log ("ISOLATED-PORT " + $port + " clear") }
}
foreach ($port in @(8080, 8081)) {
  $hit = $net | Select-String (':' + $port + '\s')
  if ($hit) { Log ("OFFICIAL-PORT " + $port + " still LISTENING: " + ($hit -join ' | ')) } else { Log ("OFFICIAL-PORT " + $port + " MISSING!") }
}
$lines | Add-Content -Path $logPath -Encoding UTF8