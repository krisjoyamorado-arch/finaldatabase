<?php
declare(strict_types=1);

function inventoryDatabase(): PDO
{
    static $connection = null;
    if ($connection instanceof PDO) {
        return $connection;
    }

    $value = static function (string $name): ?string {
        $result = getenv($name);
        return $result === false || $result === '' ? null : $result;
    };

    $url = $value('DATABASE_URL') ?? $value('MYSQL_URL') ?? $value('MYSQL_PUBLIC_URL');
    $urlConfig = [];
    if ($url !== null) {
        $parts = parse_url($url);
        if ($parts === false || !in_array(strtolower($parts['scheme'] ?? ''), ['mysql', 'mariadb'], true)) {
            throw new RuntimeException('DATABASE_URL must be a valid mysql:// or mariadb:// URL.');
        }
        $urlConfig = [
            'host' => $parts['host'] ?? null,
            'port' => isset($parts['port']) ? (string) $parts['port'] : null,
            'database' => isset($parts['path']) ? rawurldecode(ltrim($parts['path'], '/')) : null,
            'username' => isset($parts['user']) ? rawurldecode($parts['user']) : null,
            'password' => isset($parts['pass']) ? rawurldecode($parts['pass']) : null,
        ];
    }

    $host = $value('PREMIER_DB_HOST') ?? $value('MYSQLHOST') ?? $urlConfig['host'] ?? null;
    $port = $value('PREMIER_DB_PORT') ?? $value('MYSQLPORT') ?? $urlConfig['port'] ?? '3306';
    $database = $value('PREMIER_DB_NAME') ?? $value('MYSQLDATABASE') ?? $urlConfig['database'] ?? null;
    $username = $value('PREMIER_DB_USER') ?? $value('MYSQLUSER') ?? $urlConfig['username'] ?? null;
    $password = $value('PREMIER_DB_PASSWORD') ?? $value('MYSQLPASSWORD') ?? $urlConfig['password'] ?? null;

    if ($host === null && $value('RAILWAY_ENVIRONMENT') === null && $value('RAILWAY_PROJECT_ID') === null) {
        $host = '127.0.0.1';
        $database ??= 'premier_samgyupsal';
        $username ??= 'root';
        $password ??= '';
    }

    if ($host === null || $port === null || $database === null || $username === null || $password === null
        || !ctype_digit($port) || (int) $port < 1 || (int) $port > 65535) {
        throw new RuntimeException('Database configuration is incomplete. Set Railway MYSQLHOST, MYSQLPORT, MYSQLDATABASE, MYSQLUSER, and MYSQLPASSWORD, or provide DATABASE_URL.');
    }

    $dsn = "mysql:host={$host};port={$port};dbname={$database};charset=utf8mb4";

    $connection = new PDO($dsn, $username, $password, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    return $connection;
}

function inventoryJsonResponse(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
