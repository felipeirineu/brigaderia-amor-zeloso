import { partialChange } from './partial-delivery';
import { describePartial } from '../shared/partial-delivery';
import { readyStockAvailable, scheduledStock } from './ready-stock-model';
import { massRecipesReady } from './recipe-model';
import { productionPreparation } from './recipes';
import { adjustOrderExchange } from './order-exchange';
import { exchangeLabel } from '../shared/order-exchange';
import { validateOrderStatus } from './order-status';
import { batchOrders } from './batch-orders';
import { completedAt } from './order-completion';
import { todayDeliveryCycles } from './delivery-cycle';
import { requireSharedDelivery } from './shared-delivery';
import { visitsReady, visitList, sampleProduction } from './visits';
import { requireCustomer } from './prospects';
import { customerAddressSQL } from './customer-address';
import { customerType, occasionLabel } from '../shared/customer-order';
import { customerOrderFieldsReady } from './customer-order';
import { p1Ready } from './p1-ready';
import {
  recurringKits,
  prepareKitModel,
  generateKitSnapshots,
  writeGeneratedKits,
} from './kit-recurring';
import {
  loadKitCatalog,
  writeKitItems,
  kitOrdersReady,
} from './kit-order-items';
import type { KitItemSnapshot } from '../shared/kit-orders';
import { saleItemSource, saleComponentSource } from './kit-order-items';
import { hasPhone, visiblePhone } from '../shared/phone';
import { containsAlcohol } from '../shared/alcohol';
import {
  recurringItems,
  recurringMixedSchema,
  prepareRecurring,
  writeRecurringMixed,
} from './recurring-mixed';
import { catalogForItems, writeComponents } from './mixed';
import type { ItemSnapshot } from '../shared/mixed';
import { orderNumber } from './order-number';
import type { ComponentSnapshot } from '../shared/mixed';
import { compositionSchema } from './mixed';
import { shiftMonth } from '../shared/workday';
import { mobileReady } from './mobile-ready';
import { fieldReady } from './field-ready';
import { snapshotPlaces } from './order-places';
import { financeReady } from './finance-ready';
import { emptyTerms } from '../shared/finance';
import { UNDO_SECONDS } from '../shared/order-state';
import { operationalReady } from './operational-ready';
import { z } from 'zod';
import { body, hash, HttpError, json, type Actor, type Env } from './security';
import { childrenByParent } from './listing';
import {
  addDays,
  businessDay,
  daySchema,
  deliverySchema,
  interpolate,
  nextStatuses,
  recurringSchema,
  templates,
  transitionSchema,
  utcStart,
  type MessageKind,
  type Status,
} from './operations-domain';
type Row = Record<string, string | number | null>;
const keyFrom = (req: Request) => {
  const key = req.headers.get('Idempotency-Key');
  if (!z.uuid().safeParse(key).success)
    throw new HttpError(400, 'Chave de repetição inválida.');
  return key!;
};
export async function operations(
  req: Request,
  env: Env,
  a: Actor,
): Promise<Response> {
  if (!(await operationalReady(env)))
    throw new HttpError(
      503,
      'As novas funções ainda não estão disponíveis nesta conta.',
    );
  const db = env.DB!,
    org = a.organization_id,
    url = new URL(req.url);
  const parts = url.pathname.split('/');
  const resource = parts[2],
    id = parts[3],
    action = parts[4];
  const audit = (name: string, entity: string) =>
    db
      .prepare(
        'INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) VALUES(?,?,?,?,?)',
      )
      .bind(crypto.randomUUID(), org, a.user_id, name, entity);
  if (resource === 'today' && id === 'calendar' && req.method === 'GET') {
    const month = url.searchParams.get('month') ?? '';
    if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month))
      throw new HttpError(400, 'Mês inválido.');
    const counts = (
      await db
        .prepare(
          "SELECT date(due_at,'-3 hours') AS day,COUNT(*) AS count FROM orders WHERE organization_id=? AND active=1 AND delivery_type='delivery' AND status IN('confirmed','in_production','ready','out_for_delivery','delivered') AND due_at>=? AND due_at<? GROUP BY day ORDER BY day",
        )
        .bind(
          org,
          utcStart(month + '-01'),
          utcStart(shiftMonth(month, 1) + '-01'),
        )
        .all()
    ).results;
    return json({ month, counts });
  }
  if (resource === 'today' && req.method === 'GET') {
    const parsedDay = daySchema.safeParse(
      url.searchParams.get('date') || businessDay(),
    );
    if (!parsedDay.success) throw new HttpError(400, 'Data inválida.');
    const day = parsedDay.data;
    const financial = await financeReady(env);
    const rows = (
      await db
        .prepare(
          `SELECT o.*,${orderNumber('o')}${financial ? ",COALESCE(json_extract(t.data,'$.mode'),'unset') AS payment_mode,COALESCE((SELECT SUM(CASE WHEN e.kind='reversal' THEN -pa.amount_cents ELSE pa.amount_cents END) FROM payment_allocations pa JOIN payment_events e ON e.organization_id=pa.organization_id AND e.id=pa.event_id WHERE pa.organization_id=o.organization_id AND pa.order_id=o.id),0) AS paid_cents" : ''} FROM orders o ${financial ? 'LEFT JOIN order_terms t ON t.organization_id=o.organization_id AND t.order_id=o.id' : ''} WHERE o.organization_id=?1 AND o.active=1 AND o.status<>'cancelled' AND ((o.due_at>=?2 AND o.due_at<?3)${financial ? ` OR (EXISTS(SELECT 1 FROM orders prior JOIN order_terms pt ON pt.organization_id=prior.organization_id AND pt.order_id=prior.id WHERE prior.organization_id=o.organization_id AND prior.customer_id=o.customer_id AND pt.payment_mode='credit' AND json_extract(pt.data,'$.cycle')='deliveries') AND o.status IN ('delivered','picked_up') AND ${completedAt}>=unixepoch(?2) AND ${completedAt}<unixepoch(?4))` : ''}) ORDER BY o.due_at,o.id LIMIT 201`,
        )
        .bind(
          org,
          utcStart(day),
          utcStart(addDays(day, 2)),
          ...(financial ? [utcStart(addDays(day, 1))] : []),
        )
        .all<Row>()
    ).results;
    const truncated = rows.length > 200;
    const selected = rows.slice(0, 200);
    const pendingRows =
      a.role === 'owner'
        ? (
            await db
              .prepare(
                "SELECT * FROM orders WHERE organization_id=? AND active=1 AND status IN('draft','awaiting_confirmation') ORDER BY due_at,id LIMIT 51",
              )
              .bind(org)
              .all<Row>()
          ).results
        : [];
    const pendingSelected = pendingRows.slice(0, 50);
    const parents = [
      ...new Map(
        [...selected, ...pendingSelected].map((o) => [String(o.id), o]),
      ).values(),
    ];
    const children = await childrenByParent(
      db,
      org,
      'orders',
      parents.map((o) => String(o.id)),
    );
    const mobile = await mobileReady(env);
    const photoRows =
      mobile && parents.length
        ? (
            await db
              .prepare(
                'SELECT v.id,COALESCE(v.photo_key,p.photo_key) AS photo_key FROM product_variants v JOIN products p ON p.organization_id=v.organization_id AND p.id=v.product_id WHERE v.organization_id=? AND v.id IN(SELECT DISTINCT i.variant_id FROM order_items i WHERE i.organization_id=? AND i.order_id IN(SELECT value FROM json_each(?)))',
              )
              .bind(org, org, JSON.stringify(parents.map((o) => o.id)))
              .all<{ id: string; photo_key: string | null }>()
          ).results
        : [];
    const photos = new Map(photoRows.map((r) => [r.id, r.photo_key]));
    const serialize = (o: Row) => ({
      ...o,
      status: String(o.status),
      due_at: String(o.due_at),
      request_key: undefined,
      request_hash: undefined,
      create_key: undefined,
      create_hash: undefined,
      mutation_id: undefined,
      items: (children.get(String(o.id)) ?? []).map((i) => ({
        ...i,
        photo_key: i.photo_key ?? photos.get(String(i.variant_id)) ?? null,
      })),
    });
    const orders = selected.map(serialize),
      pending_orders = pendingSelected.map(serialize);
    // A lista de cartões é limitada; a produção agrega TODOS os pedidos do período.
    const hasComponents = await compositionSchema(db);
    const saleSource = await saleItemSource(db),
      componentSource = await saleComponentSource(db);
    const productionFilter =
      "o.organization_id=? AND o.active=1 AND o.status IN ('confirmed','in_production') AND o.due_at>=? AND o.due_at<?";
    // Caixa Mista conta as unidades de cada sabor; caixa de sabor único conta a caixa inteira.
    const plans =
      a.role === 'owner' &&
      env.P1_ENABLED === 'true' &&
      (await readyStockAvailable(db))
        ? await scheduledStock(db, org, day, addDays(day, 2))
        : [];
    const plannedDemand = plans.slice(0, 200).flatMap((p) =>
      p.item.flavors.map((f) => ({
        day: p.due_on,
        variant_id: p.item.variant_id ?? f.product_id!,
        product_id: f.product_id,
        weight_grams: p.item.weight_grams,
        name: p.destination === 'sampling' ? `Degustação · ${f.name}` : f.name,
        units: p.quantity * f.units,
        kit: !!p.item.kit_id,
      })),
    );
    const prepReady =
      (!!selected.length || !!plannedDemand.length) &&
      a.role === 'owner' &&
      env.P1_ENABLED === 'true' &&
      (await massRecipesReady(db));
    const productionSource = hasComponents
      ? `SELECT o.due_at,i.variant_id AS vid,i.product_name AS name,i.variant_label AS label,i.weight_grams,i.units_per_box,i.quantity*i.units_per_box AS units${prepReady ? ',NULL AS product_id' : ''} FROM ${saleSource} i JOIN orders o ON o.organization_id=i.organization_id AND o.id=i.order_id WHERE ${productionFilter} AND NOT EXISTS(SELECT 1 FROM ${componentSource} c WHERE c.organization_id=i.organization_id AND c.item_id=i.id) UNION ALL SELECT o.due_at,c.variant_id,c.product_name,c.variant_label,c.weight_grams,c.units_per_box,c.units*i.quantity${prepReady ? ',c.product_id' : ''} FROM ${componentSource} c JOIN ${saleSource} i ON i.organization_id=c.organization_id AND i.id=c.item_id JOIN orders o ON o.organization_id=i.organization_id AND o.id=i.order_id WHERE ${productionFilter}`
      : `SELECT o.due_at,i.variant_id AS vid,i.product_name AS name,i.variant_label AS label,i.weight_grams,i.units_per_box,i.quantity*i.units_per_box AS units${prepReady ? ',NULL AS product_id' : ''} FROM ${saleSource} i JOIN orders o ON o.organization_id=i.organization_id AND o.id=i.order_id WHERE ${productionFilter}`;
    const productionArgs = [org, utcStart(day), utcStart(addDays(day, 2))];
    const production = (
      await db
        .prepare(
          `SELECT date(x.due_at,'-3 hours') AS day,x.name,x.label,x.weight_grams,x.units_per_box,SUM(x.units)*1.0/x.units_per_box AS boxes,SUM(x.units) AS units${mobile ? ',MIN(COALESCE(v.photo_key,p.photo_key)) AS photo_key' : ',NULL AS photo_key'} FROM (${productionSource}) x ${mobile ? 'LEFT JOIN product_variants v ON v.organization_id=? AND v.id=x.vid LEFT JOIN products p ON p.organization_id=? AND p.id=COALESCE(v.product_id,x.vid)' : ''} GROUP BY day,x.name,x.label,x.weight_grams,x.units_per_box ORDER BY day,x.name,x.label,x.weight_grams`,
        )
        .bind(
          ...(hasComponents
            ? [...productionArgs, ...productionArgs]
            : productionArgs),
          ...(mobile ? [org, org] : []),
        )
        .all()
    ).results;
    const preparation =
      prepReady && (production.length || plannedDemand.length)
        ? await productionPreparation(db, org, [
            ...plannedDemand,
            ...(production.length
              ? (
                  await db
                    .prepare(
                      `SELECT date(due_at,'-3 hours') day,vid variant_id,product_id,weight_grams,MIN(name) name,SUM(units) units FROM (${productionSource}) GROUP BY day,vid,product_id,weight_grams ORDER BY day,weight_grams,name`,
                    )
                    .bind(
                      ...(hasComponents
                        ? [...productionArgs, ...productionArgs]
                        : productionArgs),
                    )
                    .all<{
                      day: string;
                      variant_id: string;
                      product_id: string | null;
                      weight_grams: number;
                      name: string;
                      units: number;
                    }>()
                ).results.map((row) => ({ ...row, kit: !!row.product_id }))
              : []),
          ])
        : [];
    // Embalagens: quantas caixas (ou avulsos) separar, contadas dos itens
    // pedidos — número inteiro, sem dividir doces por capacidade.
    const packaging = (
      await db
        .prepare(
          `SELECT date(o.due_at,'-3 hours') AS day,i.weight_grams,i.units_per_box,SUM(i.quantity) AS boxes FROM ${saleSource} i JOIN orders o ON o.organization_id=i.organization_id AND o.id=i.order_id WHERE ${productionFilter} GROUP BY day,i.weight_grams,i.units_per_box ORDER BY day,i.weight_grams,i.units_per_box`,
        )
        .bind(...productionArgs)
        .all()
    ).results;
    const totals = await db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN status IN ('confirmed','in_production','ready','out_for_delivery') THEN total_cents ELSE 0 END),0) AS expected_cents, COALESCE(SUM(CASE WHEN status IN ('delivered','picked_up') THEN total_cents ELSE 0 END),0) AS delivered_cents FROM orders WHERE organization_id=? AND active=1 AND due_at>=? AND due_at<?",
      )
      .bind(org, utcStart(day), utcStart(addDays(day, 1)))
      .first();
    const today = businessDay(),
      weekFrom = addDays(
        today,
        -((new Date(today + 'T12:00Z').getUTCDay() + 6) % 7),
      );
    const travel_week_cents =
      a.role === 'owner' && (await fieldReady(env))
        ? Number(
            (
              await db
                .prepare(
                  'SELECT COALESCE(SUM(CASE WHEN reversal_of IS NULL THEN amount_cents ELSE -amount_cents END),0) AS n FROM displacements WHERE organization_id=? AND occurred_at>=? AND occurred_at<?',
                )
                .bind(org, utcStart(weekFrom), utcStart(addDays(weekFrom, 7)))
                .first<{ n: number }>()
            )?.n ?? 0,
          )
        : null;
    const hasVisits = await visitsReady(env);
    return json({
      visits: hasVisits
        ? (await visitList(db, org, day, day)).filter(
            (v) => v.status !== 'cancelled',
          )
        : [],
      sample_production: hasVisits ? await sampleProduction(db, org, day) : [],
      day,
      role: a.role,
      orders,
      delivery_cycles: financial
        ? await todayDeliveryCycles(db, org, day, [
            ...new Set(selected.map((o) => String(o.customer_id))),
          ])
        : [],
      pending_orders,
      pending_truncated: pendingRows.length > 50,
      travel_week_cents,
      production: [
        ...production,
        ...plans.slice(0, 200).flatMap((p) =>
          p.item.flavors.map((f) => ({
            day: p.due_on,
            name:
              p.destination === 'sampling' ? `Degustação · ${f.name}` : f.name,
            label: p.item.kind === 'kit' ? '' : p.item.label,
            weight_grams: p.item.weight_grams,
            units_per_box: p.item.units_per_item,
            boxes: (p.quantity * f.units) / p.item.units_per_item,
            units: p.quantity * f.units,
            photo_key: null,
          })),
        ),
      ],
      preparation,
      packaging: [
        ...packaging,
        ...plans.slice(0, 200).map((p) => ({
          day: p.due_on,
          weight_grams: p.item.weight_grams,
          units_per_box: p.item.units_per_item,
          boxes: p.quantity,
        })),
      ],
      ready_plans_truncated: plans.length > 200,
      totals,
      received_available: financial,
      truncated,
    });
  }
  // Três pedidos por invocação: mesmas validações individuais sem exceder D1 Free.
  if (resource === 'orders-batch' && !id && req.method === 'POST')
    return batchOrders(req, env, a);
  if (resource === 'confirm-reviewed' && req.method === 'POST') {
    const data = await body(
      req,
      z
        .object({
          orders: z
            .array(
              z
                .object({
                  id: z.uuid(),
                  version: z.number().int().positive(),
                  key: z.uuid(),
                })
                .strict(),
            )
            .min(1)
            .max(3),
        })
        .strict(),
    );
    if (new Set(data.orders.map((o) => o.id)).size !== data.orders.length)
      throw new HttpError(400, 'Pedido repetido no lote.');
    const results = [];
    for (const item of data.orders) {
      const headers = new Headers(req.headers);
      headers.set('Idempotency-Key', item.key);
      try {
        const result = await operations(
          new Request(new URL(`/api/orders/${item.id}/status`, req.url), {
            method: 'POST',
            headers,
            body: JSON.stringify({ version: item.version, to: 'confirmed' }),
          }),
          env,
          a,
        );
        results.push({
          id: item.id,
          ok: result.ok,
          ...((await result.json()) as object),
        });
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        results.push({
          id: item.id,
          ok: false,
          status: e.status,
          error: e.message,
        });
      }
    }
    return json({ results });
  }
  if (resource === 'recurring') {
    if (id && !z.uuid().safeParse(id).success)
      throw new HttpError(404, 'Não encontrado.');
    if (req.method === 'GET') {
      const rows = (
        await db
          .prepare(
            `SELECT t.*,c.name AS customer_name FROM recurring_templates t JOIN customers c ON c.organization_id=t.organization_id AND c.id=t.customer_id WHERE t.organization_id=?${id ? ' AND t.id=?' : ''} ORDER BY t.weekday,t.name LIMIT 100`,
          )
          .bind(org, ...(id ? [id] : []))
          .all<Row>()
      ).results;
      const children = await childrenByParent(
        db,
        org,
        'recurring',
        rows.map((t) => String(t.id)),
      );
      const kitRows = await recurringKits(
        db,
        org,
        rows.map((r) => String(r.id)),
      );
      const output = rows.map((t) => ({
        ...t,
        mutation_id: undefined,
        items: children.get(String(t.id)) ?? [],
        kit_items: kitRows.filter((i) => i.template_id === t.id),
      }));
      if (id && !output.length)
        throw new HttpError(404, 'Modelo não encontrado.');
      return json(id ? output[0] : output);
    }
    if (req.method !== 'POST' && req.method !== 'PUT')
      throw new HttpError(405, 'Método não permitido.');
    if ((req.method === 'PUT') !== !!id)
      throw new HttpError(405, 'Método não permitido.');
    const data = await body(req, recurringSchema);
    const mutation = crypto.randomUUID();
    const previous = id
      ? await db
          .prepare(
            'SELECT version FROM recurring_templates WHERE organization_id=? AND id=?',
          )
          .bind(org, id)
          .first<{ version: number }>()
      : null;
    if (id && !previous) throw new HttpError(404, 'Modelo não encontrado.');
    if (id && data.version !== previous?.version)
      throw new HttpError(409, 'Modelo alterado. Atualize.');
    await requireSharedDelivery(db, data.courier);
    const customer = await db
      .prepare(
        'SELECT * FROM customers WHERE organization_id=? AND id=? AND active=1',
      )
      .bind(org, data.customer_id)
      .first<Row>();
    requireCustomer(customer);
    if (!customer) throw new HttpError(400, 'Cliente ativo não encontrado.');
    if ((data.active || !id) && customerType(customer) === 'person')
      throw new HttpError(
        400,
        'Pedidos padrão são para estabelecimentos. Para pessoa, crie um pedido avulso.',
      );
    const priorItems = id ? await recurringItems(db, org, [id]) : [];
    if (priorItems.some((i) => i.components) && data.composition_version !== 1)
      throw new HttpError(
        409,
        'Este modelo tem Caixa Mista. Atualize o editor antes de salvar.',
      );
    const priorKits = id ? await recurringKits(db, org, [id]) : [];
    if (data.kit_items?.length && !(await p1Ready(env)))
      throw new HttpError(503, 'Kits ainda não ativados.');
    const preparedKits = await prepareKitModel(
      db,
      org,
      data.kit_items,
      priorKits,
      env.MIXED_BOXES_ENABLED === 'true',
      data.active,
    );
    const schemaMixed = await recurringMixedSchema(db);
    const catalog = await catalogForItems(db, org, data.items);
    const prepared = prepareRecurring(
      data.items,
      data.active
        ? catalog
        : catalog.map((v) => ({ ...v, active: 1, product_active: 1 })),
      schemaMixed && env.MIXED_BOXES_ENABLED === 'true',
    );
    // UUID enviado pelo cliente torna a criação de modelo repetível sem duplicar.
    const createKey = id || keyFrom(req);
    const templateId = id || createKey;
    const first = id
      ? db
          .prepare(
            'UPDATE recurring_templates SET name=?,customer_id=?,weekday=?,time=?,notes=?,delivery_type=?,delivery_address=?,courier=?,courier_name=?,courier_fee_cents=?,active=?,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?',
          )
          .bind(
            data.name,
            data.customer_id,
            data.weekday,
            data.time,
            data.notes,
            data.delivery_type,
            data.delivery_address,
            data.courier,
            data.courier_name,
            data.courier_fee_cents,
            +data.active,
            mutation,
            org,
            templateId,
            data.version,
          )
      : db
          .prepare(
            'INSERT OR IGNORE INTO recurring_templates(id,organization_id,name,customer_id,weekday,time,notes,delivery_type,delivery_address,courier,courier_name,courier_fee_cents,active,mutation_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          )
          .bind(
            templateId,
            org,
            data.name,
            data.customer_id,
            data.weekday,
            data.time,
            data.notes,
            data.delivery_type,
            data.delivery_address,
            data.courier,
            data.courier_name,
            data.courier_fee_cents,
            +data.active,
            mutation,
          );
    const guard =
      'EXISTS(SELECT 1 FROM recurring_templates WHERE organization_id=? AND id=? AND mutation_id=?)';
    const results = await db.batch([
      first,
      db
        .prepare(
          `DELETE FROM recurring_items WHERE organization_id=? AND template_id=? AND ${guard}`,
        )
        .bind(org, templateId, org, templateId, mutation),
      db
        .prepare(
          `INSERT INTO recurring_items(id,organization_id,template_id,variant_id,quantity) SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.variant_id'),json_extract(value,'$.quantity') FROM json_each(?) WHERE ${guard}`,
        )
        .bind(
          org,
          templateId,
          JSON.stringify(
            prepared
              .filter((i) => !i.components?.length)
              .map((i) => ({ ...i, id: crypto.randomUUID() })),
          ),
          org,
          templateId,
          mutation,
        ),
      ...(preparedKits.length || priorKits.length
        ? writeKitItems(
            db,
            org,
            templateId,
            preparedKits,
            guard,
            [org, templateId, mutation],
            'recurring',
          )
        : []),
      ...(schemaMixed
        ? writeRecurringMixed(db, org, templateId, prepared, guard, [
            org,
            templateId,
            mutation,
          ])
        : []),
      db
        .prepare(
          `INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT ?,?,?,?,? WHERE ${guard}`,
        )
        .bind(
          crypto.randomUUID(),
          org,
          a.user_id,
          'recurring.saved',
          templateId,
          org,
          templateId,
          mutation,
        ),
    ]);
    if (!results[0].meta.changes)
      throw new HttpError(
        409,
        'Modelo já existe ou foi alterado. Atualize a lista.',
      );
    return json({ id: templateId }, id ? 200 : 201);
  }
  if (resource === 'generate-week' && req.method === 'POST') {
    const field = await fieldReady(env);
    const data = await body(req, z.object({ week: daySchema }).strict());
    if (new Date(data.week + 'T12:00:00Z').getUTCDay() !== 1)
      throw new HttpError(400, 'Escolha a segunda-feira da semana.');
    const typed = await customerOrderFieldsReady(db);
    const plans = (
      await db
        .prepare(
          `SELECT t.*,c.name AS customer_name,c.active AS customer_active,${typed ? 'c.customer_type' : "'establishment'"} AS customer_type FROM recurring_templates t JOIN customers c ON c.organization_id=t.organization_id AND c.id=t.customer_id WHERE t.organization_id=? AND t.active=1 ORDER BY t.id LIMIT 101`,
        )
        .bind(org)
        .all<Row>()
    ).results;
    if (plans.length > 100)
      throw new HttpError(400, 'Limite de 100 modelos por geração.');
    const rows = await recurringItems(
      db,
      org,
      plans.map((p) => String(p.id)),
    );
    const catalog = await catalogForItems(db, org, rows);
    const modelKits = await recurringKits(
      db,
      org,
      plans.map((p) => String(p.id)),
    );
    const kitCatalog = await loadKitCatalog(db, org, modelKits);
    const kitStorage = await kitOrdersReady(db);
    const canMix =
      env.MIXED_BOXES_ENABLED === 'true' && (await recurringMixedSchema(db));
    const skipped: { id: string; name: string; reason: string }[] = [];
    const nonce = crypto.randomUUID();
    const planned: Record<string, unknown>[] = [],
      items: Record<string, unknown>[] = [];
    const generatedKits: (KitItemSnapshot & { order_id: string })[] = [];
    for (const plan of plans) {
      const contents = rows.filter((i) => i.template_id === plan.id);
      const contentsKits = modelKits.filter((i) => i.template_id === plan.id);
      let reason =
        customerType(plan) === 'person'
          ? 'Cliente pessoa: crie um pedido avulso.'
          : contentsKits.length && env.P1_ENABLED !== 'true'
            ? 'Kits ainda não ativados.'
            : !plan.customer_active
              ? 'Cliente inativo.'
              : !contents.length && !contentsKits.length
                ? 'Itens ausentes; revise o modelo.'
                : '';
      let snapshots: ItemSnapshot[] = [],
        kitSnapshots: KitItemSnapshot[] = [];
      if (!reason) {
        try {
          snapshots = prepareRecurring(contents, catalog, canMix);
          kitSnapshots = generateKitSnapshots(
            contentsKits,
            kitCatalog,
            env.MIXED_BOXES_ENABLED === 'true',
          );
        } catch (e) {
          reason =
            e instanceof HttpError
              ? e.message
              : 'Modelo inválido; revise os itens.';
        }
      }
      if (reason) {
        skipped.push({ id: String(plan.id), name: String(plan.name), reason });
        continue;
      }
      const due = new Date(
        `${addDays(data.week, Number(plan.weekday) - 1)}T${plan.time}:00-03:00`,
      ).toISOString();
      const id = crypto.randomUUID();
      const total = [...snapshots, ...kitSnapshots].reduce(
        (n, i) => n + i.quantity * i.unit_price_cents,
        0,
      );
      if (!Number.isSafeInteger(total) || total > 1000000000) {
        skipped.push({
          id: String(plan.id),
          name: String(plan.name),
          reason: 'Total excede o limite.',
        });
        continue;
      }
      planned.push({
        id,
        customer_id: plan.customer_id,
        customer_name: plan.customer_name,
        due_at: due,
        notes: plan.notes,
        total_cents: total,
        delivery_type: plan.delivery_type,
        delivery_address: plan.delivery_address,
        courier: plan.courier,
        courier_name: plan.courier_name,
        courier_fee_cents: plan.courier_fee_cents,
        recurrence_key: `${plan.id}:${data.week}`,
        request_key: crypto.randomUUID(),
      });
      for (const item of snapshots) items.push({ ...item, order_id: id });
      for (const item of kitSnapshots)
        generatedKits.push({ ...item, order_id: id });
    }
    const ordersJSON = JSON.stringify(planned),
      itemsJSON = JSON.stringify(items);
    if (
      ordersJSON.length +
        itemsJSON.length +
        JSON.stringify(generatedKits).length >
      900000
    )
      throw new HttpError(400, 'Reduza os modelos desta geração.');
    const financial = await financeReady(env);
    const result = await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO orders(id,organization_id,customer_id,customer_name,due_at,notes,total_cents,request_key,request_hash,mutation_id,order_type,delivery_type,delivery_address,courier,courier_name,courier_fee_cents,recurrence_key) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.customer_id'),json_extract(value,'$.customer_name'),json_extract(value,'$.due_at'),json_extract(value,'$.notes'),json_extract(value,'$.total_cents'),json_extract(value,'$.request_key'),'recurring',?,'recurring',json_extract(value,'$.delivery_type'),json_extract(value,'$.delivery_address'),json_extract(value,'$.courier'),json_extract(value,'$.courier_name'),json_extract(value,'$.courier_fee_cents'),json_extract(value,'$.recurrence_key') FROM json_each(?)",
        )
        .bind(org, nonce, ordersJSON),
      db
        .prepare(
          "INSERT INTO order_items(id,organization_id,order_id,variant_id,product_name,variant_label,weight_grams,units_per_box,unit_price_cents,quantity) SELECT json_extract(j.value,'$.id'),?,json_extract(j.value,'$.order_id'),json_extract(j.value,'$.variant_id'),json_extract(j.value,'$.product_name'),json_extract(j.value,'$.variant_label'),json_extract(j.value,'$.weight_grams'),json_extract(j.value,'$.units_per_box'),json_extract(j.value,'$.unit_price_cents'),json_extract(j.value,'$.quantity') FROM json_each(?) j JOIN orders o ON o.organization_id=? AND o.id=json_extract(j.value,'$.order_id') AND o.mutation_id=?",
        )
        .bind(org, itemsJSON, org, nonce),
      ...writeComponents(
        db,
        org,
        items as unknown as ItemSnapshot[],
        `EXISTS(SELECT 1 FROM orders o JOIN order_items i ON i.organization_id=o.organization_id AND i.order_id=o.id WHERE o.organization_id=? AND o.mutation_id=? AND i.id=json_extract(value,'$.item_id'))`,
        [org, nonce],
      ),
      ...(kitStorage ? writeGeneratedKits(db, org, nonce, generatedKits) : []),
      db
        .prepare(
          `UPDATE orders SET delivery_address=${customerAddressSQL(field, financial)} WHERE organization_id=? AND mutation_id=? AND trim(delivery_address)=''`,
        )
        .bind(org, nonce),
      ...(field ? snapshotPlaces(db, org, nonce) : []),
      ...(financial
        ? [
            db
              .prepare(
                "INSERT OR IGNORE INTO order_terms(organization_id,order_id,data) SELECT o.organization_id,o.id,COALESCE(json_extract(p.data,'$.terms'),?) FROM orders o LEFT JOIN customer_profiles p ON p.organization_id=o.organization_id AND p.customer_id=o.customer_id WHERE o.organization_id=? AND o.mutation_id=?",
              )
              .bind(JSON.stringify(emptyTerms()), org, nonce),
          ]
        : []),
      db
        .prepare(
          "INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT lower(hex(randomblob(16))),organization_id,?,'recurring.generated',id FROM orders WHERE organization_id=? AND mutation_id=?",
        )
        .bind(a.user_id, org, nonce),
    ]);
    const generated = (
      await db
        .prepare(
          "SELECT id,customer_name,version,status,total_cents,due_at,delivery_type,delivery_address FROM orders WHERE organization_id=? AND recurrence_key IN (SELECT json_extract(value,'$.recurrence_key') FROM json_each(?)) ORDER BY due_at,id",
        )
        .bind(org, ordersJSON)
        .all<Row>()
    ).results;
    const generatedItems = await childrenByParent(
      db,
      org,
      'orders',
      generated.map((o) => String(o.id)),
    );
    return json({
      created: result[0].meta.changes,
      already_present: planned.length - result[0].meta.changes,
      week: data.week,
      skipped,
      orders: generated.map((o) => ({
        ...o,
        items: generatedItems.get(String(o.id)) ?? [],
      })),
    });
  }
  if (resource === 'message-templates') {
    if (req.method === 'GET') {
      const overrides = (
        await db
          .prepare(
            'SELECT kind,content FROM message_templates WHERE organization_id=?',
          )
          .bind(org)
          .all<{ kind: MessageKind; content: string }>()
      ).results;
      return json(
        Object.entries(templates).map(([kind, content]) => ({
          kind,
          content: overrides.find((v) => v.kind === kind)?.content ?? content,
        })),
      );
    }
    if (req.method === 'PUT') {
      const data = await body(
        req,
        z
          .object({
            kind: z.enum(
              Object.keys(templates) as [MessageKind, ...MessageKind[]],
            ),
            content: z.string().trim().min(1).max(2000),
          })
          .strict(),
      );
      const known = [
        'cliente',
        'numero_pedido',
        'itens',
        'total',
        'data',
        'hora',
        'endereco',
      ];
      for (const match of data.content.matchAll(/\{([^{}]+)\}/g))
        if (!known.includes(match[1]))
          throw new HttpError(
            400,
            'Campo de modelo não disponível nesta etapa.',
          );
      if (/[{}]/.test(data.content.replace(/\{[^{}]+\}/g, '')))
        throw new HttpError(400, 'Modelo inválido.');
      await db.batch([
        db
          .prepare(
            'INSERT INTO message_templates(organization_id,kind,content) VALUES(?,?,?) ON CONFLICT(organization_id,kind) DO UPDATE SET content=excluded.content',
          )
          .bind(org, data.kind, data.content),
        audit('message_template.updated', data.kind),
      ]);
      return json({ ok: true });
    }
  }
  if (resource !== 'orders' || !id || !z.uuid().safeParse(id).success)
    throw new HttpError(404, 'Não encontrado.');
  const order = await db
    .prepare(
      'SELECT *,' +
        orderNumber('orders') +
        ' FROM orders WHERE organization_id=? AND id=? AND active=1',
    )
    .bind(org, id)
    .first<Row>();
  if (!order) throw new HttpError(404, 'Pedido não encontrado.');
  if (action === 'exchange' && req.method === 'PUT')
    return adjustOrderExchange(req, db, a, order);
  if (action === 'history' && req.method === 'GET')
    return json(
      (
        await db
          .prepare(
            'SELECT id,from_status,to_status,reason,user_id,created_at,undo_of FROM order_status_events WHERE organization_id=? AND order_id=? ORDER BY order_version',
          )
          .bind(org, id)
          .all()
      ).results,
    );
  if (action === 'delivery' && req.method === 'PUT') {
    const data = await body(req, deliverySchema);
    await requireSharedDelivery(db, data.courier);
    if (data.version !== order.version)
      throw new HttpError(409, 'Pedido alterado. Atualize.');
    if (['delivered', 'picked_up', 'cancelled'].includes(String(order.status)))
      throw new HttpError(409, 'Pedido encerrado não pode ser editado.');
    const nonce = crypto.randomUUID();
    const result = await db.batch([
      db
        .prepare(
          'UPDATE orders SET delivery_type=?,delivery_address=?,courier=?,courier_name=?,courier_fee_cents=?,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?',
        )
        .bind(
          data.delivery_type,
          data.delivery_address,
          data.courier,
          data.courier_name,
          data.courier_fee_cents,
          nonce,
          org,
          id,
          data.version,
        ),
      ...((await fieldReady(env)) ? snapshotPlaces(db, org, nonce) : []),
      db
        .prepare(
          "INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT ?,?,?,'order.delivery',? WHERE EXISTS(SELECT 1 FROM orders WHERE organization_id=? AND id=? AND mutation_id=?)",
        )
        .bind(crypto.randomUUID(), org, a.user_id, id, org, id, nonce),
    ]);
    if (!result[0].meta.changes)
      throw new HttpError(409, 'Pedido alterado. Atualize.');
    return json({ ok: true });
  }
  if ((action === 'status' || action === 'undo') && req.method === 'POST') {
    const key = keyFrom(req);
    const data =
      action === 'status'
        ? await body(req, transitionSchema)
        : await body(
            req,
            z
              .object({
                version: z.number().int().positive(),
                event_id: z.uuid(),
              })
              .strict(),
          );
    const fingerprint = await hash(
      JSON.stringify({ id, action, user: a.user_id, data }),
    );
    const repeated = await db
      .prepare(
        'SELECT id,request_hash FROM order_status_events WHERE organization_id=? AND request_key=?',
      )
      .bind(org, key)
      .first<{ id: string; request_hash: string }>();
    if (repeated) {
      if (repeated.request_hash !== fingerprint)
        throw new HttpError(409, 'Chave já utilizada.');
      return json({ event_id: repeated.id });
    }
    let target: Status,
      reason: string,
      undoOf: string | null = null;
    if (action === 'undo') {
      const undo = data as { version: number; event_id: string };
      const event = await db
        .prepare(
          'SELECT * FROM order_status_events WHERE organization_id=? AND order_id=? AND id=?',
        )
        .bind(org, id, undo.event_id)
        .first<Row>();
      if (
        !event ||
        event.user_id !== a.user_id ||
        !['out_for_delivery', 'ready'].includes(String(event.from_status)) ||
        event.to_status !== order.status ||
        event.order_version !== order.version ||
        !['delivered', 'picked_up'].includes(String(event.to_status)) ||
        Number(event.created_at) < Math.floor(Date.now() / 1000) - UNDO_SECONDS
      )
        throw new HttpError(
          409,
          'A janela para desfazer terminou ou o pedido foi alterado.',
        );
      target = event.from_status as Status;
      reason = `Entrega desfeita pelo operador dentro de ${UNDO_SECONDS} segundos.`;
      undoOf = String(event.id);
    } else {
      const change = data as z.infer<typeof transitionSchema>;
      target = change.to;
      reason = change.reason;
    }
    if (data.version !== order.version)
      throw new HttpError(409, 'Pedido alterado em outra sessão. Atualize.');
    if (
      action === 'status' &&
      !nextStatuses(
        order.status as Status,
        String(order.delivery_type),
      ).includes(target)
    )
      throw new HttpError(409, 'Transição de status não permitida.');
    if (await financeReady(env)) {
      if (
        action === 'undo' &&
        (await db
          .prepare(
            'SELECT 1 FROM combined_receipts WHERE organization_id=? AND status_event_id=? AND undo_id IS NULL',
          )
          .bind(org, (data as { event_id: string }).event_id)
          .first())
      )
        throw new HttpError(409, 'Use Desfazer entrega e recebimento no Hoje.');
      if (target === 'cancelled') {
        const paid = await db
          .prepare(
            "SELECT COALESCE(SUM(CASE WHEN e.kind='reversal' THEN -p.amount_cents ELSE p.amount_cents END),0) AS cents FROM payment_allocations p JOIN payment_events e ON e.organization_id=p.organization_id AND e.id=p.event_id WHERE p.organization_id=? AND p.order_id=?",
          )
          .bind(org, id)
          .first<{ cents: number }>();
        if ((paid?.cents ?? 0) > 0)
          throw new HttpError(
            409,
            'Estorne os recebimentos antes de cancelar.',
          );
      }
      if (
        action === 'undo' &&
        (await db
          .prepare(
            'SELECT 1 FROM closing_orders WHERE organization_id=? AND order_id=?',
          )
          .bind(org, id)
          .first())
      )
        throw new HttpError(409, 'Entrega já incluída em fechamento.');
    }
    if (
      target === 'awaiting_confirmation' &&
      order.status === 'confirmed' &&
      !reason.trim()
    )
      throw new HttpError(400, 'Informe o motivo da reabertura.');
    if (target === 'cancelled' && !reason.trim())
      throw new HttpError(400, 'Informe o motivo do cancelamento.');
    await validateOrderStatus(env, a, order, target);
    const eventId = crypto.randomUUID();
    const partial = 'partial' in data ? data.partial : undefined;
    if (partial && !['delivered', 'picked_up'].includes(target))
      throw new HttpError(
        400,
        'A entrega parcial só conclui entrega ou retirada.',
      );
    const adjustment = await partialChange(
      db,
      a,
      order,
      eventId,
      partial,
      undoOf,
    );
    if (partial) reason = 'Entrega parcial registrada.';
    const result = await db.batch([
      db
        .prepare(
          `UPDATE orders SET status=?,version=version+1,mutation_id=?${adjustment?.set ?? ''} WHERE organization_id=? AND id=? AND version=?${adjustment?.guards ?? ''}`,
        )
        .bind(
          target,
          eventId,
          ...(adjustment?.values ?? []),
          org,
          id,
          data.version,
          ...(adjustment?.guardArgs ?? []),
        ),
      db
        .prepare(
          'INSERT INTO order_status_events(id,organization_id,order_id,user_id,from_status,to_status,reason,order_version,request_key,request_hash,undo_of) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM orders WHERE organization_id=? AND id=? AND mutation_id=?)',
        )
        .bind(
          eventId,
          org,
          id,
          a.user_id,
          order.status,
          target,
          reason,
          Number(data.version) + 1,
          key,
          fingerprint,
          undoOf,
          org,
          id,
          eventId,
        ),
      ...(adjustment?.extra ?? []),
      db
        .prepare(
          "INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT ?,?,?,'order.status',? WHERE EXISTS(SELECT 1 FROM orders WHERE organization_id=? AND id=? AND mutation_id=?)",
        )
        .bind(crypto.randomUUID(), org, a.user_id, id, org, id, eventId),
    ]);
    if (!result[0].meta.changes)
      throw new HttpError(
        409,
        adjustment
          ? 'Pedido, pagamentos ou saldos mudaram. Atualize e confira os recebimentos.'
          : 'Pedido alterado. Atualize.',
      );
    return json({
      event_id: eventId,
      undo_seconds: ['delivered', 'picked_up'].includes(target)
        ? UNDO_SECONDS
        : 0,
    });
  }
  if (action === 'message' && req.method === 'POST') {
    const data = await body(
      req,
      z
        .object({
          kind: z.enum(
            Object.keys(templates) as [MessageKind, ...MessageKind[]],
          ),
        })
        .strict(),
    );
    const customer = await db
      .prepare('SELECT phone FROM customers WHERE organization_id=? AND id=?')
      .bind(org, order.customer_id)
      .first<{ phone: string }>();
    // Sem telefone cadastrado: a mensagem sai e o contato é escolhido no WhatsApp.
    if (
      !customer ||
      (hasPhone(customer.phone) && !/^\+[1-9]\d{7,14}$/.test(customer.phone))
    )
      throw new HttpError(400, 'Telefone do cliente inválido.');
    const originalItems = ((
      await childrenByParent(db, org, 'orders', [id])
    ).get(id) ?? []) as unknown as {
      id: string;
      quantity: number;
      product_name: string;
      variant_label: string;
      units_per_box: number;
      units_per_kit?: number;
      contains_alcohol?: number;
      components?: ComponentSnapshot[];
      kit_id?: string;
    }[];
    const partial = describePartial(
      order.partial_delivery as string | null | undefined,
    );
    const items = partial
      ? originalItems.flatMap<(typeof originalItems)[number]>((item) => {
          const quantity = partial.items[String(item.id)]?.delivered ?? 0;
          return quantity ? [{ ...item, quantity }] : [];
        })
      : originalItems;

    const custom = await db
      .prepare(
        'SELECT content FROM message_templates WHERE organization_id=? AND kind=?',
      )
      .bind(org, data.kind)
      .first<{ content: string }>();
    const date = new Date(String(order.due_at));
    const content = custom?.content ?? templates[data.kind];
    let message: string;
    try {
      message = interpolate(content, {
        cliente: String(order.customer_name),
        numero_pedido: order.number
          ? 'nº ' + String(order.number)
          : String(order.id).slice(0, 8),
        itens: items
          .map(
            (i) =>
              (i.kit_id
                ? `${i.quantity} ${i.product_name} (${i.components?.map((c) => `${c.units} ${c.product_name}`).join(' + ')})`
                : i.components?.length
                  ? `${i.quantity} caixa(s) mista(s) (${i.components.map((c, _, all) => `${c.units} ${all.every((x) => x.product_name === c.product_name) && c.variant_label ? c.variant_label : c.product_name}`).join(' + ')})`
                  : `${i.quantity} embalagem(ns) de ${i.product_name} — ${i.variant_label}`) +
              ([i, ...(i.components ?? [])].some(
                (x) =>
                  ('contains_alcohol' in x && x.contains_alcohol === 1) ||
                  containsAlcohol(
                    null,
                    String(x.product_name),
                    String(x.variant_label),
                  ),
              )
                ? ' (contém álcool)'
                : ''),
          )
          .join('; '),
        total: new Intl.NumberFormat('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        }).format(Number(order.total_cents) / 100),
        data: new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Fortaleza',
        }).format(date),
        hora: new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Fortaleza',
          hour: '2-digit',
          minute: '2-digit',
        }).format(date),
        endereco:
          order.delivery_type === 'pickup'
            ? 'retirada combinada'
            : String(order.delivery_address),
      });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (occasionLabel(order.occasion))
      message += `\nOcasião: ${occasionLabel(order.occasion)}.`;
    const replacement = exchangeLabel({
      exchange_units: Number(order.exchange_units ?? 0),
      items: items.map((item) => ({
        quantity: Number(item.quantity),
        units_per_box: Number(item.units_per_box ?? item.units_per_kit ?? 0),
      })),
    });
    if (replacement) message += '\n' + replacement + '.';
    return json({ message, phone: visiblePhone(customer.phone) });
  }
  if (action === 'contact' && req.method === 'POST') {
    const data = await body(
      req,
      z
        .object({
          kind: z.enum(['charge', ...Object.keys(templates)]),
        })
        .strict(),
    );
    const key = keyFrom(req);
    const existing = await db
      .prepare(
        'SELECT order_id,template_kind FROM contact_events WHERE organization_id=? AND request_key=?',
      )
      .bind(org, key)
      .first<{ order_id: string; template_kind: string }>();
    if (
      existing &&
      (existing.order_id !== id || existing.template_kind !== data.kind)
    )
      throw new HttpError(409, 'Chave de contato já utilizada.');
    if (!existing)
      await db.batch([
        db
          .prepare(
            'INSERT OR IGNORE INTO contact_events(id,organization_id,order_id,user_id,template_kind,request_key) VALUES(?,?,?,?,?,?)',
          )
          .bind(crypto.randomUUID(), org, id, a.user_id, data.kind, key),
        db
          .prepare(
            "INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT ?,?,?,'order.contact_recorded',? WHERE changes()=1",
          )
          .bind(crypto.randomUUID(), org, a.user_id, id),
      ]);
    return json({
      ok: true,
      notice:
        'Contato registrado manualmente. O aplicativo não comprova envio ou entrega de mensagem.',
    });
  }
  throw new HttpError(405, 'Ação não disponível.');
}
