import { test, expect } from '@playwright/test';
import { runtime } from '../helpers/runtime.mjs';
import { reviewProject } from '../helpers/review-r5-project.mjs';
import { keepPageError } from '../helpers/page-errors.mjs';
test('R5 telas móveis com ações compartilhadas', async ({
  browser,
}, testInfo) => {
  const t = await runtime({
      browserHTTP: true,
      financeEnabled: true,
      p1Enabled: true,
      mobileEnabled: true,
      fieldEnabled: true,
      toolsEnabled: true,
    }),
    c = await browser.newContext({
      viewport: { width: 390, height: 844 },
      // Só este teste injeta um estilo próprio (fonte de reserva); a CSP do
      // app, que bloqueia estilo inline, é exercida pelos demais testes.
      bypassCSP: true,
      extraHTTPHeaders: {
        'Cf-Access-Jwt-Assertion': await t.token('operator@example.test'),
      },
    });
  try {
    await reviewProject(t);
    const p = await c.newPage();
    const capture = async (name) => {
      if (
        (process.env.R5_CAPTURE === '1' || process.env.R8_CAPTURE === '1') &&
        testInfo.project.name === 'webkit-mobile'
      )
        await p.screenshot({
          path: `docs/colaboracao/capturas/${process.env.R8_CAPTURE ? 'r8' : 'r5'}-depois-${name}.png`,
        });
    };
    const consoleErrors = [];
    p.on('pageerror', (e) => {
      if (keepPageError(e.message)) consoleErrors.push(e.message);
    });
    await p.goto(t.url + '/api/access/start');
    await expect(p.locator('.order-card')).toBeVisible();
    await expect(
      p.getByRole('button', { name: 'Escolher dia', exact: true }),
    ).toBeVisible();
    // Sem nome de exibição, o lembrete abre o Hoje; "Agora não" libera o topo.
    await p
      .getByRole('region', { name: 'Nome de exibição' })
      .getByRole('button', { name: 'Agora não', exact: true })
      .click();
    expect(
      (await p.locator('.order-card').first().boundingBox()).y,
    ).toBeLessThanOrEqual(200);
    const reminder = p.getByRole('heading', { name: 'Lembretes', exact: true });
    if (await reminder.count())
      expect((await reminder.boundingBox()).y).toBeGreaterThan(
        (await p.locator('.order-card').first().boundingBox()).y,
      );
    const fallback = await p.addStyleTag({
      content: ':root {font-family:"DejaVu Sans", sans-serif}',
    });
    expect(
      (await p.locator('.order-card').first().boundingBox()).y,
    ).toBeLessThanOrEqual(200);
    await fallback.evaluate((e) => e.remove());
    await testInfo.attach('Hoje-390x844', {
      body: await p.screenshot(),
      contentType: 'image/png',
    });
    await capture(process.env.R8_CAPTURE ? 'hoje-confirmado' : 'hoje');
    await p.goto(t.url + '/gestao/pedidos?novo=1');
    await p
      .getByRole('button', { name: 'Cliente DEMONSTRAÇÃO R5', exact: true })
      .click();
    await expect(p.locator('.flavor-card')).toHaveCount(5);
    await expect(p.locator('.flavor-add').first()).toBeEnabled();
    await expect(p.locator('.flavor-add').first()).toHaveAccessibleName(
      /Tradicional/,
    );
    await expect(
      p.getByRole('navigation', { name: 'Atalhos do celular' }),
    ).toBeHidden();
    await expect(p.locator('.totem-bar')).not.toContainText('0,00');
    const footer = await p.locator('.totem-bar').boundingBox();
    for (const card of await p.locator('.flavor-card').all()) {
      const box = await card.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
    }
    await testInfo.attach('Sabores-390x844', {
      body: await p.screenshot(),
      contentType: 'image/png',
    });
    await capture('sabores');
    await p.locator('.flavor-add').first().click();
    await p.getByRole('button', { name: /^Continuar/ }).click();
    await expect(
      p.getByRole('heading', { name: 'Quando entregar?' }),
    ).toBeVisible();
    for (const name of ['Dia', 'Horário'])
      await expect(p.getByRole('heading', { name, exact: true })).toBeVisible();
    const due = p.getByLabel('Outro dia ou horário', { exact: true });
    await p
      .getByRole('group', { name: 'Atalhos de data do pedido', exact: true })
      .getByRole('button', { name: 'Amanhã', exact: true })
      .click();
    const tomorrow = await due.inputValue();
    expect(tomorrow).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    await p
      .getByRole('group', { name: 'Atalhos de data do pedido', exact: true })
      .getByRole('button', { name: 'Hoje', exact: true })
      .click();
    expect((await due.inputValue()).slice(11)).toBe(tomorrow.slice(11));
    await capture('revisar');
    for (const [path, name] of [
      ['clientes', 'clientes'],
      ['mais', 'mais'],
      ['financeiro', 'financeiro'],
    ]) {
      await p.goto(t.url + '/gestao/' + path);
      await expect(
        p.getByRole('heading', {
          name:
            path === 'mais'
              ? 'Mais'
              : path === 'clientes'
                ? 'Clientes'
                : 'Financeiro',
          exact: true,
        }),
      ).toBeVisible();
      expect(
        (await p.locator('.mobile-context-title').boundingBox()).height,
      ).toBe(1);
      if (path === 'clientes')
        await expect(
          p.getByRole('button', {
            name: 'Editar Cliente DEMONSTRAÇÃO R5',
            exact: true,
          }),
        ).toBeVisible();
      if (path === 'mais') {
        await expect(
          p.getByRole('link', { name: 'Corridas', exact: true }),
        ).toBeVisible();
        for (const tile of await p.locator('.more-link').all())
          expect(
            await tile.evaluate((e) => e.scrollWidth <= e.clientWidth),
          ).toBe(true);
      }
      if (path === 'financeiro') {
        const kpis = p.locator('.finance-kpi');
        await expect(kpis).toHaveCount(4);
        const boxes = await Promise.all(
          (await kpis.all()).map((k) => k.boundingBox()),
        );
        expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(1);
        expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
        expect(Math.abs(boxes[2].y - boxes[3].y)).toBeLessThan(1);
        expect(boxes[0].width).toBeCloseTo(boxes[1].width, 0);
      }
      expect(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await capture(name);
      if (path === 'clientes') {
        await expect(p.getByRole('dialog')).toBeHidden();
        const tile = await p.locator('.customer-edit').first().boundingBox();
        expect(tile.width).toBeGreaterThan(340);
        expect(tile.x + tile.width).toBeLessThanOrEqual(390);
        await expect(p.getByLabel('Buscar por nome')).toBeVisible();
        await expect(
          p.locator('summary:visible').first().locator('.disclosure-chevron'),
        ).toBeVisible();
        expect(
          await p
            .locator('summary:visible')
            .first()
            .evaluate((e) => getComputedStyle(e).listStyleType),
        ).toBe('none');
        await p
          .getByRole('button', { name: 'Novo cliente', exact: true })
          .click();
        const sheet = p.getByRole('dialog', {
          name: 'Novo cliente',
          exact: true,
        });
        await expect(sheet).toBeVisible();
        const locate = await sheet
          .getByRole('button', { name: 'Usar minha localização', exact: true })
          .boundingBox();
        const field = await sheet
          .getByLabel('Nome', { exact: true })
          .boundingBox();
        expect(locate.y).toBeLessThan(field.y);
        await expect(
          sheet.getByRole('button', { name: 'Tirar foto', exact: true }),
        ).toBeVisible();
        await expect(
          sheet.getByLabel('Câmera do novo cliente'),
        ).toHaveAttribute('capture', 'environment');
        await capture('cliente-formulario');
        await sheet
          .getByLabel('Nome', { exact: true })
          .fill('Rascunho DEMONSTRAÇÃO');
        await p.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        await expect(
          p.getByRole('button', {
            name: 'Editar Rascunho DEMONSTRAÇÃO',
            exact: true,
          }),
        ).toHaveCount(0);
        await p
          .getByRole('button', {
            name: 'Editar Cliente DEMONSTRAÇÃO R5',
            exact: true,
          })
          .click();
        await expect(
          p.getByRole('dialog', { name: 'Editar cliente', exact: true }),
        ).toBeVisible();
        await expect(p.getByLabel('Nome', { exact: true })).toHaveValue(
          'Cliente DEMONSTRAÇÃO R5',
        );
        await p.getByRole('button', { name: 'Cancelar', exact: true }).click();
        await p.goto(t.url + '/gestao/clientes?novo=1');
        await expect(
          p.getByRole('dialog', { name: 'Novo cliente', exact: true }),
        ).toBeVisible();
        await p.getByRole('button', { name: 'Fechar', exact: true }).click();
        await expect(p).not.toHaveURL(/novo=1/);
      }
    }
    expect(consoleErrors).toEqual([]);
  } finally {
    await c.close();
    await t.dispose();
  }
});
