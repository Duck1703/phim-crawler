# Đẩy code từ máy Windows lên VPS. Chạy từ thư mục project:
#
#   powershell -ExecutionPolicy Bypass -File scripts\push-vps.ps1 -VpsIp 1.2.3.4
#
# Lần đầu và mỗi lần cập nhật code đều dùng lệnh này. Script sẽ:
#   1. copy project sang thư mục tạm (bỏ node_modules, auth, logs...)
#   2. nén zip, scp lên VPS (sẽ hỏi mật khẩu root của VPS)
#   3. trên VPS: giải nén, npm install, restart pm2 (nếu đã setup)
#
# auth/ KHÔNG được đưa lên - VPS tự sinh key riêng khi chạy setup-vps.sh.

param(
  [Parameter(Mandatory = $true)][string]$VpsIp,
  [string]$VpsUser = "root",
  [int]$VpsPort = 22,
  [string]$RemoteDir = "/root/phim-crawler"
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $root

$stage = Join-Path $env:TEMP "phim-push-staging"
$zip = Join-Path $env:TEMP "phim-push.tar.gz"

Write-Host "==> Copy project sang thu muc tam..."
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage | Out-Null

# robocopy exit code 0-7 đều là thành công - không được dùng ErrorActionPreference với nó
robocopy "$root" "$stage" /MIR /NFL /NDL /NJH /NJS `
  /XD node_modules auth logs debug .vercel .git .vscode .venv models tmp subs android .gradle __pycache__ `
  /XF *.log *.zip *.pyc | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy loi (exit $LASTEXITCODE)" }

Write-Host "==> Nen tar.gz..."
if (Test-Path $zip) { Remove-Item -Force $zip }
# Dung tar.exe cua Windows (bsdtar) - KHONG dung Compress-Archive vi PS 5.1
# ghi duong dan bang backslash khien Linux khong giai nen dung duoc.
& "$env:SystemRoot\System32\tar.exe" -czf "$zip" -C "$stage" .
if ($LASTEXITCODE -ne 0) { throw "tar nen that bai (exit $LASTEXITCODE)" }

Write-Host "==> Day len VPS ${VpsUser}@${VpsIp} (nhap mat khau root khi duoc hoi)..."
scp -P $VpsPort "$zip" "${VpsUser}@${VpsIp}:/root/phim-push.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "scp that bai - kiem tra lai IP va mat khau" }

Write-Host "==> Giai nen + cai dependencies + restart tren VPS..."
$remote = @"
mkdir -p $RemoteDir &&
tar -xzf /root/phim-push.tar.gz -C $RemoteDir &&
cd $RemoteDir &&
if command -v npm >/dev/null 2>&1; then npm install --omit=dev --no-audit --no-fund; else echo CHUA-CO-NODE; fi &&
if command -v pm2 >/dev/null 2>&1 && pm2 describe phim >/dev/null 2>&1; then TRUST_PROXY=1 pm2 restart phim --update-env && echo DA-RESTART; else echo CHUA-SETUP; fi &&
rm -f /root/phim-push.tar.gz
"@
ssh -p $VpsPort "${VpsUser}@${VpsIp}" $remote
if ($LASTEXITCODE -ne 0) { throw "Lenh tren VPS that bai" }

Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
Remove-Item -Force $zip -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "==> XONG. Neu dong cuoi tren la CHUA-SETUP: ssh vao VPS chay:"
Write-Host "      ssh ${VpsUser}@${VpsIp}"
Write-Host "      cd $RemoteDir && bash scripts/setup-vps.sh"
