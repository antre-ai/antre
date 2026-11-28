# Antre installer for Windows (PowerShell 5.1 or later)
#
# Usage:
#   irm https://raw.githubusercontent.com/antre-ai/antre/main/install.ps1 | iex
#
# Options, as parameters when the script is saved and run, or as environment
# variables when it is piped into iex:
#   -Version 20261128.01     ANTRE_VERSION       release to install (default: latest)
#   -InstallDir C:\Tools     ANTRE_INSTALL_DIR   default: %LOCALAPPDATA%\Programs\Antre
#   -NoPath                  ANTRE_NO_PATH=1     do not add the directory to the user PATH

[CmdletBinding()]
param(
    [string]$Version = $env:ANTRE_VERSION,
    [string]$InstallDir = $env:ANTRE_INSTALL_DIR,
    [switch]$NoPath = ($env:ANTRE_NO_PATH -eq '1')
)

$ErrorActionPreference = 'Stop'
# Invoke-WebRequest renders a progress bar per chunk on Windows PowerShell,
# which makes large downloads many times slower.
$ProgressPreference = 'SilentlyContinue'

$GitHubRepo = 'antre-ai/antre'
$Target = 'x86_64-pc-windows-msvc'

function Write-Info([string]$Message) { Write-Host "info  $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "ok    $Message" -ForegroundColor Green }
function Stop-Install([string]$Message) {
    Write-Host "error $Message" -ForegroundColor Red
    throw $Message
}

# Date-based versions (YYYYMMDD.NN) are bare tags; semver gets a "v" prefix.
function Get-ReleaseTag([string]$Value) {
    if ($Value -match '^\d{8}\.\d+') { return $Value }
    return "v$Value"
}

function Get-LatestVersion {
    $headers = @{ 'Accept' = 'application/vnd.github+json'; 'User-Agent' = 'antre-installer' }
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$GitHubRepo/releases/latest" -Headers $headers
    return ($release.tag_name -replace '^v', '')
}

function Add-ToUserPath([string]$Directory) {
    $current = [Environment]::GetEnvironmentVariable('Path', 'User')
    $entries = @()
    if ($current) { $entries = $current.Split(';') | Where-Object { $_ } }
    if ($entries -contains $Directory) { return $false }
    [Environment]::SetEnvironmentVariable('Path', (($entries + $Directory) -join ';'), 'User')
    $env:Path = "$env:Path;$Directory"
    return $true
}

Write-Host ''
Write-Host '  Antre Installer' -ForegroundColor White
Write-Host '  Personal AI gateway - one binary, multiple LLM providers'
Write-Host ''

if ([Environment]::OSVersion.Platform -ne 'Win32NT') {
    Stop-Install 'This installer is for Windows. On macOS and Linux use install.sh.'
}
$arch = $env:PROCESSOR_ARCHITEW6432
if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
if ($arch -ne 'AMD64') {
    # Windows on ARM runs x64 binaries through emulation.
    Write-Info "Processor ${arch}: installing the x86_64 build"
}

# GitHub refuses TLS 1.0/1.1, the default of older Windows PowerShell builds.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

if (-not $Version) {
    Write-Info 'Fetching latest version...'
    $Version = Get-LatestVersion
    if (-not $Version) { Stop-Install 'Failed to determine the latest version' }
}
Write-Info "Version: $Version"

if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Antre' }

$tag = Get-ReleaseTag $Version
$asset = "antre-$Version-$Target.exe"
$url = "https://github.com/$GitHubRepo/releases/download/$tag/$asset"
$temp = Join-Path ([IO.Path]::GetTempPath()) ("antre-install-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $temp | Out-Null

try {
    $download = Join-Path $temp $asset
    Write-Info "Downloading $url"
    Invoke-WebRequest -Uri $url -OutFile $download -UseBasicParsing

    $checksumFile = "$download.sha256"
    Invoke-WebRequest -Uri "$url.sha256" -OutFile $checksumFile -UseBasicParsing
    $expected = ((Get-Content $checksumFile -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
    $actual = (Get-FileHash -Algorithm SHA256 -Path $download).Hash.ToLowerInvariant()
    if ($expected -ne $actual) {
        Stop-Install "Checksum verification failed. Expected $expected, got $actual"
    }
    Write-Ok 'Checksum verified'

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $destination = Join-Path $InstallDir 'antre.exe'
    try {
        Move-Item -Force -Path $download -Destination $destination
    } catch {
        Stop-Install "Cannot replace $destination. Close Antre and run the installer again."
    }
    Write-Ok "Installed $destination"
} finally {
    Remove-Item -Recurse -Force -Path $temp -ErrorAction SilentlyContinue
}

if (-not $NoPath) {
    if (Add-ToUserPath $InstallDir) {
        Write-Ok "Added $InstallDir to your user PATH (open a new terminal to pick it up)"
    }
} else {
    Write-Info "Not changing PATH. Run $InstallDir\antre.exe directly."
}

Write-Host ''
Write-Host '  Start Antre with:  antre' -ForegroundColor White
Write-Host '  It prints a setup code and opens the web UI at https://localhost:13131'
Write-Host ''
