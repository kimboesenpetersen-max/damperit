param([switch]$Persistent, [switch]$RestartTest)
# Start from PowerShell in a separate sandbox checkout. No admin rights needed.
$ErrorActionPreference = 'Stop'
if ($RestartTest -and !$Persistent) { throw 'RestartTest kraever Persistent' }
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
  # Resolve once, in PATH order, even when several Node installations exist.
  $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  if ($RestartTest) {
    $probe = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList '--version' -WindowStyle Hidden -Wait -PassThru
    if ($probe.ExitCode -ne 0) { throw 'Node kunne ikke startes.' }
  }
  & $node --test
  if ($LASTEXITCODE -ne 0) { throw 'Lokale tests fejlede.' }
  Remove-Item Env:DAMPERIT_TEST_ROOT -ErrorAction SilentlyContinue
  if ($Persistent) {
    $parentDir = (Get-Item -LiteralPath $env:LOCALAPPDATA -Force).FullName
    $env:DAMPERIT_TEST_ROOT = Join-Path $parentDir $(if ($env:TEST_PHONE_ENABLED -eq 'yes') { 'DamperIT-Phone-Sandbox' } else { 'DamperIT-Checkout-Sandbox' })
  }
  if ($RestartTest -and (Test-Path -LiteralPath $env:DAMPERIT_TEST_ROOT)) {
    throw 'Genstartsproeven kraever en ny sandkasse. Bevar den eksisterende mappe.'
  }
  $env:TEST_MAIL_ENABLED='yes'
  $env:TEST_SMTP_HOST=Read-Host 'SMTP-server'
  $env:TEST_SMTP_PORT=Read-Host 'SMTP-port (465 eller 587)'
  $env:TEST_SMTP_USER=Read-Host 'Din egen testmail (SMTP-bruger og modtager)'
  $env:TEST_SMTP_PASSWORD=Read-PrivateValue 'SMTP-appkode'
  $env:STRIPE_SECRET_KEY=Read-PrivateValue 'Stripe-testnoegle fra DamperIT sandbox'
  if ($env:STRIPE_SECRET_KEY -cnotmatch '^(sk|rk)_test_') { throw 'Kun testnoegler accepteres.' }
  if (!$RestartTest) {
    & $node start.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Kunne ikke starte testserveren.' }
  } else {
    # Separate consoles let Ctrl+C stop just the current Node process.
    foreach ($phase in 1..4) {
      Write-Host "Teststart $phase af 4. Vent paa kontrolleret backup ved hver afslutning."
      $folder = $env:DAMPERIT_TEST_ROOT
      $before = @(Get-ChildItem -LiteralPath $parentDir -Directory -Filter ((Split-Path -Leaf $folder)+'-backup-*') | Select-Object -ExpandProperty FullName)
      $process = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList 'start.mjs' -PassThru -Wait -WindowStyle Normal
      if ($process.ExitCode -ne 0) { throw 'Testserveren stoppede med fejl.' }
      $copies = @(Get-ChildItem -LiteralPath $parentDir -Directory -Filter ((Split-Path -Leaf $folder)+'-backup-*') | Where-Object { $_.FullName -notin $before })
      if ($copies.Count -ne 1) { throw 'Mangler entydig ny testbackup.' }
      if ($phase -eq 3) {
        $source = $copies[0].FullName
        $restored = Join-Path $copies[0].Parent.FullName ((Split-Path -Leaf $folder)+'-restored-'+[guid]::NewGuid().ToString('N'))
        & $node --input-type=module -e "import {coldCopy} from './snapshot.mjs';coldCopy(process.argv[1],process.argv[2])" $source $restored
        if ($LASTEXITCODE -ne 0) { throw 'Gendannelsen fejlede.' }
        $env:DAMPERIT_TEST_ROOT = $restored
      }
    }
  }
} finally {
  Remove-Item Env:STRIPE_SECRET_KEY,Env:TEST_SMTP_PASSWORD -ErrorAction SilentlyContinue
  Pop-Location
}
