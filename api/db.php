<?php
declare(strict_types=1);

/**
 * Connects to the normalized PostgreSQL database (schema: normalization/database.sql).
 * Configuration: DATABASE_URL (postgres:// or postgresql://), or PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD,
 * or PREMIER_DB_* overrides. The schema is created automatically on first connection if it is missing.
 */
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

    $urlConfig = [];
    $url = $value('DATABASE_URL');
    if ($url !== null) {
        $parts = parse_url($url);
        if ($parts === false || !in_array(strtolower($parts['scheme'] ?? ''), ['postgres', 'postgresql'], true)) {
            throw new RuntimeException('DATABASE_URL must be a valid postgresql:// URL.');
        }
        $urlConfig = [
            'host' => $parts['host'] ?? null,
            'port' => isset($parts['port']) ? (string) $parts['port'] : null,
            'database' => isset($parts['path']) ? rawurldecode(ltrim($parts['path'], '/')) : null,
            'username' => isset($parts['user']) ? rawurldecode($parts['user']) : null,
            'password' => isset($parts['pass']) ? rawurldecode($parts['pass']) : null,
        ];
    }

    $host = $value('PREMIER_DB_HOST') ?? $value('PGHOST') ?? $urlConfig['host'] ?? null;
    $port = $value('PREMIER_DB_PORT') ?? $value('PGPORT') ?? $urlConfig['port'] ?? '5432';
    $database = $value('PREMIER_DB_NAME') ?? $value('PGDATABASE') ?? $urlConfig['database'] ?? null;
    $username = $value('PREMIER_DB_USER') ?? $value('PGUSER') ?? $urlConfig['username'] ?? null;
    $password = $value('PREMIER_DB_PASSWORD') ?? $value('PGPASSWORD') ?? $urlConfig['password'] ?? null;

    if ($host === null || $database === null || $username === null || $password === null
        || !ctype_digit($port) || (int) $port < 1 || (int) $port > 65535) {
        throw new RuntimeException('Database configuration is incomplete. Set DATABASE_URL (or PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD) to the Railway PostgreSQL connection.');
    }

    $connection = new PDO("pgsql:host={$host};port={$port};dbname={$database}", $username, $password, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    $exists = $connection->query("SELECT to_regclass('public.inventory_items') IS NOT NULL")->fetchColumn();
    if (!$exists) {
        $schema = file_get_contents(__DIR__ . '/../normalization/database.sql');
        if ($schema === false) {
            throw new RuntimeException('Could not read normalization/database.sql.');
        }
        $connection->exec($schema);
    }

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
