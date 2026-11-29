import { expect, test } from '@playwright/test';
import { demoProject } from '../helpers/demo-project.mjs';
import { runtime } from '../helpers/runtime.mjs';
import { keepPageError } from '../helpers/page-errors.mjs';

test('T23 configura o divisor na Empresa e recalcula as sugestões na ficha', async ({
  browser,
}, info) => {
  const t = await runtime({
    browserHTTP: true,
    financeEnabled: true,
    p1Enabled: true,
    mobileEnabled: true,
    fieldEnabled: true,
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
    const { call } = await demoProject(t);
    const product = await call('products', {
      name: 'Sabor DEMONSTRAÇÃO T23',
      variants: [
        {
          label: 'caixa de 12',
          weight_grams: 15,
          units_per_box: 12,
          price_cents: 2500,
        },
      ],
    });
    const getProduct = () => call('products/' + product.id, undefined, 'GET');
    const variant = (await getProduct()).variants[0];
    const supply = (price) =>
      call('p1/supplies', {
        name: `Massa DEMONSTRAÇÃO ${price === null ? 'sem custo' : 'fictícia'}`,
        unit: 'g',
        pack_quantity_milli: 1000000,
        pack_cost_cents: price,
      });
    const priced = await supply(2000);
    const unknown = await supply(null);
    const recipe = {
      variant_id: variant.id,
      yield_units: 20,
      packaging_cents: 0,
      labor_cents: 0,
      overhead_cents: 0,
      unmeasured_bps: 0,
      margin_bps: 5000,
    };
    await call('p1/recipes', {
      ...recipe,
      name: 'Sabor DEMONSTRAÇÃO T23',
      components: [{ supply_id: priced.id, quantity_milli: 1000000 }],
    });
    await call('p1/recipes', {
      ...recipe,
      variant_id: null,
      name: 'Sem custo DEMONSTRAÇÃO',
      components: [{ supply_id: unknown.id, quantity_milli: 1000000 }],
    });
    await call('p1/recipes', {
      ...recipe,
      variant_id: null,
      name: 'Sem embalagem DEMONSTRAÇÃO',
      components: [{ supply_id: priced.id, quantity_milli: 1000000 }],
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => {
      if (keepPageError(error.message)) pageErrors.push(error.message);
    });
    await page.goto(t.url + '/api/access/start');
    await page.goto(t.url + '/gestao/mais');
    await page.getByRole('link', { name: 'Empresa', exact: true }).click();
    const settings = page.getByRole('region', { name: 'Preço no iFood' });
    const divisor = settings.getByLabel('Dividir o preço de venda direta por');
    const save = settings.getByRole('button', {
      name: 'Salvar preço no iFood',
    });
    await expect(divisor).toHaveValue('0,72');
    await expect(settings.getByText(/Equivale a reservar 28%/)).toBeVisible();
    const capture = async (name, target) => {
      if (
        process.env.T23_CAPTURE === '1' &&
        info.project.name === 'chromium-mobile'
      ) {
        await page.evaluate(() => document.fonts.ready);
        await target.screenshot({
          path: `docs/colaboracao/capturas/t23-${name}.png`,
          animations: 'disabled',
        });
      }
    };
    await capture('empresa', settings);
    await divisor.fill('0,0099');
    await expect(divisor).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    await page.goto(t.url + '/gestao/fichas');
    const card = page.locator('.recipe-cost-card').filter({
      has: page.getByRole('heading', {
        name: 'Sabor DEMONSTRAÇÃO T23',
        exact: true,
      }),
    });
    await expect(
      card.getByText('iFood, por doce', { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText('iFood, caixa de 12', { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(/2,00 ÷ 0,72/)).toBeVisible();
    await expect(card.getByText(/24,00 ÷ 0,72/)).toBeVisible();
    await expect(card.getByText(/R\$\s+2,78/)).toBeVisible();
    await expect(card.getByText(/R\$\s+33,34/)).toBeVisible();
    await expect(
      page
        .locator('.recipe-cost-card')
        .filter({ hasText: 'Sem custo DEMONSTRAÇÃO' })
        .getByText('iFood, por doce'),
    ).toHaveCount(0);
    const bare = page
      .locator('.recipe-cost-card')
      .filter({ hasText: 'Sem embalagem DEMONSTRAÇÃO' });
    await expect(bare.locator('.recipe-ifood-prices dt')).toHaveText([
      'iFood, por doce',
    ]);
    await capture('ficha', card);

    await page.goto(t.url + '/gestao/empresa');
    await divisor.fill('1,00');
    await expect(settings.getByText(/Equivale a reservar 0%/)).toBeVisible();
    await save.click();
    await expect(settings.getByRole('status')).toHaveText(
      'Configuração do iFood salva.',
    );
    await page.reload();
    await expect(divisor).toHaveValue('1,00');
    await page.goto(t.url + '/gestao/fichas');
    await expect(
      card.getByText(/R\$\s+24,00$/, { exact: false }),
    ).toBeVisible();
    await expect(card.getByText(/24,00 ÷ 1,00/)).toBeVisible();
    expect((await getProduct()).variants[0].price_cents).toBe(2500);
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    await t.dispose();
  }
});
