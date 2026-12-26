<?php

declare(strict_types=1);

function okaikei_config_path(): string
{
    return '/home/xs519923/config/okaikei-config.php';
}

function okaikei_instance_id(): string
{
    return basename(dirname(__DIR__));
}

function okaikei_load_config(): array
{
    static $cfg = null;
    if ($cfg !== null) {
        return $cfg;
    }
    $path = okaikei_config_path();
    if (!is_file($path)) {
        $cfg = ['instances' => []];
        return $cfg;
    }
    $loaded = require $path;
    $cfg = is_array($loaded) ? $loaded : ['instances' => []];
    return $cfg;
}

function okaikei_instance_users(): array
{
    $cfg = okaikei_load_config();
    $id = okaikei_instance_id();
    return $cfg['instances'][$id]['users'] ?? [];
}

function okaikei_start_session(): void
{
    if (session_status() !== PHP_SESSION_NONE) {
        return;
    }
    $path = '/' . okaikei_instance_id() . '/';
    session_set_cookie_params([
        'lifetime' => 60 * 60 * 24 * 30,
        'path' => $path,
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    ]);
    session_name('okaikei_sess_' . preg_replace('/[^a-zA-Z0-9_]/', '_', okaikei_instance_id()));
    session_start();
}

function okaikei_is_authenticated(): bool
{
    okaikei_start_session();
    return !empty($_SESSION['okaikei_auth']);
}

function okaikei_require_session(): void
{
    if (!okaikei_is_authenticated()) {
        header('Location: login.html');
        exit;
    }
}

function okaikei_verify_credentials(string $loginId, string $password): bool
{
    foreach (okaikei_instance_users() as $user) {
        if (!is_array($user)) {
            continue;
        }
        $id = (string)($user['login_id'] ?? '');
        $hash = (string)($user['password_hash'] ?? '');
        if ($id === $loginId && $hash !== '' && password_verify($password, $hash)) {
            return true;
        }
    }
    return false;
}

function okaikei_json_response(array $payload, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}