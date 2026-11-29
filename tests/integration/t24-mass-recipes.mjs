import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fortalezaDay } from '../../shared/workday.ts';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';

const t = await runtime({
  migrationLimit: 32,
  schemaCacheSeconds: 0,
  financeEnabled: true,
  p1Enabled: true,
  mobileEnabled: true,
  mixedEnabled: true,
  toolsEnabled: true,
});
try {
  const { call, owner, operator, outside, variant, customer, makeOrder } =
    await demoProject(t);
  const day = fortalezaDay();
  const { id: ingredient } = await call('p1/supplies', {
    name: 'Insumo DEMONSTRAÇÃO',
    unit: 'g',
    pack_quantity_milli: 800000,
    pack_cost_cents: 1000,
  });
  const { id: topping } = await call('p1/supplies', {
    name: 'Confeito DEMONSTRAÇÃO',
    unit: 'g',
    pack_quantity_milli: 100000,
    pack_cost_cents: 200,
  });
  const base = {
    name: 'Sabor DEMONSTRAÇÃO',
    variant_id: variant,
    yield_units: 4,
    packaging_cents: 0,
    labor_cents: 0,
    overhead_cents: 0,
    margin_bps: 0,
    unmeasured_bps: 0,
    components: [
      { supply_id: topping, quantity_milli: 2000, quantity_basis: 'unit' },
    ],
  };
  const mass = {
    ...base,
    name: 'Massa DEMONSTRAÇÃO',
    variant_id: null,
    kind: 'mass',
    yield_units: 1,
    yield_grams_milli: 800000,
    components: [{ supply_id: ingredient, quantity_milli: 800000 }],
  };
  const { id: flavorId } = await call('p1/recipes', base);
  const save = (data, cookie, id) =>
    t.request('p1/recipes' + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST',
      data,
      cookie,
      key: crypto.randomUUID(),
    });
  const read = async (id) =>
    (await call('p1/recipes', undefined, 'GET', operator)).items.find(
      (r) => r.id === id,
    );
  assert.equal((await save(mass, owner)).status, 409);
  assert.equal((await read(flavorId)).kind, 'flavor');
  const sql = await readFile(
    'database/migrations/0033_mass_recipes.sql',
    'utf8',
  );
  await t.db.exec(sql.replace(/--[^\n]*/g, '').replaceAll('\n', ' '));
  assert.equal((await read(flavorId)).components[0].quantity_basis, 'unit');
  assert.equal((await save(mass, operator)).status, 403);
  assert.equal((await save(mass)).status, 401);
  const { id } = await call('p1/recipes', mass);
  assert.equal((await read(id)).mass_cost_cents, 1000);
  const nested = {
    mass_recipe_id: id,
    quantity_milli: 10000,
    quantity_basis: 'unit',
  };
  assert.equal(
    (await save({ ...mass, components: [nested] }, owner)).status,
    400,
  );
  assert.equal(
    (
      await save(
        { ...base, components: [{ ...nested, supply_id: topping }] },
        owner,
      )
    ).status,
    400,
  );
  assert.equal(
    (await save({ ...base, components: [nested] }, owner, id)).status,
    400,
  );
  assert.equal((await save({ ...mass, version: 1 }, outside, id)).status, 404);
  assert.equal(
    (
      await save(
        {
          ...base,
          version: 1,
          components: [{ ...nested, mass_recipe_id: flavorId }],
        },
        owner,
        flavorId,
      )
    ).status,
    409,
  );
  const flavor = {
    ...base,
    version: 1,
    components: [...base.components, nested],
  };
  await call('p1/recipes/' + flavorId, flavor, 'PUT');
  assert.equal((await read(flavorId)).estimate.total_cents, 66);
  assert.equal((await save(flavor, owner, flavorId)).status, 409);
  await assert.rejects(
    t.db
      .prepare('DELETE FROM recipes WHERE organization_id=? AND id=?')
      .bind(t.org, id)
      .run(),
    /FOREIGN KEY/,
  );
  await assert.rejects(
    t.db
      .prepare(
        'INSERT INTO recipe_components(organization_id,recipe_id,mass_recipe_id,quantity_milli) VALUES(?,?,?,1)',
      )
      .bind(t.org, id, id)
      .run(),
    /invalid mass/,
  );

  const date = day + 'T13:00:00.000Z';
  const normal = await makeOrder(date, 2);
  const catalog = await call('products', undefined, 'GET');
  const product = catalog.find((p) => p.variants.some((v) => v.id === variant));
  const { id: box } = await call('p1/supplies', {
    name: 'Caixa fictícia',
    unit: 'unit',
    pack_quantity_milli: 1000,
    pack_cost_cents: 100,
  });
  const { id: kit } = await call('p1/kits', {
    weight_grams: 10,
    dough_weight_grams: 10,
    units_per_kit: 2,
    price_cents: 1500,
    max_flavors: 1,
    packaging_supply_id: box,
  });
  const kitOrder = (
    await call('orders', {
      customer_id: customer,
      due_at: date,
      items: [],
      kit_items: [
        {
          kit_id: kit,
          quantity: 1,
          components: [{ product_id: product.id, units: 2 }],
        },
      ],
    })
  ).id;
  await call(
    `orders/${kitOrder}/delivery`,
    { version: 1, delivery_type: 'pickup', courier: 'unassigned' },
    'PUT',
  );
  await call(`orders/${kitOrder}/status`, { version: 2, to: 'confirmed' });
  const unlinked = (
    await call('products', {
      name: 'Sem ficha DEMONSTRAÇÃO',
      variants: [
        {
          label: 'Avulso',
          weight_grams: 10,
          units_per_box: 1,
          price_cents: 150,
        },
      ],
    })
  ).id;
  const unfitted = (await call('products/' + unlinked, undefined, 'GET'))
    .variants[0].id;
  const second = (
    await call('orders', {
      customer_id: customer,
      due_at: date,
      items: [{ variant_id: unfitted, quantity: 1 }],
    })
  ).id;
  await call(
    `orders/${second}/delivery`,
    { version: 1, delivery_type: 'pickup', courier: 'unassigned' },
    'PUT',
  );
  await call(`orders/${second}/status`, { version: 2, to: 'confirmed' });

  const today = async () =>
    (await call('today?date=' + day, undefined, 'GET')).preparation[0];
  const preparing = await today();
  assert.equal(
    preparing.lines.find((x) => x.id === 'mass:' + id).quantity_milli,
    60000,
  );
  assert.equal(
    preparing.lines.find((x) => x.id === 'supply:' + topping).quantity_milli,
    12000,
  );
  assert.deepEqual(preparing.missing, ['Sem ficha: Sem ficha DEMONSTRAÇÃO']);
  const shopping = await call(
    `p1/shopping?from=${day}&to=${day}`,
    undefined,
    'GET',
  );
  assert.equal(
    shopping.items.find((i) => i.supply_id === ingredient).required_milli,
    80000,
  );
  assert.equal(
    shopping.items.find((i) => i.supply_id === topping).required_milli,
    16000,
  );
  assert.equal(
    (await call('p1/order-costs/' + normal, undefined, 'GET'))
      .estimated_cost_cents,
    68,
  );
  assert.equal(
    (await call('p1/order-costs/' + kitOrder, undefined, 'GET'))
      .estimated_cost_cents,
    134,
  );
  const { id: weight } = await call('p1/weight-recipes', {
    product_id: product.id,
    data: {
      reference_yield: 4,
      reference_dough_milli: 10000,
      reference_confirmed: true,
      mass_milli: null,
      margin_bps: 0,
      measured: [],
      components: [
        {
          supply_id: ingredient,
          group: 'dough',
          quantity_milli: 800000,
          sizes: [],
        },
      ],
    },
  });
  const weightResult = await call(
    `p1/weight-recipes/${weight}/calculate`,
    undefined,
    'GET',
  );
  assert.equal(weightResult.rows[0].mass_unit_cents, 13);
  for (const to of ['in_production', 'ready', 'picked_up']) {
    const current = await call('orders/' + normal, undefined, 'GET');
    await call('orders/' + normal + '/status', {
      version: current.version,
      to,
    });
  }
  const report = await call(
    `p1/reports.csv?format=json&from=${day}&to=${day}`,
    undefined,
    'GET',
  );
  assert.equal(report.rows[0].at(-1), 68);
  await call(
    'p1/recipes/' + id,
    { ...mass, version: 1, yield_grams_milli: 1000000 },
    'PUT',
  );
  assert.equal((await read(flavorId)).estimate.total_cents, 56);
  await call('p1/recipes/' + id, { ...mass, version: 2, active: false }, 'PUT');
  assert.equal((await read(flavorId)).estimate.total_cents, null);
  assert((await today()).missing.includes('Massa inativa: Massa DEMONSTRAÇÃO'));
  const backup = await t.request('p1/backup', { cookie: owner });
  assert.equal(backup.status, 200);
  execFileSync(
    'python3',
    [
      '-c',
      'import sqlite3,sys; db=sqlite3.connect(":memory:"); db.executescript(sys.stdin.read()); assert not list(db.execute("pragma foreign_key_check")); assert db.execute("select count(*) from recipe_components where mass_recipe_id is not null").fetchone()==(1,)',
    ],
    { input: await backup.text() },
  );
  console.log(
    'OK T24 massa e ficha, migração, papéis, CAS, ciclo, FK, custos, Hoje, kit, peso, exportação e backup.',
  );
} finally {
  await t.dispose();
}
