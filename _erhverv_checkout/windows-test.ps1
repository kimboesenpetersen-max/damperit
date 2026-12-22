param([switch]$Persistent)
# Start from PowerShell in a separate sandbox checkout. No admin rights needed.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$apv = Join-Path $root 'apv'
$tr = Join-Path $root 'tidsreg'
$env:APV_TEST_FIXTURE = Join-Path $apv 'test\checkout-fixture.js'
$env:TIDSREG_TEST_FIXTURE = Join-Path $tr 'server\test\checkout-fixture.js'
if (!(Test-Path $env:APV_TEST_FIXTURE) -or !(Test-Path $env:TIDSREG_TEST_FIXTURE)) { throw 'Mangler testmapper. Se WINDOWS-TEST.md.' }
function Read-PrivateValue([string]$Label) {
  $secret = Read-Host $Label -AsSecureString
  try { return [System.Net.NetworkCredential]::new('', $secret).Password }
  finally { $secret.Dispose() }
}
Push-Location $PSScriptRoot
try {
  Remove-Item Env:STRIPE_SECRET_KEY,Env:TEST_SMTP_PASSWORD,Env:STRIPE_WEBHOOK_SECRET -ErrorAction SilentlyContinue
  $env:PORT='3015'
  $env:CHECKOUT_ORIGIN='http://127.0.0.1:3015'
  $env:CHECKOUT_DB=':memory:'
  $env:STRIPE_PRICE_APV='price_1UpCTVIZozTQMyIpq8OvpOng'
  $env:STRIPE_PRICE_TIDSREG='price_1UpINjIZozTQMyIp72NsIFQA'
  $env:STRIPE_PRICE_BOTH='price_1UpINmIZozTQMyIpGF7VyWpX'
  node --test
  if ($LASTEXITCODE -ne 0) { throw 'Lokale tests fejlede.' }
  Remove-Item Env:DAMPERIT_TEST_ROOT -ErrorAction SilentlyContinue
  if ($Persistent) {
    $env:DAMPERIT_TEST_ROOT = Join-Path $env:LOCALAPPDATA 'DamperIT-Checkout-Sandbox'
  }
  $env:TEST_MAIL_ENABLED='yes'
  $env:TEST_SMTP_HOST=Read-Host 'SMTP-server'
  $env:TEST_SMTP_PORT=Read-Host 'SMTP-port (465 eller 587)'
  $env:TEST_SMTP_USER=Read-Host 'Din egen testmail (SMTP-bruger og modtager)'
  $env:TEST_SMTP_PASSWORD=Read-PrivateValue 'SMTP-appkode'
  $env:STRIPE_SECRET_KEY=Read-PrivateValue 'Stripe-testnoegle fra DamperIT sandbox'
  if ($env:STRIPE_SECRET_KEY -cnotmatch '^(sk|rk)_test_') { throw 'Kun testnoegler accepteres.' }
  node start.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Kunne ikke starte testserveren.' }
} finally {
  Remove-Item Env:STRIPE_SECRET_KEY,Env:TEST_SMTP_PASSWORD -ErrorAction SilentlyContinue
  Pop-Location
}
