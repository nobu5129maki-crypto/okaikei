# 公開ファイルをエックスサーバー public_html/okaikei/ へ上げる
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$KeySrc = 'C:\Users\User\.grok\agent-host-daemon\cursor_agent_stores\u317137523\files\xserver\ninsougaku_xserver_rsa2048'
$Remote = 'xs519923@xs519923.xsrv.jp'
$RemoteDir = '/home/xs519923/xs519923.xsrv.jp/public_html/okaikei'

if (-not (Test-Path $KeySrc)) {
  Write-Error "SSH 鍵が見つかりません。"
}

$key = Join-Path $env:TEMP "okaikei-deploy-$([Guid]::NewGuid().ToString('N')).key"
Copy-Item $KeySrc $key -Force
icacls $key /inheritance:r | Out-Null
icacls $key /grant:r "${env:USERNAME}:(R)" | Out-Null

try {
  $sshBase = @('-i', $key, '-p', '10022', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new')
  Write-Host "Creating remote folder ..."
  & ssh @sshBase $Remote "mkdir -p $RemoteDir/icons && chmod 755 $RemoteDir $RemoteDir/icons"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "Uploading public files ..."
  $rootFiles = @(
    'index.php', 'index.html', 'app.html', 'app.css', 'app.js',
    '.htaccess', 'manifest.webmanifest', 'service-worker.js',
    'login.html', 'login.css', 'login.js'
  )
  foreach ($name in $rootFiles) {
    $local = Join-Path $Root $name
    if (-not (Test-Path $local)) { continue }
    & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $local "${Remote}:${RemoteDir}/$name"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  $authDir = Join-Path $Root "auth"
  if (Test-Path $authDir) {
    & ssh @sshBase $Remote "mkdir -p $RemoteDir/auth"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Get-ChildItem $authDir -Filter "*.php" | ForEach-Object {
      & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $_.FullName "${Remote}:${RemoteDir}/auth/$($_.Name)"
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
  }

  $iconFiles = @('okaikei-iphone-180.png', 'okaikei-android-192.png', 'okaikei-android-512.png')
  foreach ($name in $iconFiles) {
    $local = Join-Path $Root "icons\$name"
    if (Test-Path $local) {
      & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $local "${Remote}:${RemoteDir}/icons/$name"
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
  }

  & ssh @sshBase $Remote "find $RemoteDir -type d -exec chmod 755 {} \; ; find $RemoteDir -type f -exec chmod 644 {} \;"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
  if (Test-Path $key) {
    icacls $key /grant:r "${env:USERNAME}:(F)" | Out-Null
    Remove-Item -Force $key -ErrorAction SilentlyContinue
  }
}

Write-Host "Xserver upload finished. https://xs519923.xsrv.jp/okaikei/"
