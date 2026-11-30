import { expect, test } from '@playwright/test';
import { fortalezaDay, shiftDay } from '../../shared/workday.ts';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';

test('T26 entrega parcial com três destinos e agenda degustação', async ({
  browser,
}, info) => {
  const t = await runtime({
    browserHTTP: true,
    financeEnabled: true,
    p1Enabled: true,
    mobileEnabled: true,
  });
  const context = await browser.newContext({
    locale: 'pt-BR',
    viewport:
      info.project.name === 'chromium-desktop'
        ? { width: 1440, height: 900 }
        : { width: 390, height: 844 },
    extraHTTPHeaders: {
      'Cf-Access-Jwt-Assertion': await t.token('owner@example.test'),
    },
  });
  try {
    const { call, variant, makeOrder } = await demoProject(t);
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
    const today = fortalezaDay();
    const id = await makeOrder(today + 'T13:00:00.000Z', 4);
    const read = () => call('orders/' + id, undefined, 'GET');
    await call(
      'orders/' + id + '/delivery',
      {
        version: (await read()).version,
        delivery_type: 'delivery',
        delivery_address: 'Local DEMONSTRAÇÃO',
        courier: 'owner',
      },
      'PUT',
    );
    for (const to of ['in_production', 'ready', 'out_for_delivery'])
      await call('orders/' + id + '/status', {
        version: (await read()).version,
        to,
      });
    const page = await context.newPage();
    await page.goto(t.url + '/api/access/start');
    const capture = async (name, target) => {
      if (
        process.env.T26_CAPTURE !== '1' ||
        info.project.name !== 'chromium-mobile'
      )
        return;
      const viewport = page.viewportSize();
      await page.setViewportSize({ ...viewport, height: 1500 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
      });
      await target.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await target.screenshot({
        path: `docs/colaboracao/capturas/t26-${name}.png`,
        animations: 'disabled',
      });
      await page.setViewportSize(viewport);
    };
    await page.goto(t.url + '/gestao');
    if (info.project.name === 'chromium-desktop')
      await page.getByText('Ações da entrega', { exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Entrega completa', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Entrega parcial', exact: true })
      .click();
    const sheet = page.getByRole('dialog', { name: 'Quanto o cliente ficou' });
    const minus = sheet.getByRole('button', {
      name: /Diminuir Produto DEMONSTRAÇÃO/,
    });
    for (let i = 0; i < 3; i++) await minus.click();
    await sheet.getByRole('button', { name: 'Dividir destinos' }).click();
    for (const name of ['Estoque', 'Perda', 'Degustação'])
      await sheet.getByRole('spinbutton', { name, exact: true }).fill('1');
    await expect(sheet.getByText('Os 6 que voltaram')).toBeVisible();
    await expect(sheet.getByText(/2 doces · R\$\s+10,00/)).toBeVisible();
    await capture('folha', sheet.locator('.sheet-body'));
    await sheet
      .getByRole('button', { name: 'Confirmar entrega parcial' })
      .click();
    await expect(
      page.getByText(/8 pedidos · 2 entregues · cobrados 2/),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Desfazer entrega/ }),
    ).toBeVisible();
    await page.goto(t.url + '/gestao/pedidos/' + id);
    await expect(page.locator('.partial-badge')).toContainText(
      '8 pedidos · 2 entregues · cobrados 2',
    );
    await capture('parcial', page.locator('.partial-badge'));
    await page.goto(t.url + '/gestao/pronta-entrega');
    await expect(
      page.getByRole('region', { name: 'Doces prontos' }).getByRole('listitem'),
    ).toContainText('1 cx');
    await page.getByRole('button', { name: 'Registrar doces prontos' }).click();
    const produce = page.getByRole('dialog', {
      name: 'Registrar doces prontos',
    });
    await produce
      .getByRole('combobox', { name: 'Sabor e variante' })
      .selectOption(variant);
    await produce
      .getByRole('button', { name: 'Degustação', exact: true })
      .click();
    await produce.getByLabel('Quantidade', { exact: true }).fill('6');
    await produce
      .getByLabel('Agendar para (opcional)')
      .fill(shiftDay(today, 1));
    await produce.getByRole('button', { name: 'Agendar produção' }).click();
    await expect(
      page
        .getByRole('region', { name: 'Produção agendada' })
        .getByText(/Degustação · Produto DEMONSTRAÇÃO/),
    ).toBeVisible();
    await page.goto(t.url + '/gestao');
    await expect(
      page.getByText(/Degustação · Produto DEMONSTRAÇÃO/),
    ).toBeVisible();
    const prepare = page.getByRole('region', { name: 'Preparar' });
    await expect(
      prepare
        .getByRole('listitem')
        .filter({ hasText: 'Insumo DEMONSTRAÇÃO T26' }),
    ).toContainText('60 g');
    await capture(
      'degustacao',
      page
        .locator('.production-group')
        .filter({ hasText: /Degustação · Produto DEMONSTRAÇÃO/ }),
    );
    await capture('preparar', prepare);
    await page.goto(t.url + '/gestao/relatorios');
    const report = page.getByRole('region', { name: 'Degustação e perdas' });
    await expect(report.getByText('2 doces', { exact: true })).toHaveCount(2);
    await capture('relatorio', report);
  } finally {
    await context.close();
    await t.dispose();
  }
});
