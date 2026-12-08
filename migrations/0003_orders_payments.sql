-- Phase 3: Orders, Order Items, and Payments

CREATE TABLE IF NOT EXISTS orders (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id         INTEGER NOT NULL REFERENCES customers(id),
  order_date          TEXT    NOT NULL,
  status              TEXT    NOT NULL DEFAULT 'new'
                      CHECK (status IN ('new', 'in_progress', 'ready', 'completed', 'cancelled')),
  fulfilment          TEXT    NOT NULL DEFAULT 'pickup'
                      CHECK (fulfilment IN ('pickup', 'delivery')),
  address             TEXT    NOT NULL DEFAULT '',
  delivery_date       TEXT    NOT NULL DEFAULT '',
  delivery_time       TEXT    NOT NULL DEFAULT '',
  delivery_charge_sen INTEGER NOT NULL DEFAULT 0 CHECK (delivery_charge_sen >= 0),
  delivery_cost_sen   INTEGER NOT NULL DEFAULT 0 CHECK (delivery_cost_sen >= 0),
  total_sen           INTEGER NOT NULL DEFAULT 0 CHECK (total_sen >= 0),
  note                TEXT    NOT NULL DEFAULT '',
  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id                INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id              INTEGER NOT NULL REFERENCES products(id),
  qty                     INTEGER NOT NULL CHECK (qty >= 1),
  unit_price_sen          INTEGER NOT NULL CHECK (unit_price_sen >= 0),
  dough_batches_suggested INTEGER NOT NULL CHECK (dough_batches_suggested >= 1)
);

CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  paid_at     TEXT    NOT NULL,
  amount_sen  INTEGER NOT NULL CHECK (amount_sen > 0),
  note        TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_orders_date ON orders (order_date);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders (customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (order_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments (paid_at);

UPDATE app_meta SET value = '3' WHERE key = 'schema_phase';
