-- Phase 9: Optional receipt / invoice number on raw material & packaging purchases

ALTER TABLE ingredient_purchases ADD COLUMN receipt_no TEXT NOT NULL DEFAULT '';

UPDATE app_meta SET value = '9' WHERE key = 'schema_phase';
