-- Phase 8: Custom cost subcategories + flexible monthly_overhead entries

CREATE TABLE IF NOT EXISTS cost_subcategories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  category   TEXT    NOT NULL CHECK (category IN ('overhead', 'selling')),
  name       TEXT    NOT NULL,
  is_active  INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (category, name COLLATE NOCASE)
);

INSERT OR IGNORE INTO cost_subcategories (category, name) VALUES
  ('overhead', 'Electricity'),
  ('overhead', 'Gas'),
  ('overhead', 'Water'),
  ('overhead', 'Oven usage'),
  ('overhead', 'Equipment depreciation'),
  ('overhead', 'Cleaning supplies'),
  ('selling', 'Booth Rental'),
  ('selling', 'Ads & Marketing'),
  ('selling', 'Delivery / Rider'),
  ('selling', 'Packaging Extras'),
  ('selling', 'Misc Selling');

-- Rebuild monthly_overhead to allow custom subcategories and multiple entries per month
CREATE TABLE monthly_overhead_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  month      TEXT    NOT NULL,
  category   TEXT    NOT NULL,
  amount_sen INTEGER NOT NULL CHECK (amount_sen >= 0),
  note       TEXT    NOT NULL DEFAULT '',
  updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO monthly_overhead_new (id, month, category, amount_sen, note, updated_at)
SELECT
  id,
  month,
  CASE category
    WHEN 'electricity' THEN 'Electricity'
    WHEN 'gas' THEN 'Gas'
    WHEN 'water' THEN 'Water'
    WHEN 'oven_usage' THEN 'Oven usage'
    WHEN 'depreciation' THEN 'Equipment depreciation'
    WHEN 'cleaning' THEN 'Cleaning supplies'
    ELSE category
  END,
  amount_sen,
  note,
  updated_at
FROM monthly_overhead;

DROP TABLE monthly_overhead;
ALTER TABLE monthly_overhead_new RENAME TO monthly_overhead;
CREATE INDEX IF NOT EXISTS idx_monthly_overhead_month ON monthly_overhead (month);

UPDATE app_meta SET value = '8' WHERE key = 'schema_phase';
