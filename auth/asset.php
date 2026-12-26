<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

okaikei_require_session();

$file = (string)($_GET['file'] ?? '');
$allowed = [
    'app.js' => 'application/javascript; charset=UTF-8',
    'app.css' => 'text/css; charset=UTF-8',
];

if (!isset($allowed[$file])) {
    http_response_code(404);
    exit;
}

$path = dirname(__DIR__) . '/' . $file;
if (!is_file($path)) {
    http_response_code(404);
    exit;
}

header('Content-Type: ' . $allowed[$file]);
header('Cache-Control: no-cache, no-store, must-revalidate');
readfile($path);