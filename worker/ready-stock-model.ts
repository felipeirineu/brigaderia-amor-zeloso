import { defaultIfoodDivisorBps, ifoodPriceCents } from '../shared/ifood-price';
import {
  readyBalance,
  type ReadyBalance,
  type ReadyItem,
  type ReadyReport,
} from '../shared/ready-stock';
import { estimateRecipe } from './recipe-domain';
import { matchingFlavor, readRecipes } from './recipe-model';
import { readCostingSettings, weightCostingReady } from './weight-costing';
import { hash, HttpError } from './security';

export type ReadyChange = Omit<ReadyBalance, 'quantity'> & { delta: number };
export type ReadyPlan = Pick<
  ReadyBalance,
  'item' | 'expires_on' | 'quantity' | 'made_on'
> & { destination?: 'stock' | 'sampling' };

export async function readyStockAvailable(db: D1Database) {
  return Boolean(
    await db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ready_sales'",
      )
      .first(),
  );
}
export async function partialDeliveryReady(db: D1Database) {
  return Boolean(
    await db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='partial_deliveries'",
      )
      .first(),
  );
}

export function stockKey(
  item: ReadyItem,
  expiresOn: string | null,
  madeOn?: string | null,
) {
  return hash(
    JSON.stringify([
      item.kind,
      item.variant_id,
      item.kit_id,
      item.weight_grams,
      item.box_units,
      item.packaging_supply_id,
      item.flavors
        .filter((f) => f.product_id)
        .map((f) => [f.product_id, f.units]),
      expiresOn,
      ...(item.mixed ? [item.flavors.map((f) => [f.variant_id, f.units])] : []),
      ...(madeOn ? [madeOn] : []),
    ]),
  );
}
export async function stockBalances(
  db: D1Database,
  org: string,
  ids?: string[],
  extended?: boolean,
) {
  const made = extended ?? (await partialDeliveryReady(db));
  const rows = (
    await db
      .prepare(
        `SELECT id,item,expires_on,quantity,version,${made ? 'made_on' : 'NULL AS made_on'} FROM ready_stock WHERE organization_id=? ${ids ? 'AND id IN (SELECT value FROM json_each(?))' : 'AND quantity>0 ORDER BY expires_on IS NULL,expires_on,id LIMIT 301'}`,
      )
      .bind(org, ...(ids ? [JSON.stringify(ids)] : []))
      .all<Omit<ReadyBalance, 'item'> & { item: string }>()
  ).results;
  return rows.map((r) => ({ ...r, item: JSON.parse(r.item) as ReadyItem }));
}

