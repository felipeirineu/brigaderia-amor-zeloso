// Fonte única do histórico exibido no app. Até três itens, sem dados comerciais.
export const releaseNotes = [
  {
    version: '1.13.1',
    items: [
      'O botão "Entregue tudo" passa a se chamar "Entrega completa", ao lado de "Entrega parcial".',
    ],
  },
  {
    version: '1.13.0',
    items: [
      'Registre entrega parcial e escolha o destino dos doces que voltaram.',
      'Programe degustações no preparo e acompanhe o custo estimado em Relatórios.',
    ],
  },
  {
    version: '1.12.1',
    items: [
      'O simulador de margem passa a refazer todos os preços sugeridos da ficha: lote, por doce, caixa e iFood.',
    ],
  },
  {
    version: '1.12.0',
    items: [
      'Registre doces e kits prontos em Mais → Pronta-entrega, com validade opcional.',
      'Lance vendas iFood manualmente e acompanhe vendas e perdas em Relatórios.',
    ],
  },
  {
    version: '1.11.0',
    items: [
      'Crie fichas de massa em gramas e use as massas como ingredientes dos sabores.',
      'No Hoje, Preparar soma as massas e os confeitos de cada dia de produção.',
    ],
  },
  {
    version: '1.10.0',
    items: [
      'A ficha sugere o preço no iFood por doce e pela embalagem vinculada.',
      'Em Mais → Empresa, o administrador ajusta a comissão usada nas fichas e no custo por peso.',
    ],
  },
  {
    version: '1.9.0',
    items: [
      'Registre doces recolhidos no pedido. O app desconta as reposições da cobrança.',
      'A produção conta todos os doces entregues e Relatórios mostra as perdas por troca.',
    ],
  },
  {
    version: '1.8.1',
    items: [
      'O botão Atualizar volta a responder: se o app não recarregar sozinho, recarrega em poucos segundos.',
      'Mudanças só de documentação não mostram mais o aviso de nova versão.',
    ],
  },
  {
    version: '1.8.0',
    items: [
      'Na ficha, informe cada ingrediente para o lote inteiro ou por doce.',
      'A conferência mostra o consumo do lote e o custo antes de salvar.',
    ],
  },
  {
    version: '1.7.0',
    items: [
      'A ficha mostra o custo de cada ingrediente por lote e por doce, com os dois preços sugeridos.',
      'Custos não calculados começam em 20% nas fichas; ajuste o percentual ao editar.',
    ],
  },
  {
    version: '1.6.1',
    items: [
      'App mais leve para o banco de dados: evita o bloqueio diário que derrubou o acesso em 22/11.',
    ],
  },
  {
    version: '1.6.0',
    items: [
      'Em Pedidos, selecione vários para mudar a data ou avançar as etapas de uma vez.',
      'O lote permite conferir antes de aplicar e desfazer por alguns segundos.',
    ],
  },
  {
    version: '1.5.0',
    items: [
      'A prazo pode fechar a cada 2 a 12 entregas, com vencimento na última.',
      'O Hoje mostra a contagem e reúne a cobrança e o recebimento do ciclo.',
    ],
  },
  {
    version: '1.4.4',
    items: ['No computador, o cadastro de cliente rola até o fim.'],
  },
  {
    version: '1.4.3',
    items: [
      'Produzir hoje e amanhã: doces por sabor em unidades e caixas contadas à parte, sem números quebrados.',
      'Pedido: data, valor e status no topo, com Mapa, WhatsApp, Uber e 99 e o deslocamento recolhido.',
      'Kits no Hoje com o texto centralizado no oval em todos os celulares.',
    ],
  },
  {
    version: '1.4.2',
    items: [
      'Mapa: o último app usado aparece destacado mesmo logo após abrir o app.',
      'Estoque e cadastros: o que você digita logo após salvar não é mais apagado.',
    ],
  },
  {
    version: '1.4.1',
    items: [
      'Calendário do Hoje com os dias do mesmo tamanho, número no centro.',
    ],
  },
  {
    version: '1.4.0',
    items: [
      'Quando a equipe sair junta, escolha Os dois na entrega ou no pedido padrão.',
      'O Hoje mostra as duas iniciais no mesmo pedido.',
    ],
  },
  {
    version: '1.3.0',
    items: [
      'No computador, navegue pelo menu lateral e veja entregas, produção e lembretes em duas colunas.',
      'Abra um pedido ao lado da lista e confira os filtros dos relatórios em uma linha.',
    ],
  },
  {
    version: '1.2.1',
    items: [
      'Lembrete no Hoje para escolher seu nome de exibição.',
      'O passeio termina mostrando onde escolher o nome.',
    ],
  },
  {
    version: '1.2.0',
    items: [
      'Na revisão, registre pedidos já entregues e o que foi recebido.',
      'Combine pagar na próxima entrega ou em um dia fixo do mês após o fechamento.',
    ],
  },
  {
    version: '1.1.0',
    items: [
      'Se uma tela falhar, você pode recarregar, voltar ao Hoje ou contar o que aconteceu.',
      'Envie sugestões, problemas e elogios pelo menu Mais e acompanhe quando forem lidos.',
    ],
  },
  {
    version: '1.0.10',
    items: [
      'Fechamento explicado como a fatura do cartão, com exemplo, no (?) do pedido a prazo.',
      'Ajuda: nova seção Fechamento e prazos, em Rotinas e financeiro, aberta direto pelo (?).',
    ],
  },
  {
    version: '1.0.9',
    items: [
      'Ajuda (?) com o botão Fechar embaixo, como nas outras folhas.',
      'Kits no Hoje com o texto no centro do fundo destacado.',
    ],
  },
  {
    version: '1.0.8',
    items: [
      'Papel Desenvolvedor para o suporte técnico, fora das escolhas de equipe da operação.',
    ],
  },
  {
    version: '1.0.7',
    items: [
      'Ajuda (?) no pagamento do pedido explica cada opção, inclusive pagar no fechamento.',
      'Kit repetido: o aviso diz qual kit já existe e orienta a editar.',
    ],
  },
  {
    version: '1.0.6',
    items: [
      'Ativar avisos tenta de novo sozinho e explica o que conferir se o celular recusar.',
    ],
  },
  {
    version: '1.0.5',
    items: [
      'Quantidade por kit em duas colunas: escolha mais rápida.',
      'Nomes dos sabores alinhados ao centro de cada linha do kit.',
    ],
  },
  {
    version: '1.0.4',
    items: [
      'Menu Mais mais enxuto: a importação inicial, já concluída, saiu do menu.',
    ],
  },
  {
    version: '1.0.3',
    items: [
      'Notificações no Android com o ícone de brigadeiro na barra de avisos.',
    ],
  },
  {
    version: '1.0.2',
    items: ['Kits escolhidos aparecem em linhas compactas abaixo dos sabores.'],
  },
  {
    version: '1.0.1',
    items: [
      'Caixa Mista de volta na escolha dos sabores com kits.',
      'Montagem do kit mais compacta e organizada.',
    ],
  },
  {
    version: '1.0.0',
    title: 'Bem-vindos ao app da Brigaderia Amor Zeloso',
    items: [
      'Comece pelo Hoje: confira produção, entregas e lembretes.',
      'Prepare pedidos, acompanhe clientes e registre pagamentos.',
      'Agende visitas e amostras; confira as mensagens antes de abrir o WhatsApp.',
    ],
  },
  {
    version: '0.26.1',
    items: [
      'Passeio guiado renovado: textos atualizados, Voltar e destaque dourado no menu.',
      'Montar Caixa Mista não deixa mais a lista rolar por trás.',
    ],
  },
  {
    version: '0.26.0',
    items: [
      'Modo escuro renovado: cartões marrons com contorno dourado sobre fundo preto.',
      'Campos de busca e de texto agora se distinguem dos botões no modo escuro.',
    ],
  },
  {
    version: '0.25.1',
    items: [
      'Mapa: endereço novo digitado no pedido não leva mais à localização antiga; a folha mostra o destino.',
      'No Hoje, Caixa Mista e kits mostram só o nome; os sabores abrem com um toque.',
      'Mapas do iPhone só aparece no iPhone.',
    ],
  },
  {
    version: '0.25.0',
    items: [
      'O ambiente de teste usa um banco separado e mostra uma faixa no topo da gestão.',
      'No teste, avisos do celular ficam desativados e o WhatsApp pede confirmação.',
    ],
  },
  {
    version: '0.24.0',
    items: [
      'Exporte relatórios, fluxo de caixa e custo das entregas como planilha ou PDF.',
      'O CSV continua disponível em Outros formatos e apresenta os valores em reais.',
    ],
  },
  {
    version: '0.23.0',
    items: [
      'Lembrete de backup no Hoje e nos avisos do administrador, com adiamento de uma hora.',
      'Pasta fixa nos navegadores compatíveis e orientação para guardar os oito backups mais recentes.',
    ],
  },
  {
    version: '0.22.2',
    items: [
      'No Android, o Voltar do celular leva ao Hoje; no Hoje, sai do app.',
    ],
  },
  {
    version: '0.22.1',
    items: ['Sabores ainda sem foto aparecem com a forminha "Sem Foto".'],
  },
  {
    version: '0.22.0',
    items: [
      'Retome a seleção do pedido com sabores, Caixas Mistas e kits preservados.',
      'Escolha quantas Caixas Mistas iguais e revise ou remova itens antes de confirmar.',
      'Motivos e valores são preenchidos em folhas do app.',
    ],
  },
  {
    version: '0.21.0',
    items: [
      'Confirmações em uma folha do app e fotos dos produtos em uma grade compacta.',
      'Modo simples como padrão, com Lista completa disponível em Preferências.',
    ],
  },
  {
    version: '0.20.0',
    items: [
      'Preparação da ativação de avisos pelo GitHub, com conferência antes de ligar.',
    ],
  },
  {
    version: '0.19.0',
    items: [
      'Abertura com a marca e aviso de álcool mais compacto.',
      'Menu de atalhos em grade e ações dos formulários mais próximas.',
    ],
  },
  {
    version: '0.18.0',
    items: [
      'Cadastros, escolhas com avatar e ações de retomar pedido mais claros no celular.',
      'Logo com contorno no tema escuro.',
    ],
  },
  {
    version: '0.17.0',
    items: ['Escolha aparência automática, clara ou escura em Preferências.'],
  },
  {
    version: '0.16.0',
    items: [
      'Nova visita direto no +, também para apresentar novos sabores a clientes atuais.',
      'Ajuda passo a passo sobre contatos, amostras e visitas.',
    ],
  },
  {
    version: '0.15.0',
    items: [
      'Confira custos estimados das amostras e corridas.',
      'Registre despesas de prospecção somente quando confirmar o pagamento.',
      'Prepare mensagens de retorno e acompanhe as conversões no relatório.',
    ],
  },
  {
    version: '0.14.0',
    items: [
      'Agende visitas de apresentação no Hoje.',
      'Registre amostras entregues e confira as unidades na produção.',
    ],
  },
  { version: '0.13.1', items: ['Contatos disponíveis na gestão.'] },
  {
    version: '0.13.0',
    items: [
      'Acompanhe contatos por etapas e preserve o histórico quando virarem clientes.',
    ],
  },
  {
    version: '0.12.0',
    items: [
      'Veja uma prévia do conteúdo enquanto as telas carregam.',
      'Arraste as folhas para baixo para fechar.',
    ],
  },
  {
    version: '0.11.1',
    items: ['Títulos com a identidade da marca e nomes longos mais legíveis.'],
  },
  {
    version: '0.11.0',
    items: ['Telefones formatados e mais espaço nas telas do celular.'],
  },
  {
    version: '0.10.0',
    items: [
      'Confira um aviso antes de registrar horário de hoje que já passou.',
    ],
  },
  {
    version: '0.9.0',
    items: [
      'Endereço em campos e aviso quando faltar o número.',
      'Confira a versão do aplicativo em Mais.',
    ],
  },
] as const;
function parse(version: string) {
  const m =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.exec(
      version,
    );
  if (!m) return null;
  const core = m.slice(1, 4).map(Number),
    pre = m[4]?.split('.') ?? [];
  if (
    core.some((n) => !Number.isSafeInteger(n)) ||
    pre.some((s) => /^\d+$/.test(s) && s.length > 1 && s[0] === '0')
  )
    return null;
  return { core, pre };
}
export function compareVersions(a: string, b: string): number | null {
  const x = parse(a),
    y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++)
    if (x.core[i] !== y.core[i]) return Math.sign(x.core[i] - y.core[i]);
  if (!x.pre.length || !y.pre.length)
    return x.pre.length ? -1 : y.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const left = x.pre[i],
      right = y.pre[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    const ln = /^\d+$/.test(left),
      rn = /^\d+$/.test(right);
    if (ln && rn) return BigInt(left) < BigInt(right) ? -1 : 1;
    if (ln !== rn) return ln ? -1 : 1;
    return left < right ? -1 : 1;
  }
  return 0;
}
export const releasesEnabled = (version: string) =>
  (compareVersions(version, '1.0.0') ?? -1) >= 0;
export function shouldAnnounce(version: string, seen: string | null) {
  return (
    releasesEnabled(version) &&
    (!seen || (compareVersions(version, seen) ?? 1) > 0)
  );
}
