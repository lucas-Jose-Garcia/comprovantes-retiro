// Recebe o arquivo do "Compartilhar" do Android e entrega para a página.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/compartilhar')) {
    e.respondWith((async () => {
      const dados = await e.request.formData();
      const arquivo = dados.get('arquivo');
      if (arquivo && typeof arquivo !== 'string') {
        const cache = await caches.open('compartilhado');
        await cache.put('arquivo', new Response(arquivo, {
          headers: { 'content-type': arquivo.type || 'application/octet-stream', 'x-nome': encodeURIComponent(arquivo.name || 'comprovante') },
        }));
      }
      return Response.redirect(new URL('./?compartilhado=1', self.registration.scope).href, 303);
    })());
  }
});
