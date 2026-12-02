# Builds the app, starts a production server on port 3100, runs the production-only end-to-end checks, and stops the server.
# Stop any `next dev` first: both use the .next folder.
param([string[]]$Scripts = @("e2e/security.ts", "e2e/pwa.ts"))
$ErrorActionPreference = "Stop"
$env:NODE_ENV = "production"
$env:BETTER_AUTH_URL = "http://localhost:3100"
# Set at run time, not build time: the e2e checks that these routes see them (a route that read them at build time would answer 404).
$env:METRICS_TOKEN = "e2e-metrics-token"
$env:SECURITY_CONTACT = "security@example.com"
# A throwaway web push key pair, so the notification switch is on in the settings page.
foreach ($line in (npx tsx scripts/vapid.ts)) { if ($line -match '^(VAPID_[A-Z_]+)=(.*)$') { Set-Item "env:$($Matches[1])" $Matches[2] } }
npx next build
if ($LASTEXITCODE -ne 0) { throw "build failed" }
$server = Start-Process -FilePath "npx.cmd" -ArgumentList "next", "start", "-p", "3100" -PassThru -WindowStyle Hidden -RedirectStandardOutput "e2e/out/prod.log" -RedirectStandardError "e2e/out/prod.err"
try {
  for ($i = 0; $i -lt 30; $i++) {
    try { Invoke-WebRequest "http://localhost:3100/login" -UseBasicParsing | Out-Null; break } catch { Start-Sleep 1 }
  }
  $env:NODE_ENV = "development"
  $env:E2E_BASE_URL = "http://localhost:3100"
  foreach ($script in $Scripts) {
    npx tsx $script
    if ($LASTEXITCODE -ne 0) { throw "e2e failed: $script" }
  }
} finally {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "next.*start|next-server" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