export async function stockLegs(
  db: D1Database,
  org: string,
  changes: ReadyChange[],
  extended: boolean,
) {
  const existing = new Map(
    (changes.length
      ? await stockBalances(
          db,
          org,
          changes.map((c) => c.id),
          extended,
        )
      : []
    ).map((b) => [b.id, b]),
  );
  return changes.map((c) => {
    const prev = existing.get(c.id);
    if ((prev?.version ?? 0) !== c.version)
      throw new HttpError(
        409,
        'O saldo mudou. Atualize e confira as quantidades.',
      );
    try {
      return { ...c, next: readyBalance(prev?.quantity ?? 0, c.delta) };
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
  });
}
export function writeStockLegs(
  db: D1Database,
  org: string,
  nonce: string,
  serialized: string,
  extended: boolean,
  guard: string,
  args: string[],
) {
  return db
    .prepare(
      `INSERT INTO ready_stock(organization_id,id,item,expires_on,quantity,mutation_id${extended ? ',made_on' : ''})
    SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.item'),json_extract(value,'$.expires_on'),json_extract(value,'$.next'),?${extended ? ",json_extract(value,'$.made_on')" : ''}
    FROM json_each(?) WHERE ${guard}
    ON CONFLICT(organization_id,id) DO UPDATE SET item=excluded.item,quantity=excluded.quantity,version=ready_stock.version+1,mutation_id=excluded.mutation_id`,
    )
    .bind(org, nonce, serialized, ...args);
}
export const stockVersionsMatch = (json: string, organization: string) =>
  `NOT EXISTS(SELECT 1 FROM json_each(${json}) j LEFT JOIN ready_stock b ON b.organization_id=${organization} AND b.id=json_extract(j.value,'$.id') WHERE COALESCE(b.version,0)<>json_extract(j.value,'$.version'))`;

export function activeEvent(alias: 'e' | 'p' | 'f') {
  return `NOT EXISTS(SELECT 1 FROM ready_events r WHERE r.organization_id=${alias}.organization_id AND r.reversal_of=${alias}.id)`;
}
export const pendingPlan = `p.kind='schedule' AND ${activeEvent('p')} AND NOT EXISTS(SELECT 1 FROM ready_events f WHERE f.organization_id=p.organization_id AND f.fulfills=p.id AND ${activeEvent('f')})`;
export async function scheduledStock(
  db: D1Database,
  org: string,
  from?: string,
  until?: string,
  id?: string,
) {
  const rows = (
    await db
      .prepare(
        `SELECT p.id,p.due_on,p.plan FROM ready_events p WHERE p.organization_id=? AND ${pendingPlan}${id ? ' AND p.id=?' : from ? ' AND p.due_on>=? AND p.due_on<?' : ''} ORDER BY p.due_on,p.id LIMIT 201`,
      )
      .bind(org, ...(id ? [id] : from ? [from, until!] : []))
      .all<{ id: string; due_on: string; plan: string }>()
  ).results;
  return rows.map(({ plan, ...r }) => ({
    ...r,
    ...(JSON.parse(plan) as ReadyPlan),
  }));
}

export async function stockEstimates(
  db: D1Database,
  org: string,
  items: ReadyItem[],
) {
  const divisor = (await weightCostingReady(db))
    ? (await readCostingSettings(db, org)).data.ifood_divisor_bps
    : defaultIfoodDivisorBps;
  const lines = items.flatMap((i) =>
    i.flavors.map((f) => ({
      variant_id: f.variant_id ?? i.variant_id ?? f.product_id!,
      kit_id: i.kit_id,
      product_id: f.product_id,
      weight_grams: i.weight_grams,
    })),
  );
  const rows = await readRecipes(db, org, { lines });
  const boxes = [
    ...new Set(
      items.flatMap((i) =>
        i.packaging_supply_id ? [i.packaging_supply_id] : [],
      ),
    ),
  ];
  const packs = boxes.length
    ? (
        await db
          .prepare(
            "SELECT id,pack_quantity_milli,pack_cost_cents FROM supplies WHERE organization_id=? AND active=1 AND unit='unit' AND id IN(SELECT value FROM json_each(?))",
          )
          .bind(org, JSON.stringify(boxes))
          .all<{
            id: string;
            pack_quantity_milli: number;
            pack_cost_cents: number | null;
          }>()
      ).results
    : [];
  const byPack = new Map(packs.map((p) => [p.id, p]));
  const estimates = items.map((i) => {
    try {
      if (i.kind !== 'kit' && !i.mixed) {
        const r = matchingFlavor(rows, {
          variant_id: i.variant_id!,
          product_id: null,
          weight_grams: i.weight_grams,
          kit: false,
        });
        if (!r) return { cost_cents: null, suggested_cents: null };
        const quote = estimateRecipe(
          { ...r, units_per_box: i.box_units },
          r.components,
        );
        const base =
          i.kind === 'box'
            ? quote.suggested_price_cents
            : quote.suggested_unit_cents;
        const cost =
          i.kind === 'box'
            ? quote.box_cost_cents
            : estimateRecipe({ ...r, packaging_cents: 0 }, r.components)
                .unit_cost_cents;
        return {
          cost_cents: cost,
          suggested_cents:
            base === null ? null : ifoodPriceCents(base, divisor),
        };
      }
      const costs = i.flavors.map((f) => {
        const r = matchingFlavor(rows, {
          variant_id: f.variant_id ?? f.product_id!,
          product_id: f.product_id,
          weight_grams: i.weight_grams,
          kit: !!i.kit_id,
        });
        const cost = r
          ? estimateRecipe({ ...r, packaging_cents: 0 }, r.components)
              .unit_cost_cents
          : null;
        return cost === null ? null : cost * f.units;
      });
      const pack = byPack.get(i.packaging_supply_id ?? '');
      const cost = i.mixed
        ? costs.some((v) => v === null)
          ? null
          : costs.reduce<number>((n, v) => n + (v ?? 0), 0)
        : !pack ||
            pack.pack_cost_cents === null ||
            costs.some((v) => v === null)
          ? null
          : Math.ceil(
              (1000 * pack.pack_cost_cents) / pack.pack_quantity_milli,
            ) + costs.reduce<number>((n, v) => n + (v ?? 0), 0);
      return {
        cost_cents: cost,
        suggested_cents: ifoodPriceCents(i.list_price_cents, divisor),
      };
    } catch {
      return { cost_cents: null, suggested_cents: null };
    }
  });
  return { divisor, estimates };
}

export async function readyStockReport(
  db: D1Database,
  org: string,
  from: string,
  to: string,
): Promise<ReadyReport | null> {
  if (!(await readyStockAvailable(db))) return null;
  return await db
    .prepare(
      `SELECT COUNT(s.id) orders,
    COALESCE(SUM(CASE WHEN s.id IS NOT NULL THEN e.physical_units END),0) units,
    COALESCE(SUM(s.gross_cents),0) gross_cents,COALESCE(SUM(s.commission_cents),0) commission_cents,
    CASE WHEN COUNT(s.id)=COUNT(s.cost_cents) THEN COALESCE(SUM(s.gross_cents-s.commission_cents-s.cost_cents),0) END profit_cents,
    COALESCE(SUM(CASE WHEN e.kind='loss' THEN e.physical_units END),0) loss_units
    FROM ready_events e LEFT JOIN ready_sales s ON s.organization_id=e.organization_id AND s.id=e.id
    WHERE e.organization_id=? AND e.kind IN('sale','loss') AND e.created_at>=? AND e.created_at<? AND ${activeEvent('e')}`,
    )
    .bind(org, from, to)
    .first<ReadyReport>();
}
