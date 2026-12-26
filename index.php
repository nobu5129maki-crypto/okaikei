<?php

declare(strict_types=1);

require __DIR__ . '/auth/bootstrap.php';
okaikei_require_session();

$html = file_get_contents(__DIR__ . '/app.html');
if ($html === false) {
    http_response_code(500);
    echo 'アプリファイルが見つかりません。';
    exit;
}

header('Content-Type: text/html; charset=UTF-8');
header('Cache-Control: no-cache, no-store, must-revalidate');
echo $html;