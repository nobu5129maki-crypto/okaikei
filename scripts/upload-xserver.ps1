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
  & ssh @sshBase $Remote "mkdir -p $RemoteDir/icons/ios $RemoteDir/icons/android && chmod 755 $RemoteDir $RemoteDir/icons $RemoteDir/icons/ios $RemoteDir/icons/android"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "Uploading public files ..."
  & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new (Join-Path $Root 'index.html') "${Remote}:${RemoteDir}/index.html"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $iconFiles = @(
    'download.html',
    'index.html',
    'okaikei-icon-1024.png',
    'okaikei-iphone-180.png',
    'okaikei-android-192.png',
    'okaikei-android-512.png',
    'okaikei-icons.zip'
  )
  foreach ($name in $iconFiles) {
    $local = Join-Path $Root "icons\$name"
    if (Test-Path $local) {
      & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $local "${Remote}:${RemoteDir}/icons/$name"
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
  }

  & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new -r (Join-Path $Root 'icons\ios\*') "${Remote}:${RemoteDir}/icons/ios/"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new -r (Join-Path $Root 'icons\android\*') "${Remote}:${RemoteDir}/icons/android/"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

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
