# RTOIQ - add database + secret settings to Vercel (Production).
#
# Run from the project folder (the one with package.json):
#   powershell -ExecutionPolicy Bypass -File scripts\setup-vercel-env.ps1
#
# What it does:
#   - checks which Vercel project this folder is linked to, and lets you fix it
#   - asks you to paste your Supabase DATABASE_URL (hidden while typing)
#   - creates random CRON_SECRET and ENCRYPTION_KEY values if they are missing
#   - NEVER replaces an existing ENCRYPTION_KEY (that would make saved data unreadable)
#   - saves everything to Vercel and redeploys
# No value is printed on screen or left in any file on disk.

# Native tools (npx/vercel) print progress on stderr; Windows PowerShell 5.1 treats
# that as an error under 'Stop', so use 'Continue' and check exit codes instead.
$ErrorActionPreference = 'Continue'

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Stop-Script($msg) { Write-Host "`nERROR: $msg" -ForegroundColor Red; exit 1 }

function New-HexSecret {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Get-LinkedProjectName {
    $path = Join-Path '.vercel' 'project.json'
    if (-not (Test-Path $path)) { return $null }
    try { return (Get-Content $path -Raw | ConvertFrom-Json).projectName } catch { return '(unknown)' }
}

function Set-VercelVar([string]$name, [string]$value, [bool]$replace) {
    if ($replace) {
        cmd /c "npx --yes vercel env rm $name production --yes >nul 2>&1"
    }
    # Write the value to a temp file WITHOUT a trailing newline, feed it to Vercel, then delete it.
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($tmp, $value, (New-Object System.Text.UTF8Encoding($false)))
        cmd /c "npx --yes vercel env add $name production < `"$tmp`""
        $code = $LASTEXITCODE
    } finally {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    }
    if ($code -ne 0) { Stop-Script "Vercel could not save $name" }
    Write-Host "    saved $name" -ForegroundColor Green
}

# --- 0. checks -------------------------------------------------------------
if (-not (Test-Path 'package.json')) {
    Stop-Script 'Run this from the project folder (the one that contains package.json).'
}

$linked = Get-LinkedProjectName
while ($true) {
    if ($linked) {
        Write-Host ""
        Write-Host "    This folder is linked to the Vercel project: $linked" -ForegroundColor Yellow
        $ok = Read-Host '    Is that the project for your live site (rtoiq.vercel.app)? (y/n)'
        if ($ok -match '^[Yy]') { break }
        Remove-Item -Recurse -Force '.vercel'
    }
    Write-Step 'Linking this folder: answer "Link to existing project", then pick your live project (rtoiq)'
    cmd /c "npx --yes vercel link"
    if ($LASTEXITCODE -ne 0) { Stop-Script 'vercel link failed' }
    $linked = Get-LinkedProjectName
}

Write-Step "Reading which settings already exist in '$linked' (names only)"
$existing = cmd /c "npx --yes vercel env ls production 2>&1" | Out-String
if ($LASTEXITCODE -ne 0) { Stop-Script "Could not read Vercel settings:`n$existing" }
function Test-Has([string]$name) { return $existing -match "(?m)^\s*$name\s" }

# --- 1. DATABASE_URL -------------------------------------------------------
Write-Step 'DATABASE_URL'
Write-Host '    Supabase -> Connect -> Transaction pooler (port 6543) -> copy the URI,'
Write-Host '    and put your database password in place of [YOUR-PASSWORD].'
$secure = Read-Host '    Paste DATABASE_URL (input is hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $dbUrl = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }

if ($dbUrl -notmatch '^postgres(ql)?://') { Stop-Script 'That does not look like a Postgres URL (it should start with postgresql://).' }
if ($dbUrl -match '\[YOUR-PASSWORD\]') { Stop-Script 'Replace [YOUR-PASSWORD] with your real database password first.' }
if ($dbUrl -notmatch ':6543/') { Write-Host '    Note: not port 6543. The Transaction pooler (6543) works best on Vercel.' -ForegroundColor Yellow }

Set-VercelVar 'DATABASE_URL' $dbUrl (Test-Has 'DATABASE_URL')
$dbUrl = $null
Set-VercelVar 'DATABASE_SSL' 'true' (Test-Has 'DATABASE_SSL')

# --- 2. CRON_SECRET --------------------------------------------------------
Write-Step 'CRON_SECRET'
if (Test-Has 'CRON_SECRET') {
    Write-Host '    already set - keeping it'
} else {
    Set-VercelVar 'CRON_SECRET' (New-HexSecret) $false
}

# --- 3. ENCRYPTION_KEY (never overwritten) ---------------------------------
Write-Step 'ENCRYPTION_KEY'
if (Test-Has 'ENCRYPTION_KEY') {
    Write-Host '    already set - keeping it (changing it would make saved data unreadable)'
} else {
    Set-VercelVar 'ENCRYPTION_KEY' (New-HexSecret) $false
}

# --- 4. redeploy -----------------------------------------------------------
Write-Step "Redeploying '$linked' to production so the new settings take effect"
cmd /c "npx --yes vercel --prod"
if ($LASTEXITCODE -ne 0) { Stop-Script 'Deploy failed - paste the output to Claude.' }

Write-Host "`nDone. Open your site, sign in again, and the database message should be gone." -ForegroundColor Green
