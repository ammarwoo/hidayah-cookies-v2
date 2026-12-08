-- Phase 5: Recipes and Automatic Recipe Versions

CREATE TABLE IF NOT EXISTS recipe_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  version_no  INTEGER NOT NULL CHECK (version_no >= 1),
  note        TEXT    NOT NULL DEFAULT '',
  is_current  INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (product_id, version_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recipe_versions_single_current
  ON recipe_versions (product_id)
  WHERE is_current = 1;

CREATE TABLE IF NOT EXISTS recipe_version_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id    INTEGER NOT NULL REFERENCES recipe_versions(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty           REAL    NOT NULL CHECK (qty > 0),
  basis         TEXT    NOT NULL CHECK (basis IN ('per_batch', 'per_jar')),
  UNIQUE (version_id, ingredient_id, basis)
);

CREATE INDEX IF NOT EXISTS idx_recipe_versions_product ON recipe_versions (product_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_version ON recipe_version_items (version_id);

UPDATE app_meta SET value = '5' WHERE key = 'schema_phase';
