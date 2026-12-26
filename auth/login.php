<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    okaikei_json_response(['ok' => false, 'error' => 'POSTのみ受け付けます'], 405);
}

$raw = file_get_contents('php://input');
$data = json_decode($raw ?: '', true);
if (!is_array($data)) {
    $data = $_POST;
}

$loginId = trim((string)($data['login_id'] ?? ''));
$password = (string)($data['password'] ?? '');

if ($loginId === '' || $password === '') {
    okaikei_json_response(['ok' => false, 'error' => 'ログインIDとパスワードを入力してください'], 400);
}

if (!okaikei_verify_credentials($loginId, $password)) {
    okaikei_json_response(['ok' => false, 'error' => 'ログインIDまたはパスワードが違います'], 401);
}

okaikei_start_session();
session_regenerate_id(true);
$_SESSION['okaikei_auth'] = true;
$_SESSION['okaikei_login_id'] = $loginId;

okaikei_json_response(['ok' => true, 'redirect' => 'index.php']);