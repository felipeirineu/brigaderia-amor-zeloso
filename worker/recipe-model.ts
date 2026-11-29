import {
  recipeBatchQuantity,
  recipeIngredientCost,
} from '../shared/recipe-quantity';
import type { WeightMassPart } from '../shared/weight-costing';
import type { FlavorLine } from './flavor-lines';
import { safeQuantity, type CostComponent } from './recipe-domain';
import { recipeUnmeasuredReady } from './recipe-percent';
import { HttpError } from './security';

export type Ingredient = CostComponent & { unit: string };
export interface Recipe {
  id: string;
  name: string;
  variant_id: string | null;
  variant_label: string | null;
  product_id: string | null;
  weight_grams: number | null;
  yield_units: number;
  packaging_cents: number;
  labor_cents: number;
  overhead_cents: number;
  margin_bps: number;
  active: number;
  version: number;
  units_per_box: number | null;
  unmeasured_bps: number | null;
  kind: 'flavor' | 'mass';
  yield_grams_milli: number | null;
  components: (Ingredient & { ingredients?: Ingredient[] })[];
}
export async function recipeQuantityBasisReady(db: D1Database) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM pragma_table_info('recipe_components') WHERE name='quantity_basis'",
    )
    .first());
}
export async function massRecipesReady(db: D1Database) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM pragma_table_info('recipe_components') WHERE name='mass_recipe_id'",
    )
    .first());
}

export function massBatchCost(ingredients: Ingredient[]) {
  return !ingredients.length ||
    ingredients.some((c) => !c.supply_active || c.pack_cost_cents === null)
    ? null
    : safeQuantity(
        ingredients.reduce(
          (total, c) =>
            total +
            recipeIngredientCost(
              c.quantity_milli,
              c.pack_quantity_milli,
              c.pack_cost_cents!,
            ),
          0n,
        ),
      );
}

