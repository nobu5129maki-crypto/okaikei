<?php
/**
 * サーバー配置例: /home/xs519923/config/okaikei-config.php
 * public_html の外に置き、リポジトリにはコミットしない。
 *
 * パスワードは password_hash('平文', PASSWORD_DEFAULT) で生成。
 * scripts/provision-purchaser.ps1 で購入者を追加できます（既存IDは削除しません）。
 */
return [
    'instances' => [
        // フォルダ名 public_html/okaikei/ → キー 'okaikei'
        'okaikei' => [
            'users' => [
                [
                    'login_id' => 'example-login-id',
                    'password_hash' => '$2y$10$REPLACE_WITH_password_hash',
                    'label' => 'note購入者サンプル',
                    'created_at' => '2026-01-01',
                ],
            ],
        ],
    ],
];