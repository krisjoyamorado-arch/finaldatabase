<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

const TS = "to_char(%s AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";

function ts(string $column): string
{
    return sprintf(TS, $column);
}

/** Reads the normalized tables and assembles the JSON shape the frontend expects. */
function readState(PDO $db): ?array
{
    $users = $db->query('SELECT user_id, username, full_name, role FROM users ORDER BY created_at, user_id')->fetchAll();
    $items = $db->query(
        'SELECT i.item_id, i.item_name, i.category_name, i.unit, i.quantity_on_hand, i.minimum_level,
                s.supplier_name, i.expiry_date::text AS expiry_date, ' . ts('i.created_at') . ' AS created_at
         FROM inventory_items i LEFT JOIN suppliers s ON s.supplier_id = i.supplier_id
         ORDER BY i.created_at, i.item_id'
    )->fetchAll();

    if (!$users && !$items) {
        return null;
    }

    $transactions = $db->query(
        'SELECT transaction_id, item_id, item_name_snapshot, movement_type, quantity, note, is_waste, recorded_by, '
        . ts('transaction_date') . ' AS d FROM stock_transactions ORDER BY transaction_date DESC, transaction_id'
    )->fetchAll();
    $activity = $db->query(
        'SELECT activity_id, activity_text, activity_type, ' . ts('activity_date') . ' AS d
         FROM activity_logs ORDER BY activity_date DESC, activity_id'
    )->fetchAll();
    $settings = [];
    foreach ($db->query('SELECT setting_key, setting_value FROM app_settings')->fetchAll() as $row) {
        $settings[$row['setting_key']] = json_decode($row['setting_value'], true);
    }
    $meta = [];
    foreach ($db->query('SELECT metadata_key, metadata_value, ' . ts('updated_at') . ' AS u FROM system_metadata')->fetchAll() as $row) {
        $meta[$row['metadata_key']] = $row;
    }

    $state = [
        'items' => array_map(static fn($r) => [
            'id' => $r['item_id'],
            'name' => $r['item_name'],
            'category' => $r['category_name'],
            'unit' => $r['unit'],
            'quantity' => (float) $r['quantity_on_hand'],
            'minLevel' => (float) $r['minimum_level'],
            'supplier' => $r['supplier_name'] ?? '',
            'expiryDate' => $r['expiry_date'] ?? '',
            'createdAt' => $r['created_at'],
        ], $items),
        'transactions' => array_map(static fn($r) => [
            'id' => $r['transaction_id'],
            'itemId' => $r['item_id'] ?? '',
            'itemName' => $r['item_name_snapshot'],
            'type' => $r['movement_type'],
            'quantity' => (float) $r['quantity'],
            'note' => $r['note'] ?? '',
            'date' => $r['d'],
            'isWaste' => (bool) $r['is_waste'],
            'recordedBy' => $r['recorded_by'],
        ], $transactions),
        // Password hashes never leave the server; sign-in is verified by POST ?action=login.
        'users' => array_map(static fn($r) => [
            'id' => $r['user_id'],
            'username' => $r['username'],
            'name' => $r['full_name'],
            'role' => $r['role'],
        ], $users),
        'settings' => $settings ?: ['expiryWarningDays' => 7],
        'activity' => array_map(static fn($r) => [
            'id' => $r['activity_id'],
            'text' => $r['activity_text'],
            'type' => $r['activity_type'],
            'date' => $r['d'],
        ], $activity),
        '_revision' => (int) ($meta['client_revision']['metadata_value'] ?? 0),
    ];

    return [
        'state' => $state,
        'revision' => (int) ($meta['revision']['metadata_value'] ?? 0),
        'updatedAt' => $meta['revision']['u'] ?? null,
    ];
}

function nullIfEmpty($value): ?string
{
    $value = trim((string) ($value ?? ''));
    return $value === '' ? null : $value;
}

