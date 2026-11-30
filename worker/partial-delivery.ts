import {
  calculatePartial,
  describePartial,
  type PartialDeliverySummary,
  type PartialLine,
  type ShippedLine,
} from '../shared/partial-delivery';
import type { ReadyItem } from '../shared/ready-stock';
import { childrenByParent } from './listing';
import {
  partialDeliveryReady,
  stockBalances,
  stockEstimates,
  stockKey,
  stockLegs,
  stockVersionsMatch,
  writeStockLegs,
  type ReadyChange,
} from './ready-stock-model';
import { HttpError, type Actor } from './security';

type Row = Record<string, string | number | null>;
type Shipped = ShippedLine & {
  product_name: string;
  variant_label: string;
  variant_id: string | null;
  weight_grams: number;
  packaging_supply_id?: string | null;
  components?: {
    variant_id: string | null;
    product_id?: string;
    product_name: string;
    units: number;
  }[];
};
const beforeClosing =
  'NOT EXISTS(SELECT 1 FROM closing_orders c WHERE c.organization_id=orders.organization_id AND c.order_id=orders.id)';
const paidAtMost = `?>=COALESCE((SELECT SUM(CASE WHEN e.kind='reversal' THEN -p.amount_cents ELSE p.amount_cents END)
 FROM payment_allocations p JOIN payment_events e ON e.organization_id=p.organization_id AND e.id=p.event_id
 WHERE p.organization_id=orders.organization_id AND p.order_id=orders.id),0)`;
const changed =
  'EXISTS(SELECT 1 FROM orders WHERE organization_id=? AND id=? AND mutation_id=?)';

function returnedItem(line: Shipped): ReadyItem {
  const contents = line.components ?? [];
  const kit = line.kit_id ?? null;
  return {
    kind: kit ? 'kit' : line.units_per_box > 1 ? 'box' : 'unit',
    name:
      !kit && contents.length
        ? `Caixa mista · ${contents.map((c) => c.product_name).join(' + ')}`
        : line.product_name,
    label: line.variant_label,
    variant_id: line.variant_id,
    kit_id: kit,
    weight_grams: line.weight_grams,
    units_per_item: line.units_per_box,
    box_units: line.units_per_box,
    list_price_cents: line.unit_price_cents,
    packaging_supply_id: line.packaging_supply_id ?? null,
    ...(kit ? {} : contents.length ? { mixed: true } : {}),
    flavors: contents.length
      ? contents
          .map((c) => ({
            product_id: kit ? (c.product_id ?? null) : null,
            ...(c.variant_id ? { variant_id: c.variant_id } : {}),
            name: c.product_name,
            units: c.units,
          }))
          .sort((a, b) =>
            String(a.product_id ?? a.variant_id).localeCompare(
              String(b.product_id ?? b.variant_id),
            ),
          )
      : [
          {
            product_id: null,
            name: line.product_name,
            units: line.units_per_box,
          },
        ],
  };
}

