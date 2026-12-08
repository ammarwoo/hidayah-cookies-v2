-- Phase 3.5 / Orders Redesign: 3 Channels (Customer, Event/Bazaar, Showroom Top-up) + Target Date + Settlement (Sold / Tester Bottles / Returned)

ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'customer' CHECK (channel IN ('customer', 'event', 'showroom'));
ALTER TABLE orders ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN target_date TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN is_settled INTEGER NOT NULL DEFAULT 0 CHECK (is_settled IN (0, 1));
ALTER TABLE orders ADD COLUMN settled_at TEXT NOT NULL DEFAULT '';

-- Backfill target_date for existing orders
UPDATE orders
SET target_date = CASE WHEN delivery_date != '' THEN delivery_date ELSE order_date END
WHERE target_date = '';

ALTER TABLE order_items ADD COLUMN qty_sold INTEGER;
ALTER TABLE order_items ADD COLUMN qty_tester INTEGER NOT NULL DEFAULT 0 CHECK (qty_tester >= 0);
ALTER TABLE order_items ADD COLUMN qty_returned INTEGER NOT NULL DEFAULT 0 CHECK (qty_returned >= 0);

CREATE INDEX IF NOT EXISTS idx_orders_channel ON orders (channel);
CREATE INDEX IF NOT EXISTS idx_orders_target_date ON orders (target_date);
