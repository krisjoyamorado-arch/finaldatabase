-- Premier Samgyupsal Inventory System
-- PostgreSQL 15+
-- Normalized relational schema (1NF, 2NF, 3NF).
-- Run this file against the database created by Railway; do not run CREATE DATABASE here.

BEGIN;

CREATE TABLE IF NOT EXISTS categories (
    category_name VARCHAR(40) PRIMARY KEY,
    CONSTRAINT chk_category_name CHECK (btrim(category_name) <> '')
);

CREATE TABLE IF NOT EXISTS suppliers (
    supplier_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    supplier_name VARCHAR(100) NOT NULL UNIQUE,
    CONSTRAINT chk_supplier_name CHECK (btrim(supplier_name) <> '')
);

CREATE TABLE IF NOT EXISTS users (
    user_id VARCHAR(80) PRIMARY KEY,
    username VARCHAR(30) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    role VARCHAR(10) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_user_role CHECK (role IN ('Owner', 'Staff')),
    CONSTRAINT chk_username CHECK (btrim(username) <> ''),
    CONSTRAINT chk_full_name CHECK (btrim(full_name) <> '')
);

CREATE TABLE IF NOT EXISTS inventory_items (
    item_id VARCHAR(80) PRIMARY KEY,
    item_name VARCHAR(60) NOT NULL UNIQUE,
    category_name VARCHAR(40) NOT NULL REFERENCES categories(category_name)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    unit VARCHAR(15) NOT NULL,
    quantity_on_hand NUMERIC(12,3) NOT NULL DEFAULT 0,
    minimum_level NUMERIC(12,3) NOT NULL DEFAULT 0,
    supplier_id BIGINT REFERENCES suppliers(supplier_id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    expiry_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_item_name CHECK (btrim(item_name) <> ''),
    CONSTRAINT chk_item_unit CHECK (btrim(unit) <> ''),
    CONSTRAINT chk_item_quantity CHECK (quantity_on_hand >= 0),
    CONSTRAINT chk_item_minimum CHECK (minimum_level >= 0)
);

CREATE INDEX IF NOT EXISTS idx_inventory_category ON inventory_items(category_name);
CREATE INDEX IF NOT EXISTS idx_inventory_supplier ON inventory_items(supplier_id);
CREATE INDEX IF NOT EXISTS idx_inventory_expiry ON inventory_items(expiry_date);

CREATE TABLE IF NOT EXISTS stock_transactions (
    transaction_id VARCHAR(100) PRIMARY KEY,
    item_id VARCHAR(80) REFERENCES inventory_items(item_id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    item_name_snapshot VARCHAR(60) NOT NULL,
    movement_type VARCHAR(3) NOT NULL,
    quantity NUMERIC(12,3) NOT NULL,
    note TEXT,
    transaction_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_waste BOOLEAN NOT NULL DEFAULT FALSE,
    recorded_by VARCHAR(100) NOT NULL DEFAULT 'System',
    CONSTRAINT chk_transaction_type CHECK (movement_type IN ('in', 'out')),
    CONSTRAINT chk_transaction_quantity CHECK (quantity > 0),
    CONSTRAINT chk_waste_movement CHECK (NOT is_waste OR movement_type = 'out')
);

CREATE INDEX IF NOT EXISTS idx_transactions_item ON stock_transactions(item_id);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON stock_transactions(transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_waste ON stock_transactions(is_waste);

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(60) PRIMARY KEY,
    setting_value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS activity_logs (
    activity_id VARCHAR(100) PRIMARY KEY,
    activity_text TEXT NOT NULL,
    activity_type VARCHAR(20) NOT NULL DEFAULT 'info',
    activity_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_activity_date ON activity_logs(activity_date DESC);

CREATE TABLE IF NOT EXISTS system_metadata (
    metadata_key VARCHAR(60) PRIMARY KEY,
    metadata_value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS inventory_audit (
    audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    operation VARCHAR(10) NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    changed_by TEXT,
    old_row JSONB,
    new_row JSONB,
    CONSTRAINT chk_audit_operation CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE'))
);

-- Keep the metadata revision available to the frontend synchronization layer.
INSERT INTO system_metadata (metadata_key, metadata_value)
VALUES ('revision', '0')
ON CONFLICT (metadata_key) DO NOTHING;

-- Default frontend setting: app.settings.expiryWarningDays = 7.
INSERT INTO app_settings (setting_key, setting_value)
VALUES ('expiryWarningDays', '7'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- Seed the frontend's known category values.
INSERT INTO categories (category_name) VALUES
    ('Meat'), ('Side Dish'), ('Sauce'), ('Supplies'), ('Beverage')
ON CONFLICT (category_name) DO NOTHING;

-- Audit trigger function. It stores row images as JSONB for traceability.
CREATE OR REPLACE FUNCTION audit_inventory_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    row_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        row_id := to_jsonb(OLD)->>TG_ARGV[0];
        INSERT INTO inventory_audit(table_name, record_id, operation, old_row)
        VALUES (TG_TABLE_NAME, row_id, TG_OP, to_jsonb(OLD));
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        row_id := to_jsonb(NEW)->>TG_ARGV[0];
        INSERT INTO inventory_audit(table_name, record_id, operation, old_row, new_row)
        VALUES (TG_TABLE_NAME, row_id, TG_OP, to_jsonb(OLD), to_jsonb(NEW));
        RETURN NEW;
    ELSE
        row_id := to_jsonb(NEW)->>TG_ARGV[0];
        INSERT INTO inventory_audit(table_name, record_id, operation, new_row)
        VALUES (TG_TABLE_NAME, row_id, TG_OP, to_jsonb(NEW));
        RETURN NEW;
    END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_items_audit ON inventory_items;
CREATE TRIGGER trg_inventory_items_audit
AFTER INSERT OR UPDATE OR DELETE ON inventory_items
FOR EACH ROW EXECUTE FUNCTION audit_inventory_change('item_id');

DROP TRIGGER IF EXISTS trg_stock_transactions_audit ON stock_transactions;
CREATE TRIGGER trg_stock_transactions_audit
AFTER INSERT OR UPDATE OR DELETE ON stock_transactions
FOR EACH ROW EXECUTE FUNCTION audit_inventory_change('transaction_id');

-- Helpful read-only view for dashboard inventory status calculations.
CREATE OR REPLACE VIEW inventory_stock_summary AS
SELECT
    i.item_id,
    i.item_name,
    i.category_name,
    i.unit,
    i.quantity_on_hand,
    i.minimum_level,
    s.supplier_name,
    i.expiry_date,
    CASE
        WHEN i.quantity_on_hand = 0 THEN 'Out of stock'
        WHEN i.quantity_on_hand <= i.minimum_level THEN 'Low stock'
        ELSE 'In stock'
    END AS stock_status
FROM inventory_items AS i
LEFT JOIN suppliers AS s ON s.supplier_id = i.supplier_id;

COMMIT;

-- Frontend-to-database field mapping:
-- items.id -> inventory_items.item_id
-- items.name -> inventory_items.item_name
-- items.category -> inventory_items.category_name
-- items.unit -> inventory_items.unit
-- items.quantity -> inventory_items.quantity_on_hand
-- items.minLevel -> inventory_items.minimum_level
-- items.supplier -> suppliers.supplier_name (via supplier_id)
-- items.expiryDate -> inventory_items.expiry_date
-- items.createdAt -> inventory_items.created_at
-- transactions.id -> stock_transactions.transaction_id
-- transactions.itemId -> stock_transactions.item_id
-- transactions.itemName -> stock_transactions.item_name_snapshot
-- transactions.type -> stock_transactions.movement_type
-- transactions.quantity -> stock_transactions.quantity
-- transactions.note -> stock_transactions.note
-- transactions.date -> stock_transactions.transaction_date
-- transactions.isWaste -> stock_transactions.is_waste
-- transactions.recordedBy -> stock_transactions.recorded_by
-- users.id -> users.user_id; username -> username; name -> full_name; role -> role
-- IMPORTANT: app.js currently compares plaintext passwords. Update authentication to
-- use PHP password_hash()/password_verify() before using password_hash in production.
