import sharp from 'sharp';
import { pushKeys, receiver } from '../helpers/push-project.mjs';
// Matriz de segurança da API. Fixtures fictícias em D1 efêmero; nada remoto.
// Cobre: rotas sem sessão, sessão/JWT forjados, proteção de gravação,
// isolamento entre organizações (IDOR), papéis e catálogo desligado.
import assert from 'node:assert/strict';
import { runtime } from '../helpers/runtime.mjs';
import { demoProject } from '../helpers/demo-project.mjs';

const t = await runtime({
  vapid: await pushKeys(),
  financeEnabled: true,
  p1Enabled: true,
  toolsEnabled: true,
  mobileEnabled: true,
  mixedEnabled: true,
  fieldEnabled: true,
  prospectsEnabled: true,
});
let checks = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  checks++;
};
try {
  const { call, owner, operator, outside, customer, makeOrder } =
    await demoProject(t);
  // T14: as listas são locais à sessão e cada ID é limitado à organização.
  const info = { kind: 'problem', message: 'DEMONSTRAÇÃO relato privado' };
  const feedbackKey = crypto.randomUUID();
  const submit = (cookie, data = info, key = feedbackKey) =>
    t.request('feedback', { method: 'POST', cookie, data, key });
  const sentFeedback = await submit(operator);
  ok(sentFeedback.status === 201, 'operadora pode enviar feedback');
  const row = await sentFeedback.json();
  const path = `feedback/${row.id}/read`;
  ok(
    row.context === null && row.whatsapp_url === null,
    'consentimento e canal externo opcionais',
  );
  ok((await submit(operator)).status === 201, 'repetição idempotente');
  ok(
    (await submit(operator, { ...info, message: 'DEMONSTRAÇÃO diferente' }))
      .status === 409,
    'chave ligada ao conteúdo original',
  );
  for (const [route, method, data] of [
    ['feedback', 'GET'],
    ['feedback', 'POST', info],
    ['feedback/phone', 'GET'],
    ['feedback/phone', 'PUT', { phone: '' }],
    ['feedback/inbox', 'GET'],
    [path, 'POST', { version: 1 }],
  ]) {
    ok(
      (await t.request(route, { method, data, key: crypto.randomUUID() }))
        .status === 401,
      `${route} sem sessão`,
    );
  }
  ok(
    (await t.request('feedback/inbox', { cookie: operator })).status === 403,
    'operadora não lê caixa recebida',
  );
  ok(
    (
      await t.request(path, {
        cookie: operator,
        method: 'POST',
        key: crypto.randomUUID(),
        data: { version: 1 },
      })
    ).status === 403,
    'operadora não altera leitura',
  );
  ok(
    (
      await t.request(path, {
        cookie: outside,
        method: 'POST',
        key: crypto.randomUUID(),
        data: { version: 1 },
      })
    ).status === 404,
    'dono externo não marca leitura',
  );
  for (const [route, cookie] of [
    ['feedback', owner],
    ['feedback', outside],
    ['feedback/inbox', outside],
  ]) {
    const data = await (await t.request(route, { cookie })).json();
    ok(
      data.messages.length === 0,
      `${route} não lista feedback de outro autor/tenant`,
    );
  }
  for (const data of [
    { ...info, message: 'x'.repeat(2001) },
    { ...info, context: { page: '/gestao/pedidos/demo' } },
  ])
    ok(
      (await submit(operator, data, crypto.randomUUID())).status === 400,
      'validação do relato e do contexto',
    );
  const inbox = await (
    await t.request('feedback/inbox', { cookie: owner })
  ).json();
  ok(
    inbox.unread === 1 &&
      inbox.messages.length === 1 &&
      !inbox.messages[0].reply_url,
    'sem telefone não oferece resposta',
  );
  ok(
    (
      await t.request(path, {
        cookie: owner,
        method: 'POST',
        key: crypto.randomUUID(),
        data: { version: 1 },
      })
    ).ok,
    'dono marca como lida',
  );
  const mine = await (await t.request('feedback', { cookie: operator })).json();
  ok(
    mine.messages.length === 1 && !!mine.messages[0].read_at,
    'autor vê leitura sem duplicar envio',
  );
  for (let i = 0; i < 9; i++)
    ok(
      (await submit(operator, info, crypto.randomUUID())).status === 201,
      'envio dentro da cota',
    );
  ok(
    (await submit(operator, info, crypto.randomUUID())).status === 429,
    'limite de dez mensagens por hora',
  );
  ok(
    (await submit(operator)).status === 201,
    'retry de envio existente continua idempotente na cota',
  );
  // T11: cada rota de backup nova valida sessão, tenant e papel owner.
  const backupConfigPath = 'p1/backup-reminders/' + t.org;
  const backupFile = await t.request('p1/backup', { cookie: owner });
  ok(backupFile.ok, 'T11 prepara comprovante local');
  const backupReceipt = backupFile.headers.get('x-backup-receipt');
  ok(!!backupReceipt, 'T11 comprovante vinculado à sessão autorizada');
  for (const [path, method, data] of [
    [backupConfigPath, 'GET'],
    [
      backupConfigPath,
      'PUT',
      { version: 1, period: 'weekly', weekday: 1, time: '09:00' },
    ],
    [
      backupConfigPath + '/snooze',
      'POST',
      { version: 1, alert_key: 'DEMONSTRACAO' },
    ],
    ['p1/backup-exports/' + backupReceipt + '/complete', 'POST', {}],
  ]) {
    for (const [cookie, expected] of [
      [undefined, 401],
      [outside, 404],
      [operator, 403],
    ]) {
      const response = await t.request(path, {
        cookie,
        method,
        data,
        key: crypto.randomUUID(),
      });
      ok(
        response.status === expected,
        `T11 ${method} ${path}: ${expected}, veio ${response.status}`,
      );
    }
    if (method !== 'GET') {
      const response = await t.request(path, {
        cookie: owner,
        method,
        data,
        key: crypto.randomUUID(),
        origin: 'https://fora.example.test',
      });
      ok(response.status === 403, 'T11 CSRF em ' + path);
    }
  }
  const order = await makeOrder();
  // T9: arquivar produto é só do administrador, inclusive pelo campo active.
  const archived = await call('products', {
    name: 'Produto DEMONSTRAÇÃO arquivo',
    variants: [],
  });
  const archivePath = 'products/' + archived.id;
  const archiveData = { version: 1 };
  for (const [cookie, expected] of [
    [undefined, 401],
    [outside, 404],
    [operator, 403],
  ]) {
    const response = await t.request(archivePath, {
      cookie,
      method: 'DELETE',
      data: archiveData,
      key: crypto.randomUUID(),
    });
    ok(
      response.status === expected,
      'T9 DELETE produto protegido: ' + expected,
    );
    if (expected === 403)
      ok(
        (await response.json()).error ===
          'Somente o administrador pode arquivar produtos.',
        'T9 erro de arquivamento em pt-BR',
      );
  }
  const inactiveProduct = {
    name: 'Produto DEMONSTRAÇÃO arquivo',
    variants: [],
    version: 1,
    active: false,
  };
  for (const [cookie, expected] of [
    [undefined, 401],
    [outside, 404],
    [operator, 403],
  ])
    ok(
      (
        await t.request(archivePath, {
          cookie,
          method: 'PUT',
          data: inactiveProduct,
          key: crypto.randomUUID(),
        })
      ).status === expected,
      'T9 PUT produto protegido: ' + expected,
    );
  ok(
    (
      await t.request('products', {
        cookie: operator,
        method: 'POST',
        data: {
          name: 'Produto DEMONSTRAÇÃO inativo',
          variants: [],
          active: false,
        },
        key: crypto.randomUUID(),
      })
    ).status === 403,
    'T9 POST inativo não contorna permissão',
  );
  ok(
    (await call(archivePath, undefined, 'GET')).active === 1,
    'T9 tentativas recusadas não arquivaram',
  );
  await call(
    archivePath,
    { ...inactiveProduct, active: true },
    'PUT',
    operator,
  );
  ok(
    (await call(archivePath, undefined, 'GET')).version === 2,
    'T9 operadora ainda pode editar produto ativo',
  );
  await call(archivePath, { version: 2 }, 'DELETE');
  ok(
    (
      await t.db
        .prepare('SELECT active FROM products WHERE organization_id=? AND id=?')
        .bind(t.org, archived.id)
        .first()
    ).active === 0,
    'T9 administrador arquiva sem apagar histórico',
  );

  // R7a: todas as rotas novas exigem sessão/tenant; operadora pode acompanhar contatos.
  const contact = await call(
    'prospects',
    { name: 'Contato DEMONSTRAÇÃO segurança', prospect: {} },
    'POST',
    operator,
  );
  const prospectRoutes = [
    [
      'prospects',
      'POST',
      { name: 'Contato DEMONSTRAÇÃO segurança 2', prospect: {} },
    ],
    ['prospects/' + contact.id, 'GET', undefined],
    [
      'prospects/' + contact.id,
      'PUT',
      { name: 'Contato DEMONSTRAÇÃO segurança', version: 1, prospect: {} },
    ],
    [
      'prospects/' + contact.id + '/stage',
      'POST',
      { version: 2, stage: 'follow_up' },
    ],
    ['prospects/' + contact.id + '/convert', 'POST', { version: 3 }],
  ];
  for (const [path, method, data] of prospectRoutes) {
    ok(
      (await t.request(path, { method, data, key: crypto.randomUUID() }))
        .status === 401,
      method + ' ' + path + ' exige sessão',
    );
    if (path !== 'prospects')
      ok(
        (
          await t.request(path, {
            cookie: outside,
            method,
            data,
            key: crypto.randomUUID(),
          })
        ).status === 404,
        method + ' ' + path + ' outro tenant',
      );
    const result = await t.request(path, {
      cookie: operator,
      method,
      data,
      key: crypto.randomUUID(),
    });
    ok(result.ok, method + ' ' + path + ' permite operadora: ' + result.status);
  }

  // R7b: todas as rotas de visitas; coleções isolam dados por organização.
  const vc = await call(
    'prospects',
    { name: 'Contato DEMONSTRAÇÃO visitas segurança', prospect: {} },
    'POST',
    operator,
  );
  const vi = {
    customer_id: vc.id,
    scheduled_at: new Date().toISOString(),
    samples: [],
  };
  const scheduled = await call('visits', vi, 'POST', operator);
  const cancellable = await call('visits', vi, 'POST', operator);
  const visitRoutes = [
    ['visits', 'GET', undefined],
    ['visits', 'POST', vi],
    ['visits/' + scheduled.id, 'GET', undefined],
    ['visits/' + scheduled.id, 'PUT', { ...vi, version: 1 }],
    [
      'visits/' + scheduled.id + '/record',
      'POST',
      { version: 2, occurred_at: new Date().toISOString(), samples: [] },
    ],
    [
      'visits/' + cancellable.id + '/cancel',
      'POST',
      { version: 1, reason: 'Motivo DEMONSTRAÇÃO' },
    ],
  ];
  for (const [path, method, data] of visitRoutes) {
    ok(
      (await t.request(path, { method, data, key: crypto.randomUUID() }))
        .status === 401,
      method + ' ' + path + ' exige sessão',
    );
    const other = await t.request(path, {
      cookie: outside,
      method,
      data,
      key: crypto.randomUUID(),
    });
    if (path === 'visits' && method === 'GET')
      ok(
        other.ok && (await other.json()).length === 0,
        'coleção visitas isolada',
      );
    else ok(other.status === 404, method + ' ' + path + ' outro tenant');
    const res = await t.request(path, {
      cookie: operator,
      method,
      data,
      key: crypto.randomUUID(),
    });
    ok(res.ok, method + ' ' + path + ' permite operadora: ' + res.status);
  }

  // R7d: as mesmas rotas aceitam cliente atual, sem criar funil; busca unificada segue privada.
  ok(
    (await t.request('customers?kind=all')).status === 401,
    'busca unificada exige sessão',
  );
  const allOwn = await call('customers?kind=all', undefined, 'GET', operator);
  ok(
    allOwn.some((c) => c.id === customer) && allOwn.some((c) => c.id === vc.id),
    'busca unificada inclui contato e cliente',
  );
  ok(
    !(await call('customers?kind=all', undefined, 'GET', outside)).some(
      (c) => c.id === customer || c.id === vc.id,
    ),
    'busca unificada isolada por tenant',
  );
  const cv = await call(
    'visits',
    { ...vi, customer_id: customer },
    'POST',
    operator,
  );
  for (const [path, method, data] of [
    ['visits/' + cv.id, 'GET', undefined],
    ['visits/' + cv.id, 'PUT', { ...vi, customer_id: customer, version: 1 }],
    [
      'visits/' + cv.id + '/record',
      'POST',
      { version: 2, occurred_at: new Date().toISOString(), samples: [] },
    ],
  ]) {
    ok(
      (await t.request(path, { method, data, key: crypto.randomUUID() }))
        .status === 401,
      path + ' cliente exige sessão',
    );
    ok(
      (
        await t.request(path, {
          cookie: outside,
          method,
          data,
          key: crypto.randomUUID(),
        })
      ).status === 404,
      path + ' cliente outro tenant',
    );
    ok(
      (
        await t.request(path, {
          cookie: operator,
          method,
          data,
          key: crypto.randomUUID(),
        })
      ).ok,
      path + ' cliente permite operadora',
    );
  }
  ok(
    !(await t.db
      .prepare(
        'SELECT 1 FROM prospect_details WHERE organization_id=? AND customer_id=?',
      )
      .bind(t.org, customer)
      .first()),
    'visita a cliente não cria funil',
  );

  // R7c: leituras não gravam; custos/WhatsApp isolados e despesa exclusiva do administrador.
  const sp = (await call('products', undefined, 'GET'))[0];
  const sv = await call('visits', {
    ...vi,
    samples: [{ product_id: sp.id, weight_grams: 30, units: 1 }],
  });
  await call('visits/' + sv.id + '/record', {
    version: 1,
    occurred_at: new Date().toISOString(),
    samples: [{ product_id: sp.id, weight_grams: 30, units: 1 }],
  });
  for (const suffix of [
    'costs',
    'followup?kind=thanks',
    'followup?kind=feedback',
    'followup?kind=prices',
  ]) {
    const path = 'visits/' + sv.id + '/' + suffix;
    ok((await t.request(path)).status === 401, path + ' exige sessão');
    ok(
      (await t.request(path, { cookie: outside })).status === 404,
      path + ' outro tenant',
    );
    ok(
      (await t.request(path, { cookie: operator })).ok,
      path + ' permite leitura pela operadora',
    );
  }
  const cost = await call('visits/' + sv.id + '/costs', undefined, 'GET');
  const samplePayment = {
    version: cost.visit_version,
    estimate_hash: cost.estimate_hash,
    amount_cents: 123,
    method: 'cash',
    spent_on: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Fortaleza',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
  };
  const expensePath = 'visits/' + sv.id + '/sample-expense';
  ok(
    (
      await t.request('visits/' + cancellable.id + '/sample-expense', {
        cookie: operator,
        method: 'POST',
        data: samplePayment,
        key: crypto.randomUUID(),
      })
    ).status === 403,
    'operadora não registra despesa nem em visita cancelada',
  );
  for (const [cookie, status] of [
    [undefined, 401],
    [outside, 404],
    [operator, 403],
    [owner, 201],
  ])
    ok(
      (
        await t.request(expensePath, {
          cookie,
          method: 'POST',
          data: samplePayment,
          key: crypto.randomUUID(),
        })
      ).status === status,
      expensePath + ' papel/tenant ' + status,
    );
  ok(
    (await t.request('prospecting/report')).status === 401,
    'relatório de prospecção exige sessão',
  );
  ok(
    (await t.request('prospecting/report', { cookie: operator })).ok,
    'operadora lê relatório de prospecção',
  );
  const otherReport = await t.request('prospecting/report', {
    cookie: outside,
  });
  ok(
    otherReport.ok && (await otherReport.json()).visits === 0,
    'relatório de outro tenant é vazio',
  );

  ok(
    (await t.request('auth/config')).headers.get(
      'Cross-Origin-Resource-Policy',
    ) === 'same-origin',
    'auth/config JSON também tem CORP same-origin',
  );
  const ownUser = (await call('session', undefined, 'GET')).user_id,
    operatorUser = (await call('session', undefined, 'GET', operator)).user_id;
  const fake = crypto.randomUUID();

  // 0. Sessão de 30 dias: cookie e banco concordam; flags do cookie mantidas.
  const fresh = await t.request('access/login', {
    method: 'POST',
    data: {},
    jwt: await t.token('operator@example.test'),
  });
  const setCookie = fresh.headers.get('Set-Cookie') ?? '';
  ok(/Max-Age=2592000/.test(setCookie), 'cookie não dura 30 dias');
  ok(
    /^__Host-session=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax/.test(
      setCookie,
    ),
    'flags do cookie de sessão mudaram',
  );
  const longest = await t.db
    .prepare('SELECT MAX(expires_at)-unixepoch() AS left FROM sessions')
    .first();
  ok(
    longest.left > 2592000 - 120 && longest.left <= 2592000,
    'validade da sessão no banco não é de 30 dias',
  );
  // Este login extra não deve consumir o limite de tentativas dos demais.
  await t.db.prepare('DELETE FROM login_attempts').run();

  // Todas as famílias de rotas protegidas (GET), incluindo IDs reais e inexistentes.
  const protectedGets = [
    'session',
    'capabilities',
    'members',
    'customers',
    'customers/' + customer,
    'products',
    'orders',
    'orders/' + order,
    'today',
    'today/calendar',
    'recurring',
    'message-templates',
    'brand/flavors/tradicional',
    'finance/settings',
    'finance/summary',
    'finance/customers/' + customer,
    'mobile/defaults/' + customer,
    'field/context',
    'field/profile-photos/' + ownUser,
    'field/company',
    'field/profile',
    'field/search?q=teste',
    'field/trips',
    'field/travel-report',
    'field/travel-report?format=json',
    'p1/backup',
    'p1/calendar',
    'p1/calendar.ics',
    'p1/cashflow.csv',
    'p1/cashflow.csv?format=json',
    'p1/expenses',
    'p1/inventory',
    'p1/recipes',
    'p1/order-costs/' + order,
    'p1/reminders',
    'p1/kits',
    'p1/kit-settings',
    'p1/weight-recipes',
    'p1/costing-settings',
    'p1/ifood-settings',
    'p1/ready-stock',
    'p1/push',
    'p1/reports',
    'p1/reports.csv',
    'p1/reports.csv?format=json',
    'p1/shopping',
    'p1/supplies',
    'rota-inexistente/' + fake,
  ];

  // 1. Sem sessão: tudo 401, sem vazar dados nem detalhes internos.
  for (const path of protectedGets) {
    const r = await t.request(path);
    ok(
      r.status === 401,
      `${path} sem sessão deveria ser 401, veio ${r.status}`,
    );
    const text = await r.text();
    ok(
      !/stack|at .*\.ts|SQLITE|D1_/i.test(text),
      `${path} vazou detalhe interno: ${text}`,
    );
  }
  for (const [path, method] of [
    ['customers', 'POST'],
    ['orders', 'POST'],
    ['orders-batch', 'POST'],
    ['orders/' + order, 'PUT'],
    ['orders/' + order + '/exchange', 'PUT'],
    ['mobile/orders', 'POST'],
    ['field/reverse', 'POST'],
    ['finance/customers/' + customer + '/payments', 'POST'],
    ['p1/backup', 'POST'],
    ['members', 'POST'],
    ['auth/logout', 'POST'],
  ]) {
    const r = await t.request(path, { method, data: {} });
    ok(r.status === 401, `${method} ${path} sem sessão: ${r.status}`);
  }

  // 2. Cookie forjado, expirado ou com nome errado.
  for (const cookie of [
    '__Host-session=' + 'a'.repeat(64),
    '__Host-session=',
    'session=' + owner.split('=')[1],
    owner.replace('__Host-session=', '__Host-session=x'),
  ]) {
    const r = await t.request('customers', { cookie });
    ok(r.status === 401, `cookie forjado aceito: ${cookie.slice(0, 24)}…`);
  }

  // 3. JWT do Access: emissor, audiência, expiração e e-mail não autorizado.
  const login = (jwt) =>
    t.request('access/login', { method: 'POST', data: {}, jwt });
  ok(
    (await login(await t.token('owner@example.test', { expired: true })))
      .status === 401,
    'JWT expirado aceito',
  );
  ok(
    (
      await login(
        await t.token('owner@example.test', { audience: 'outra-aplicacao' }),
      )
    ).status === 401,
    'JWT de outra aplicação aceito',
  );
  ok(
    (
      await login(
        await t.token('owner@example.test', {
          issuer: 'https://atacante.cloudflareaccess.com',
        }),
      )
    ).status === 401,
    'JWT de outro emissor aceito',
  );
  ok(
    (await login('eyJhbGciOiJub25lIn0.eyJlbWFpbCI6Im8ifQ.')).status === 401,
    'JWT sem assinatura (alg none) aceito',
  );
  ok(
    (await login(await t.token('intruso@example.test'))).status === 403,
    'e-mail fora da lista autorizada entrou',
  );
  ok((await login(undefined)).status === 401, 'login sem JWT aceito');

  // 4. Proteção de gravação: origem, tipo de conteúdo e tamanho.
  const raw = (headers, body = '{}') =>
    t.mf.dispatchFetch(t.url + '/api/customers', {
      method: 'POST',
      headers: { Cookie: owner, 'Idempotency-Key': fake, ...headers },
      body,
    });
  ok(
    (
      await raw({
        Origin: 'https://atacante.example',
        'Content-Type': 'application/json',
      })
    ).status === 403,
    'gravação de outra origem aceita (CSRF)',
  );
  ok(
    (await raw({ 'Content-Type': 'application/json' })).status === 403,
    'gravação sem Origin aceita',
  );
  ok(
    (await raw({ Origin: t.url, 'Content-Type': 'text/plain' })).status === 415,
    'gravação sem JSON aceita',
  );
  ok(
    (
      await raw(
        { Origin: t.url, 'Content-Type': 'application/json' },
        JSON.stringify({ name: 'x'.repeat(200000) }),
      )
    ).status === 413,
    'corpo gigante aceito',
  );

  // 5. Outra organização (IDOR): não lê, não altera, não lista.
  for (const path of [
    'customers/' + customer,
    'orders/' + order,
    'finance/customers/' + customer,
    'mobile/defaults/' + customer,
    'p1/order-costs/' + order,
  ]) {
    const r = await t.request(path, { cookie: outside });
    ok(r.status === 404, `outra organização leu ${path}: ${r.status}`);
  }
  for (const path of ['customers', 'orders', 'products']) {
    const list = await (await t.request(path, { cookie: outside })).json();
    ok(
      Array.isArray(list) && list.length === 0,
      `outra organização listou ${path}`,
    );
  }
  // Os formatos locais usam as mesmas rotas e o mesmo isolamento das listagens.
  for (const path of [
    'p1/reports.csv?format=json',
    'p1/cashflow.csv?format=json',
    'field/travel-report?format=json',
  ]) {
    const response = await t.request(path, { cookie: outside });
    ok(response.ok, `${path} deveria listar só a organização da sessão`);
    ok(
      (await response.json()).rows.length === 0,
      `${path} vazou linhas de outra organização`,
    );
    ok(
      response.headers.get('cache-control') === 'no-store',
      `${path} permite cache privado`,
    );
  }
  for (const [path, method, data] of [
    ['customers/' + customer, 'PUT', { name: 'Invasão', version: 1 }],
    [
      'orders-batch',
      'POST',
      {
        action: 'advance',
        orders: [{ id: order, version: 3, key: crypto.randomUUID() }],
      },
    ],
    ['orders/' + order + '/status', 'POST', { version: 3, to: 'cancelled' }],
    ['orders/' + order + '/exchange', 'PUT', { version: 3, exchange_units: 1 }],
    [
      'finance/customers/' + customer + '/payments',
      'POST',
      { amount_cents: 100, method: 'pix', received_at: '2030-01-07' },
    ],
  ]) {
    const r = await t.request(path, {
      cookie: outside,
      method,
      data,
      key: crypto.randomUUID(),
    });
    ok(r.status === 404, `outra organização alterou ${path}: ${r.status}`);
  }
  const still = await call('orders/' + order, undefined, 'GET');
  ok(still.status === 'confirmed', 'pedido mudou após tentativa externa');
  const cust = await call('customers/' + customer, undefined, 'GET');
  ok(cust.name !== 'Invasão', 'cliente mudou após tentativa externa');

  ok(
    (await t.request('p1/order-costs/' + order, { cookie: operator }))
      .status === 200,
    'operadora autorizada consulta custo, assim como fichas',
  );
  ok(
    (await t.request('p1/order-costs/' + fake, { cookie: owner })).status ===
      404,
    'custo de pedido inexistente não existe',
  );

  // 6. Papéis: operadora não acessa funções exclusivas do owner.
  for (const [path, method, data] of [
    ['p1/backup', 'GET'],
    ['p1/customer-import/preview', 'POST', { csv: 'nome\nTeste' }],
    ['members', 'POST', { email: 'novo@example.test', role: 'owner' }],
    ['finance/settings', 'PUT', { version: 1 }],
  ]) {
    const r = await t.request(path, {
      cookie: operator,
      method,
      data,
      key: crypto.randomUUID(),
    });
    ok(r.status === 403, `operadora usou ${method} ${path}: ${r.status}`);
  }
  const members = await t.db
    .prepare(
      "SELECT count(*) n FROM authorized_emails WHERE email LIKE 'novo@%'",
    )
    .first();
  ok(members.n === 0, 'operadora autorizou novo e-mail');

  // 7. Catálogo público desligado, inclusive na API.
  for (const path of ['catalogo', 'catalogo/produto/teste']) {
    ok((await t.request(path)).status === 404, `catálogo respondeu em ${path}`);
  }

  // 8. Cabeçalhos de segurança nas respostas JSON.
  const h = (await t.request('customers', { cookie: owner })).headers;
  ok(h.get('Cache-Control') === 'no-store', 'JSON sem no-store');
  ok(h.get('X-Content-Type-Options') === 'nosniff', 'JSON sem nosniff');
  ok(
    /frame-ancestors 'none'/.test(h.get('Content-Security-Policy') ?? ''),
    'JSON sem CSP',
  );

  // 9. Logout invalida a sessão no servidor (não só no navegador).
  const temp = await t.login('operator@example.test');
  await t.request('auth/logout', { cookie: temp, method: 'POST', data: {} });
  ok(
    (await t.request('customers', { cookie: temp })).status === 401,
    'sessão continua válida após sair',
  );

  const ownOrder = await call('orders/' + order, undefined, 'GET');
  const modelData = {
    name: 'Modelo DEMONSTRAÇÃO segurança',
    customer_id: customer,
    weekday: 1,
    time: '10:00',
    composition_version: 1,
    items: [
      {
        variant_id: ownOrder.items[0].variant_id,
        quantity: 1,
        components: [
          {
            variant_id: ownOrder.items[0].variant_id,
            units: ownOrder.items[0].units_per_box,
          },
        ],
      },
    ],
  };
  const model = await call('recurring', modelData, 'POST', operator);
  ok(
    (await t.request('recurring/' + model.id)).status === 401,
    'modelo misto exige sessão',
  );
  ok(
    (await t.request('recurring/' + model.id, { cookie: outside })).status ===
      404,
    'modelo misto isolado GET',
  );
  ok(
    (
      await t.request('recurring/' + model.id, {
        cookie: outside,
        method: 'PUT',
        data: { ...modelData, version: 1 },
      })
    ).status === 404,
    'modelo misto isolado PUT',
  );
  ok(
    (await t.request('recurring/' + model.id, { cookie: operator })).status ===
      200,
    'operador consulta composição do modelo',
  );
  ok(
    (
      await t.request('recurring/' + model.id, {
        cookie: operator,
        method: 'PUT',
        data: { ...modelData, version: 1, active: false },
      })
    ).status === 200,
    'operador pausa sem perder composição',
  );
  const photoRequest = (path, options = {}) =>
    t.request(path, { ...options, key: crypto.randomUUID() });
  const profileBytes = await sharp({
    create: { width: 32, height: 32, channels: 3, background: '#321d10' },
  })
    .webp()
    .toBuffer();
  const photoPayload = { version: 0, base64: profileBytes.toString('base64') };
  const photoPath = 'field/profile-photos/' + operatorUser;
  ok(
    (await photoRequest(photoPath, { method: 'PUT', data: photoPayload }))
      .status === 401,
    'foto PUT exige sessão',
  );
  ok(
    (await photoRequest(photoPath, { method: 'DELETE', data: { version: 0 } }))
      .status === 401,
    'foto DELETE exige sessão',
  );
  ok(
    (
      await photoRequest(photoPath, {
        cookie: operator,
        method: 'PUT',
        data: photoPayload,
      })
    ).status === 200,
    'operadora altera sua foto',
  );
  ok(
    (await photoRequest(photoPath, { cookie: outside })).status === 404,
    'foto GET de outra organização',
  );
  ok(
    (
      await photoRequest(photoPath, {
        cookie: outside,
        method: 'PUT',
        data: photoPayload,
      })
    ).status === 404,
    'foto PUT de outra organização',
  );
  ok(
    (
      await photoRequest(photoPath, {
        cookie: outside,
        method: 'DELETE',
        data: { version: 1 },
      })
    ).status === 404,
    'foto DELETE de outra organização',
  );
  ok(
    (
      await photoRequest('field/profile-photos/' + ownUser, {
        cookie: operator,
        method: 'PUT',
        data: photoPayload,
      })
    ).status === 403,
    'operadora não altera outra foto',
  );
  ok(
    (
      await photoRequest('field/profile-photos/' + ownUser, {
        cookie: operator,
        method: 'DELETE',
        data: { version: 0 },
      })
    ).status === 403,
    'operadora não remove outra foto',
  );
  const profileResponse = await photoRequest(photoPath, { cookie: owner });
  ok(
    profileResponse.status === 200 &&
      profileResponse.headers.get('cache-control') === 'no-store',
    'equipe lê foto privada sem cache',
  );
  ok(
    (
      await photoRequest(photoPath, {
        cookie: owner,
        method: 'DELETE',
        data: { version: 1 },
      })
    ).status === 200,
    'administrador remove foto da equipe',
  );
  const reminder = await call('p1/reminders', {
    title: 'Lembrete DEMONSTRAÇÃO segurança',
    due_at: '2030-01-07T13:00:00Z',
  });
  const subscription = (await receiver()).subscription;
  const subscriptionPath = 'p1/push/subscriptions';
  const subscribed = await call(subscriptionPath, { subscription });
  const pushState = await call('p1/push', undefined, 'GET');
  ok(
    pushState.subscriptions[0].valid_until > Date.now() / 1000,
    'validade do aparelho vem da sessão ativa',
  );
  ok(
    !JSON.stringify(pushState).includes('session_hash') &&
      !JSON.stringify(pushState).includes(subscription.endpoint),
    'validade não expõe hash de sessão ou endpoint',
  );
  ok(
    (await call('p1/push', undefined, 'GET', operator)).subscriptions.length ===
      0,
    'outro usuário da organização não lê validade ou aparelho alheio',
  );
  for (const [path, method, data] of [
    [subscriptionPath, 'POST', { subscription }],
    [subscriptionPath + '/' + subscribed.id, 'DELETE', { version: 1 }],
    [subscriptionPath + '/' + subscribed.id + '/test', 'POST', {}],
    ['p1/reminders/' + reminder.id + '/calendar.ics', 'GET'],
  ]) {
    const r = await t.request(path, { method, data });
    ok(r.status === 401, `${method} ${path} exige sessão: ${r.status}`);
    if (path !== subscriptionPath) {
      for (const cookie of [
        outside,
        ...(path.startsWith(subscriptionPath) ? [operator] : []),
      ]) {
        const r = await t.request(path, {
          method,
          data,
          cookie,
          key: crypto.randomUUID(),
        });
        ok(r.status === 404, `${method} ${path} isolado: ${r.status}`);
      }
    }
  }
  ok(
    (
      await t.request(subscriptionPath, {
        method: 'POST',
        data: { subscription },
        cookie: outside,
        key: crypto.randomUUID(),
      })
    ).status === 409,
    'outra organização não captura aparelho',
  );
  ok(
    (await t.request('p1/push', { cookie: outside })).status === 200 &&
      (await (await t.request('p1/push', { cookie: outside })).json())
        .subscriptions.length === 0,
    'estado de aparelhos isolado',
  );
  ok(
    (
      await t.request('p1/reminders/' + reminder.id + '/calendar.ics', {
        cookie: operator,
      })
    ).status === 200,
    'equipe autorizada exporta calendário privado',
  );
  for (const [path, data] of [
    ['orders/' + order + '/message', { kind: 'arriving' }],
    ['orders/' + order + '/contact', { kind: 'charge' }],
    ['finance/customers/' + customer + '/charge', {}],
  ]) {
    ok(
      (await t.request(path, { method: 'POST', data })).status === 401,
      path + ' exige sessão',
    );
    ok(
      (
        await t.request(path, {
          method: 'POST',
          data,
          cookie: outside,
          key: crypto.randomUUID(),
        })
      ).status === 404,
      path + ' isolado por organização',
    );
  }
  ok(
    (
      await t.request('orders/' + order + '/message', {
        method: 'POST',
        data: { kind: 'arriving' },
        cookie: operator,
      })
    ).status === 200,
    'operadora prepara Chegando sem envio',
  );
  const kitData = {
    weight_grams: 15,
    units_per_kit: 25,
    price_cents: 12345,
    max_flavors: 5,
  };
  const kit = await call('p1/kits', kitData);
  for (const [path, method, data] of [
    ['p1/kits', 'POST', kitData],
    ['p1/kit-default', 'POST', { kit_id: kit.id }],
    ['p1/kits/' + kit.id, 'GET'],
    ['p1/kits/' + kit.id, 'PUT', { ...kitData, version: 1 }],
    ['p1/kit-settings', 'PUT', { limit_flavors: false, version: 0 }],
  ]) {
    ok(
      (await t.request(path, { method, data })).status === 401,
      path + ' sem sessão',
    );
    if (method !== 'GET')
      ok(
        (
          await t.request(path, {
            method,
            data,
            cookie: operator,
            key: crypto.randomUUID(),
          })
        ).status === 403,
        path + ' escrita só owner',
      );
    if (path.endsWith(kit.id) || path === 'p1/kit-default')
      ok(
        (
          await t.request(path, {
            method,
            data,
            cookie: outside,
            key: crypto.randomUUID(),
          })
        ).status === 404,
        path + ' isolado',
      );
  }
  ok(
    (await t.request('p1/kits/' + kit.id, { cookie: operator })).status === 200,
    'operadora lê kit',
  );
  await call('p1/kit-settings', { limit_flavors: false, version: 0 }, 'PUT');
  const otherSettings = await call(
    'p1/kit-settings',
    undefined,
    'GET',
    outside,
  );
  ok(
    otherSettings.limit_flavors === true && otherSettings.version === 0,
    'configuração isolada por organização',
  );
  const weightProduct = (await call('products', undefined, 'GET'))[0];
  const weightSupply = (
    await call('p1/supplies', {
      name: 'Insumo DEMONSTRAÇÃO segurança por peso',
      unit: 'unit',
      pack_quantity_milli: 1000,
      pack_cost_cents: null,
    })
  ).id;
  const weightData = {
    product_id: weightProduct.id,
    active: true,
    data: {
      reference_yield: 16,
      reference_dough_milli: 26000,
      reference_confirmed: false,
      mass_milli: null,
      margin_bps: 0,
      measured: [],
      components: [
        {
          supply_id: weightSupply,
          group: 'dough',
          quantity_milli: 1000,
          sizes: [],
        },
      ],
    },
  };
  const weightRecipe = (await call('p1/weight-recipes', weightData)).id;
  const costSettings = {
    version: 0,
    data: {
      overhead_bps: 2000,
      ifood_divisor_bps: 7400,
      ifood_packaging_supply_id: null,
      ifood_label_supply_id: null,
      ifood_bag_supply_id: null,
      optional_supply_ids: [],
      liners: [],
    },
  };
  for (const [path, method, data, ownerOnly] of [
    ['p1/weight-recipes', 'POST', weightData, true],
    ['p1/weight-recipes/' + weightRecipe, 'GET', undefined, false],
    [
      'p1/weight-recipes/' + weightRecipe,
      'PUT',
      { ...weightData, version: 1 },
      true,
    ],
    [
      'p1/weight-recipes/' + weightRecipe + '/calculate',
      'GET',
      undefined,
      false,
    ],
    ['p1/costing-settings', 'PUT', costSettings, true],
    ['p1/ready-stock/' + t.org, 'GET', undefined, false],
    [
      'p1/ready-stock/' + t.org,
      'POST',
      { action: 'reverse', event_id: fake, reason: 'DEMONSTRAÇÃO' },
      false,
    ],
    [
      'p1/ready-stock',
      'POST',
      { action: 'reverse', event_id: fake, reason: 'DEMONSTRAÇÃO' },
      false,
    ],
    ['p1/costing-settings/' + t.org, 'GET', undefined, false],
    ['p1/costing-settings/' + t.org, 'PUT', costSettings, true],
    ['p1/ifood-settings', 'GET', undefined, true],
    ['p1/ifood-settings', 'PUT', { version: 0, divisor_bps: 7200 }, true],
    ['p1/ifood-settings/' + t.org, 'GET', undefined, true],
    [
      'p1/ifood-settings/' + t.org,
      'PUT',
      { version: 0, divisor_bps: 7200 },
      true,
    ],
  ]) {
    ok(
      (await t.request(path, { method, data })).status === 401,
      path + ' sem sessão',
    );
    if (ownerOnly)
      ok(
        (
          await t.request(path, {
            method,
            data,
            cookie: operator,
            key: crypto.randomUUID(),
          })
        ).status === 403,
        path + ' só owner',
      );
    if (path.includes(weightRecipe) || path.endsWith(t.org))
      ok(
        (
          await t.request(path, {
            method,
            data,
            cookie: outside,
            key: crypto.randomUUID(),
          })
        ).status === 404,
        path + ' organização externa',
      );
  }
  ok(
    (
      await t.request('p1/weight-recipes/' + weightRecipe + '/calculate', {
        cookie: operator,
      })
    ).status === 200,
    'operadora simula sem gravar',
  );
  ok(
    (await t.request('p1/costing-settings', { cookie: operator })).status ===
      200,
    'operadora lê configuração de custos',
  );
  await t.db
    .prepare(
      'UPDATE sessions SET expires_at=unixepoch()-1 WHERE organization_id=? AND token_hash=(SELECT session_hash FROM push_subscriptions WHERE organization_id=? AND id=?)',
    )
    .bind(t.org, t.org, subscribed.id)
    .run();
  const freshOwner = await t.login('owner@example.test');
  ok(
    (await call('p1/push', undefined, 'GET', freshOwner)).subscriptions
      .length === 0,
    'aparelho sem sessão válida não aparece ativo após novo login',
  );
  console.log(
    `OK segurança: ${checks} verificações (sessão, JWT, CSRF, IDOR, papéis, catálogo, cabeçalhos).`,
  );
} finally {
  await t.dispose();
}
