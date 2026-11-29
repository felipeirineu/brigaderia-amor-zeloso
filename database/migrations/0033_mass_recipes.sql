ALTER TABLE recipes ADD COLUMN kind TEXT NOT NULL DEFAULT 'flavor' CHECK(kind IN ('flavor','mass'));
ALTER TABLE recipes ADD COLUMN yield_grams_milli INTEGER
 CHECK((kind='flavor' AND yield_grams_milli IS NULL) OR (kind='mass' AND variant_id IS NULL
   AND typeof(yield_grams_milli)='integer' AND yield_grams_milli BETWEEN 1 AND 1000000000));

CREATE TABLE recipe_components_next (
 organization_id TEXT NOT NULL,
 recipe_id TEXT NOT NULL,
 supply_id TEXT,
 mass_recipe_id TEXT,
 quantity_milli INTEGER NOT NULL CHECK(quantity_milli>0),
 quantity_basis TEXT NOT NULL DEFAULT 'batch' CHECK(quantity_basis IN ('batch','unit')),
 CHECK((supply_id IS NULL) <> (mass_recipe_id IS NULL)),
 FOREIGN KEY(organization_id,recipe_id) REFERENCES recipes(organization_id,id),
 FOREIGN KEY(organization_id,supply_id) REFERENCES supplies(organization_id,id),
 FOREIGN KEY(organization_id,mass_recipe_id) REFERENCES recipes(organization_id,id)
);
INSERT INTO recipe_components_next(organization_id,recipe_id,supply_id,quantity_milli,quantity_basis)
 SELECT organization_id,recipe_id,supply_id,quantity_milli,quantity_basis FROM recipe_components;
DROP TABLE recipe_components;
ALTER TABLE recipe_components_next RENAME TO recipe_components;
CREATE UNIQUE INDEX recipe_components_supply_once ON recipe_components(organization_id,recipe_id,supply_id) WHERE supply_id IS NOT NULL;
CREATE UNIQUE INDEX recipe_components_mass_once ON recipe_components(organization_id,recipe_id,mass_recipe_id) WHERE mass_recipe_id IS NOT NULL;
CREATE INDEX recipe_components_supply_ref ON recipe_components(organization_id,supply_id);
CREATE INDEX recipe_components_mass_ref ON recipe_components(organization_id,mass_recipe_id);

CREATE TRIGGER recipe_kind_fixed BEFORE UPDATE OF kind ON recipes WHEN NEW.kind<>OLD.kind
 BEGIN SELECT RAISE(ABORT,'recipe kind is immutable'); END;
CREATE TRIGGER recipe_components_mass_insert BEFORE INSERT ON recipe_components
 WHEN (NEW.mass_recipe_id IS NOT NULL AND (
   (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.recipe_id) <> 'flavor'
   OR (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.mass_recipe_id) <> 'mass'))
 OR (NEW.quantity_basis='unit' AND (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.recipe_id)='mass')
 BEGIN SELECT RAISE(ABORT,'invalid mass recipe component'); END;
CREATE TRIGGER recipe_components_mass_update BEFORE UPDATE ON recipe_components
 WHEN (NEW.mass_recipe_id IS NOT NULL AND (
   (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.recipe_id) <> 'flavor'
   OR (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.mass_recipe_id) <> 'mass'))
 OR (NEW.quantity_basis='unit' AND (SELECT kind FROM recipes WHERE organization_id=NEW.organization_id AND id=NEW.recipe_id)='mass')
 BEGIN SELECT RAISE(ABORT,'invalid mass recipe component'); END;
