# Chạy site + tunnel công khai trong một lệnh.
#
#   .\scripts\start-public.ps1
#
# Script này:
#   1. tắt instance cũ (nếu còn)
#   2. bật server với TRUST_PROXY=1
#   3. bật cloudflared quick tunnel
#   4. in ra URL công khai
#
# Đóng cửa sổ PowerShell là site tắt. URL cũng đổi mỗi lần chạy lại.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

New-Item -ItemType Directory -Force -Path logs | Out-Null

$cloudflared = @(
  'C:\Program Files (x86)\cloudflared\cloudflared.exe',
  'C:\Program Files\cloudflared\cloudflared.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $cloudflared) {
  Write-Host 'Không tìm thấy cloudflared.' -ForegroundColor Red
  Write-Host 'Cài bằng: winget install --id Cloudflare.cloudflared'
  exit 1
}

Write-Host 'Dọn tiến trình cũ...' -ForegroundColor DarkGray
Get-NetTCPConnection -LocalPort 4600 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

$env:TRUST_PROXY = '1'
$env:PORT = '4600'

Write-Host 'Bật server...' -ForegroundColor DarkGray
Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory $root `
  -RedirectStandardOutput 'logs\server.out.log' -RedirectStandardError 'logs\server.err.log' `
  -WindowStyle Hidden

Start-Sleep -Seconds 3

if (-not (Get-NetTCPConnection -LocalPort 4600 -State Listen -ErrorAction SilentlyContinue)) {
  Write-Host 'Server không lên. Xem logs\server.err.log' -ForegroundColor Red
  exit 1
}

Write-Host 'Bật tunnel...' -ForegroundColor DarkGray
Start-Process -FilePath $cloudflared `
  -ArgumentList 'tunnel','--url','http://localhost:4600','--no-autoupdate','--loglevel','info' `
  -WorkingDirectory $root `
  -RedirectStandardOutput 'logs\tunnel.out.log' -RedirectStandardError 'logs\tunnel.err.log' `
  -WindowStyle Hidden

$url = $null
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 500
  $log = Get-Content 'logs\tunnel.err.log' -Raw -ErrorAction SilentlyContinue
  if ($log -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
    $url = $Matches[0]
    break
  }
}

Write-Host ''
if ($url) {
  Write-Host '  ĐỊA CHỈ CÔNG KHAI' -ForegroundColor Yellow
  Write-Host ''
  Write-Host "    $url" -ForegroundColor Green
  Write-Host ''
  Write-Host '  Gửi địa chỉ này kèm key cho người cần test.' -ForegroundColor DarkGray
  Write-Host '  Đóng cửa sổ này là site tắt, URL chết.' -ForegroundColor DarkGray
} else {
  Write-Host 'Không lấy được URL. Xem logs\tunnel.err.log' -ForegroundColor Red
}
Write-Host ''

# Giữ script sống để Ctrl+C tắt cả hai.
try {
  while ($true) { Start-Sleep -Seconds 3600 }
} finally {
  Get-NetTCPConnection -LocalPort 4600 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