export async function readRecipes(
  db: D1Database,
  org: string,
  options: {
    unmeasured?: boolean;
    basis?: boolean;
    masses?: boolean;
    lines?: Pick<
      FlavorLine,
      'variant_id' | 'kit_id' | 'product_id' | 'weight_grams'
    >[];
  } = {},
) {
  const { lines } = options;
  if (lines?.length === 0) return [];
  const [ready, masses] = await Promise.all([
    options.unmeasured ?? recipeUnmeasuredReady(db),
    options.masses ?? massRecipesReady(db),
  ]);
  const variantIds = lines
    ? [
        ...new Set(
          lines.filter((line) => !line.kit_id).map((line) => line.variant_id),
        ),
      ]
    : [];
  const kitWeights = lines
    ? [
        ...new Set(
          lines.flatMap((line) =>
            line.kit_id && line.product_id
              ? [JSON.stringify([line.product_id, line.weight_grams])]
              : [],
          ),
        ),
      ].map((pair) => JSON.parse(pair))
    : [];
  const scope = lines
    ? `AND r.active=1 AND (r.variant_id IN (SELECT value FROM json_each(?))
      OR r.variant_id IN (
        SELECT pv.id FROM json_each(?) k
        JOIN product_variants pv ON pv.organization_id=?
          AND pv.product_id=json_extract(k.value,'$[0]')
          AND pv.weight_grams=json_extract(k.value,'$[1]')
      ))`
    : '';
  const limit = lines ? 1000 : 200;
  const rows = (
    await db
      .prepare(
        `SELECT r.id,r.name,r.variant_id,r.yield_units,r.packaging_cents,r.labor_cents,r.overhead_cents,r.margin_bps,r.active,r.version,v.units_per_box,v.label AS variant_label,v.product_id,v.weight_grams,${ready ? 'r.unmeasured_bps' : 'NULL'} AS unmeasured_bps,${masses ? 'r.kind,r.yield_grams_milli' : "'flavor' AS kind,NULL AS yield_grams_milli"} FROM recipes r LEFT JOIN product_variants v ON v.organization_id=r.organization_id AND v.id=r.variant_id WHERE r.organization_id=? ${scope} ORDER BY r.active DESC,r.name LIMIT ${limit + 1}`,
      )
      .bind(
        org,
        ...(lines
          ? [JSON.stringify(variantIds), JSON.stringify(kitWeights), org]
          : []),
      )
      .all<Omit<Recipe, 'components'>>()
  ).results;
  if (rows.length > limit)
    throw new HttpError(
      409,
      lines
        ? 'Mais de 1000 fichas no cálculo; reduza o período.'
        : 'Mais de 200 fichas; implemente paginação.',
    );
  if (!rows.length) return [];
  const basis = options.basis ?? (await recipeQuantityBasisReady(db));
  const ids = JSON.stringify(rows.map((r) => r.id));
  const components = (
    await db
      .prepare(
        `SELECT c.recipe_id,c.supply_id,c.quantity_milli,${basis ? 'c.quantity_basis' : "'batch'"} AS quantity_basis,
        ${masses ? "c.mass_recipe_id,COALESCE(m.name,s.name) name,COALESCE(s.unit,'g') unit,COALESCE(m.yield_grams_milli,s.pack_quantity_milli) pack_quantity_milli,COALESCE(m.active,s.active) AS supply_active" : 's.name,s.unit,s.pack_quantity_milli,s.active AS supply_active'},s.pack_cost_cents
      FROM recipe_components c LEFT JOIN supplies s ON s.organization_id=c.organization_id AND s.id=c.supply_id
      ${masses ? 'LEFT JOIN recipes m ON m.organization_id=c.organization_id AND m.id=c.mass_recipe_id' : ''}
      WHERE c.organization_id=?1 AND (c.recipe_id IN(SELECT value FROM json_each(?2))
        ${masses ? 'OR c.recipe_id IN(SELECT mass_recipe_id FROM recipe_components WHERE organization_id=?1 AND recipe_id IN(SELECT value FROM json_each(?2)) AND mass_recipe_id IS NOT NULL)' : ''})`,
      )
      .bind(org, ids)
      .all<Ingredient & { recipe_id: string }>()
  ).results;
  const byRecipe = new Map<string, Ingredient[]>();
  for (const { recipe_id, ...component } of components) {
    const ingredients = byRecipe.get(recipe_id) ?? [];
    ingredients.push(component);
    byRecipe.set(recipe_id, ingredients);
  }
  const costs = new Map<string, number | null>();
  return rows.map((r) => ({
    ...r,
    components: (byRecipe.get(r.id) ?? []).map((c) => {
      if (!c.mass_recipe_id) return c;
      const ingredients = byRecipe.get(c.mass_recipe_id) ?? [];
      if (!costs.has(c.mass_recipe_id))
        costs.set(c.mass_recipe_id, massBatchCost(ingredients));
      return {
        ...c,
        pack_cost_cents: costs.get(c.mass_recipe_id) ?? null,
        ingredients,
      };
    }),
  }));
}

export interface RecipeDemand {
  variant_id: string;
  product_id: string | null;
  weight_grams: number;
  kit: boolean;
}

export function matchingFlavor(rows: Recipe[], d: RecipeDemand) {
  const candidates = rows.filter(
    (r) =>
      r.active &&
      r.kind === 'flavor' &&
      (d.kit
        ? r.product_id === d.product_id && r.weight_grams === d.weight_grams
        : r.variant_id === d.variant_id),
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

export async function weightMassParts(
  db: D1Database,
  org: string,
  product: string,
  weights: number[],
) {
  if (!weights.length || !(await massRecipesReady(db)))
    return new Map<number, WeightMassPart[]>();
  const rows = await readRecipes(db, org, {
    masses: true,
    lines: weights.map((weight_grams) => ({
      weight_grams,
      kit_id: product,
      variant_id: product,
      product_id: product,
    })),
  });
  return new Map(
    weights.map((weight) => {
      const recipe = matchingFlavor(rows, {
        kit: true,
        variant_id: product,
        product_id: product,
        weight_grams: weight,
      });
      return [
        weight,
        recipe?.components.flatMap((c) =>
          c.mass_recipe_id
            ? [
                {
                  name: c.name,
                  grams_per_batch_milli: recipeBatchQuantity(
                    c.quantity_milli,
                    c.quantity_basis ?? 'batch',
                    recipe.yield_units,
                  ),
                  flavor_yield_units: recipe.yield_units,
                  mass_yield_grams_milli: c.pack_quantity_milli,
                  mass_batch_cents: c.supply_active ? c.pack_cost_cents : null,
                },
              ]
            : [],
        ) ?? [],
      ];
    }),
  );
}
