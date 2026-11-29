/**
 * Erros de página que contam como falha nos testes de tela.
 * No WebKit, requisições em andamento canceladas por navegação ou pelo
 * encerramento do servidor de teste aparecem como "... due to access control
 * checks." Não são defeitos do app (mesma origem, sem CORS) e são ignoradas.
 */
export function keepPageError(message) {
  return !/due to access control checks\.?$/.test(message);
}
