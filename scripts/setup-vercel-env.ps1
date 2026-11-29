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
    # Write the value to a temp file WITHOUT a trailing newline, feed it to Vercel on stdin
    # (so it never appears in the command line or process list), then delete it.
    # --force overwrites an existing value; --yes/--environment avoid interactive prompts.
    $flags = "--environment production --sensitive --yes"
    if ($replace) { $flags += " --force" }
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($tmp, $value, (New-Object System.Text.UTF8Encoding($false)))
        cmd /c "npx --yes vercel env add $name $flags < `"$tmp`""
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

Write-Host ""
Write-Host "    Currently linked Vercel project: $(Get-LinkedProjectName)" -ForegroundColor Yellow
$target = (Read-Host '    Vercel project name of your live site [press Enter for rtoi]').Trim()
if (-not $target) { $target = 'rtoi' }
if ($target -notmatch '^[a-z0-9][a-z0-9._-]*$') { Stop-Script "'$target' is not a valid Vercel project name." }

if ((Get-LinkedProjectName) -ne $target) {
    Write-Step "Linking this folder to '$target'"
    if (Test-Path '.vercel') { Remove-Item -Recurse -Force '.vercel' }
    # 'vercel link' may write .env.local; keep the user's own copy safe.
    $envBackup = $null
    if (Test-Path '.env.local') {
        $envBackup = [System.IO.Path]::GetTempFileName()
        Copy-Item -LiteralPath '.env.local' -Destination $envBackup -Force
    }
    try {
        cmd /c "npx --yes vercel link --yes --project $target"
        $linkCode = $LASTEXITCODE
    } finally {
        if ($envBackup) {
            Copy-Item -LiteralPath $envBackup -Destination '.env.local' -Force
            Remove-Item -LiteralPath $envBackup -Force -ErrorAction SilentlyContinue
        }
    }
    if ($linkCode -ne 0) { Stop-Script "Could not link to '$target'. Check the name on vercel.com." }
}
$linked = Get-LinkedProjectName
if ($linked -ne $target) { Stop-Script "Folder is linked to '$linked', expected '$target'." }
Write-Host "    linked to $linked" -ForegroundColor Green

Write-Step "Reading which settings already exist in '$linked' (names only)"
$existing = cmd /c "npx --yes vercel env ls --environment production 2>&1" | Out-String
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
if ($dbUrl -match '[\[\]\s]') { Stop-Script 'The URL contains [ ] brackets or spaces. Remove the square brackets around your password (they are not part of it) and paste again.' }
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

Write-Step "Settings now saved in '$linked' (names only)"
$after = cmd /c "npx --yes vercel env ls --environment production 2>&1" | Out-String
foreach ($n in 'DATABASE_URL', 'DATABASE_SSL', 'CRON_SECRET', 'ENCRYPTION_KEY') {
    if ($after -match "(?m)^\s*$n\s") { Write-Host "    OK      $n" -ForegroundColor Green }
    else { Write-Host "    MISSING $n" -ForegroundColor Red }
}

Write-Host "`nDone. Open your site, sign in again, and the database message should be gone." -ForegroundColor Green