/** Replaces the normalized tables' contents with the submitted snapshot, in one transaction. */
function saveState(PDO $db, array $state): int
{
    $db->beginTransaction();
    try {
        $revision = (int) $db->query("SELECT metadata_value FROM system_metadata WHERE metadata_key = 'revision' FOR UPDATE")->fetchColumn() + 1;

        // Users: keep the stored hash unless a new plaintext password is supplied.
        $keepUsers = [];
        $upsertUser = $db->prepare(
            'INSERT INTO users (user_id, username, password_hash, full_name, role) VALUES (:id, :username, :hash, :name, :role)
             ON CONFLICT (user_id) DO UPDATE SET username = EXCLUDED.username, full_name = EXCLUDED.full_name, role = EXCLUDED.role,
                 password_hash = CASE WHEN :has_password THEN EXCLUDED.password_hash ELSE users.password_hash END'
        );
        foreach ($state['users'] as $user) {
            $id = (string) $user['id'];
            $password = isset($user['password']) && $user['password'] !== '' ? (string) $user['password'] : null;
            $existing = $db->prepare('SELECT 1 FROM users WHERE user_id = ?');
            $existing->execute([$id]);
            if ($password === null && !$existing->fetchColumn()) {
                continue; // a brand-new account without a password cannot be stored
            }
            $upsertUser->bindValue(':id', $id);
            $upsertUser->bindValue(':username', (string) $user['username']);
            $upsertUser->bindValue(':hash', $password === null ? '' : password_hash($password, PASSWORD_DEFAULT));
            $upsertUser->bindValue(':name', (string) $user['name']);
            $upsertUser->bindValue(':role', (string) $user['role']);
            $upsertUser->bindValue(':has_password', $password !== null, PDO::PARAM_BOOL);
            $upsertUser->execute();
            $keepUsers[] = $id;
        }
        deleteMissing($db, 'users', 'user_id', $keepUsers);

        // Categories and suppliers referenced by items.
        $category = $db->prepare('INSERT INTO categories (category_name) VALUES (?) ON CONFLICT DO NOTHING');
        $supplier = $db->prepare(
            'INSERT INTO suppliers (supplier_name) VALUES (?) ON CONFLICT (supplier_name) DO UPDATE SET supplier_name = EXCLUDED.supplier_name RETURNING supplier_id'
        );
        $upsertItem = $db->prepare(
            'INSERT INTO inventory_items (item_id, item_name, category_name, unit, quantity_on_hand, minimum_level, supplier_id, expiry_date, created_at)
             VALUES (:id, :name, :category, :unit, :qty, :min, :supplier, :expiry, COALESCE(:created::timestamptz, CURRENT_TIMESTAMP))
             ON CONFLICT (item_id) DO UPDATE SET item_name = EXCLUDED.item_name, category_name = EXCLUDED.category_name,
                 unit = EXCLUDED.unit, quantity_on_hand = EXCLUDED.quantity_on_hand, minimum_level = EXCLUDED.minimum_level,
                 supplier_id = EXCLUDED.supplier_id, expiry_date = EXCLUDED.expiry_date'
        );
        $keepItems = [];
        foreach ($state['items'] as $item) {
            $category->execute([(string) $item['category']]);
            $supplierName = nullIfEmpty($item['supplier'] ?? null);
            $supplierId = null;
            if ($supplierName !== null) {
                $supplier->execute([$supplierName]);
                $supplierId = $supplier->fetchColumn();
            }
            $upsertItem->execute([
                ':id' => (string) $item['id'], ':name' => (string) $item['name'], ':category' => (string) $item['category'],
                ':unit' => (string) $item['unit'], ':qty' => (string) ($item['quantity'] ?? 0), ':min' => (string) ($item['minLevel'] ?? 0),
                ':supplier' => $supplierId, ':expiry' => nullIfEmpty($item['expiryDate'] ?? null), ':created' => nullIfEmpty($item['createdAt'] ?? null),
            ]);
            $keepItems[] = (string) $item['id'];
        }
        deleteMissing($db, 'inventory_items', 'item_id', $keepItems);

        // Transactions (history keeps its item-name snapshot if the item was deleted).
        $upsertTxn = $db->prepare(
            'INSERT INTO stock_transactions (transaction_id, item_id, item_name_snapshot, movement_type, quantity, note, transaction_date, is_waste, recorded_by)
             VALUES (:id, :item, :name, :type, :qty, :note, COALESCE(:date::timestamptz, CURRENT_TIMESTAMP), :waste, :by)
             ON CONFLICT (transaction_id) DO UPDATE SET item_id = EXCLUDED.item_id, item_name_snapshot = EXCLUDED.item_name_snapshot,
                 movement_type = EXCLUDED.movement_type, quantity = EXCLUDED.quantity, note = EXCLUDED.note,
                 transaction_date = EXCLUDED.transaction_date, is_waste = EXCLUDED.is_waste, recorded_by = EXCLUDED.recorded_by'
        );
        $keepTxns = [];
        foreach ($state['transactions'] ?? [] as $txn) {
            $itemId = in_array((string) ($txn['itemId'] ?? ''), $keepItems, true) ? (string) $txn['itemId'] : null;
            $upsertTxn->bindValue(':id', (string) $txn['id']);
            $upsertTxn->bindValue(':item', $itemId);
            $upsertTxn->bindValue(':name', (string) ($txn['itemName'] ?? ''));
            $upsertTxn->bindValue(':type', (string) $txn['type']);
            $upsertTxn->bindValue(':qty', (string) $txn['quantity']);
            $upsertTxn->bindValue(':note', nullIfEmpty($txn['note'] ?? null));
            $upsertTxn->bindValue(':date', nullIfEmpty($txn['date'] ?? null));
            $upsertTxn->bindValue(':waste', !empty($txn['isWaste']), PDO::PARAM_BOOL);
            $upsertTxn->bindValue(':by', (string) ($txn['recordedBy'] ?? 'System'));
            $upsertTxn->execute();
            $keepTxns[] = (string) $txn['id'];
        }
        deleteMissing($db, 'stock_transactions', 'transaction_id', $keepTxns);

        // Activity log.
        $upsertActivity = $db->prepare(
            'INSERT INTO activity_logs (activity_id, activity_text, activity_type, activity_date)
             VALUES (:id, :text, :type, COALESCE(:date::timestamptz, CURRENT_TIMESTAMP))
             ON CONFLICT (activity_id) DO UPDATE SET activity_text = EXCLUDED.activity_text, activity_type = EXCLUDED.activity_type, activity_date = EXCLUDED.activity_date'
        );
        $keepActivity = [];
        foreach ($state['activity'] ?? [] as $entry) {
            $upsertActivity->execute([
                ':id' => (string) $entry['id'], ':text' => (string) $entry['text'],
                ':type' => (string) ($entry['type'] ?? 'info'), ':date' => nullIfEmpty($entry['date'] ?? null),
            ]);
            $keepActivity[] = (string) $entry['id'];
        }
        deleteMissing($db, 'activity_logs', 'activity_id', $keepActivity);

        // Settings and metadata.
        $setting = $db->prepare(
            'INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?::jsonb, CURRENT_TIMESTAMP)
             ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP'
        );
        foreach ($state['settings'] ?? [] as $key => $settingValue) {
            $setting->execute([(string) $key, json_encode($settingValue, JSON_THROW_ON_ERROR)]);
        }
        $meta = $db->prepare(
            'INSERT INTO system_metadata (metadata_key, metadata_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT (metadata_key) DO UPDATE SET metadata_value = EXCLUDED.metadata_value, updated_at = CURRENT_TIMESTAMP'
        );
        $meta->execute(['revision', (string) $revision]);
        $meta->execute(['client_revision', (string) (int) ($state['_revision'] ?? 0)]);

        $db->commit();
        return $revision;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

/** Deletes rows of $table whose $column is not in $keep. */
function deleteMissing(PDO $db, string $table, string $column, array $keep): void
{
    if (!$keep) {
        $db->exec("DELETE FROM {$table}");
        return;
    }
    $marks = implode(',', array_fill(0, count($keep), '?'));
    $db->prepare("DELETE FROM {$table} WHERE {$column} NOT IN ({$marks})")->execute($keep);
}

try {
    $db = inventoryDatabase();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($method === 'GET') {
        $result = readState($db);
        inventoryJsonResponse($result ?? ['state' => null, 'revision' => 0]);
    }

    if ($method === 'POST') {
        $request = json_decode(file_get_contents('php://input') ?: '', true, 512, JSON_THROW_ON_ERROR);

        if (($_GET['action'] ?? '') === 'login') {
            $username = strtolower(trim((string) ($request['username'] ?? '')));
            $password = (string) ($request['password'] ?? '');
            $statement = $db->prepare('SELECT user_id, password_hash, role FROM users WHERE lower(username) = ?');
            $statement->execute([$username]);
            $user = $statement->fetch();
            if (!$user || $password === '' || !password_verify($password, $user['password_hash'])) {
                inventoryJsonResponse(['ok' => false, 'result' => 'invalid']);
            }
            inventoryJsonResponse(['ok' => true, 'result' => 'success', 'id' => $user['user_id'], 'role' => $user['role']]);
        }

        $state = $request['state'] ?? null;
        if (!is_array($state) || !isset($state['items'], $state['users'])
            || !is_array($state['items']) || !is_array($state['users'])) {
            inventoryJsonResponse(['error' => 'The submitted inventory state is invalid.'], 400);
        }
        inventoryJsonResponse(['saved' => true, 'revision' => saveState($db, $state)]);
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
            : 'The shared PostgreSQL database is unavailable or rejected the data. Verify the Postgres service and DATABASE_URL.',
    ], 500);
}
