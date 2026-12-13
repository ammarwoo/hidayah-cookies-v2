-- Phase 10: Daily Production Plan, Order Allocation & Deficit Carry-Forward

ALTER TABLE order_items ADD COLUMN qty_allocated INTEGER NOT NULL DEFAULT 0 CHECK (qty_allocated >= 0);
ALTER TABLE order_items ADD COLUMN production_date TEXT NOT NULL DEFAULT '';

-- Backfill existing order_items so historical completed/ready/baked orders don't show up as unallocated
UPDATE order_items
SET qty_allocated = CASE
  WHEN actual_bottles_produced IS NOT NULL THEN qty
  WHEN order_id IN (SELECT id FROM orders WHERE status IN ('completed', 'ready')) THEN qty
  ELSE qty_from_ready_stock
END;

CREATE TABLE IF NOT EXISTS daily_production_runs (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  production_date       TEXT    NOT NULL,
  product_id            INTEGER NOT NULL REFERENCES products(id),
  dough_batches_baked   INTEGER NOT NULL CHECK (dough_batches_baked >= 1),
  actual_bottles        INTEGER NOT NULL CHECK (actual_bottles >= 0),
  allocated_bottles     INTEGER NOT NULL DEFAULT 0 CHECK (allocated_bottles >= 0),
  excess_to_ready_stock INTEGER NOT NULL DEFAULT 0 CHECK (excess_to_ready_stock >= 0),
  ingredient_cost_sen   INTEGER NOT NULL DEFAULT 0 CHECK (ingredient_cost_sen >= 0),
  packaging_cost_sen    INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cost_sen >= 0),
  total_cost_sen        INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_sen >= 0),
  cost_per_jar_sen      INTEGER NOT NULL DEFAULT 0 CHECK (cost_per_jar_sen >= 0),
  note                  TEXT    NOT NULL DEFAULT '',
  created_at            TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS daily_production_allocations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id           INTEGER NOT NULL REFERENCES daily_production_runs(id),
  order_item_id    INTEGER NOT NULL REFERENCES order_items(id),
  qty_allocated    INTEGER NOT NULL CHECK (qty_allocated > 0),
  cost_per_jar_sen INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_daily_runs_date ON daily_production_runs (production_date);
CREATE INDEX IF NOT EXISTS idx_daily_alloc_run ON daily_production_allocations (run_id);
CREATE INDEX IF NOT EXISTS idx_daily_alloc_item ON daily_production_allocations (order_item_id);

UPDATE app_meta SET value = '10' WHERE key = 'schema_phase';
