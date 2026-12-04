param([string]$Ports = '13360,18130,18131,8080,8081')
$wanted = $Ports.Split(',')
$rows = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $wanted -contains [string]$_.LocalPort } |
    Select-Object LocalAddress, LocalPort, OwningProcess
if ($null -eq $rows) { Write-Output '[]' }
else { Write-Output (ConvertTo-Json -InputObject @($rows) -Compress) }
exit 0