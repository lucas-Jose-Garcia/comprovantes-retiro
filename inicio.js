'use strict';
// Último arquivo: liga tudo.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

if (!lerHash()) {
  if (acesso) {
    // Veio do "Compartilhar" → Comprovantes; aberto pelo ícone → primeira aba que este acesso abre.
    abrirAba(location.search.includes('compartilhado') ? 'comprovantes' : primeiraAba());
    redesenhar(); // mostra na hora a última lista salva
  } else abrirEntrar(cfg.chave ? 'Conectando e baixando a lista…' : '');
  if (cfg.chave) carregar(); // e atualiza por trás
  enviarFila(); carregarFotos();
}
pegarCompartilhado();
