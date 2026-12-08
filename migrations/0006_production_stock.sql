-- Phase 6: Production Batches and Finished-Goods Stock Ledger

CREATE TABLE IF NOT EXISTS production_batches (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id          INTEGER NOT NULL REFERENCES products(id),
  recipe_version_id   INTEGER NOT NULL REFERENCES recipe_versions(id),
  order_id            INTEGER REFERENCES orders(id),
  batch_date          TEXT    NOT NULL,
  status              TEXT    NOT NULL DEFAULT 'planned'
                      CHECK (status IN ('planned', 'completed', 'cancelled', 'voided')),
  planned_batches     INTEGER NOT NULL CHECK (planned_batches >= 1),
  estimated_cost_sen  INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_sen >= 0),
  jars_made           INTEGER NOT NULL DEFAULT 0 CHECK (jars_made >= 0),
  jars_damaged        INTEGER NOT NULL DEFAULT 0 CHECK (jars_damaged >= 0),
  jars_saleable       INTEGER NOT NULL DEFAULT 0 CHECK (jars_saleable >= 0),
  ingredient_cost_sen INTEGER NOT NULL DEFAULT 0 CHECK (ingredient_cost_sen >= 0),
  packaging_cost_sen  INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cost_sen >= 0),
  total_cost_sen      INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_sen >= 0),
  cost_per_jar_sen    INTEGER NOT NULL DEFAULT 0 CHECK (cost_per_jar_sen >= 0),
  wastage_value_sen   INTEGER NOT NULL DEFAULT 0 CHECK (wastage_value_sen >= 0),
  note                TEXT    NOT NULL DEFAULT '',
  void_reason         TEXT    NOT NULL DEFAULT '',
  voided_at           TEXT    NOT NULL DEFAULT '',
  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS production_batch_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id       INTEGER NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
  ingredient_id  INTEGER NOT NULL REFERENCES ingredients(id),
  basis          TEXT    NOT NULL CHECK (basis IN ('per_batch', 'per_jar')),
  estimated_qty  REAL    NOT NULL CHECK (estimated_qty >= 0),
  actual_qty     REAL    NOT NULL DEFAULT 0 CHECK (actual_qty >= 0),
  unit_cost_sen  REAL    NOT NULL DEFAULT 0,
  cost_sen       INTEGER NOT NULL DEFAULT 0 CHECK (cost_sen >= 0)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  moved_at    TEXT    NOT NULL,
  qty         INTEGER NOT NULL,
  value_sen   INTEGER NOT NULL,
  type        TEXT    NOT NULL
              CHECK (type IN ('production', 'production_void', 'order_completed', 'order_cancel_restore', 'adjustment')),
  reason      TEXT    NOT NULL DEFAULT '',
  note        TEXT    NOT NULL DEFAULT '',
  order_id    INTEGER REFERENCES orders(id),
  batch_id    INTEGER REFERENCES production_batches(id),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Guarantee order completion deducts stock once, and cancel-restore restores stock once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_order_completed_once
  ON stock_movements (order_id, product_id)
  WHERE type = 'order_completed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_order_cancel_restore_once
  ON stock_movements (order_id, product_id)
  WHERE type = 'order_cancel_restore';

CREATE INDEX IF NOT EXISTS idx_prod_batches_date ON production_batches (batch_date);
CREATE INDEX IF NOT EXISTS idx_prod_batches_product ON production_batches (product_id);
CREATE INDEX IF NOT EXISTS idx_prod_batch_items_batch ON production_batch_items (batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_date ON stock_movements (moved_at);

UPDATE app_meta SET value = '6' WHERE key = 'schema_phase';
