-- Phase 7 (aligned): Order-driven baking costing + Monthly Direct Labour, Production Overhead & Other Selling Costs

ALTER TABLE order_items ADD COLUMN dough_batches_baked INTEGER NOT NULL DEFAULT 0 CHECK (dough_batches_baked >= 0);
ALTER TABLE order_items ADD COLUMN ingredient_cost_sen INTEGER NOT NULL DEFAULT 0 CHECK (ingredient_cost_sen >= 0);
ALTER TABLE order_items ADD COLUMN packaging_cost_sen INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cost_sen >= 0);
ALTER TABLE order_items ADD COLUMN production_cost_sen INTEGER NOT NULL DEFAULT 0 CHECK (production_cost_sen >= 0);
ALTER TABLE order_items ADD COLUMN cost_per_jar_sen INTEGER NOT NULL DEFAULT 0 CHECK (cost_per_jar_sen >= 0);

CREATE TABLE IF NOT EXISTS staff (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  name                    TEXT    NOT NULL,
  default_hourly_rate_sen INTEGER NOT NULL DEFAULT 0 CHECK (default_hourly_rate_sen >= 0),
  is_active               INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at              TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff_monthly_hours (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id        INTEGER NOT NULL REFERENCES staff(id),
  month           TEXT    NOT NULL,
  hours           REAL    NOT NULL CHECK (hours >= 0),
  hourly_rate_sen INTEGER NOT NULL CHECK (hourly_rate_sen >= 0),
  cost_sen        INTEGER NOT NULL CHECK (cost_sen >= 0),
  note            TEXT    NOT NULL DEFAULT '',
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (staff_id, month)
);

CREATE TABLE IF NOT EXISTS monthly_overhead (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  month      TEXT    NOT NULL,
  category   TEXT    NOT NULL
             CHECK (category IN ('electricity', 'gas', 'water', 'oven_usage', 'depreciation', 'cleaning')),
  amount_sen INTEGER NOT NULL CHECK (amount_sen >= 0),
  note       TEXT    NOT NULL DEFAULT '',
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (month, category)
);

CREATE TABLE IF NOT EXISTS monthly_selling_costs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  month      TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  amount_sen INTEGER NOT NULL CHECK (amount_sen >= 0),
  note       TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_staff_hours_month ON staff_monthly_hours (month);
CREATE INDEX IF NOT EXISTS idx_monthly_overhead_month ON monthly_overhead (month);
CREATE INDEX IF NOT EXISTS idx_monthly_selling_month ON monthly_selling_costs (month);

UPDATE app_meta SET value = '7' WHERE key = 'schema_phase';