export async function partialChange(
  db: D1Database,
  a: Actor,
  order: Row,
  event: string,
  input: PartialLine[] | undefined,
  undoOf: string | null,
) {
  const org = a.organization_id,
    id = String(order.id);
  const current = describePartial(
    order.partial_delivery as string | null | undefined,
  );
  const isUndo = !input && current && current.id === undoOf;
  if (!input && !isUndo) return null;
  if (!(await partialDeliveryReady(db)))
    throw new HttpError(409, 'Entrega parcial aguarda a migração 0035.');
  let snapshot: PartialDeliverySummary | null = null;
  let totals: PartialDeliverySummary['prior'];
  let stockChanges: ReadyChange[] = [];
  let oldStock: string | null = null;
  let loss = 0,
    samples = 0,
    sampleCost: number | null = 0;
  if (input) {
    const items = ((await childrenByParent(db, org, 'orders', [id])).get(id) ??
      []) as unknown as Shipped[];
    let amount: ReturnType<typeof calculatePartial>;
    try {
      amount = calculatePartial(
        items,
        input,
        Number(order.exchange_units ?? 0),
      );
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (!amount.delivered)
      throw new HttpError(
        400,
        'Se o cliente não ficou com nada, cancele o pedido.',
      );
    if (amount.delivered === amount.ordered)
      throw new HttpError(
        400,
        'Use Entrega completa para concluir sem sobras.',
      );
    const byId = new Map(items.map((r) => [r.id, r]));
    const returns = new Map<string, Omit<ReadyChange, 'version'>>();
    const tasting: { item: ReadyItem; quantity: number }[] = [];
    const expires =
      typeof order.expires_on === 'string' ? order.expires_on : null;
    for (const line of input) {
      const item = returnedItem(byId.get(line.id)!);
      loss += item.units_per_item * line.loss;
      samples += item.units_per_item * line.sampling;
      if (line.sampling) tasting.push({ item, quantity: line.sampling });
      if (line.stock) {
        // Pedidos atuais não têm validade nem fabricação. Preservar a ausência.
        const key = await stockKey(item, expires);
        returns.set(key, {
          id: key,
          item,
          expires_on: expires,
          made_on: null,
          delta: (returns.get(key)?.delta ?? 0) + line.stock,
        });
      }
    }
    if (returns.size) {
      const balances = new Map(
        (await stockBalances(db, org, [...returns.keys()], true)).map((r) => [
          r.id,
          r.version,
        ]),
      );
      stockChanges = [...returns.values()].map((c) => ({
        ...c,
        version: balances.get(c.id) ?? 0,
      }));
    }
    if (tasting.length) {
      const { estimates } = await stockEstimates(
        db,
        org,
        tasting.map((t) => t.item),
      );
      sampleCost = estimates.some((e) => e.cost_cents === null)
        ? null
        : estimates.reduce(
            (n, e, i) => n + e.cost_cents! * tasting[i].quantity,
            0,
          );
      if (sampleCost !== null && !Number.isSafeInteger(sampleCost))
        sampleCost = null;
    }
    snapshot = {
      id: event,
      ordered: amount.ordered,
      delivered: amount.delivered,
      charged: amount.charged,
      items: Object.fromEntries(input.map((r) => [r.id, r])),
      prior: {
        total_cents: Number(order.total_cents),
        exchange_units: Number(order.exchange_units ?? 0),
        exchange_discount_cents: Number(order.exchange_discount_cents ?? 0),
      },
    };
    totals = {
      total_cents: amount.total,
      exchange_units: amount.exchangeUnits,
      exchange_discount_cents: amount.discount,
    };
  } else {
    totals = current!.prior;
    const previous = await db
      .prepare(
        'SELECT s.id,s.changes FROM partial_deliveries p JOIN ready_events s ON s.organization_id=p.organization_id AND s.id=p.stock_event_id WHERE p.organization_id=? AND p.id=?',
      )
      .bind(org, undoOf)
      .first<{ id: string; changes: string }>();
    if (previous) {
      oldStock = previous.id;
      const original = JSON.parse(previous.changes) as ReadyChange[];
      const versions = new Map(
        (
          await stockBalances(
            db,
            org,
            original.map((c) => c.id),
            true,
          )
        ).map((r) => [r.id, r.version]),
      );
      stockChanges = original.map((c) => ({
        ...c,
        version: versions.get(c.id) ?? 0,
        delta: -c.delta,
      }));
    }
  }
  const legs = JSON.stringify(await stockLegs(db, org, stockChanges, true));
  const stockEvent = stockChanges.length ? crypto.randomUUID() : null;
  const snapshotText = snapshot ? JSON.stringify(snapshot) : null;
  const values = [
    totals.total_cents,
    totals.exchange_units,
    totals.exchange_discount_cents,
    snapshotText,
  ];
  const guards = ` AND ${beforeClosing} AND ${paidAtMost}${stockEvent ? ` AND ${stockVersionsMatch('?', '?')}` : ''}`;
  const guardArgs = [totals.total_cents, ...(stockEvent ? [legs, org] : [])];
  const extra: D1PreparedStatement[] = [];
  if (stockEvent) {
    extra.push(
      db
        .prepare(
          `INSERT INTO ready_events(organization_id,id,user_id,kind,reason,changes,physical_units,reversal_of,mutation_id) SELECT ?,?,?,?,?,?,?,?,? WHERE ${changed}`,
        )
        .bind(
          org,
          stockEvent,
          a.user_id,
          input ? 'produce' : 'reverse',
          input
            ? 'Retorno de entrega parcial'
            : 'Estorno do retorno de entrega parcial',
          legs,
          stockChanges.reduce(
            (n, c) => n + Math.abs(c.delta) * c.item.units_per_item,
            0,
          ),
          oldStock,
          event,
          org,
          id,
          event,
        ),
      writeStockLegs(db, org, event, legs, true, changed, [org, id, event]),
    );
  }
  if (input)
    extra.push(
      db
        .prepare(
          `INSERT INTO partial_deliveries(organization_id,id,order_id,stock_event_id,data,loss_units,sampling_units,sampling_cost_cents) SELECT ?,?,?,?,?,?,?,? WHERE ${changed}`,
        )
        .bind(
          org,
          event,
          id,
          stockEvent,
          snapshotText,
          loss,
          samples,
          sampleCost,
          org,
          id,
          event,
        ),
    );
  return {
    set: ',total_cents=?,exchange_units=?,exchange_discount_cents=?,partial_delivery=?',
    values,
    guards,
    guardArgs,
    extra,
  };
}

export async function partialReport(
  db: D1Database,
  org: string,
  from: string,
  until: string,
  readyLosses: number,
  exchanged: number,
) {
  if (!(await partialDeliveryReady(db))) return null;
  const row = await db
    .prepare(
      `WITH entries AS (
    SELECT p.sampling_units units,p.sampling_cost_cents cost,p.loss_units loss FROM partial_deliveries p
    JOIN orders o ON o.organization_id=p.organization_id AND o.id=p.order_id AND o.active=1 AND json_extract(o.partial_delivery,'$.id')=p.id
    JOIN order_status_events s ON s.organization_id=p.organization_id AND s.id=p.id
    WHERE p.organization_id=?1 AND s.created_at>=unixepoch(?2) AND s.created_at<unixepoch(?3)
    UNION ALL SELECT e.physical_units,e.sampling_cost_cents,0 FROM ready_events e
    WHERE e.organization_id=?1 AND e.destination='sampling' AND e.kind='produce' AND e.created_at>=?2 AND e.created_at<?3
      AND NOT EXISTS(SELECT 1 FROM ready_events r WHERE r.organization_id=e.organization_id AND r.reversal_of=e.id)
  ) SELECT COALESCE(SUM(units),0) units, COALESCE(SUM(loss),0) loss,
     CASE WHEN SUM(CASE WHEN units>0 AND cost IS NULL THEN 1 ELSE 0 END)>0 THEN NULL ELSE COALESCE(SUM(cost),0) END cost FROM entries`,
    )
    .bind(org, from, until)
    .first<{ units: number; loss: number; cost: number | null }>();
  return {
    samples_units: row?.units ?? 0,
    samples_cost_cents: row ? row.cost : 0,
    partial_loss_units: row?.loss ?? 0,
    all_loss_units: (row?.loss ?? 0) + readyLosses + exchanged,
  };
}
