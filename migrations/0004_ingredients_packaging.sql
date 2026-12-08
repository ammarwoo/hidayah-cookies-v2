-- Phase 4: Ingredients, Packaging, Purchases, and Movements

CREATE TABLE IF NOT EXISTS ingredients (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  kind        TEXT    NOT NULL CHECK (kind IN ('ingredient', 'packaging')),
  base_unit   TEXT    NOT NULL CHECK (base_unit IN ('g', 'ml', 'pcs')),
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ingredient_purchases (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id   INTEGER NOT NULL REFERENCES ingredients(id),
  supplier        TEXT    NOT NULL DEFAULT '',
  purchase_date   TEXT    NOT NULL,
  qty             REAL    NOT NULL CHECK (qty > 0),
  total_price_sen INTEGER NOT NULL CHECK (total_price_sen >= 0),
  status          TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
  void_reason     TEXT    NOT NULL DEFAULT '',
  voided_at       TEXT    NOT NULL DEFAULT '',
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ingredient_movements (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  moved_at      TEXT    NOT NULL,
  qty           REAL    NOT NULL,
  value_sen     INTEGER NOT NULL,
  type          TEXT    NOT NULL CHECK (type IN ('purchase', 'batch_use', 'adjustment', 'void_reversal')),
  reason        TEXT    NOT NULL DEFAULT '',
  note          TEXT    NOT NULL DEFAULT '',
  purchase_id   INTEGER REFERENCES ingredient_purchases(id),
  batch_id      INTEGER,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ing_purchases_ing ON ingredient_purchases (ingredient_id);
CREATE INDEX IF NOT EXISTS idx_ing_purchases_date ON ingredient_purchases (purchase_date);
CREATE INDEX IF NOT EXISTS idx_ing_movements_ing ON ingredient_movements (ingredient_id);
CREATE INDEX IF NOT EXISTS idx_ing_movements_date ON ingredient_movements (moved_at);

UPDATE app_meta SET value = '4' WHERE key = 'schema_phase';
