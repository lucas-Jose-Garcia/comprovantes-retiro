// Recebe o arquivo do "Compartilhar" do Android e entrega para a página.
// Também guarda os arquivos do app no aparelho, para abrir rápido mesmo com internet ruim.
const VERSAO = 'app-v11';
const ARQUIVOS = ['./', 'index.html', 'app.js?v=11', 'style.css?v=11', 'manifest.webmanifest', 'icon-192.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).catch(() => {}));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('app-') && k !== VERSAO) await caches.delete(k);
  await self.clients.claim();
})()));

// Página: tenta a rede por até 1,5 s (pega versão nova); se demorar, usa a salva.
// Demais arquivos do próprio site: usa o salvo e atualiza por trás.
async function pagina(req) {
  const cache = await caches.open(VERSAO);
  const rede = fetch(req).then(r => { if (r.ok) cache.put('index.html', r.clone()); return r; });
  const salvo = await cache.match('index.html');
  if (!salvo) return rede;
  return Promise.race([rede.catch(() => salvo), new Promise(ok => setTimeout(() => ok(salvo), 1500))]);
}
async function arquivo(req) {
  const cache = await caches.open(VERSAO);
  const salvo = await cache.match(req);
  const rede = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => salvo);
  return salvo || rede;
}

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
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // API do Google: sempre rede
  e.respondWith(e.request.mode === 'navigate' ? pagina(e.request) : arquivo(e.request));
});
