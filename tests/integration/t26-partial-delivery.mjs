import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';
import { fortalezaDay, shiftDay } from '../../shared/workday.ts';
const t = await runtime({
  migrationLimit: 34,
  schemaCacheSeconds: 0,
  financeEnabled: true,
  p1Enabled: true,
  mobileEnabled: true,
  mixedEnabled: true,
  toolsEnabled: true,
});
try {
  const { call, owner, operator, outside, customer, variant } =
    await demoProject(t);
  const today = fortalezaDay();
  const { id: supply } = await call('p1/supplies', {
    name: 'Insumo DEMONSTRAÇÃO T26',
    unit: 'g',
    pack_quantity_milli: 100000,
    pack_cost_cents: 800,
  });
  await call('p1/recipes', {
    name: 'Ficha DEMONSTRAÇÃO T26',
    variant_id: variant,
    yield_units: 10,
    packaging_cents: 100,
    labor_cents: 0,
    overhead_cents: 0,
    margin_bps: 0,
    unmeasured_bps: 0,
    components: [{ supply_id: supply, quantity_milli: 100000 }],
  });
  const account = () => call('finance/customers/' + customer, undefined, 'GET');
  const profile = (await call('mobile/defaults/' + customer, undefined, 'GET'))
    .profile;
  const terms = { ...profile.terms, mode: 'next_delivery' };
  const order = (
    await call('mobile/orders', {
      customer_id: customer,
      due_at: today + 'T13:00:00Z',
      items: [{ variant_id: variant, quantity: 4 }],
      delivery: { delivery_type: 'pickup', courier: 'unassigned' },
      terms,
    })
  ).id;
  const readOrder = () => call('orders/' + order, undefined, 'GET');
  for (const to of ['in_production', 'ready'])
    await call('orders/' + order + '/status', {
      version: (await readOrder()).version,
      to,
    });
  await call(
    'orders/' + order + '/exchange',
    { version: (await readOrder()).version, exchange_units: 1 },
    'PUT',
  );
  const before = await readOrder();
  const item = before.items[0];
  const d = {
    version: before.version,
    to: 'picked_up',
    partial: [{ id: item.id, delivered: 1, stock: 1, loss: 1, sampling: 1 }],
  };
  const send = (data, cookie = operator, key = crypto.randomUUID()) =>
    t.request('orders/' + order + '/status', {
      method: 'POST',
      data,
      cookie,
      key,
    });
  assert.equal((await send(d)).status, 409);
  assert.equal(
    (await call('session', undefined, 'GET')).partial_delivery,
    false,
  );
  for (const q of ['0035_partial_delivery.sql'])
    await t.db.exec(
      (await readFile('database/migrations/' + q, 'utf8')).replaceAll(
        '\n',
        ' ',
      ),
    );
  assert.equal(
    (await call('session', undefined, 'GET')).partial_delivery,
    true,
  );
  assert.equal((await send(d, outside)).status, 404);
  assert.equal(
    (
      await send({
        ...d,
        partial: [{ ...d.partial[0], delivered: 0, stock: 2 }],
      })
    ).status,
    400,
  );
  assert.equal(
    (await send({ ...d, partial: [{ ...d.partial[0], stock: 0 }] })).status,
    400,
  );
  let result = await send(d);
  assert.equal(result.status, 200, await result.clone().text());
  let receipt = await result.json();
  const done = await readOrder();
  assert.equal(done.total_cents, 500);
  assert.equal(done.items[0].quantity, 4);
  assert.equal(JSON.parse(done.partial_delivery).delivered, 2);
  assert.equal(
    (await account()).orders.find((o) => o.id === order).balance_cents,
    500,
  );
  assert.equal(
    (await account()).orders.find((o) => o.id === order).due_on,
    null,
  );
  const report = () =>
    call(`p1/reports?from=${today}&to=${today}`, undefined, 'GET');
  const firstReport = await report();
  assert.equal(firstReport.sales_cents, 500);
  assert.equal(firstReport.sold_units, 1);
  assert.deepEqual(firstReport.sampling_and_losses, {
    samples_units: 2,
    samples_cost_cents: 180,
    partial_loss_units: 2,
    all_loss_units: 3,
  });
  const stock = () => call('p1/ready-stock', undefined, 'GET');
  assert.equal((await stock()).items[0].item.kind, 'box');
  assert.equal((await stock()).items[0].quantity, 1);
  const linked = (await stock()).events.find(
    (e) => e.reason === 'Retorno de entrega parcial',
  );
  assert.equal(linked.can_reverse, false);
  const undo = () =>
    call(
      'orders/' + order + '/undo',
      { event_id: receipt.event_id, version: done.version },
      'POST',
      operator,
    );
  await undo();
  assert.equal((await readOrder()).total_cents, 3500);
  assert.equal((await readOrder()).status, 'ready');
  assert.equal((await stock()).items.length, 0);
  assert.equal((await report()).sampling_and_losses.samples_units, 0);
  assert.equal((await report()).sampling_and_losses.all_loss_units, 0);
  assert.equal((await send(d)).status, 409);
  result = await send({ ...d, version: (await readOrder()).version });
  assert.equal(result.status, 200);
  receipt = await result.json();
  const next = (
    await call('mobile/orders', {
      customer_id: customer,
      due_at: today + 'T15:00:00Z',
      items: [{ variant_id: variant, quantity: 1 }],
      delivery: {
        delivery_type: 'delivery',
        delivery_address: 'Local DEMONSTRAÇÃO',
        courier: 'owner',
      },
      terms: null,
    })
  ).id;
  for (const to of ['in_production', 'ready', 'out_for_delivery', 'delivered'])
    await call('orders/' + next + '/status', {
      version: (await call('orders/' + next, undefined, 'GET')).version,
      to,
    });
  assert.equal(
    (await account()).orders.find((o) => o.id === order).due_on,
    today,
  );
  const msg = await call('orders/' + order + '/message', {
    kind: 'confirmation',
  });
  assert.match(msg.message, /1 embalagem/);
  const { id: plan } = await call('p1/ready-stock', {
    action: 'produce',
    destination: 'sampling',
    item: { kind: 'unit', variant_id: variant },
    quantity: 6,
    expires_on: null,
    due_on: shiftDay(today, 1),
  });
  const production = await call('today', undefined, 'GET');
  assert(
    production.production.some(
      (x) => x.name.startsWith('Degustação · ') && x.units === 6,
    ),
  );
  assert(
    production.preparation.some((x) =>
      x.lines.some((l) => l.quantity_milli === 60000),
    ),
  );
  await call('p1/ready-stock', { action: 'complete', event_id: plan });
  assert.equal((await stock()).items.length, 1);
  assert.equal((await report()).sampling_and_losses.samples_units, 8);
  await call('p1/ready-stock', {
    action: 'produce',
    item: { kind: 'unit', variant_id: variant },
    quantity: 3,
    expires_on: null,
    due_on: null,
  });
  assert.equal(
    (await stock()).items.find((x) => x.item.kind === 'unit').made_on,
    today,
  );
  const paidOrder = (
    await call('mobile/orders', {
      customer_id: customer,
      due_at: today + 'T16:00:00Z',
      items: [{ variant_id: variant, quantity: 4 }],
      delivery: { delivery_type: 'pickup', courier: 'unassigned' },
      terms: null,
    })
  ).id;
  const checkPaidOrder = () => call('orders/' + paidOrder, undefined, 'GET');
  for (const to of ['in_production', 'ready'])
    await call('orders/' + paidOrder + '/status', {
      version: (await checkPaidOrder()).version,
      to,
    });
  await call('finance/customers/' + customer + '/payments', {
    version: (await account()).version,
    order_id: paidOrder,
    kind: 'deposit',
    amount_cents: 1500,
    method: 'pix',
    paid_on: today,
  });
  const prefunded = await checkPaidOrder();
  const blocked = await t.request('orders/' + paidOrder + '/status', {
    method: 'POST',
    cookie: operator,
    key: crypto.randomUUID(),
    data: {
      version: prefunded.version,
      to: 'picked_up',
      partial: [
        {
          id: prefunded.items[0].id,
          delivered: 1,
          stock: 3,
          loss: 0,
          sampling: 0,
        },
      ],
    },
  });
  assert.equal(blocked.status, 409);
  assert.equal((await checkPaidOrder()).status, 'ready');
  assert.equal(
    (await stock()).items.find((b) => b.item.kind === 'box').quantity,
    1,
  );

  const [product] = await call('products', undefined, 'GET');
  const { id: kit } = await call('p1/kits', {
    weight_grams: 10,
    dough_weight_grams: 9,
    units_per_kit: 4,
    price_cents: 1500,
    max_flavors: 1,
  });
  const kitOrder = (
    await call('mobile/orders', {
      customer_id: customer,
      due_at: today + 'T17:00:00Z',
      items: [],
      kit_items: [
        {
          kit_id: kit,
          quantity: 2,
          components: [{ product_id: product.id, units: 4 }],
        },
      ],
      delivery: { delivery_type: 'pickup', courier: 'unassigned' },
      terms: null,
    })
  ).id;
  const getKit = () => call('orders/' + kitOrder, undefined, 'GET');
  for (const to of ['in_production', 'ready'])
    await call('orders/' + kitOrder + '/status', {
      version: (await getKit()).version,
      to,
    });
  const k = await getKit();
  const kitData = {
    version: k.version,
    to: 'picked_up',
    partial: [
      { id: k.items[0].id, delivered: 1, stock: 1, loss: 0, sampling: 0 },
    ],
  };
  const partialKit = () =>
    t.request('orders/' + kitOrder + '/status', {
      method: 'POST',
      cookie: operator,
      key: crypto.randomUUID(),
      data: kitData,
    });
  const competing = await Promise.all([partialKit(), partialKit()]);
  assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await getKit()).total_cents, 1500);
  assert.equal(
    (await stock()).items.find((b) => b.item.kind === 'kit').item.flavors[0]
      .units,
    4,
  );
  const backup = await t.request('p1/backup', { cookie: owner });
  assert.equal(backup.status, 200);
  execFileSync(
    'python3',
    [
      '-c',
      'import sqlite3,sys; d=sqlite3.connect(":memory:");d.executescript(sys.stdin.read());assert not list(d.execute("pragma foreign_key_check")); assert d.execute("select count(*) from partial_deliveries").fetchone()==(3,)',
    ],
    { input: await backup.text() },
  );
  console.log(
    'OK T26 entrega, cobrança, troca, destinos, CAS, estorno, degustação, fabricação, relatório e backup.',
  );
} finally {
  await t.dispose();
}
