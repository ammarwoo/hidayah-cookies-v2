-- Phase 3.6: Ready-stock cards (product photos), stock source choice on orders, and excess bottles to Ready-stock

ALTER TABLE products ADD COLUMN image_data TEXT NOT NULL DEFAULT '';

ALTER TABLE order_items ADD COLUMN stock_source TEXT NOT NULL DEFAULT 'new_batch'
  CHECK (stock_source IN ('ready_stock', 'new_batch'));
ALTER TABLE order_items ADD COLUMN qty_from_ready_stock INTEGER NOT NULL DEFAULT 0
  CHECK (qty_from_ready_stock >= 0);
ALTER TABLE order_items ADD COLUMN qty_to_bake INTEGER NOT NULL DEFAULT 0
  CHECK (qty_to_bake >= 0);
ALTER TABLE order_items ADD COLUMN actual_bottles_produced INTEGER;
ALTER TABLE order_items ADD COLUMN excess_to_ready_stock INTEGER NOT NULL DEFAULT 0
  CHECK (excess_to_ready_stock >= 0);

-- Backfill qty_to_bake for existing rows
UPDATE order_items SET qty_to_bake = qty WHERE qty_to_bake = 0 AND qty_from_ready_stock = 0;
