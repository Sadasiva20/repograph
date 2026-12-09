$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir 'backend'
$FrontendDir = Join-Path $RootDir 'frontend'
$VenvDir = Join-Path $RootDir '.venv'
$DataDir = Join-Path $RootDir 'data'
$DatabaseFile = Join-Path $DataDir 'repograph_store.rl'
$RelateProcesses = @()
$BackendProcess = $null
$FrontendProcess = $null
$OriginalRelateBin = $env:REPOGRAPH_RELATE_BIN

function Require-Command {
    param([string]$Name)

    $command = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue
    if (-not $command) {
        throw "Required command '$Name' is not installed or not on PATH."
    }
    return $command
}

function Quote-Argument {
    param([string]$Value)

    return '"' + $Value + '"'
}

function Start-ManagedProcess {
    param(
        [string]$FilePath,
        [string[]]$Arguments,
        [string]$WorkingDirectory
    )

    $argumentLine = ($Arguments | ForEach-Object { Quote-Argument $_ }) -join ' '
    return Start-Process -FilePath $FilePath -ArgumentList $argumentLine `
        -WorkingDirectory $WorkingDirectory -PassThru -NoNewWindow
}

function Stop-ManagedProcess {
    param($Process)

    if ($Process -and -not $Process.HasExited) {
        & taskkill.exe /PID $Process.Id /T /F 2>$null | Out-Null
    }
}

function Wait-ForRelate {
    param(
        [int]$Port,
        $Process
    )

    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($Process.HasExited) {
            throw "Relate on port $Port exited unexpectedly."
        }

        try {
            Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing `
                -TimeoutSec 2 | Out-Null
            return
        }
        catch {
            Start-Sleep -Seconds 1
        }
    }

    throw "Relate on port $Port did not become available within 30 seconds."
}

try {
    Write-Host '================================'
    Write-Host '       RepoGraph Launcher'
    Write-Host '================================'

    $PythonCommand = Require-Command 'python.exe'
    $NodeCommand = Require-Command 'node.exe'
    $NpmCommand = Require-Command 'npm.cmd'
    $CurlCommand = Require-Command 'curl.exe'

    $RelateCommand = Get-Command 'relate' -CommandType Application -ErrorAction SilentlyContinue
    if (-not $RelateCommand) {
        $LocalRelate = Join-Path $HOME '.local\bin\relate.exe'
        if (Test-Path -LiteralPath $LocalRelate) {
            $RelateBin = $LocalRelate
        }
        else {
            throw 'Relate CLI not found.'
        }
    }
    else {
        $RelateBin = $RelateCommand.Source
    }

    foreach ($directory in @($BackendDir, $FrontendDir)) {
        if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
            throw "Missing directory: $directory"
        }
    }

    $Python = Join-Path $VenvDir 'Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
        Write-Host 'Creating root Python virtual environment...'
        & $PythonCommand.Source -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) { throw 'Failed to create Python virtual environment.' }
    }

    Write-Host "Using Python: $(& $Python --version 2>&1)"
    Write-Host "Using Relate: $RelateBin"

    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

    Write-Host 'Checking backend dependencies...'
    & $Python -m pip install --disable-pip-version-check `
        fastapi 'uvicorn[standard]' relate-db python-multipart
    if ($LASTEXITCODE -ne 0) { throw 'Failed to install backend dependencies.' }

    Write-Host 'Checking frontend dependencies...'
    if (-not (Test-Path -LiteralPath (Join-Path $FrontendDir 'node_modules'))) {
        Push-Location $FrontendDir
        try {
            & $NpmCommand.Source install
            if ($LASTEXITCODE -ne 0) { throw 'Failed to install frontend dependencies.' }
        }
        finally {
            Pop-Location
        }
    }

    Write-Host 'Starting Relate database...'
    $RelateArgs = @(
        'serve', '--database', $DatabaseFile,
        '--host', '127.0.0.1', '--http', '7474', '--mcp', '8001',
        '--origin', 'http://127.0.0.1:5173', '--auth', 'none'
    )
    $RelateProcess = Start-ManagedProcess $RelateBin $RelateArgs $RootDir
    $RelateProcesses += $RelateProcess

    Write-Host 'Waiting for Relate HTTP API...'
    Wait-ForRelate 7474 $RelateProcess

    $DatasetPort = 7475
    Get-ChildItem -LiteralPath $DataDir -Filter '*.rl' -File | Where-Object {
        $_.FullName -ne $DatabaseFile
    } | ForEach-Object {
        Write-Host "Serving dataset: $($_.Name) on port $DatasetPort"
        $DatasetArgs = @(
            'serve', '--database', $_.FullName,
            '--host', '127.0.0.1', '--http', "$DatasetPort",
            '--origin', 'http://127.0.0.1:5173', '--auth', 'none'
        )
        $DatasetProcess = Start-ManagedProcess $RelateBin $DatasetArgs $RootDir
        $RelateProcesses += $DatasetProcess
        Wait-ForRelate $DatasetPort $DatasetProcess
        $DatasetPort++
    }

    Write-Host 'Relate HTTP API is ready.'
    Write-Host 'Starting backend...'
    $env:REPOGRAPH_RELATE_BIN = $RelateBin
    $BackendArgs = @(
        '-m', 'uvicorn', 'app.main:app', '--reload',
        '--host', '127.0.0.1', '--port', '8000'
    )
    $BackendProcess = Start-ManagedProcess $Python $BackendArgs $BackendDir

    Write-Host 'Starting frontend...'
    $FrontendArgs = @('run', 'dev', '--', '--host', '127.0.0.1', '--port', '5173')
    $FrontendProcess = Start-ManagedProcess $NpmCommand.Source $FrontendArgs $FrontendDir

    Write-Host ''
    Write-Host 'RepoGraph is starting.'
    Write-Host 'Frontend:  http://127.0.0.1:5173'
    Write-Host 'Backend:   http://127.0.0.1:8000'
    Write-Host 'API docs:  http://127.0.0.1:8000/docs'
    Write-Host 'Relate:    http://127.0.0.1:7474'
    Write-Host 'MCP:       http://127.0.0.1:8001'
    Write-Host ''
    Write-Host 'Press Ctrl+C to stop all services.'

    while ($true) {
        foreach ($process in @($RelateProcesses) + @($BackendProcess, $FrontendProcess)) {
            if ($process -and $process.HasExited) {
                throw "A RepoGraph service exited unexpectedly (PID $($process.Id))."
            }
        }
        Start-Sleep -Seconds 1
    }
}
finally {
    Write-Host ''
    Write-Host 'Stopping RepoGraph...'
    Stop-ManagedProcess $FrontendProcess
    Stop-ManagedProcess $BackendProcess
    foreach ($process in $RelateProcesses) {
        Stop-ManagedProcess $process
    }
    if ($null -eq $OriginalRelateBin) {
        Remove-Item Env:REPOGRAPH_RELATE_BIN -ErrorAction SilentlyContinue
    }
    else {
        $env:REPOGRAPH_RELATE_BIN = $OriginalRelateBin
    }
}