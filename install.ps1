# AppleMusicDRP installer (Windows, Windows PowerShell 5.1+).
#
#   irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1 | iex
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1))) --target vesktop
#   .\install.ps1 --help
#
# Gets a private Node.js (checksum-verified) and, if git is missing, a private
# MinGit (checksum-verified) into %LOCALAPPDATA%\AppleMusicDRP, then runs the
# installer core with every argument passed on. With `irm | iex` there are no
# arguments; set $env:AMDRP_ARGS = "--target vesktop" first if you need some.
# Env: AMDRP_SOURCE=<dir> uses a local checkout; AMDRP_REF=<branch> picks the
# branch to download when run from the web (default: main).

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$cliArgs = @($args)
if ($cliArgs.Count -eq 0 -and $env:AMDRP_ARGS) { $cliArgs = @($env:AMDRP_ARGS -split '\s+' | Where-Object { $_ }) }

# `irm | iex` runs this inside the user's own session, where `exit` would close
# their window: fail with throw, and only `exit` when run as a script file.
$asFile = [bool]$PSCommandPath
function Fail([string]$message) { throw "AppleMusicDRP installer: $message" }

function Get-Sha256([string]$file) { (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() }

$local = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $env:USERPROFILE 'AppData\Local' }
$data = Join-Path $local 'AppleMusicDRP'
$arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { Fail "unsupported CPU $($env:PROCESSOR_ARCHITECTURE)" } }
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("amdrp-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $data, $tmp | Out-Null

try {
    # --- Node.js -----------------------------------------------------------------
    $release = Invoke-RestMethod 'https://nodejs.org/dist/index.json' |
        Where-Object { $_.lts -ne $false -and [int]($_.version.TrimStart('v').Split('.')[0]) -ge 22 } |
        Select-Object -First 1
    if (-not $release) { Fail 'could not find a Node.js LTS release >= 22' }
    $version = $release.version.TrimStart('v')
    $nodeExe = Join-Path $data 'node\node.exe'
    $current = if (Test-Path -LiteralPath $nodeExe) { (& $nodeExe --version) } else { '' }
    if ($current -eq "v$version") {
        Write-Host "Node.js v$version already set up"
    } else {
        Write-Host "Downloading Node.js v$version..."
        $name = "node-v$version-win-$arch"
        $zip = Join-Path $tmp "$name.zip"
        Invoke-WebRequest "https://nodejs.org/dist/v$version/$name.zip" -OutFile $zip -UseBasicParsing
        $sums = (Invoke-WebRequest "https://nodejs.org/dist/v$version/SHASUMS256.txt" -UseBasicParsing).Content -split "`n"
        $want = ($sums | Where-Object { $_ -match "^([0-9a-f]{64})\s+$([regex]::Escape("$name.zip"))\s*$" } | Select-Object -First 1)
        if (-not $want) { Fail "no checksum published for $name.zip" }
        if ((Get-Sha256 $zip) -ne ($want -split '\s+')[0]) { Fail "checksum mismatch for $name.zip; not using it" }
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
        $nodeDir = Join-Path $data 'node'
        if (Test-Path -LiteralPath $nodeDir) { Remove-Item -LiteralPath $nodeDir -Recurse -Force }
        Move-Item -LiteralPath (Join-Path $tmp $name) -Destination $nodeDir
    }

    # --- git (Vencord's own updater needs it) -----------------------------------
    $gitCmd = Join-Path $data 'git\cmd'
    $haveGit = (Get-Command git -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath (Join-Path $gitCmd 'git.exe'))
    if (-not $haveGit) {
        Write-Host 'git not found; downloading MinGit (portable Git for Windows)...'
        $gitRelease = Invoke-RestMethod 'https://api.github.com/repos/git-for-windows/git/releases/latest' -Headers @{ 'User-Agent' = 'AppleMusicDRP-installer' }
        $suffix = if ($arch -eq 'arm64') { 'arm64' } else { '64-bit' }
        $asset = $gitRelease.assets | Where-Object { $_.name -match "^MinGit-[\d.]+-$suffix\.zip$" } | Select-Object -First 1
        if (-not $asset) { Fail "no MinGit $suffix download in the latest Git for Windows release" }
        if (-not $asset.digest -or $asset.digest -notmatch '^sha256:([0-9a-f]{64})$') { Fail "MinGit release has no published SHA-256; not using it" }
        $wantGit = $Matches[1]
        $gitZip = Join-Path $tmp $asset.name
        Invoke-WebRequest $asset.browser_download_url -OutFile $gitZip -UseBasicParsing
        if ((Get-Sha256 $gitZip) -ne $wantGit) { Fail "checksum mismatch for $($asset.name); not using it" }
        $gitDir = Join-Path $data 'git'
        if (Test-Path -LiteralPath $gitDir) { Remove-Item -LiteralPath $gitDir -Recurse -Force }
        Expand-Archive -LiteralPath $gitZip -DestinationPath $gitDir -Force
    }

    # --- AppleMusicDRP source ----------------------------------------------------
    $src = $env:AMDRP_SOURCE
    if (-not $src -and $PSScriptRoot -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'installer\cli.mjs'))) { $src = $PSScriptRoot }
    if (-not $src) {
        $ref = if ($env:AMDRP_REF) { $env:AMDRP_REF } else { 'main' }
        Write-Host "Downloading AppleMusicDRP ($ref)..."
        $srcZip = Join-Path $tmp 'src.zip'
        Invoke-WebRequest "https://github.com/zyoNoob/AppleMusicDRP/archive/refs/heads/$ref.zip" -OutFile $srcZip -UseBasicParsing
        $srcRoot = Join-Path $tmp 'src'
        Expand-Archive -LiteralPath $srcZip -DestinationPath $srcRoot -Force
        $src = (Get-ChildItem -LiteralPath $srcRoot -Directory | Select-Object -First 1).FullName
    }
    if (-not (Test-Path -LiteralPath (Join-Path $src 'installer\cli.mjs'))) { Fail "$src is not an AppleMusicDRP checkout" }

    # --- run the core ------------------------------------------------------------
    $env:Path = "$(Join-Path $data 'node');$gitCmd;$env:Path"
    & $nodeExe (Join-Path $src 'installer\cli.mjs') @cliArgs
    $code = $LASTEXITCODE
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($asFile) { exit $code }
$global:LASTEXITCODE = $code
if ($code -ne 0) { Write-Host "AppleMusicDRP installer finished with exit code $code" -ForegroundColor Yellow }
