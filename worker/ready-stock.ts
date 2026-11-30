import { fortalezaDay } from '../shared/workday';
import { z } from 'zod';
import {
  readyProfit,
  repackQuantity,
  type ReadyItem,
} from '../shared/ready-stock';
import { businessDay } from './operations-domain';
import { p1Mutation } from './p1-common';
import {
  activeEvent,
  pendingPlan,
  partialDeliveryReady,
  stockLegs,
  stockVersionsMatch,
  writeStockLegs,
  readyStockAvailable,
  scheduledStock,
  stockBalances,
  stockEstimates,
  stockKey,
  type ReadyChange,
  type ReadyPlan,
} from './ready-stock-model';
import { loadKitCatalog } from './kit-order-items';
import { kitItemSchema, prepareKitItems } from './kit-order-domain';
import { HttpError, json, type Actor } from './security';

const count = z.number().int().min(1).max(100000);
const lot = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/),
    version: z.number().int().positive(),
  })
  .strict();
const reason = z.string().trim().min(3).max(500);
const stockItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['unit', 'box']), variant_id: z.uuid() }).strict(),
  z.object({ kind: z.literal('kit'), kit: kitItemSchema }).strict(),
]);
const command = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('produce'),
      item: stockItem,
      quantity: count,
      expires_on: z.iso.date().nullable(),
      due_on: z.iso.date().nullable(),
      made_on: z.iso.date().optional(),
      destination: z.enum(['stock', 'sampling']).optional(),
    })
    .strict(),
  z.object({ action: z.literal('complete'), event_id: z.uuid() }).strict(),
  z.object({ action: z.literal('repack'), lot, quantity: count }).strict(),
  z
    .object({
      action: z.literal('sale'),
      lines: z
        .array(lot.extend({ quantity: count }))
        .min(1)
        .max(50),
      gross_cents: z.number().int().min(1).max(1000000000),
      external_number: z.string().trim().max(80).default(''),
    })
    .strict(),
  z
    .object({
      action: z.enum(['loss', 'adjustment']),
      lot,
      delta: z
        .number()
        .int()
        .min(-100000)
        .max(100000)
        .refine((n) => n !== 0),
      reason,
    })
    .strict(),
  z
    .object({ action: z.literal('reverse'), event_id: z.uuid(), reason })
    .strict(),
]);

async function itemSnapshot(
  db: D1Database,
  org: string,
  item: z.infer<typeof stockItem>,
): Promise<ReadyItem> {
  if (item.kind === 'kit') {
    const input = [{ ...item.kit, quantity: 1 }];
    const { kits, flavors, limit } = await loadKitCatalog(db, org, input);
    const [kit] = prepareKitItems(input, [], kits, flavors, limit);
    return {
      kind: 'kit',
      name: `Kit ${kit.units_per_kit} · ${kit.weight_grams} g`,
      label: 'Kit',
      variant_id: null,
      kit_id: kit.kit_id,
      weight_grams: kit.weight_grams,
      units_per_item: kit.units_per_kit,
      box_units: kit.units_per_kit,
      list_price_cents: kit.unit_price_cents,
      packaging_supply_id: kit.packaging_supply_id,
      flavors: kit.components
        .map((c) => ({
          product_id: c.product_id,
          name: c.product_name,
          units: c.units,
        }))
        .sort((a, b) => a.product_id.localeCompare(b.product_id)),
    };
  }
  const row = await db
    .prepare(
      'SELECT v.id,v.label,v.weight_grams,v.units_per_box,v.price_cents,p.name FROM product_variants v JOIN products p ON p.organization_id=v.organization_id AND p.id=v.product_id WHERE v.organization_id=? AND v.id=? AND p.active=1 AND v.active=1',
    )
    .bind(org, item.variant_id)
    .first<{
      id: string;
      label: string;
      weight_grams: number;
      units_per_box: number;
      price_cents: number;
      name: string;
    }>();
  if (!row) throw new HttpError(404, 'Sabor e embalagem não encontrados.');
  if (item.kind === 'box' && row.units_per_box === 1)
    throw new HttpError(
      400,
      'Escolha uma embalagem vinculada com mais de um doce.',
    );
  const units = item.kind === 'unit' ? 1 : row.units_per_box;
  return {
    kind: item.kind,
    name: row.name,
    label: row.label,
    variant_id: row.id,
    kit_id: null,
    weight_grams: row.weight_grams,
    units_per_item: units,
    box_units: row.units_per_box,
    packaging_supply_id: null,
    list_price_cents: row.price_cents,
    flavors: [{ product_id: null, name: row.name, units }],
  };
}

