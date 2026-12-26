# 購入者用ログインを config に追加（既存IDは保持）
param(
  [string]$InstanceFolder = "okaikei",
  [string]$Label = "note購入者"
)

$ErrorActionPreference = "Stop"
$KeySrc = "C:\Users\User\.grok\agent-host-daemon\cursor_agent_stores\u317137523\files\xserver\ninsougaku_xserver_rsa2048"
$Remote = "xs519923@xs519923.xsrv.jp"
$ConfigDir = "/home/xs519923/config"
$ConfigPath = "$ConfigDir/okaikei-config.php"
$OutDir = "C:\Users\User\.grok\agent-host-daemon\cursor_agent_stores\5a343682-1883-4f20-9369-cf240157a61c\files"
$CredFile = Join-Path $OutDir "okaikei-purchaser-credentials.txt"

if (-not (Test-Path $KeySrc)) { Write-Error "SSH鍵が見つかりません" }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

function New-RandomPassword([int]$Length = 12) {
  $chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789"
  -join ((1..$Length) | ForEach-Object { $chars[(Get-Random -Maximum $chars.Length)] })
}

function New-LoginId() {
  $chars = "abcdefghjkmnpqrstuvwxyz23456789"
  $suffix = -join ((1..6) | ForEach-Object { $chars[(Get-Random -Maximum $chars.Length)] })
  return "okai" + $suffix
}

$loginId = New-LoginId
$plainPassword = New-RandomPassword 12

$key = Join-Path $env:TEMP "okaikei-prov-$([Guid]::NewGuid().ToString('N')).key"
Copy-Item $KeySrc $key -Force
icacls $key /inheritance:r | Out-Null
icacls $key /grant:r "${env:USERNAME}:(R)" | Out-Null

$passB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($plainPassword))

$mergePhp = @'
<?php
$path = '/home/xs519923/config/okaikei-config.php';
$instance = '__INSTANCE__';
$plain = base64_decode('__PASSB64__');
$newUser = array(
  'login_id' => '__LOGIN__',
  'password_hash' => password_hash($plain, PASSWORD_DEFAULT),
  'label' => '__LABEL__',
  'created_at' => date('Y-m-d'),
);
unset($plain);
if (!is_dir(dirname($path))) mkdir(dirname($path), 0700, true);
if (is_file($path)) {
  $cfg = require $path;
} else {
  $cfg = array('instances' => array());
}
if (!isset($cfg['instances'][$instance]['users']) || !is_array($cfg['instances'][$instance]['users'])) {
  $cfg['instances'][$instance]['users'] = array();
}
foreach ($cfg['instances'][$instance]['users'] as $u) {
  if (is_array($u) && isset($u['login_id']) && $u['login_id'] === $newUser['login_id']) {
    fwrite(STDERR, "duplicate login_id\n");
    exit(2);
  }
}
$cfg['instances'][$instance]['users'][] = $newUser;
$export = "<?php\nreturn " . var_export($cfg, true) . ";\n";
file_put_contents($path, $export);
chmod($path, 0600);
echo "ok\n";
'@

$mergePhp = $mergePhp.Replace("__INSTANCE__", $InstanceFolder).Replace("__LOGIN__", $loginId).Replace("__PASSB64__", $passB64).Replace("__LABEL__", $Label.Replace("'", "\\'"))
$localPhp = Join-Path $env:TEMP "okaikei-merge-config.php"
Set-Content -Path $localPhp -Value $mergePhp -Encoding UTF8

$key = Join-Path $env:TEMP "okaikei-prov2-$([Guid]::NewGuid().ToString('N')).key"
Copy-Item $KeySrc $key -Force
icacls $key /inheritance:r | Out-Null
icacls $key /grant:r "${env:USERNAME}:(R)" | Out-Null
try {
  & scp -i $key -P 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $localPhp "${Remote}:/tmp/okaikei-merge-config.php"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & ssh -i $key -p 10022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new $Remote "/usr/bin/php8.2 /tmp/okaikei-merge-config.php && rm -f /tmp/okaikei-merge-config.php"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item $localPhp -Force -ErrorAction SilentlyContinue
  if (Test-Path $key) { Remove-Item -Force $key -ErrorAction SilentlyContinue }
}

$body = @"
インスタンス: $InstanceFolder
公開URL: https://xs519923.xsrv.jp/$InstanceFolder/
ログインID: $loginId
パスワード: $plainPassword
作成: $(Get-Date -Format 'yyyy-MM-dd HH:mm')
ラベル: $Label
"@
Set-Content -Path $CredFile -Value $body -Encoding UTF8
Write-Host $body
Write-Host "資格情報を保存: $CredFile"