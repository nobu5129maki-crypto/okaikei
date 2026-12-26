<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

if (!okaikei_is_authenticated()) {
    okaikei_json_response(['ok' => false], 401);
}

okaikei_json_response([
    'ok' => true,
    'login_id' => (string)($_SESSION['okaikei_login_id'] ?? ''),
]);