interface ReadyEvent {
  id: string;
  kind: string;
  reason: string;
  changes: string;
  user_id: string;
  created_at: string;
  reversal_of: string | null;
  reversed: number;
  display_name?: string;
  gross_cents?: number | null;
  external_number?: string;
  destination?: 'stock' | 'sampling';
  linked?: number;
}
const canReverse = (a: Actor, e: ReadyEvent, today: string) =>
  !e.reversed &&
  !e.reversal_of &&
  (a.role === 'owner' ||
    (e.user_id === a.user_id &&
      fortalezaDay(new Date(e.created_at)) === today));

export async function readyStock(
  req: Request,
  db: D1Database,
  actor: Actor,
  id?: string,
) {
  const org = actor.organization_id,
    today = businessDay();
  if ((id && id !== org) || new URL(req.url).pathname.split('/').length > 5)
    throw new HttpError(404, 'Estoque não encontrado.');
  if (!(await readyStockAvailable(db)))
    throw new HttpError(503, 'Pronta-entrega aguarda a migração 0034.');
  const extended = await partialDeliveryReady(db);
  if (req.method === 'GET') {
    const [balances, plans, history] = await Promise.all([
      stockBalances(db, org, undefined, extended),
      scheduledStock(db, org),
      db
        .prepare(
          `SELECT e.id,e.kind,e.reason,e.changes,e.user_id,e.created_at,e.reversal_of,NOT (${activeEvent('e')}) reversed,
        COALESCE(NULLIF(p.display_name,''),CASE WHEN m.role='owner' THEN 'Administrador' ELSE 'Operadora' END) display_name,s.gross_cents,s.external_number${extended ? ',e.destination,EXISTS(SELECT 1 FROM partial_deliveries d WHERE d.organization_id=e.organization_id AND d.stock_event_id=e.id) linked' : ''}
        FROM ready_events e LEFT JOIN display_profiles p ON p.organization_id=e.organization_id AND p.id=e.user_id
        LEFT JOIN memberships m ON m.organization_id=e.organization_id AND m.user_id=e.user_id
        LEFT JOIN ready_sales s ON s.organization_id=e.organization_id AND s.id=e.id
        WHERE e.organization_id=? ORDER BY e.created_at DESC,e.rowid DESC LIMIT 100`,
        )
        .bind(org)
        .all<ReadyEvent>(),
    ]);
    const { divisor, estimates } = await stockEstimates(
      db,
      org,
      balances.slice(0, 300).map((b) => b.item),
    );
    return json({
      items: balances.slice(0, 300).map((b, i) => ({ ...b, ...estimates[i] })),
      truncated: balances.length > 300,
      plans: plans.slice(0, 200),
      plans_truncated: plans.length > 200,
      divisor_bps: divisor,
      today,
      role: actor.role,
      sampling_supported: extended,
      events: history.results.map(({ changes, user_id, ...e }) => ({
        ...e,
        changes: (JSON.parse(changes) as ReadyChange[]).map(
          ({ item, delta }) => ({ name: item.name, delta, kind: item.kind }),
        ),
        can_reverse:
          !e.linked &&
          canReverse(actor, { ...e, user_id, changes }, today) &&
          (e.kind !== 'schedule' || plans.some((p) => p.id === e.id)),
      })),
    });
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
  return p1Mutation(req, db, actor, async (raw, nonce) => {
    const d = command.parse(raw);
    const event = crypto.randomUUID();
    let changes: ReadyChange[] = [];
    let kind: string = d.action;
    let explanation = '';
    let plan: ReadyPlan | null = null;
    let due: string | null = null;
    let reversal: string | null = null;
    let pending: string | null = null;
    let physical = 0;
    let destination: 'stock' | 'sampling' = 'stock';
    let samplingCost: number | null = null;
    let sale: {
      gross: number;
      external: string;
      divisor: number;
      commission: number;
      cost: number | null;
    } | null = null;
    const target = async (
      item: ReadyItem,
      expires_on: string | null,
      delta: number,
      made_on?: string | null,
    ): Promise<ReadyChange> => {
      const id = await stockKey(item, expires_on, made_on);
      const [current] = await stockBalances(db, org, [id]);
      return {
        id,
        item,
        expires_on,
        made_on,
        version: current?.version ?? 0,
        delta,
      };
    };
    const source = async (item: z.infer<typeof lot>) => {
      const [row] = await stockBalances(db, org, [item.id]);
      if (!row) throw new HttpError(404, 'Saldo não encontrado.');
      if (item.version !== row.version)
        throw new HttpError(
          409,
          'O saldo mudou. Atualize e confira as quantidades.',
        );
      return row;
    };
    const sample = async (item: ReadyItem, quantity: number) => {
      const { estimates } = await stockEstimates(db, org, [item]);
      const cost = estimates[0].cost_cents;
      samplingCost =
        cost === null || !Number.isSafeInteger(cost * quantity)
          ? null
          : cost * quantity;
    };
    switch (d.action) {
      case 'produce': {
        if (!extended && (d.made_on || d.destination === 'sampling'))
          throw new HttpError(
            409,
            'Degustação e fabricação aguardam a migração 0035.',
          );
        destination = d.destination ?? 'stock';
        const made = extended ? (d.made_on ?? (d.due_on ? null : today)) : null;
        if (
          made &&
          (made > (d.due_on ?? today) || (d.expires_on && made > d.expires_on))
        )
          throw new HttpError(
            400,
            'Confira a fabricação, a produção e a validade.',
          );
        const item = await itemSnapshot(db, org, d.item);
        if (d.due_on && d.due_on < today)
          throw new HttpError(
            400,
            'Escolha hoje ou uma data futura para agendar.',
          );
        if (d.expires_on && d.expires_on < (d.due_on ?? today))
          throw new HttpError(
            400,
            'A validade deve ser igual ou posterior à produção.',
          );
        physical = d.quantity * item.units_per_item;
        if (d.due_on) {
          kind = 'schedule';
          due = d.due_on;
          plan = {
            item,
            expires_on: d.expires_on,
            quantity: d.quantity,
            made_on: made,
            destination,
          };
          explanation = 'Produção agendada: ' + item.name;
        } else {
          if (destination === 'sampling') await sample(item, d.quantity);
          else changes = [await target(item, d.expires_on, d.quantity, made)];
          explanation = 'Produção registrada';
        }
        break;
      }
      case 'complete': {
        const [planned] = await scheduledStock(
          db,
          org,
          undefined,
          undefined,
          d.event_id,
        );
        if (!planned)
          throw new HttpError(404, 'Produção agendada não encontrada.');
        if (planned.expires_on && planned.expires_on < today)
          throw new HttpError(
            409,
            'A validade informada no agendamento já passou. Estorne e refaça o agendamento.',
          );
        if (planned.made_on && planned.made_on > today)
          throw new HttpError(409, 'A fabricação informada ainda não chegou.');
        pending = planned.id;
        kind = 'produce';
        destination = planned.destination ?? 'stock';
        if (destination === 'sampling')
          await sample(planned.item, planned.quantity);
        else
          changes = [
            await target(
              planned.item,
              planned.expires_on,
              planned.quantity,
              planned.made_on ?? (extended ? today : null),
            ),
          ];
        physical = planned.item.units_per_item * planned.quantity;
        explanation = 'Produção agendada concluída';
        break;
      }
      case 'repack': {
        const row = await source(d.lot);
        if (row.item.kind === 'kit' || row.item.mixed || row.item.box_units < 2)
          throw new HttpError(
            400,
            'A troca exige individuais e uma caixa vinculada do mesmo sabor.',
          );
        if (row.expires_on && row.expires_on < today)
          throw new HttpError(409, 'Este saldo está vencido.');
        const kind = row.item.kind === 'box' ? 'unit' : 'box',
          units = kind === 'unit' ? 1 : row.item.box_units;
        let qty: number;
        try {
          qty = repackQuantity(row.item.units_per_item, units, d.quantity);
        } catch (error) {
          throw new HttpError(400, (error as Error).message);
        }
        const item = {
          ...row.item,
          kind,
          units_per_item: units,
          flavors: [{ ...row.item.flavors[0], units }],
        } as ReadyItem;
        changes = [
          { ...row, delta: -d.quantity },
          await target(item, row.expires_on, qty, row.made_on),
        ];
        physical = d.quantity * row.item.units_per_item;
        explanation = 'Troca de embalagem';
        break;
      }
      case 'sale': {
        const ids = d.lines.map((l) => l.id);
        if (new Set(ids).size !== ids.length)
          throw new HttpError(400, 'Selecione cada saldo uma vez.');
        const rows = new Map(
          (await stockBalances(db, org, ids)).map((row) => [row.id, row]),
        );
        changes = d.lines.map((l) => {
          const row = rows.get(l.id);
          if (!row) throw new HttpError(404, 'Saldo não encontrado.');
          if (
            row.version !== l.version ||
            (row.expires_on && row.expires_on < today)
          )
            throw new HttpError(409, 'Saldo alterado ou vencido.');
          physical += l.quantity * row.item.units_per_item;
          return { ...row, delta: -l.quantity };
        });
        const { divisor, estimates } = await stockEstimates(
          db,
          org,
          changes.map((c) => c.item),
        );
        const cost = estimates.some((e) => e.cost_cents === null)
          ? null
          : estimates.reduce(
              (sum, e, i) => sum - e.cost_cents! * changes[i].delta,
              0,
            );
        if (cost !== null && !Number.isSafeInteger(cost))
          throw new HttpError(400, 'O custo excede o limite.');
        sale = {
          gross: d.gross_cents,
          external: d.external_number,
          divisor,
          cost,
          commission: readyProfit(d.gross_cents, divisor, cost)
            .commission_cents,
        };
        explanation = 'Venda iFood';
        break;
      }
      case 'loss':
      case 'adjustment': {
        // Mesmo acesso dos movimentos manuais de insumos.
        if (d.action === 'loss' && d.delta > 0)
          throw new HttpError(400, 'Perda precisa baixar o saldo.');
        const row = await source(d.lot);
        physical = Math.abs(d.delta) * row.item.units_per_item;
        changes = [{ ...row, delta: d.delta }];
        explanation = d.reason;
        break;
      }
      case 'reverse': {
        const old = await db
          .prepare(
            `SELECT e.*,NOT (${activeEvent('e')}) reversed FROM ready_events e WHERE organization_id=? AND id=?`,
          )
          .bind(org, d.event_id)
          .first<ReadyEvent>();
        if (
          old &&
          extended &&
          (await db
            .prepare(
              'SELECT 1 FROM partial_deliveries WHERE organization_id=? AND stock_event_id=?',
            )
            .bind(org, old.id)
            .first())
        )
          throw new HttpError(
            409,
            'Desfaça o retorno pelo pedido de entrega parcial.',
          );
        if (!old) throw new HttpError(404, 'Movimento não encontrado.');
        if (old.reversed || old.reversal_of)
          throw new HttpError(409, 'Movimento já estornado.');
        if (!canReverse(actor, old, today))
          throw new HttpError(
            403,
            'Operador estorna só os próprios movimentos de hoje.',
          );
        if (old.kind === 'schedule') pending = old.id;
        reversal = old.id;
        const original = JSON.parse(old.changes) as ReadyChange[];
        const current = new Map(
          (
            await stockBalances(
              db,
              org,
              original.map((c) => c.id),
            )
          ).map((row) => [row.id, row]),
        );
        changes = original.map((c) => ({
          ...c,
          version: current.get(c.id)?.version ?? 0,
          delta: -c.delta,
        }));
        explanation = d.reason;
        break;
      }
    }
    const legs = await stockLegs(db, org, changes, extended);
    const serialized = JSON.stringify(legs);
    return {
      table: 'ready_events',
      id: event,
      action: 'ready_stock.' + kind,
      response: { id: event },
      first: db
        .prepare(
          `INSERT INTO ready_events(organization_id,id,user_id,kind,reason,changes,physical_units,plan,due_on,reversal_of,fulfills,mutation_id${extended ? ',destination,sampling_cost_cents' : ''})
        SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12${extended ? ',?14,?15' : ''}
        WHERE ${stockVersionsMatch('?6', '?1')}
          AND (?13 IS NULL OR EXISTS(SELECT 1 FROM ready_events p WHERE p.organization_id=?1 AND p.id=?13 AND ${pendingPlan}))
          AND (?10 IS NULL OR NOT EXISTS(SELECT 1 FROM ready_events r WHERE r.organization_id=?1 AND r.reversal_of=?10))`,
        )
        .bind(
          org,
          event,
          actor.user_id,
          kind,
          explanation,
          serialized,
          physical,
          plan ? JSON.stringify(plan) : null,
          due,
          reversal,
          d.action === 'complete' ? pending : null,
          nonce,
          pending,
          ...(extended ? [destination, samplingCost] : []),
        ),
      rest: (guard, args) => [
        ...(legs.length
          ? [writeStockLegs(db, org, nonce, serialized, extended, guard, args)]
          : []),
        ...(sale
          ? [
              db
                .prepare(
                  `INSERT INTO ready_sales(organization_id,id,external_number,gross_cents,divisor_bps,commission_cents,cost_cents) SELECT ?,?,?,?,?,?,? WHERE ${guard}`,
                )
                .bind(
                  org,
                  event,
                  sale.external,
                  sale.gross,
                  sale.divisor,
                  sale.commission,
                  sale.cost,
                  ...args,
                ),
            ]
          : []),
      ],
    };
  });
}
