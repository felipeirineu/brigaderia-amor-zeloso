import { expect, test } from '@playwright/test';
import { fortalezaDay } from '../../shared/workday.ts';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';

test('T24 cadastra uma massa, usa por doce e soma em Preparar', async ({
  browser,
}, info) => {
  const t = await runtime({
    browserHTTP: true,
    financeEnabled: true,
    p1Enabled: true,
  });
  const context = await browser.newContext({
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
    const { id: source } = await call('p1/supplies', {
      name: 'Insumo DEMONSTRAÇÃO T24',
      unit: 'g',
      pack_quantity_milli: 800000,
      pack_cost_cents: 1000,
    });
    const { id: finish } = await call('p1/supplies', {
      name: 'Confeito DEMONSTRAÇÃO T24',
      unit: 'g',
      pack_quantity_milli: 100000,
      pack_cost_cents: 200,
    });
    const page = await context.newPage();
    await page.goto(t.url + '/api/access/start');
    await page.goto(t.url + '/gestao/fichas');
    const form = page.locator('form').filter({
      has: page.getByRole('heading', { name: 'Nova ficha', exact: true }),
    });
    const capture = async (name, target) => {
      if (
        process.env.T24_CAPTURE === '1' &&
        info.project.name === 'chromium-mobile'
      ) {
        const viewport = page.viewportSize();
        await page.setViewportSize({ width: viewport.width, height: 1500 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          if (document.activeElement instanceof HTMLElement)
            document.activeElement.blur();
        });
        await target.evaluate((element) =>
          element.scrollIntoView({ block: 'center' }),
        );
        await target.screenshot({
          path: `docs/colaboracao/capturas/t24-${name}.png`,
          animations: 'disabled',
        });
        await page.setViewportSize(viewport);
      }
    };
    await form.getByRole('button', { name: 'Massa (rende gramas)' }).click();
    await form.getByLabel('Nome da ficha').fill('Massa DEMONSTRAÇÃO T24');
    await form
      .getByLabel('Rendimento do lote (g)', { exact: true })
      .fill('800');
    await form
      .getByRole('combobox', { name: 'Insumo', exact: true })
      .selectOption(source);
    await form.getByLabel('Quantidade no lote (g)').fill('800');
    await form.getByRole('button', { name: 'Salvar ficha' }).click();
    const mass = page.locator('.recipe-cost-card').filter({
      has: page.getByRole('heading', { name: /Massa DEMONSTRAÇÃO T24/ }),
    });
    await expect(mass.getByText(/Rende 800 g por lote/)).toBeVisible();
    await expect(
      mass.getByRole('row', { name: /Custo por grama/ }),
    ).toContainText('0,0125');
    await expect(mass.getByText('iFood, por doce')).toHaveCount(0);
    await capture('massa', mass);

    await form.getByLabel('Nome da ficha').fill('Sabor DEMONSTRAÇÃO T24');
    await form
      .getByRole('combobox', {
        name: 'Variante vendida (opcional)',
        exact: true,
      })
      .selectOption(variant);
    await form
      .getByLabel('Rendimento do lote (unidades produzidas)')
      .fill('40');
    const first = form.getByRole('group', {
      name: 'Componente 1',
      exact: true,
    });
    await first.getByRole('button', { name: 'Massa', exact: true }).click();
    await first
      .getByRole('combobox', { name: 'Massa', exact: true })
      .selectOption({ label: 'Massa DEMONSTRAÇÃO T24' });
    await first.getByRole('button', { name: 'Por doce', exact: true }).click();
    await first.getByLabel('Quantidade por doce (g)').fill('10');
    await form.getByRole('button', { name: 'Adicionar componente' }).click();
    const second = form.getByRole('group', {
      name: 'Componente 2',
      exact: true,
    });
    await second
      .getByRole('combobox', { name: 'Insumo', exact: true })
      .selectOption(finish);
    await second.getByLabel('Quantidade no lote (g)').fill('80');
    for (const label of [
      'Embalagens por lote (R$)',
      'Mão de obra por lote (R$)',
      'Outros custos por lote (R$)',
      'Margem desejada (%)',
    ])
      await form.getByLabel(label, { exact: true }).fill('0');
    await form
      .getByRole('spinbutton', { name: 'Custos não calculados (%)' })
      .fill('0');
    await form.getByRole('button', { name: 'Salvar ficha' }).click();
    const flavor = page.locator('.recipe-cost-card').filter({
      has: page.getByRole('heading', {
        name: 'Sabor DEMONSTRAÇÃO T24',
        exact: true,
      }),
    });
    const line = flavor.getByRole('row', { name: /Massa DEMONSTRAÇÃO T24/ });
    await expect(line.getByText('10 g por doce · 400 g no lote')).toBeVisible();
    await expect(line.getByText('Massa', { exact: true })).toBeVisible();
    await expect(line).toContainText(/5,00.*0,13/);
    await capture('sabor', flavor);

    await makeOrder(fortalezaDay() + 'T13:00:00.000Z', 20);
    await page.goto(t.url + '/gestao');
    const preparation = page.getByRole('region', { name: 'Preparar' });
    await expect(
      preparation
        .getByRole('listitem')
        .filter({ hasText: 'Massa DEMONSTRAÇÃO T24' }),
    ).toContainText(/400 g.*0,5 lote de 800 g/);
    await expect(
      preparation
        .getByRole('listitem')
        .filter({ hasText: 'Confeito DEMONSTRAÇÃO T24' }),
    ).toContainText('80 g');
    await capture('preparar', preparation);
  } finally {
    await context.close();
    await t.dispose();
  }
});
