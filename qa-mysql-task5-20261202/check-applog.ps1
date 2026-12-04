$dir = Join-Path $PSScriptRoot '..\runs\mysql-task5-1796189993836\logs-prod'
Get-ChildItem -LiteralPath $dir -Recurse -File | ForEach-Object {
    Write-Output ('FILE ' + $_.FullName)
    Select-String -LiteralPath $_.FullName -Pattern 'Started', 'profile', 'Tomcat started' |
        Select-Object -First 8 | ForEach-Object { Write-Output $_.Line }
}
exit 0