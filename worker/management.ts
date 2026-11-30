import { partialDeliveryReady } from './ready-stock-model';
import { orderExchangeReady, prepareOrderExchange } from './order-exchange';
import { sharedDeliveryReady } from './shared-delivery';
import { readTerms } from './finance-domain';
import { feedbackReady } from './feedback';
import { developerEmails, isDeveloper } from './developers';
import { requireProductArchive } from './product-policy';
import { prospectCostsReady } from './prospect-costs';
import { visitsReady } from './visits';
import { prospectsReady, prospectsSchema, requireCustomer } from './prospects';
import { customerAddressSQL } from './customer-address';
import { weightCostingReady } from './weight-costing';
import { kitsReady } from './kits';
import {
  customerOrderFieldWrite,
  customerOrderFieldsReady,
} from './customer-order';
import {
  readKitItems,
  kitOrdersReady,
  prepareOrderKits,
  writeKitItems,
} from './kit-order-items';
import { noPhone, visiblePhone } from '../shared/phone';
import { recurringMixedSchema } from './recurring-mixed';
import { mixedReady } from './mixed';
import { attachComponents, prepareItems, writeComponents } from './mixed';
import type { ItemSnapshot } from '../shared/mixed';
import { toolsReady } from './tools-ready';
import { snapshotPlaces } from './order-places';
import { fieldReady } from './field-ready';
import { mobileReady } from './mobile-ready';
import { p1Ready } from './p1-ready';
import { financeReady } from './finance-ready';
import { orderDefaults } from './finance';
import { operationalReady } from './operational-ready';
import { z } from 'zod';
import { childrenByParent } from './listing';
import { orderNumber } from './order-number';
import { body, HttpError, json, hash, type Actor, type Env } from './security';
import {
  customerSchema,
  orderSchema,
  productSchema,
  memberSchema,
} from './schemas';

