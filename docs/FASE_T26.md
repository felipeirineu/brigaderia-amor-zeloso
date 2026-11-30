# T26 — entrega parcial e degustação

No Hoje, no detalhe do pedido ou no lote com um único pedido em entrega ou retirada, abra **Entrega parcial**. Ajuste quantas embalagens ou avulsos ficaram com o cliente. Escolha o destino do restante em cada linha. **Dividir destinos** distribui as sobras entre estoque, perda e degustação. Se nada ficou com o cliente, cancele o pedido.

Caixas e kits são contados por embalagem inteira. O estoque recebe a composição original e preserva a validade quando registrada no pedido. Sem data disponível, o saldo fica sem validade e sem fabricação informadas. Degustações e perdas não viram saldo vendável.

O total usa os preços gravados no pedido e somente as embalagens que ficaram. A troca de doces continua limitada às unidades elegíveis entregues, com desconto recalculado pelo menor preço. Para confirmar, o novo total precisa cobrir o que já foi recebido. Se necessário, regularize o recebimento antes de confirmar. A conta, os vencimentos, a cobrança e os arquivos usam o novo total. Os itens originais continuam no histórico.

**Desfazer entrega** usa a janela padrão de 30 segundos. O pedido volta ao status e valor anteriores, a entrada de estoque é compensada e a perda ou degustação deixa de contar no relatório. O desfazimento exige saldo e ausência de fechamento para o pedido.

Em **Mais → Pronta-entrega → + Prontos**, escolha **Degustação** para produzir sem criar saldo vendável. Planos aparecem no Hoje e no **Preparar** até serem concluídos. Sem data informada, a fabricação é registrada na data da entrada ou da conclusão do agendamento. O histórico mostra fabricação junto da validade no saldo. Relatórios combinam degustação de produção e de sobras, com custo estimado pelas fichas. **Perdas** soma trocas, perdas do estoque e sobras marcadas como perda.

## Ativação após revisão e publicação

1. Rode **PRE_CHECAGEM** no destino correto e confira que a próxima migração é `0035`. Preserve o backup privado e teste a restauração.
2. Após aprovação, execute **APLICAR_PENDENTES** no mesmo destino. Se falhar, conserve o log e o backup. Confira a causa antes de repetir.
3. Rode **PRE_CHECAGEM** outra vez. O esperado é `0035` aplicada e zero violações de chave. Valide uma entrega parcial e um agendamento com dados DEMONSTRAÇÃO no ambiente de teste. A gestão anterior permanece disponível antes da migração, sem os novos controles. O cache de estrutura pode levar até 15 minutos para reconhecê-la.
