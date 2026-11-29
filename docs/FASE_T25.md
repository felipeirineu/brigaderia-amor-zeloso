# T25 — pronta-entrega e vendas iFood

Em **Mais → Pronta-entrega**, use **+ Prontos** para registrar individuais, caixas vinculadas ou kits com os sabores da composição. Informe a quantidade de embalagens e, se quiser, a validade. Uma data em **Agendar para** envia a produção ao Hoje e ao **Preparar**. Use **Concluir produção** quando os doces estiverem prontos. O saldo só sobe na conclusão. A produção de pronta-entrega não baixa insumos automaticamente.

**Trocar embalagem** conserva o sabor, o peso, a validade e a quantidade de doces. Para montar uma caixa, informe a quantidade exata de individuais que complete a embalagem vinculada. Kits montados e lotes vencidos não podem ser reembalados. Em **Perda / ajuste**, selecione o saldo e informe um motivo. Lotes vencidos continuam visíveis para conferência e baixa manual.

**Venda iFood** é um lançamento manual. Selecione os itens disponíveis e confira o valor sugerido. É possível editar o valor e guardar uma referência opcional do pedido. A venda baixa estoque no mesmo lançamento. A comissão usa o divisor da Empresa, com arredondamento ao centavo mais próximo. Caixas e individuais usam a sugestão da ficha quando disponível. Kits usam o preço de tabela registrado na produção como base para aplicar o divisor. O lucro usa as fichas e o custo de embalagem disponíveis na hora da venda. Se faltar um custo, o lucro fica pendente. O lançamento não cria cliente, conta a receber ou recebimento de repasse.

O histórico registra o autor, horário, motivo e variação do saldo. Assim como no estoque de insumos, a operadora pode registrar produção, trocas, vendas, perdas e ajustes. Estorna somente os próprios movimentos do dia em Fortaleza. A administração pode estornar movimentos anteriores e de outros usuários. Todo estorno requer motivo e saldo suficiente. O relatório separa iFood e perdas das vendas diretas. A exportação específica usa apenas o período, sem filtros de cliente ou condição.

## Ativação

1. Depois de revisão e aprovação, rode **PRE_CHECAGEM** no destino correto. A próxima migração deve ser `0034`. Confira as violações de chave. Se houver divergência, pare para conferir o destino.
2. Faça backup privado e confira a restauração antes de executar **APLICAR_PENDENTES** no mesmo destino. Em caso de falha, preserve o log e o backup para diagnóstico.
3. Rode **PRE_CHECAGEM** de novo. Espere `0034` aplicada e zero violações de chave. Em alternativa à espera pelo cache de até 15 minutos, siga o procedimento habitual de atualização após publicação.
4. No ambiente de teste, registre produção, venda e estorno com dados DEMONSTRAÇÃO. Antes da `0034`, a tela mostra um aviso e o restante da gestão continua disponível.
