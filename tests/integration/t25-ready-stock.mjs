import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fortalezaDay, shiftDay } from '../../shared/workday.ts';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';
const t = await runtime({
  migrationLimit: 33,
  schemaCacheSeconds: 0,
  financeEnabled: true,
  p1Enabled: true,
  toolsEnabled: true,
});
try {
  const { call, owner, operator, outside, variant } = await demoProject(t);
  const [product] = await call('products', undefined, 'GET');
  const today = fortalezaDay(),
    tomorrow = shiftDay(today, 1);
  const path = 'p1/ready-stock';
  const request = (
    data,
    cookie = owner,
    key = crypto.randomUUID(),
    target = path,
  ) => t.request(target, { method: 'POST', data, cookie, key });
  const read = (cookie = owner) => call(path, undefined, 'GET', cookie);
  const prod = (kind, quantity, expires_on = null, due_on = null) => ({
    action: 'produce',
    item: { kind, variant_id: variant },
    quantity,
    expires_on,
    due_on,
  });
  const reverse = (event_id) => ({
    action: 'reverse',
    event_id,
    reason: 'Estorno DEMONSTRAÇÃO',
  });
  const lot = (row) => ({ id: row.id, version: row.version });
  assert.equal((await request(prod('box', 1))).status, 503);
  assert.equal((await t.request(path, { cookie: owner })).status, 503);
  const sql = await readFile(
    'database/migrations/0034_ready_stock.sql',
    'utf8',
  );
  await t.db.exec(sql.replaceAll('\n', ' '));
  assert.equal((await t.request(path)).status, 401);
  assert.equal(
    (await request(prod('box', 1), outside, undefined, path + '/' + t.org))
      .status,
    404,
  );
  const { id: ingredient } = await call('p1/supplies', {
    name: 'Ingrediente DEMONSTRAÇÃO',
    unit: 'g',
    pack_quantity_milli: 100000,
    pack_cost_cents: 800,
  });
  const { id: box } = await call('p1/supplies', {
    name: 'Caixa DEMONSTRAÇÃO',
    unit: 'unit',
    pack_quantity_milli: 1000,
    pack_cost_cents: 50,
  });
  await call('p1/recipes', {
    name: 'Ficha DEMONSTRAÇÃO',
    variant_id: variant,
    yield_units: 10,
    packaging_cents: 100,
    labor_cents: 0,
    overhead_cents: 0,
    margin_bps: 0,
    unmeasured_bps: 0,
    components: [{ supply_id: ingredient, quantity_milli: 100000 }],
  });
  const { id: kit } = await call('p1/kits', {
    weight_grams: 10,
    dough_weight_grams: 9,
    units_per_kit: 4,
    price_cents: 500,
    max_flavors: 1,
    packaging_supply_id: box,
  });
  const kitProduction = {
    action: 'produce',
    item: {
      kind: 'kit',
      kit: {
        kit_id: kit,
        quantity: 1,
        components: [{ product_id: product.id, units: 4 }],
      },
    },
    quantity: 2,
    expires_on: null,
    due_on: tomorrow,
  };
  const plan = await call(path, kitProduction, 'POST', operator);
  assert.equal((await read()).items.length, 0);
  assert.equal((await call('today', undefined, 'GET')).production[0].units, 8);
  assert.equal(
    (await call('today', undefined, 'GET')).preparation[0].lines[0]
      .quantity_milli,
    80000,
  );
  const completed = await call(
    path,
    { action: 'complete', event_id: plan.id },
    'POST',
    operator,
  );
  assert.equal((await read()).plans.length, 0);
  assert.equal((await call('today', undefined, 'GET')).production.length, 0);
  assert.equal((await request(reverse(plan.id))).status, 409);
  await call(path, reverse(completed.id), 'POST', operator);
  assert.equal((await read()).plans.length, 1);
  await call(path, { action: 'complete', event_id: plan.id }, 'POST', operator);
  assert.equal(
    (await read()).items.find((r) => r.item.kind === 'kit').suggested_cents,
    695,
  );
  assert.equal(
    (await read()).items.find((r) => r.item.kind === 'kit').cost_cents,
    370,
  );

  const initial = await call(path, prod('box', 2, tomorrow), 'POST', operator);
  let stock = (await read()).items.find((r) => r.item.kind === 'box');
  assert.equal(stock.quantity, 2);
  assert.equal(stock.suggested_cents, 250);
  const toUnits = { action: 'repack', lot: lot(stock), quantity: 1 };
  await call(path, toUnits, 'POST', operator);
  assert.equal((await request(toUnits, operator)).status, 409);
  let individual = (await read()).items.find((r) => r.item.kind === 'unit');
  assert.equal(individual.quantity, 2);
  assert.equal(individual.expires_on, tomorrow);
  assert.equal(
    (await request({ action: 'repack', lot: lot(individual), quantity: 1 }))
      .status,
    400,
  );
  assert.equal(
    (await request(reverse(initial.id))).status,
    409,
    'não estorna se deixaria negativo',
  );
  await call(
    path,
    { action: 'repack', lot: lot(individual), quantity: 2 },
    'POST',
    operator,
  );
  assert.equal(
    (await read()).items.some((r) => r.item.kind === 'unit'),
    false,
  );
  stock = (await read()).items.find((r) => r.item.kind === 'box');
  assert.equal(stock.quantity, 2);
  await call(
    path,
    { action: 'repack', lot: lot(stock), quantity: 1 },
    'POST',
    operator,
  );
  individual = (await read()).items.find((r) => r.item.kind === 'unit');
  stock = (await read()).items.find((r) => r.item.kind === 'box');
  assert.equal((await request(reverse(initial.id), outside)).status, 404);
  const sale = {
    action: 'sale',
    lines: [{ ...lot(individual), quantity: 1 }],
    gross_cents: 200,
    external_number: 'DEMO-25',
  };
  assert.equal(
    (
      await request(
        { ...sale, lines: [...sale.lines, { ...lot(stock), quantity: 2 }] },
        operator,
      )
    ).status,
    409,
  );
  assert.deepEqual(
    (await read()).items.find((r) => r.id === individual.id),
    individual,
  );
  assert.deepEqual(
    (await read()).items.find((r) => r.id === stock.id),
    stock,
  );
  const results = await Promise.all([
    request(sale, operator),
    request(sale, operator),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const sold = await results.find((r) => r.ok).json();
  const report = async () =>
    call(`p1/reports?from=${today}&to=${today}`, undefined, 'GET');
  assert.deepEqual((await report()).ready_channel, {
    orders: 1,
    units: 1,
    gross_cents: 200,
    commission_cents: 56,
    profit_cents: 64,
    loss_units: 0,
  });
  const exportResult = await call(
    `p1/reports.csv?format=json&kind=ifood&from=${today}&to=${today}`,
    undefined,
    'GET',
  );
  assert.deepEqual(exportResult.rows, [[1, 1, 200, 56, 64, 0]]);
  assert.equal((await report()).orders_count, 0);
  assert.equal((await report()).receivable_cents, 0);
  await call(path, reverse(sold.id), 'POST', operator);
  assert.equal((await report()).ready_channel.orders, 0);
  assert.equal((await request(reverse(sold.id), operator)).status, 409);
  individual = (await read()).items.find((r) => r.item.kind === 'unit');
  const newSale = { ...sale, lines: [{ ...lot(individual), quantity: 1 }] };
  const key = crypto.randomUUID();
  const a = await call(path, newSale, 'POST', owner, key);
  const b = await call(path, newSale, 'POST', owner, key);
  assert.deepEqual(a, b);
  assert.equal((await request(reverse(a.id), operator)).status, 403);
  stock = (await read()).items.find((r) => r.item.kind === 'box');
  const loss = await call(
    path,
    {
      action: 'loss',
      lot: lot(stock),
      delta: -1,
      reason: 'Perda DEMONSTRAÇÃO',
    },
    'POST',
    operator,
  );
  assert.equal((await report()).ready_channel.loss_units, 2);
  await call(path, reverse(loss.id), 'POST', owner);
  assert.equal((await report()).ready_channel.loss_units, 0);
  await t.db
    .prepare(
      'UPDATE ready_stock SET expires_on=? WHERE organization_id=? AND id=?',
    )
    .bind(shiftDay(today, -1), t.org, individual.id)
    .run();
  individual = (await read()).items.find((r) => r.item.kind === 'unit');
  assert.equal(
    (await request({ ...sale, lines: [{ ...lot(individual), quantity: 1 }] }))
      .status,
    409,
  );
  assert.equal((await read(outside)).items.length, 0);
  const backup = await t.request('p1/backup', { cookie: owner });
  assert.equal(backup.status, 200);
  execFileSync(
    'python3',
    [
      '-c',
      'import sqlite3,sys; db=sqlite3.connect(":memory:"); db.executescript(sys.stdin.read()); assert not list(db.execute("pragma foreign_key_check")); assert db.execute("select count(*) from ready_sales").fetchone()==(2,); assert db.execute("select count(*) from ready_stock where quantity<0").fetchone()==(0,)',
    ],
    { input: await backup.text() },
  );
  console.log(
    'OK T25 produção, agendamento, kit, troca, venda, relatórios, lote vencido, concorrência, estorno, papéis e restauração.',
  );
} finally {
  await t.dispose();
}
