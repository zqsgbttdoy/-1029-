# 建筑详情管理验收：无头 Edge + CDP 19233，独立 profile，不影响用户浏览器
$ErrorActionPreference = 'Stop'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path -LiteralPath $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
$profileDir = Join-Path $PSScriptRoot '.edge-space-20261119'
$edgeArgs = @(
  '--headless=new',
  '--remote-debugging-port=19233',
  '--remote-debugging-address=127.0.0.1',
  '--remote-allow-origins=*',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  ('--user-data-dir="' + $profileDir + '"'),
  'about:blank'
)
$p = Start-Process -FilePath $edge -ArgumentList $edgeArgs -PassThru
Write-Host ('EDGE_LAUNCHED port=19233 pid=' + $p.Id)