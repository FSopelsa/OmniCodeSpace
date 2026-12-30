@echo off
setlocal DisableDelayedExpansion
set "SERVER_MANAGER_FILE=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "$ErrorActionPreference='Stop'; $file=Get-Content -LiteralPath $env:SERVER_MANAGER_FILE -Raw -Encoding UTF8; & ([scriptblock]::Create(($file -split '(?m)^# PowerShell\r?$',2)[1]))"
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0

# PowerShell
$ports = 3000, 4000, 4173, 5173, 5174, 8080, 8081, 8088, 8091, 9099
$grafana = 'powershell.exe -NoProfile -Command "$env:OMNI_GRAFANA_ENDPOINT=Read-Host ''Query URL''; $env:OMNI_GRAFANA_INSTANCE=Read-Host ''Metrics instance ID''; $env:OMNI_GRAFANA_TOKEN=[Net.NetworkCredential]::new('''',(Read-Host ''Read token'' -AsSecureString)).Password; npm.cmd run dev"'

function Read-ManagerInput($prompt, $default = '') {
    if ($default) { $prompt += " [$default]" }
    [Console]::Write("$prompt ")
    $answer = [Console]::ReadLine()
    if ($null -eq $answer) { exit 0 }
    if ($answer.Trim()) { return $answer.Trim() }
    return $default
}

function Get-ListenerPorts {
    $rows = & "$env:SystemRoot\System32\netstat.exe" -ano
    if ($LASTEXITCODE) { throw 'Could not list TCP listeners.' }
    $byProcess = @{}
    foreach ($line in $rows) {
        if ($line -match '^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+LISTENING\s+(\d+)\s*$') {
            $port = [int]$Matches[1]
            $owner = [int]$Matches[2]
            if (!$byProcess.ContainsKey($owner)) { $byProcess[$owner] = @() }
            if ($byProcess[$owner] -notcontains $port) { $byProcess[$owner] += $port }
        }
    }
    return $byProcess
}

function Find-ProjectFolder($processId) {
    # Never print or replay the process arguments. They may contain credentials.
    $line = (Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue).CommandLine
    if ($line -match '([A-Za-z]:[\\/][^";]*?)[\\/](?:node_modules|target[\\/]classes)(?:[\\/"; ]|$)') {
        $path = $Matches[1]
        if (Test-Path -LiteralPath $path -PathType Container) { return $path }
    }
}

function Read-ProjectStart($path, $used) {
    if (!$path) { $path = (Read-ManagerInput 'Project folder:').Trim('"') }
    if (!$path) { return }
    $folder = Get-Item -LiteralPath $path -ErrorAction Stop
    if (!$folder.PSIsContainer) { throw 'Choose a project folder.' }
    $package = Join-Path $folder.FullName 'package.json'
    $wrapper = Join-Path $folder.FullName 'mvnw.cmd'
    $pkg = $null
    $default = ''
    if (Test-Path -LiteralPath $package -PathType Leaf) {
        $pkg = Get-Content -LiteralPath $package -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($used -contains 4000 -and $pkg.scripts.emulators) { $default = 'npm.cmd run emulators' }
        elseif ($used -contains 8081 -and $pkg.scripts.web) { $default = 'npm.cmd run web' }
        elseif ($used -contains 4173 -and $pkg.scripts.preview) { $default = 'npm.cmd run preview' }
        elseif ($pkg.scripts.dev) { $default = 'npm.cmd run dev' }
        elseif ($pkg.scripts.start) { $default = 'npm.cmd run start' }
    }
    if (!$default -and (Test-Path -LiteralPath $wrapper -PathType Leaf)) { $default = 'mvnw.cmd spring-boot:run' }
    $omni = $pkg.name -eq 'omnicodespace' -and $pkg.scripts.dev
    $command = $default
    if (!$used -or !$default) {
        if ($omni) { Write-Host 'Enter G to start with masked Grafana prompts.' }
        $command = Read-ManagerInput 'CMD command:' $default
    }
    if (!$command) { return }
    if ($command -match '^npm(?:\.cmd)?\s+run\s+([\w:.-]+)(?:\s|$)') {
        $scriptName = $Matches[1]
        if (!$pkg.scripts.$scriptName) { throw "Missing npm script '$scriptName'." }
    }
    if ($command -match '^mvnw(?:\.cmd)?\s' -and !(Test-Path -LiteralPath $wrapper -PathType Leaf)) { throw 'Missing mvnw.cmd.' }
    if ($omni -and $command -eq 'g') { $command = $grafana }
    return @{ Folder = $folder.FullName; Command = $command; Omni = $omni }
}

function Start-ProjectConsole($project) {
    # Keep the new interactive console open for logs and Ctrl+C.
    Start-Process -FilePath $env:ComSpec -WorkingDirectory $project.Folder -ArgumentList ('/d /s /k "' + $project.Command + '"') -WindowStyle Normal
}

function Stop-SelectedServer($process, $created, $used) {
    $current = (Get-ListenerPorts)[$process.Id]
    if (!$current -or (Compare-Object $current $used)) { throw 'Listeners changed. Nothing stopped.' }
    $live = Get-Process -Id $process.Id -ErrorAction Stop
    if ($process.HasExited -or $live.StartTime -ne $created) { throw 'Original process exited. Nothing stopped.' }
    Stop-Process -InputObject $live -ErrorAction Stop
    if (!$live.WaitForExit(5000)) { throw 'Process did not exit.' }
    Write-Host "Stopped PID $($process.Id)"
}

Write-Host 'Server Manager'
Write-Host "Development ports  $($ports -join ', ')"
Write-Host 'Stopping a process closes all its ports. Avoid entering secrets in CMD commands.'
$active = Get-ListenerPorts
$session = (Get-Process -Id $PID).SessionId
$found = $false
foreach ($id in ($active.Keys | Sort-Object)) {
    if ($id -le 4 -or $id -eq $PID) { continue }
    $used = $active[$id]
    if (!($used | Where-Object { $_ -in $ports })) { continue }
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (!$process -or $process.SessionId -ne $session -or !$process.StartTime) { continue }
    $created = $process.StartTime
    $found = $true
    Write-Host
    Write-Host "$($process.ProcessName).exe  PID $id  TCP $($used -join ', ')"
    $folder = Find-ProjectFolder $id
    if ($folder) { Write-Host $folder }
    $choice = Read-ManagerInput '[Enter] Keep   [K] Kill   [R] Restart   [M] Manual restart'
    if ($choice -notin 'k','r','m') { continue }
    try {
        $project = $null
        if ($choice -ne 'k') {
            if ($choice -eq 'r' -and !$folder) {
                Write-Host 'Could not identify the project from this listener.'
                if ((Read-ManagerInput '[M] Manual restart   [Enter] Keep') -ne 'm') { continue }
                $choice = 'm'
            }
            $project = if ($choice -eq 'm') { Read-ProjectStart '' @() } else { Read-ProjectStart $folder $used }
            if (!$project) { continue }
            $label = if ($project.Command -eq $grafana) { 'Grafana and npm.cmd run dev' } else { $project.Command }
            Write-Host "Restart in $($project.Folder) with $label"
        }
        $prompt = "Stop the whole process $id now? [y/N]"
        if ($project.Omni) { $prompt += ' or [G] Restart with Grafana' }
        $answer = Read-ManagerInput $prompt
        if ($project.Omni -and $answer -eq 'g') { $project.Command = $grafana }
        elseif ($answer -ne 'y') { continue }
        Stop-SelectedServer $process $created $used
        if ($project) { Start-ProjectConsole $project }
    } catch { Write-Warning $_.Exception.Message }
}
if (!$found) { Write-Host 'No matching servers running.' }
if ((Read-ManagerInput '[S] Start a project   [Enter] Exit') -eq 's') {
    $project = Read-ProjectStart '' @()
    if ($project) { Start-ProjectConsole $project }
}
