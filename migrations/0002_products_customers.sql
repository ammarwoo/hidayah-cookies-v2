-- Phase 2: Products and Customers

CREATE TABLE IF NOT EXISTS products (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  price_sen       INTEGER NOT NULL CHECK (price_sen >= 0),
  jars_per_batch  INTEGER NOT NULL CHECK (jars_per_batch >= 1),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  phone       TEXT    NOT NULL DEFAULT '',
  note        TEXT    NOT NULL DEFAULT '',
  is_walk_in  INTEGER NOT NULL DEFAULT 0 CHECK (is_walk_in IN (0, 1)),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Guarantee at most one system Walk-in sale customer.
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_single_walk_in
  ON customers (is_walk_in)
  WHERE is_walk_in = 1;

INSERT OR IGNORE INTO customers (name, phone, note, is_walk_in)
VALUES ('Walk-in sale', '', 'System customer for walk-in and bazaar sales', 1);

UPDATE app_meta SET value = '2' WHERE key = 'schema_phase';
