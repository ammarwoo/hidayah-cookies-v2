-- Wipes all business records while keeping schema & the system Walk-in sale customer.
DELETE FROM daily_production_allocations;
DELETE FROM daily_production_runs;
DELETE FROM payments;
DELETE FROM stock_movements;
DELETE FROM production_batch_items;
DELETE FROM production_batches;
DELETE FROM order_items;
DELETE FROM orders;
DELETE FROM recipe_version_items;
DELETE FROM recipe_versions;
DELETE FROM ingredient_movements;
DELETE FROM ingredient_purchases;
DELETE FROM ingredients;
DELETE FROM staff_monthly_hours;
DELETE FROM staff;
DELETE FROM monthly_overhead;
DELETE FROM monthly_selling_costs;
DELETE FROM products;
DELETE FROM customers WHERE is_walk_in = 0;
INSERT OR IGNORE INTO customers (name, phone, note, is_walk_in)
VALUES ('Walk-in sale', '', 'System customer for walk-in and bazaar sales', 1);
