# T24 — fichas de massa e produção

Em **Mais → Fichas e preço sugerido**, escolha **Massa (rende gramas)** ao criar uma ficha. Informe o rendimento do lote em gramas e os insumos do lote. A consulta mostra o custo do lote e por grama. A ficha de massa serve de ingrediente e não tem margem nem preço de venda. O tipo é definido no cadastro.

Na ficha de sabor, escolha **Massa** no componente e informe a quantidade em gramas por doce ou pelo lote inteiro. A ficha usa o custo do lote da massa dividido pelo rendimento com precisão integral e arredonda o total do componente para cima ao centavo. O custo por grama exibido serve de referência. A atualização da massa recalcula os sabores vinculados. Uma massa pode ser inativada, mas a referência é preservada, o custo fica pendente e o banco impede a exclusão enquanto houver vínculo. Massas aceitam apenas insumos.

Em **Hoje → Preparar**, o administrador vê massas, quantidade aproximada de lotes e insumos de acabamento pela data e pelo peso dos doces. O bloco considera as unidades físicas dos pedidos confirmados ou em produção, incluindo os sabores dos kits. Itens sem ficha ficam identificados. A lista de compras detalha os insumos usados nas massas, proporcionalmente à quantidade planejada nos lotes de sabor. A tela não movimenta estoque.

O custo de pedidos e relatórios usa as fichas atuais. No cálculo por peso, uma ficha de sabor ativa e única para o mesmo produto e peso informa a parte de massa já coberta pelas fichas de massa. Somente a parte restante usa o custo dos insumos de massa do perfil por peso. Acabamentos e embalagens conservam suas regras. Se a soma de massas vinculadas ultrapassar o peso de massa do kit, o custo fica pendente até a revisão dos pesos.

## Ativação após aprovação e publicação

1. No workflow de manutenção do banco, execute **PRE_CHECAGEM** no ambiente de destino. Confira se a migração `0033` é a próxima pendente e se não há violações de integridade. Se o banco exibido ou a sequência divergir, pare e confira a configuração do workflow.
2. Faça um backup privado e ensaie a restauração antes de aplicar. Confira que as fichas e quantidades existentes estão no backup. Se a restauração falhar, preserve o original e investigue antes de aplicar a migração.
3. Após aprovação do responsável, execute **APLICAR_PENDENTES** no destino conferido. Rode **PRE_CHECAGEM** novamente. O esperado é `0033` aplicada e nenhuma violação de FK. Se der erro, conserve o log e o backup. A aplicação parcial não deve ser refeita por SQL avulso.
4. Confira as fichas existentes e teste uma massa e um sabor com dados fictícios no ambiente de teste. Antes da `0033`, a tela oferece apenas fichas de sabor. O cache de estrutura pode levar até 15 minutos para mostrar os controles após a migração.

As verificações e a restauração desta entrega foram realizadas em SQLite/D1 locais.
