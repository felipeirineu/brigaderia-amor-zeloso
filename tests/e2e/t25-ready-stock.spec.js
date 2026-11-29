import { expect, test } from '@playwright/test';
import { fortalezaDay, shiftDay } from '../../shared/workday.ts';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';

test('T25 registra produção, trocas, venda e perda de pronta-entrega', async ({
  browser,
}, info) => {
  const t = await runtime({
    browserHTTP: true,
    financeEnabled: true,
    p1Enabled: true,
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
    const { call, variant } = await demoProject(t);
    const { id: supply } = await call('p1/supplies', {
      name: 'Insumo DEMONSTRAÇÃO pronta-entrega',
      unit: 'g',
      pack_quantity_milli: 100000,
      pack_cost_cents: 800,
    });
    await call('p1/recipes', {
      name: 'Ficha DEMONSTRAÇÃO pronta-entrega',
      variant_id: variant,
      yield_units: 10,
      packaging_cents: 100,
      labor_cents: 0,
      overhead_cents: 0,
      margin_bps: 0,
      unmeasured_bps: 0,
      components: [{ supply_id: supply, quantity_milli: 100000 }],
    });
    const tomorrow = shiftDay(fortalezaDay(), 1);
    const page = await context.newPage();
    await page.goto(t.url + '/api/access/start');
    await page.goto(t.url + '/gestao/mais');
    await page
      .getByRole('link', { name: 'Pronta-entrega', exact: true })
      .click();
    async function capture(name, target) {
      if (
        process.env.T25_CAPTURE !== '1' ||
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
        path: `docs/colaboracao/capturas/t25-${name}.png`,
        animations: 'disabled',
      });
      await page.setViewportSize(viewport);
    }
    const formWithTitle = (title) =>
      page.locator('form').filter({
        has: page.getByRole('heading', { name: title, exact: true }),
      });
    const stock = page.getByRole('region', { name: 'Doces prontos' });
    const open = stock.getByRole('button', {
      name: 'Registrar doces prontos',
      exact: true,
    });
    await expect(open).toHaveText('+ Prontos');
    await open.click();
    await expect(
      page.getByRole('dialog', { name: 'Registrar doces prontos' }),
    ).toBeVisible();
    const produce = formWithTitle('Registrar doces prontos');
    await produce
      .getByRole('combobox', { name: 'Sabor e variante' })
      .selectOption(variant);
    await produce
      .getByRole('button', { name: 'Caixa de 2', exact: true })
      .click();
    await produce.getByLabel('Quantidade', { exact: true }).fill('2');
    await produce.getByLabel('Validade (opcional)').fill(tomorrow);
    await capture('produzi', produce);
    await produce.getByRole('button', { name: 'Registrar produção' }).click();
    await expect(stock.getByRole('listitem')).toContainText(
      /Caixa de 2.*Vence amanhã.*2 cx/,
    );
    await stock
      .getByRole('button', { name: 'Trocar embalagem', exact: true })
      .click();
    const repack = formWithTitle('Trocar embalagem');
    await repack
      .getByRole('combobox', { name: 'Saldo de origem' })
      .selectOption({ index: 1 });
    await repack.getByLabel('Quantidade', { exact: true }).fill('1');
    await expect(repack.getByText(/Destino: 2 individuais/)).toBeVisible();
    await repack.getByRole('button', { name: 'Confirmar troca' }).click();
    await expect(stock.getByRole('listitem')).toHaveCount(2);
    await capture('doces-prontos', stock);
    await stock
      .getByRole('button', { name: 'Venda iFood', exact: true })
      .click();
    const sale = formWithTitle('Venda iFood');
    await sale.getByRole('button', { name: /Aumentar.*Individual/ }).click();
    await expect(sale.getByLabel('Valor do pedido no iFood (R$)')).toHaveValue(
      '1,25',
    );
    await sale.getByLabel('Nº do pedido no iFood (opcional)').fill('DEMO-T25');
    await expect(sale.getByText(/Sugerido pelo divisor/)).toBeVisible();
    await capture('venda-ifood', sale);
    await sale
      .getByRole('button', { name: 'Registrar venda e baixar estoque' })
      .click();
    const history = page.getByRole('region', { name: 'Movimentos recentes' });
    await expect(history.getByText('Pedido iFood nº DEMO-T25')).toBeVisible();
    await stock
      .getByRole('button', { name: 'Perda / ajuste', exact: true })
      .click();
    const loss = formWithTitle('Perda / ajuste');
    const box = (await call('p1/ready-stock', undefined, 'GET')).items.find(
      (x) => x.item.kind === 'box',
    );
    await loss
      .getByRole('combobox', { name: 'Saldo de origem' })
      .selectOption(box.id);
    await loss.getByLabel('Quantidade', { exact: true }).fill('1');
    await loss.getByLabel('Motivo', { exact: true }).fill('DEMONSTRAÇÃO perda');
    await loss.getByRole('button', { name: 'Registrar movimento' }).click();
    await expect(history.getByText(/DEMONSTRAÇÃO perda/)).toBeVisible();
    await page.goto(t.url + '/gestao/relatorios');
    const report = page.getByRole('region', { name: 'Vendas iFood' });
    await expect(report.getByText('1 pedido · 1 doce')).toBeVisible();
    await expect(report.getByText('Perdas de pronta-entrega')).toBeVisible();
    await expect(report.getByText('2 doces', { exact: true })).toBeVisible();
    await capture('relatorio', report);
  } finally {
    await context.close();
    await t.dispose();
  }
});
