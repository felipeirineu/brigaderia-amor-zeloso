import type { PreparationGroup } from '../shared/production-groups';
import {
  recipeBatchQuantity,
  recipeIngredientCost,
  type RecipeQuantityBasis,
} from '../shared/recipe-quantity';
import { defaultIfoodDivisorBps } from '../shared/ifood-price';
import {
  readCostingSettings,
  weightCostingReady,
  weightSupplyInUse,
} from './weight-costing';
import { readKitItems } from './kit-order-items';
import { flavorLines, type FlavorLine } from './flavor-lines';
import { z } from 'zod';
import { recipeUnmeasuredReady } from './recipe-percent';
import { HttpError, json, type Actor } from './security';
import { ownerOnly, p1Mutation, requestRange } from './p1-common';
import { addDays, utcStart } from './operations-domain';
import {
  ceilDivide,
  estimateRecipe,
  recipeSchema,
  safeQuantity,
  supplySchema,
  type CostComponent,
} from './recipe-domain';
type Ingredient = CostComponent & { unit: string };
interface Recipe {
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
async function recipeQuantityBasisReady(db: D1Database) {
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

function massBatchCost(ingredients: Ingredient[]) {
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

interface RecipeDemand {
  variant_id: string;
  product_id: string | null;
  weight_grams: number;
  kit: boolean;
}

function matchingFlavor(rows: Recipe[], d: RecipeDemand) {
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
    return new Map<
      number,
      import('../shared/weight-costing').WeightMassPart[]
    >();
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

export async function productionPreparation(
  db: D1Database,
  org: string,
  demand: (RecipeDemand & { day: string; name: string; units: number })[],
) {
  const rows = await readRecipes(db, org, {
    masses: true,
    lines: demand.map((d) => ({ ...d, kit_id: d.kit ? d.variant_id : null })),
  });
  const groups = new Map<
    string,
    {
      day: string;
      weight: number;
      lines: Map<string, PreparationGroup['lines'][number]>;
      missing: Set<string>;
    }
  >();
  for (const d of demand) {
    const key = `${d.day}|${d.weight_grams}`;
    const g = groups.get(key) ?? {
      day: d.day,
      weight: d.weight_grams,
      lines: new Map(),
      missing: new Set<string>(),
    };
    groups.set(key, g);
    const recipe = matchingFlavor(rows, d);
    if (!recipe) {
      g.missing.add('Sem ficha: ' + d.name);
      continue;
    }
    for (const c of recipe.components) {
      if (!c.supply_active)
        g.missing.add(
          `${c.mass_recipe_id ? 'Massa' : 'Insumo'} inativo: ${c.name}`,
        );
      const id = c.mass_recipe_id
        ? 'mass:' + c.mass_recipe_id
        : 'supply:' + c.supply_id;
      const line = g.lines.get(id) ?? {
        id,
        name: c.name,
        unit: c.unit,
        quantity_milli: 0,
        yield_grams_milli: c.mass_recipe_id ? c.pack_quantity_milli : null,
      };
      const batch = recipeBatchQuantity(
        c.quantity_milli,
        c.quantity_basis ?? 'batch',
        recipe.yield_units,
      );
      line.quantity_milli = safeQuantity(
        BigInt(line.quantity_milli) +
          ceilDivide(
            BigInt(batch) * BigInt(d.units),
            BigInt(recipe.yield_units),
          ),
      );
      g.lines.set(id, line);
    }
  }
  return [...groups.values()].map((g) => ({
    day: g.day,
    weight_grams: g.weight,
    lines: [...g.lines.values()].sort(
      (a, b) =>
        Number(b.yield_grams_milli !== null) -
          Number(a.yield_grams_milli !== null) ||
        a.name.localeCompare(b.name, 'pt-BR'),
    ),
    missing: [...g.missing],
  }));
}

export async function recipes(
  req: Request,
  db: D1Database,
  a: Actor,
  resource: string,
  id?: string,
) {
  const org = a.organization_id;
  if (id && !z.uuid().safeParse(id).success)
    throw new HttpError(404, 'Não encontrado.');
  if (req.method === 'GET') {
    if (resource === 'supplies') {
      const rows = (
        await db
          .prepare(
            'SELECT id,name,unit,pack_quantity_milli,pack_cost_cents,active,version FROM supplies WHERE organization_id=? ORDER BY active DESC,name LIMIT 501',
          )
          .bind(org)
          .all()
      ).results;
      if (rows.length > 500)
        throw new HttpError(409, 'Mais de 500 insumos; implemente paginação.');
      return json({ role: a.role, items: rows });
    }
    const [ready, basis, masses] = await Promise.all([
      recipeUnmeasuredReady(db),
      recipeQuantityBasisReady(db),
      massRecipesReady(db),
    ]);
    const rows = await readRecipes(db, org, {
      unmeasured: ready,
      basis,
      masses,
    });
    if (resource === 'recipes') {
      const settings = (await weightCostingReady(db))
        ? await readCostingSettings(db, org)
        : null;
      return json({
        role: a.role,
        unmeasured_supported: ready,
        quantity_basis_supported: basis,
        mass_recipes_supported: masses,
        ifood_divisor_bps:
          settings?.data.ifood_divisor_bps ?? defaultIfoodDivisorBps,
        items: rows.map((r) => ({
          ...r,
          components: r.components.map((c) => ({
            ...c,
            ingredients: undefined,
          })),
          ...(r.kind === 'mass'
            ? { mass_cost_cents: massBatchCost(r.components) }
            : { estimate: estimateRecipe(r, r.components) }),
        })),
      });
    }
    const { from, to } = requestRange(req, 30);
    const orders = (
      await db
        .prepare(
          "SELECT id FROM orders WHERE organization_id=? AND active=1 AND status IN('confirmed','in_production') AND due_at>=? AND due_at<? LIMIT 1001",
        )
        .bind(org, utcStart(from), utcStart(addDays(to, 1)))
        .all<{ id: string }>()
    ).results;
    if (orders.length > 1000)
      throw new HttpError(
        409,
        'Compras excedem 1000 pedidos; reduza o período.',
      );
    const lines = await flavorLines(
      db,
      org,
      orders.map((o) => o.id),
    );
    const byVariant = new Map<
      string,
      {
        variant_id: string;
        product_id: string | null;
        weight_grams: number;
        kit: boolean;
        name: string;
        units: number;
        orders: Set<string>;
      }
    >();
    for (const line of lines) {
      const key = JSON.stringify([
        line.variant_id,
        line.weight_grams,
        !!line.kit_id,
      ]);
      const d = byVariant.get(key) ?? {
        product_id: line.product_id,
        weight_grams: line.weight_grams,
        kit: !!line.kit_id,
        variant_id: line.variant_id,
        name: line.display_name,
        units: 0,
        orders: new Set<string>(),
      };
      d.units = safeQuantity(BigInt(d.units) + BigInt(line.units));
      d.orders.add(line.order_id);
      byVariant.set(key, d);
    }
    const demand = [...byVariant.values()];
    const missing: string[] = [],
      batches: {
        recipe_id: string;
        name: string;
        needed_units: number;
        batches: number;
        produced_units: number;
      }[] = [],
      totals = new Map<
        string,
        {
          supply_id: string;
          name: string;
          unit: string;
          required_milli: number;
          pack_quantity_milli: number;
          pack_cost_cents: number | null;
          active: number;
        }
      >();
    const addSupply = (c: Ingredient, quantity: bigint) => {
      if (!c.supply_id) return;
      if (!c.supply_active) missing.push('Insumo inativo: ' + c.name);
      const previous = totals.get(c.supply_id) ?? {
        supply_id: c.supply_id,
        name: c.name,
        unit: c.unit,
        required_milli: 0,
        pack_quantity_milli: c.pack_quantity_milli,
        pack_cost_cents: c.pack_cost_cents,
        active: c.supply_active,
      };
      previous.required_milli = safeQuantity(
        BigInt(previous.required_milli) + quantity,
      );
      totals.set(c.supply_id, previous);
    };
    const massDemand = new Map<
      string,
      { component: Recipe['components'][number]; quantity: bigint }
    >();
    for (const d of demand) {
      const recipe = matchingFlavor(rows, d);
      if (!recipe) {
        missing.push('Sem ficha: ' + d.name);
        continue;
      }
      const count = safeQuantity(
        ceilDivide(BigInt(d.units), BigInt(recipe.yield_units)),
      );
      batches.push({
        recipe_id: recipe.id,
        name: recipe.name,
        needed_units: d.units,
        batches: count,
        produced_units: safeQuantity(
          BigInt(count) * BigInt(recipe.yield_units),
        ),
      });
      for (const c of recipe.components) {
        const quantity =
          BigInt(count) *
          BigInt(
            recipeBatchQuantity(
              c.quantity_milli,
              c.quantity_basis ?? 'batch',
              recipe.yield_units,
            ),
          );
        if (c.mass_recipe_id) {
          const total = massDemand.get(c.mass_recipe_id) ?? {
            component: c,
            quantity: 0n,
          };
          total.quantity += quantity;
          massDemand.set(c.mass_recipe_id, total);
        } else addSupply(c, quantity);
      }
    }
    for (const { component, quantity } of massDemand.values()) {
      if (!component.supply_active)
        missing.push('Massa inativa: ' + component.name);
      for (const supply of component.ingredients ?? [])
        addSupply(
          supply,
          ceilDivide(
            BigInt(supply.quantity_milli) * quantity,
            BigInt(component.pack_quantity_milli),
          ),
        );
    }
    const kitItems = await readKitItems(
      db,
      org,
      orders.map((o) => o.id),
    );
    const packaging = kitItems.length
      ? (
          await db
            .prepare(
              'SELECT id,name,unit,pack_quantity_milli,pack_cost_cents,active FROM supplies WHERE organization_id=? AND id IN(SELECT value FROM json_each(?))',
            )
            .bind(
              org,
              JSON.stringify(kitItems.map((i) => i.packaging_supply_id)),
            )
            .all<{
              id: string;
              name: string;
              unit: string;
              pack_quantity_milli: number;
              pack_cost_cents: number | null;
              active: number;
            }>()
        ).results
      : [];
    for (const kit of kitItems) {
      const supply = packaging.find((s) => s.id === kit.packaging_supply_id);
      if (!supply || supply.unit !== 'unit') {
        missing.push(
          'Embalagem não informada: kit ' +
            kit.units_per_kit +
            ' · ' +
            kit.weight_grams +
            ' g',
        );
        continue;
      }
      if (!supply.active) missing.push('Insumo inativo: ' + supply.name);
      const previous = totals.get(supply.id);
      totals.set(supply.id, {
        supply_id: supply.id,
        name: supply.name,
        unit: supply.unit,
        pack_quantity_milli: supply.pack_quantity_milli,
        pack_cost_cents: supply.pack_cost_cents,
        active: supply.active,
        required_milli: safeQuantity(
          BigInt(previous?.required_milli ?? 0) + BigInt(kit.quantity) * 1000n,
        ),
      });
    }
    const items = [...totals.values()].map((s) => {
      const packs = safeQuantity(
        ceilDivide(BigInt(s.required_milli), BigInt(s.pack_quantity_milli)),
      );
      return {
        ...s,
        packs,
        estimated_purchase_cents:
          s.pack_cost_cents === null || !s.active
            ? null
            : safeQuantity(BigInt(packs) * BigInt(s.pack_cost_cents)),
      };
    });
    return json({
      from,
      to,
      missing: [...new Set(missing)],
      batches,
      items,
      estimated_purchase_cents:
        missing.length || items.some((s) => s.estimated_purchase_cents === null)
          ? null
          : items.reduce((n, s) => n + s.estimated_purchase_cents!, 0),
    });
  }
  ownerOnly(a);
  if (
    !['POST', 'PUT'].includes(req.method) ||
    (req.method === 'PUT') !== !!id ||
    !['supplies', 'recipes'].includes(resource)
  )
    throw new HttpError(405, 'Método não permitido.');
  return p1Mutation(req, db, a, async (raw, nonce) => {
    const entity = id || crypto.randomUUID();
    if (resource === 'supplies') {
      const d = supplySchema.parse(raw);
      if (id && !d.version) throw new HttpError(400, 'Informe versão.');
      const weightSchema = !!id && (await weightCostingReady(db));
      const stockSchema =
        id &&
        (await db
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE name='inventory_balances'",
          )
          .first());
      if (id && stockSchema) {
        const old = await db
          .prepare('SELECT unit FROM supplies WHERE organization_id=? AND id=?')
          .bind(org, id)
          .first<{ unit: string }>();
        if (
          old?.unit !== d.unit &&
          (await db
            .prepare(
              'SELECT 1 FROM inventory_balances WHERE organization_id=? AND id=?',
            )
            .bind(org, id)
            .first())
        )
          throw new HttpError(
            409,
            'Unidade em uso por estoque: crie outro insumo.',
          );
      }
      if (id) {
        const old = await db
          .prepare('SELECT unit FROM supplies WHERE organization_id=? AND id=?')
          .bind(org, id)
          .first<{ unit: string }>();
        if (!old) throw new HttpError(404, 'Insumo não encontrado.');
        if (old.unit !== d.unit && (await weightSupplyInUse(db, org, id!)))
          throw new HttpError(
            409,
            'Unidade em uso na calculadora por peso: crie outro insumo.',
          );
        if (
          old.unit !== d.unit &&
          (await db
            .prepare(
              'SELECT 1 FROM recipe_components WHERE organization_id=? AND supply_id=? LIMIT 1',
            )
            .bind(org, id)
            .first())
        )
          throw new HttpError(
            409,
            'Unidade em uso por ficha: crie outro insumo para trocar unidade.',
          );
      }
      return {
        table: 'supplies',
        id: entity,
        response: { id: entity },
        action: 'supply.saved',
        first: id
          ? db
              .prepare(
                'UPDATE supplies SET name=?,unit=?,pack_quantity_milli=?,pack_cost_cents=?,active=?,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?' +
                  (stockSchema
                    ? ' AND (unit=? OR NOT EXISTS(SELECT 1 FROM inventory_balances WHERE organization_id=? AND id=?))'
                    : '') +
                  (weightSchema
                    ? ' AND (unit=? OR (NOT EXISTS(SELECT 1 FROM weight_recipe_supplies WHERE organization_id=? AND supply_id=?) AND NOT EXISTS(SELECT 1 FROM costing_setting_supplies WHERE organization_id=? AND supply_id=?)))'
                    : ''),
              )
              .bind(
                d.name,
                d.unit,
                d.pack_quantity_milli,
                d.pack_cost_cents,
                +d.active,
                nonce,
                org,
                entity,
                d.version,
                ...(stockSchema ? [d.unit, org, id] : []),
                ...(weightSchema ? [d.unit, org, id, org, id] : []),
              )
          : db
              .prepare(
                'INSERT INTO supplies(id,organization_id,name,unit,pack_quantity_milli,pack_cost_cents,active,mutation_id) VALUES(?,?,?,?,?,?,?,?)',
              )
              .bind(
                entity,
                org,
                d.name,
                d.unit,
                d.pack_quantity_milli,
                d.pack_cost_cents,
                +d.active,
                nonce,
              ),
        rest: () => [],
      };
    }
    const d = recipeSchema.parse(raw);
    const [ready, basis, masses] = await Promise.all([
      recipeUnmeasuredReady(db),
      recipeQuantityBasisReady(db),
      massRecipesReady(db),
    ]);
    const massIds = d.components.flatMap((c) =>
      c.mass_recipe_id ? [c.mass_recipe_id] : [],
    );
    if (!masses && (d.kind === 'mass' || massIds.length))
      throw new HttpError(409, 'Fichas de massa aguardam a migração 0033.');
    if (!ready && d.unmeasured_bps !== undefined)
      throw new HttpError(
        409,
        'Custos não calculados aguardam a migração 0030.',
      );
    if (id) {
      if (!d.version) throw new HttpError(400, 'Informe versão.');
      const current = await db
        .prepare(
          `SELECT ${masses ? 'kind' : "'flavor' AS kind"} FROM recipes WHERE organization_id=? AND id=?`,
        )
        .bind(org, id)
        .first<{ kind: Recipe['kind'] }>();
      if (!current) throw new HttpError(404, 'Ficha não encontrada.');
      if (current.kind !== d.kind)
        throw new HttpError(409, 'O tipo é definido ao criar a ficha.');
    }
    if (
      d.variant_id &&
      !(await db
        .prepare(
          'SELECT 1 FROM product_variants WHERE organization_id=? AND id=?',
        )
        .bind(org, d.variant_id)
        .first())
    )
      throw new HttpError(400, 'Variante não pertence à organização.');
    if (!basis && d.components.some((c) => c.quantity_basis === 'unit'))
      throw new HttpError(409, 'Quantidade por doce aguarda a migração 0031.');
    const previous =
      basis && id && d.components.some((c) => c.quantity_basis === undefined)
        ? (
            await db
              .prepare(
                `SELECT supply_id,${masses ? 'mass_recipe_id' : 'NULL AS mass_recipe_id'},quantity_basis FROM recipe_components WHERE organization_id=? AND recipe_id=?`,
              )
              .bind(org, id)
              .all<{
                supply_id: string | null;
                mass_recipe_id: string | null;
                quantity_basis: RecipeQuantityBasis;
              }>()
          ).results
        : [];
    const key = (c: {
      supply_id?: string | null;
      mass_recipe_id?: string | null;
    }) => (c.supply_id ? 's:' + c.supply_id : 'm:' + c.mass_recipe_id);
    const previousBasis = new Map(
      previous.map((c) => [key(c), c.quantity_basis]),
    );
    const components = d.components.map((c) => ({
      ...c,
      quantity_basis: c.quantity_basis ?? previousBasis.get(key(c)) ?? 'batch',
    }));
    const yieldUnits = d.kind === 'mass' ? 1 : d.yield_units;
    try {
      for (const c of components)
        recipeBatchQuantity(c.quantity_milli, c.quantity_basis, yieldUnits);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const supplyIds = components.flatMap((c) =>
      c.supply_id ? [c.supply_id] : [],
    );
    const found = supplyIds.length
      ? (
          await db
            .prepare(
              `SELECT id FROM supplies WHERE organization_id=? AND id IN(SELECT value FROM json_each(?))${d.active ? ' AND active=1' : ''}`,
            )
            .bind(org, JSON.stringify(supplyIds))
            .all()
        ).results
      : [];
    if (found.length !== supplyIds.length)
      throw new HttpError(400, 'Insumos ativos da organização obrigatórios.');
    if (massIds.length) {
      const massRows = (
        await db
          .prepare(
            'SELECT id,kind,active FROM recipes WHERE organization_id=? AND id IN(SELECT value FROM json_each(?))',
          )
          .bind(org, JSON.stringify(massIds))
          .all<{ id: string; kind: string; active: number }>()
      ).results;
      if (massRows.length !== massIds.length)
        throw new HttpError(404, 'Massa não encontrada.');
      if (massRows.some((r) => r.kind !== 'mass' || (d.active && !r.active)))
        throw new HttpError(409, 'A ficha exige massas ativas.');
    }
    const guard =
      massIds.length && d.active
        ? ' AND NOT EXISTS(SELECT 1 FROM recipes WHERE organization_id=? AND active=0 AND id IN(SELECT value FROM json_each(?)))'
        : '';
    const guardArgs = guard ? [org, JSON.stringify(massIds)] : [];
    const unmeasured = ready
      ? [d.kind === 'mass' ? 0 : (d.unmeasured_bps ?? null)]
      : [];
    const columns = [
      d.name,
      d.variant_id,
      yieldUnits,
      d.packaging_cents,
      d.labor_cents,
      d.overhead_cents,
      d.margin_bps,
      +d.active,
    ];
    return {
      table: 'recipes',
      id: entity,
      response: { id: entity },
      action: 'recipe.saved',
      first: id
        ? db
            .prepare(
              `UPDATE recipes SET name=?,variant_id=?,yield_units=?,packaging_cents=?,labor_cents=?,overhead_cents=?,margin_bps=?,active=?${ready ? ',unmeasured_bps=COALESCE(?,unmeasured_bps)' : ''}${masses ? ',yield_grams_milli=?' : ''},version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?${guard}`,
            )
            .bind(
              ...columns,
              ...unmeasured,
              ...(masses ? [d.yield_grams_milli ?? null] : []),
              nonce,
              org,
              entity,
              d.version,
              ...guardArgs,
            )
        : db
            .prepare(
              `INSERT INTO recipes(id,organization_id,name,variant_id,yield_units,packaging_cents,labor_cents,overhead_cents,margin_bps,active,mutation_id${ready ? ',unmeasured_bps' : ''}${masses ? ',kind,yield_grams_milli' : ''}) SELECT ?,?,?,?,?,?,?,?,?,?,?${ready ? ',COALESCE(?,2000)' : ''}${masses ? ',?,?' : ''} WHERE 1=1${guard}`,
            )
            .bind(
              entity,
              org,
              ...columns,
              nonce,
              ...unmeasured,
              ...(masses ? [d.kind, d.yield_grams_milli ?? null] : []),
              ...guardArgs,
            ),
      rest: (g, args) => [
        db
          .prepare(
            `DELETE FROM recipe_components WHERE organization_id=? AND recipe_id=? AND ${g}`,
          )
          .bind(org, entity, ...args),
        db
          .prepare(
            `INSERT INTO recipe_components(organization_id,recipe_id,supply_id,quantity_milli${basis ? ',quantity_basis' : ''}${masses ? ',mass_recipe_id' : ''}) SELECT ?,?,json_extract(value,'$.supply_id'),json_extract(value,'$.quantity_milli')${basis ? ",json_extract(value,'$.quantity_basis')" : ''}${masses ? ",json_extract(value,'$.mass_recipe_id')" : ''} FROM json_each(?) WHERE ${g}`,
          )
          .bind(org, entity, JSON.stringify(components), ...args),
      ],
    };
  });
}