type Row = Record<string, string | number | null>;
type Snapshot = ItemSnapshot;
export async function management(req: Request, env: Env, a: Actor) {
  const original = req.clone(),
    fieldOriginal = req.clone();
  const db = env.DB!;
  const url = new URL(req.url);
  const [, , resource, id] = url.pathname.split('/');
  const org = a.organization_id;
  const audit = (action: string, entity: string) =>
    db
      .prepare(
        'INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) VALUES(?,?,?,?,?)',
      )
      .bind(crypto.randomUUID(), org, a.user_id, action, entity);
  if (resource === 'session' && req.method === 'GET')
    return json({
      environment: env.APP_ENVIRONMENT === 'teste' ? 'teste' : 'producao',
      role: a.role,
      feedback: await feedbackReady(db),
      developer: await isDeveloper(db, env, a.user_id),
      prospects: await prospectsReady(env),
      visits: await visitsReady(env),
      prospect_followup: await prospectCostsReady(env),
      weight_costing: await weightCostingReady(db),
      customer_orders: await customerOrderFieldsReady(db),
      kit_orders: await kitOrdersReady(db),
      order_exchange: await orderExchangeReady(db),
      partial_delivery: await partialDeliveryReady(db),
      kit_recurring: await kitOrdersReady(db, 'recurring'),
      mixed: await mixedReady(env),
      recurring_mixed:
        env.MIXED_BOXES_ENABLED === 'true' && (await recurringMixedSchema(db)),
      operations: await operationalReady(env),
      shared_delivery: await sharedDeliveryReady(db),
      finance: await financeReady(env),
      p1: await p1Ready(env),
      tools: await toolsReady(env),
      mobile: await mobileReady(env),
      field: await fieldReady(env),
      user_id: a.user_id,
      organization_id: a.organization_id,
    });
  if (resource === 'members') {
    if (a.role !== 'owner')
      throw new HttpError(403, 'Somente o administrador gerencia acessos.');
    if (req.method === 'GET') {
      const developers = developerEmails(env);
      return json(
        (
          await db
            .prepare(
              'SELECT email,role FROM authorized_emails WHERE organization_id=? ORDER BY email',
            )
            .bind(org)
            .all<{ email: string; role: string }>()
        ).results.map((m) => ({
          ...m,
          developer: developers.includes(m.email.toLowerCase()),
        })),
      );
    }
    if (req.method === 'POST') {
      const data = await body(req, memberSchema);
      // Alterações em acessos existentes exigem procedimento administrativo separado.
      try {
        await db.batch([
          db
            .prepare(
              'INSERT INTO authorized_emails(email,organization_id,role) VALUES(?,?,?)',
            )
            .bind(data.email, org, data.role),
          audit('member.authorized', crypto.randomUUID()),
        ]);
      } catch {
        throw new HttpError(409, 'Endereço já autorizado.');
      }
      return json({ ok: true }, 201);
    }
  }
  if (resource === 'dashboard' && req.method === 'GET') {
    const summary = await db
      .prepare(
        "SELECT COUNT(CASE WHEN status='draft' THEN 1 END) AS orders_count, COALESCE(SUM(CASE WHEN status='draft' THEN total_cents ELSE 0 END),0) AS total_cents, COALESCE(SUM(CASE WHEN status IN ('confirmed','in_production','ready','out_for_delivery') THEN total_cents ELSE 0 END),0) AS expected_cents,COALESCE(SUM(CASE WHEN status IN ('delivered','picked_up') THEN total_cents ELSE 0 END),0) AS delivered_cents FROM orders WHERE organization_id=? AND active=1",
      )
      .bind(org)
      .first();
    const upcoming = (
      await db
        .prepare(
          "SELECT id,customer_name,due_at,total_cents FROM orders WHERE organization_id=? AND active=1 AND status<>'cancelled' AND due_at>=? ORDER BY due_at LIMIT 10",
        )
        .bind(org, new Date().toISOString())
        .all()
    ).results;
    return json({ summary, upcoming });
  }
  if (!['customers', 'products', 'orders'].includes(resource))
    throw new HttpError(404, 'Não encontrado.');
  if (id && !z.uuid().safeParse(id).success)
    throw new HttpError(404, 'Não encontrado.');
  if (req.method === 'GET') {
    const search = (url.searchParams.get('q') || '').slice(0, 120);
    const hasProspects =
      resource === 'customers' && (await prospectsSchema(db));
    const canProspect =
      resource === 'customers' &&
      env.PROSPECTS_ENABLED === 'true' &&
      hasProspects;
    const kind = resource === 'customers' ? url.searchParams.get('kind') : null;
    if (kind && !canProspect) throw new HttpError(404, 'Não encontrado.');
    if (kind && !['customer', 'prospect', 'all'].includes(kind))
      throw new HttpError(400, 'Filtro inválido.');
    const kindFilter =
      hasProspects && !id && kind !== 'all'
        ? ` AND kind='${kind === 'prospect' ? 'prospect' : 'customer'}'`
        : '';
    const prospectSelect = canProspect
      ? ',(SELECT p.data FROM prospect_details p WHERE p.organization_id=customers.organization_id AND p.customer_id=customers.id) AS prospect_data'
      : '';

    // LIKE sempre parametrizado; % e _ são caracteres de busca, não SQL.
    const field = resource === 'orders' ? 'customer_name' : 'name';
    const status =
      url.searchParams.get('active') === 'all' ? '' : ' AND active=1';
    const rows = (
      await db
        .prepare(
          `SELECT *${resource === 'orders' ? ',' + orderNumber('orders') : prospectSelect} FROM ${resource} WHERE organization_id=?${id ? ' AND id=?' : ''}${status}${kindFilter} AND ${resource === 'customers' ? "(name LIKE ? OR (phone LIKE '+%' AND phone LIKE ?))" : `${field} LIKE ?`} ORDER BY ${resource === 'orders' ? 'due_at DESC' : 'name'} LIMIT 200`,
        )
        .bind(
          org,
          ...(id ? [id] : []),
          `%${search}%`,
          ...(resource === 'customers' ? [`%${search}%`] : []),
        )
        .all<Row>()
    ).results;
    // Os 200 pedidos mais recentes, devolvidos em ordem crescente de data.
    if (resource === 'orders') rows.reverse();
    for (const row of rows) {
      if (resource === 'customers') {
        row.phone = visiblePhone(row.phone);
        if (canProspect && row.prospect_data)
          row.prospect = JSON.parse(String(row.prospect_data));
        delete row.prospect_data;
      }
      delete row.mutation_id;
      delete row.request_hash;
      delete row.request_key;
      delete row.create_key;
      delete row.create_hash;
    }
    const children =
      resource === 'customers'
        ? null
        : await childrenByParent(
            db,
            org,
            resource as 'products' | 'orders',
            rows.map((row) => String(row.id)),
          );
    const extended = rows.map((row) => ({
      ...row,
      ...(children
        ? {
            [resource === 'products' ? 'variants' : 'items']:
              children.get(String(row.id)) ?? [],
          }
        : {}),
    }));
    if (id && !rows.length) throw new HttpError(404, 'Não encontrado.');
    if (id && resource === 'orders' && (await financeReady(env))) {
      const terms = await db
        .prepare(
          'SELECT data FROM order_terms WHERE organization_id=? AND order_id=?',
        )
        .bind(org, id)
        .first<{ data: string }>();
      return json({ ...extended[0], terms: readTerms(terms?.data) });
    }
    return json(id ? extended[0] : extended);
  }
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'DELETE')
    throw new HttpError(405, 'Método não permitido.');
  if ((req.method === 'POST') === !!id)
    throw new HttpError(405, 'Método não permitido.');
  let createKey: string | null = null;
  let createHash: string | null = null;
  if (req.method === 'POST' && resource !== 'orders') {
    createKey = req.headers.get('Idempotency-Key');
    if (!z.uuid().safeParse(createKey).success)
      throw new HttpError(400, 'Chave de repetição inválida.');
    createHash = await hash(
      JSON.stringify(await body(req.clone(), z.unknown())),
    );
    const repeated = await db
      .prepare(
        `SELECT id,create_hash FROM ${resource} WHERE organization_id=? AND create_key=?`,
      )
      .bind(org, createKey)
      .first<{ id: string; create_hash: string }>();
    if (repeated) {
      if (repeated.create_hash !== createHash)
        throw new HttpError(409, 'Chave já utilizada para outro registro.');
      return json({ id: repeated.id });
    }
  }
  const previous = id
    ? await db
        .prepare(`SELECT * FROM ${resource} WHERE organization_id=? AND id=?`)
        .bind(org, id)
        .first<Row>()
    : null;
  if (id && !previous) throw new HttpError(404, 'Não encontrado.');
  if (
    resource === 'orders' &&
    previous &&
    !['draft', 'awaiting_confirmation'].includes(String(previous.status))
  )
    throw new HttpError(
      409,
      'Pedido confirmado ou encerrado: use as ações de status.',
    );
  const entityId = id || crypto.randomUUID();
  const mutation = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [];
  const guard = `EXISTS (SELECT 1 FROM ${resource} WHERE organization_id=? AND id=? AND mutation_id=?)`;
  const guardArgs = [org, entityId, mutation];
  if (
    resource === 'orders' &&
    req.method === 'DELETE' &&
    (await financeReady(env))
  ) {
    const paid = await db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN e.kind='reversal' THEN -p.amount_cents ELSE p.amount_cents END),0) AS cents FROM payment_allocations p JOIN payment_events e ON e.organization_id=p.organization_id AND e.id=p.event_id WHERE p.organization_id=? AND p.order_id=?",
      )
      .bind(org, id)
      .first<{ cents: number }>();
    if ((paid?.cents ?? 0) > 0)
      throw new HttpError(409, 'Estorne os recebimentos antes de arquivar.');
  }
  if (req.method === 'DELETE') {
    if (resource === 'products') requireProductArchive(a.role);
    const data = await body(
      req,
      z.object({ version: z.number().int().positive() }).strict(),
    );
    if (previous!.version !== data.version)
      throw new HttpError(
        409,
        'Registro alterado em outra sessão. Atualize a página.',
      );
    statements.push(
      db
        .prepare(
          `UPDATE ${resource} SET active=0,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?`,
        )
        .bind(mutation, org, entityId, data.version),
    );
  } else if (resource === 'customers') {
    const d = await body(req, customerSchema);
    if (d.site && !id && d.site.version !== 0)
      throw new HttpError(400, 'Novo local começa com versão zero.');
    if (d.site && !(await fieldReady(env)))
      throw new HttpError(503, 'Localização ainda não ativada.');
    if (id && d.version !== previous!.version)
      throw new HttpError(409, 'Cliente alterado em outra sessão. Atualize.');
    statements.push(
      id
        ? db
            .prepare(
              'UPDATE customers SET name=?,phone=?,email=?,notes=?,active=?,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?' +
                (d.site
                  ? ' AND COALESCE((SELECT version FROM customer_sites WHERE organization_id=? AND id=?),0)=?'
                  : ''),
            )
            .bind(
              d.name,
              d.phone || noPhone(entityId),
              d.email,
              d.notes,
              +d.active,
              mutation,
              org,
              entityId,
              d.version,
              ...(d.site ? [org, entityId, d.site.version] : []),
            )
        : db
            .prepare(
              'INSERT INTO customers(id,organization_id,name,phone,email,notes,active,mutation_id,create_key,create_hash) VALUES(?,?,?,?,?,?,?,?,?,?)',
            )
            .bind(
              entityId,
              org,
              d.name,
              d.phone || noPhone(entityId),
              d.email,
              d.notes,
              +d.active,
              mutation,
              createKey,
              createHash,
            ),
    );

    statements.push(
      ...(await customerOrderFieldWrite(
        db,
        org,
        entityId,
        mutation,
        'customer_type',
        d.customer_type,
      )),
    );

    if (d.site)
      statements.push(
        db
          .prepare(
            `INSERT INTO customer_sites(organization_id,id,data,version,mutation_id) SELECT ?,?,?,1,? WHERE ${guard} ON CONFLICT(organization_id,id) DO UPDATE SET data=excluded.data,version=customer_sites.version+1,mutation_id=excluded.mutation_id`,
          )
          .bind(
            org,
            entityId,
            JSON.stringify(d.site.data),
            mutation,
            ...guardArgs,
          ),
      );
  } else if (resource === 'products') {
    const d = await body(req, productSchema);
    if (!d.active && (!previous || previous.active))
      requireProductArchive(a.role);
    if (!d.variants.length && (!(await p1Ready(env)) || !(await kitsReady(db))))
      throw new HttpError(
        503,
        'Cadastro de sabor sem embalagem requer o catálogo de kits ativo.',
      );
    if (id && d.version !== previous!.version)
      throw new HttpError(409, 'Produto alterado em outra sessão. Atualize.');
    const existing = id
      ? (
          await db
            .prepare(
              'SELECT id FROM product_variants WHERE organization_id=? AND product_id=?',
            )
            .bind(org, id)
            .all<{ id: string }>()
        ).results
      : [];
    if (d.variants.some((v) => v.id && !existing.some((e) => e.id === v.id)))
      throw new HttpError(400, 'Variante não pertence a este produto.');
    statements.push(
      id
        ? db
            .prepare(
              'UPDATE products SET name=?,description=?,active=?,version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?',
            )
            .bind(
              d.name,
              d.description,
              +d.active,
              mutation,
              org,
              entityId,
              d.version,
            )
        : db
            .prepare(
              'INSERT INTO products(id,organization_id,name,description,active,mutation_id,create_key,create_hash) VALUES(?,?,?,?,?,?,?,?)',
            )
            .bind(
              entityId,
              org,
              d.name,
              d.description,
              +d.active,
              mutation,
              createKey,
              createHash,
            ),
    );
    statements.push(
      db
        .prepare(
          `UPDATE product_variants SET active=0 WHERE organization_id=? AND product_id=? AND ${guard}`,
        )
        .bind(org, entityId, ...guardArgs),
    );
    const photos = await mobileReady(env);
    if (
      (d.photo_key !== undefined ||
        d.variants.some((v) => v.photo_key !== undefined)) &&
      !photos
    )
      throw new HttpError(503, 'Fotos do pedido aguardam ativação.');
    if (photos && d.photo_key !== undefined)
      statements.push(
        db
          .prepare(
            `UPDATE products SET photo_key=? WHERE organization_id=? AND id=? AND ${guard}`,
          )
          .bind(d.photo_key, org, entityId, ...guardArgs),
      );
    for (const v of d.variants) {
      const variantId = v.id || crypto.randomUUID();
      if (v.id)
        statements.push(
          db
            .prepare(
              `UPDATE product_variants SET label=?,weight_grams=?,units_per_box=?,price_cents=?,active=? WHERE organization_id=? AND product_id=? AND id=? AND ${guard}`,
            )
            .bind(
              v.label,
              v.weight_grams,
              v.units_per_box,
              v.price_cents,
              +v.active,
              org,
              entityId,
              v.id,
              ...guardArgs,
            ),
        );
      else
        statements.push(
          db
            .prepare(
              `INSERT INTO product_variants(id,organization_id,product_id,label,weight_grams,units_per_box,price_cents,active) SELECT ?,?,?,?,?,?,?,? WHERE ${guard}`,
            )
            .bind(
              variantId,
              org,
              entityId,
              v.label,
              v.weight_grams,
              v.units_per_box,
              v.price_cents,
              +v.active,
              ...guardArgs,
            ),
        );
      if (photos && v.photo_key !== undefined)
        statements.push(
          db
            .prepare(
              `UPDATE product_variants SET photo_key=? WHERE organization_id=? AND product_id=? AND id=? AND ${guard}`,
            )
            .bind(v.photo_key, org, entityId, variantId, ...guardArgs),
        );
    }
  } else {
    const d = await body(req, orderSchema);
    if (id && d.version !== previous!.version)
      throw new HttpError(409, 'Pedido alterado em outra sessão. Atualize.');
    const requestKey = id
      ? String(previous!.request_key)
      : req.headers.get('Idempotency-Key');
    if (!requestKey || !z.uuid().safeParse(requestKey).success)
      throw new HttpError(400, 'Chave de repetição inválida.');
    const fingerprint = await hash(JSON.stringify(d));
    if (!id) {
      const repeated = await db
        .prepare(
          'SELECT id,request_hash FROM orders WHERE organization_id=? AND request_key=?',
        )
        .bind(org, requestKey)
        .first<{ id: string; request_hash: string }>();
      if (repeated) {
        if (repeated.request_hash !== fingerprint)
          throw new HttpError(409, 'Chave já utilizada para outro pedido.');
        return json({ id: repeated.id }, 200);
      }
    }
    const customer = await db
      .prepare(
        'SELECT * FROM customers WHERE organization_id=? AND id=? AND active=1',
      )
      .bind(org, d.customer_id)
      .first<{ name: string; kind?: string }>();
    requireCustomer(customer);
    if (!customer)
      throw new HttpError(
        400,
        'Selecione um cliente ativo da sua organização.',
      );
    const old = id
      ? (
          await db
            .prepare(
              'SELECT * FROM order_items WHERE organization_id=? AND order_id=?',
            )
            .bind(org, id)
            .all<Snapshot>()
        ).results
      : [];
    const oldKits = id ? await readKitItems(db, org, [id]) : [];
    if (oldKits.length && d.kit_items === undefined)
      throw new HttpError(
        409,
        'Este pedido contém kits. Abra um editor com suporte a kits.',
      );
    if (
      d.kit_items?.some((i) => i.components.length > 1) &&
      env.MIXED_BOXES_ENABLED !== 'true'
    )
      throw new HttpError(503, 'Caixas Mistas ainda não ativadas.');
    if (d.kit_items?.length && !(await p1Ready(env)))
      throw new HttpError(503, 'Kits ainda não ativados.');
    const kitItems = await prepareOrderKits(
      db,
      org,
      d.kit_items ?? [],
      oldKits,
    );
    await attachComponents(db, org, old);
    const items = await prepareItems(
      env,
      org,
      d.items,
      old,
      d.composition_version,
    );
    const exchange = await prepareOrderExchange(
      db,
      d.exchange_units ?? Number(previous?.exchange_units ?? 0),
      items,
      !!(d.exchange_units || previous?.exchange_units),
    );
    const gross = [...items, ...kitItems].reduce(
      (sum, i) => sum + i.quantity * i.unit_price_cents,
      0,
    );
    if (!Number.isSafeInteger(gross) || gross > 1000000000)
      throw new HttpError(400, 'Total excede o limite permitido.');
    const total = gross - exchange.discount;
    const financial = await financeReady(env);
    if (financial && id) {
      if (
        d.customer_id !== previous!.customer_id &&
        (await db
          .prepare(
            'SELECT 1 FROM payment_allocations WHERE organization_id=? AND order_id=? LIMIT 1',
          )
          .bind(org, id)
          .first())
      )
        throw new HttpError(
          409,
          'Pedido com histórico financeiro não pode trocar de cliente.',
        );

      const paid = await db
        .prepare(
          "SELECT COALESCE(SUM(CASE WHEN e.kind='reversal' THEN -p.amount_cents ELSE p.amount_cents END),0) AS cents FROM payment_allocations p JOIN payment_events e ON e.organization_id=p.organization_id AND e.id=p.event_id WHERE p.organization_id=? AND p.order_id=?",
        )
        .bind(org, id)
        .first<{ cents: number }>();
      if (total < (paid?.cents ?? 0))
        throw new HttpError(
          409,
          'Total menor que os recebimentos. Estorne o recebimento antes de reduzir.',
        );
    }
    const name =
      id && d.customer_id === previous!.customer_id
        ? previous!.customer_name
        : customer.name;
    statements.push(
      id
        ? db
            .prepare(
              `UPDATE orders SET customer_id=?,customer_name=?,due_at=?,notes=?,total_cents=?${exchange.update},version=version+1,mutation_id=? WHERE organization_id=? AND id=? AND version=?`,
            )
            .bind(
              d.customer_id,
              name,
              d.due_at,
              d.notes,
              total,
              ...exchange.values,
              mutation,
              org,
              entityId,
              d.version,
            )
        : db
            .prepare(
              `INSERT INTO orders(id,organization_id,customer_id,customer_name,due_at,notes,total_cents,request_key,request_hash,mutation_id${exchange.columns}) VALUES(?,?,?,?,?,?,?,?,?,?${exchange.placeholders})`,
            )
            .bind(
              entityId,
              org,
              d.customer_id,
              name,
              d.due_at,
              d.notes,
              total,
              requestKey,
              fingerprint,
              mutation,
              ...exchange.values,
            ),
    );
    statements.push(
      ...(await customerOrderFieldWrite(
        db,
        org,
        entityId,
        mutation,
        'occasion',
        d.occasion,
      )),
    );
    statements.push(
      db
        .prepare(
          `DELETE FROM order_items WHERE organization_id=? AND order_id=? AND ${guard}`,
        )
        .bind(org, entityId, ...guardArgs),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO order_items(id,organization_id,order_id,variant_id,product_name,variant_label,weight_grams,units_per_box,unit_price_cents,quantity) SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.variant_id'),json_extract(value,'$.product_name'),json_extract(value,'$.variant_label'),json_extract(value,'$.weight_grams'),json_extract(value,'$.units_per_box'),json_extract(value,'$.unit_price_cents'),json_extract(value,'$.quantity') FROM json_each(?) WHERE ${guard}`,
        )
        .bind(org, entityId, JSON.stringify(items), ...guardArgs),
      ...writeComponents(db, org, items, guard, guardArgs),
      ...(kitItems.length || oldKits.length
        ? writeKitItems(db, org, entityId, kitItems, guard, guardArgs)
        : []),
    );
  }
  if (
    resource === 'orders' &&
    req.method !== 'DELETE' &&
    (await financeReady(env))
  ) {
    const d = await body(original, orderSchema);
    if (!id || d.customer_id !== previous!.customer_id) {
      if (id)
        statements.push(
          db
            .prepare(
              `DELETE FROM order_terms WHERE organization_id=? AND order_id=? AND ${guard}`,
            )
            .bind(org, id, ...guardArgs),
        );
      statements.push(
        ...orderDefaults(
          db,
          org,
          entityId,
          d.customer_id,
          mutation,
          await fieldReady(env),
        ),
      );
    }
    if (!id && d.template_id) {
      const plan = await db
        .prepare(
          'SELECT id FROM recurring_templates WHERE organization_id=? AND id=? AND customer_id=? AND active=1',
        )
        .bind(org, d.template_id, d.customer_id)
        .first();
      if (!plan)
        throw new HttpError(
          400,
          'Modelo não pertence ao cliente ou está inativo.',
        );
      statements.push(
        db
          .prepare(
            `UPDATE orders SET delivery_type=t.delivery_type,delivery_address=CASE WHEN trim(t.delivery_address)<>'' THEN t.delivery_address ELSE orders.delivery_address END,courier=t.courier,courier_name=t.courier_name,courier_fee_cents=t.courier_fee_cents FROM recurring_templates t WHERE t.organization_id=? AND t.id=? AND orders.organization_id=? AND orders.id=? AND orders.mutation_id=?`,
          )
          .bind(org, d.template_id, org, entityId, mutation),
      );
    }
  }
  if (
    resource === 'orders' &&
    req.method !== 'DELETE' &&
    (await fieldReady(env))
  ) {
    if (!id) {
      const d = await body(fieldOriginal, orderSchema);
      if (!d.template_id)
        statements.push(
          db
            .prepare(
              `UPDATE orders SET delivery_address=${customerAddressSQL(true, await financeReady(env))} WHERE organization_id=? AND id=? AND mutation_id=?`,
            )
            .bind(org, entityId, mutation),
        );
    }
    statements.push(...snapshotPlaces(db, org, mutation));
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO audit_events(id,organization_id,user_id,action,entity_id) SELECT ?,?,?,?,? WHERE ${guard}`,
      )
      .bind(
        crypto.randomUUID(),
        org,
        a.user_id,
        `${resource}.${req.method.toLowerCase()}`,
        entityId,
        ...guardArgs,
      ),
  );
  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed'))
      throw new HttpError(
        409,
        'Registro duplicado. Atualize a lista antes de repetir.',
      );
    throw error;
  }
  if (results[0].meta.changes === 0)
    throw new HttpError(409, 'Registro alterado em outra sessão. Atualize.');
  return json({ id: entityId }, id ? 200 : 201);
}
