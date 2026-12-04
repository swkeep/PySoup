#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
Push-Location -LiteralPath $PSScriptRoot

try {
    foreach ($tool in @("npm", "python")) {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "Required command '$tool' was not found. Install Node.js and Python, then reopen PowerShell."
        }
    }

    Write-Host "Installing frontend dependencies..."
    npm ci
    if ($LASTEXITCODE -ne 0) {
        throw "npm ci failed with exit code $LASTEXITCODE."
    }

    Write-Host "Building the frontend..."
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "npm run build failed with exit code $LASTEXITCODE."
    }

    Write-Host "Installing Python packaging dependencies..."
    python -m pip install -r requirements-build.txt
    if ($LASTEXITCODE -ne 0) {
        throw "Installing requirements-build.txt failed with exit code $LASTEXITCODE."
    }

    Write-Host "Packaging PySoup.exe..."
    $pyInstallerArgs = @(
        "--noconfirm",
        "--clean",
        "--onefile",
        "--console",
        "--name", "PySoup",
        "--distpath", "build/windows",
        "--workpath", "build/pyinstaller",
        "--specpath", "build",
        "--add-data", "../dist:dist",
        "--add-data", "../shared:shared",
        "--add-data", "../board:board",
        "--collect-all", "jedi",
        "--collect-all", "parso",
        "--collect-all", "serial",
        "pysoup_launcher.py"
    )
    python -m PyInstaller @pyInstallerArgs
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller failed with exit code $LASTEXITCODE."
    }

    Write-Host "Build complete: $PSScriptRoot\build\windows\PySoup.exe"
}
finally {
    Pop-Location
}
