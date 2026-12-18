<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

try {
    $database = inventoryDatabase();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($method === 'GET') {
        $statement = $database->query('CALL sp_get_inventory_state()');
        $row = $statement->fetch();
        $statement->closeCursor();

        if (!$row) {
            inventoryJsonResponse(['state' => null, 'revision' => 0]);
        }

        $state = json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
        inventoryJsonResponse([
            'state' => $state,
            'revision' => (int) $row['revision'],
            'updatedAt' => $row['updated_at'],
        ]);
    }

    if ($method === 'POST') {
        $request = json_decode(file_get_contents('php://input') ?: '', true, 512, JSON_THROW_ON_ERROR);
        $state = $request['state'] ?? null;
        if (!is_array($state) || !isset($state['items'], $state['users'])
            || !is_array($state['items']) || !is_array($state['users'])) {
            inventoryJsonResponse(['error' => 'The submitted inventory state is invalid.'], 400);
        }

        $payload = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $statement = $database->prepare('CALL sp_save_inventory_state(?)');
        $statement->execute([$payload]);
        $row = $statement->fetch();
        $statement->closeCursor();

        inventoryJsonResponse([
            'saved' => true,
            'revision' => (int) ($row['revision'] ?? 0),
        ]);
    }

    header('Allow: GET, POST');
    inventoryJsonResponse(['error' => 'Method not allowed.'], 405);
} catch (JsonException $error) {
    inventoryJsonResponse(['error' => 'Invalid JSON request.'], 400);
} catch (Throwable $error) {
    error_log('Premier Samgyupsal inventory API: ' . $error->getMessage());
    inventoryJsonResponse([
        'error' => $error instanceof RuntimeException && !($error instanceof PDOException)
            ? $error->getMessage()
            : 'The shared MySQL database is unavailable. Verify the Railway MySQL service and its MYSQL* settings or DATABASE_URL.',
    ], 500);
}
