param([string]$Script, [string]$OutFile)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$logPath = Join-Path $here '..\..\logs\merge-release-browser-20261202.log'
node $Script *> $OutFile
$ec = $LASTEXITCODE
Add-Content -Path $logPath -Value ("==== " + $Script + " @ " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " EXIT=" + $ec + " ====") -Encoding UTF8
Get-Content $OutFile -Encoding UTF8 | Tee-Object -Append -FilePath $logPath
Write-Host ("EXIT=" + $ec)
exit $ec