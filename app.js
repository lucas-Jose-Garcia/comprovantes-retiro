'use strict';

const $ = s => document.querySelector(s);
const cfg = {
  get url() { return localStorage.getItem('apiUrl') || ''; },
  get chave() { return localStorage.getItem('apiChave') || ''; },
  salvar(url, chave) { localStorage.setItem('apiUrl', url.trim()); localStorage.setItem('apiChave', chave.trim()); },
};

let arquivo = null;      // File/Blob escolhido ou compartilhado
let inscricoes = [];     // lista mostrada em Comprovantes (derivada de todas)
const cache = JSON.parse(localStorage.getItem('cacheInscricoes') || 'null');
let todas = cache?.lista || []; // todas as inscrições (vem da API, guardada no aparelho)
let pendentesRede = 0;           // chamadas em andamento (mostra o indicador no topo)
let selecionada = null;  // id da inscrição escolhida
let enviando = false;

// ---------- service worker (para aparecer no "Compartilhar") ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// ---------- configuração ----------
// Link de configuração: ...#url=<endereço>&chave=<chave>
// Aceita o link de configuração inteiro (ou só a parte depois do #).
function extrairConfig(texto) {
  let t = String(texto || '').trim();
  if (!t.includes('url=') && /url%3D/i.test(t)) { try { t = decodeURIComponent(t); } catch (_) {} }
  const i = t.indexOf('url=');
  if (i < 0) return null;
  let resto = t.slice(i);
  if (/%26chave%3D|%3Fchave/i.test(resto) && !/[&?]chave=/.test(resto)) resto = decodeURIComponent(resto);
  const url = (/url=([^&#\s]+)/.exec(resto) || [])[1];
  const chave = (/chave=([^&#\s]+)/.exec(resto) || [])[1];
  if (!url || !chave) return null;
  return { url: decodeURIComponent(url), chave: decodeURIComponent(chave) };
}

(function lerHash() {
  const c = extrairConfig(location.hash);
  if (!c) return;
  cfg.salvar(c.url, c.chave);
  history.replaceState(null, '', location.pathname + location.search);
})();

function mostrarConfig(mostrar) {
  $('#cfgUrl').value = cfg.url;
  $('#cfgChave').value = cfg.chave;
  $('#cfgCancelar').hidden = !cfg.url;
  if (mostrar) abrirAba('config');
}
$('#cfgCancelar').onclick = () => abrirAba('home');
$('#cfgSalvar').onclick = () => {
  let url = $('#cfgUrl').value.trim(), chave = $('#cfgChave').value.trim();
  const colado = extrairConfig(url) || extrairConfig(chave);
  if (colado) ({ url, chave } = colado);
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return aviso('Endereço inválido: precisa ser o link /exec do Apps Script.', true);
  if (!chave) return aviso('Informe a chave.', true);
  cfg.salvar(url, chave);
  abrirAba('home');
  carregar();
};

// ---------- imagem ----------
$('#inpArquivo').onchange = e => { if (e.target.files[0]) usarArquivo(e.target.files[0]); };
$('#btnTrocar').onclick = () => { arquivo = null; $('#inpArquivo').value = ''; atualizarImagem(); };

function usarArquivo(f) { arquivo = f; atualizarImagem(); }

function atualizarImagem() {
  $('#semImagem').hidden = !!arquivo;
  $('#comImagem').hidden = !arquivo;
  const pv = $('#preview');
  pv.innerHTML = '';
  if (arquivo) {
    if (arquivo.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(arquivo);
      pv.appendChild(img);
    } else {
      pv.innerHTML = '<div class="pdf">📄</div>';
    }
    $('#nomeArquivo').textContent = arquivo.name || 'imagem compartilhada';
  }
  atualizarBotao();
}

// Arquivo recebido pelo "Compartilhar" (o service worker guardou no cache)
async function pegarCompartilhado() {
  if (!location.search.includes('compartilhado')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open('compartilhado');
    const resp = await cache.match('arquivo');
    if (!resp) return;
    const blob = await resp.blob();
    const nome = decodeURIComponent(resp.headers.get('x-nome') || 'comprovante');
    usarArquivo(new File([blob], nome, { type: blob.type }));
    await cache.delete('arquivo');
  } catch (e) {
    aviso('Não consegui ler a imagem compartilhada: ' + e.message, true);
  }
}

// ---------- lista ----------
$('#busca').oninput = desenharLista;
$('#chkTodas').onchange = () => redesenhar();
$('#btnAtualizar').onclick = () => girar($('#btnAtualizar'), carregar);

// Uma chamada só traz todas as inscrições; pendentes, duplicados e números saem dela.
let acoesEmAndamento = 0;
async function carregar() {
  if (!cfg.url) { mostrarConfig(true); $('#status').textContent = 'Configure a API para carregar as inscrições.'; return; }
  if (!todas.length) $('#status').textContent = 'Carregando…';
  rede(+1);
  try {
    const r = await fetch(`${cfg.url}?acao=todas&chave=${encodeURIComponent(cfg.chave)}`);
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro);
    if (acoesEmAndamento) return setTimeout(carregar, 1500); // não sobrescreve o que acabou de ser marcado
    todas = d.inscricoes;
    salvarCache();
    redesenhar();
  } catch (e) {
    if (todas.length) aviso('Sem conexão com a planilha; mostrando a última lista salva.', true);
    else $('#status').textContent = 'Erro ao carregar: ' + e.message;
  } finally { rede(-1); }
}
const carregarDup = carregar;
function salvarCache() { localStorage.setItem('cacheInscricoes', JSON.stringify({ quando: Date.now(), lista: todas })); }
function redesenhar() {
  inscricoes = $('#chkTodas').checked ? todas : todas.filter(i => !i.temComprovante && !i.remover);
  if (selecionada && !inscricoes.some(i => i.id === selecionada)) selecionada = null;
  desenharLista();
  desenharDup();
  desenharFin();
}
function rede(n) {
  pendentesRede = Math.max(0, pendentesRede + n);
  $('#sinc').hidden = !pendentesRede;
}

const normalizar = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function desenharLista() {
  const termo = normalizar($('#busca').value).trim();
  const digitos = termo.replace(/\D/g, '');
  const lista = inscricoes.filter(i => {
    if (!termo) return true;
    const texto = normalizar([i.nome, i.cidade, i.comunidade, i.contato].join(' '));
    return termo.split(/\s+/).every(t => texto.includes(t)) || (digitos.length >= 3 && String(i.telefone).includes(digitos));
  });
  const ul = $('#lista');
  ul.innerHTML = '';
  for (const i of lista) {
    const li = document.createElement('li');
    if (i.id === selecionada) li.className = 'sel';
    const nome = document.createElement('div');
    nome.className = 'nome';
    nome.textContent = i.nome || '(sem nome)';
    nome.append(...tags(i));
    const cp = document.createElement('button');
    cp.className = 'copiar';
    cp.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg><span>Copiar</span>'; cp.title = 'Copiar nome'; cp.setAttribute('aria-label', 'Copiar nome');
    cp.onclick = async e => {
      e.stopPropagation(); navigator.vibrate?.(8);
      try { await navigator.clipboard.writeText(i.nome || ''); aviso('Nome copiado: ' + i.nome); }
      catch (_) { aviso('Não consegui copiar.', true); }
    };
    li.appendChild(cp);
    li.append(nome, infoDe(i));
    if (i.id === selecionada) li.appendChild(acoesDe(i));
    li.onclick = e => { if (e.target.closest('.acoes, .copiar') || ocupado) return; navigator.vibrate?.(6); selecionada = selecionada === i.id ? null : i.id; desenharLista(); atualizarBotao(); };
    ul.appendChild(li);
  }
  const total = inscricoes.length;
  const pend = $('#chkTodas').checked ? 'inscrições' : (total === 1 ? 'inscrição sem comprovante' : 'inscrições sem comprovante');
  $('#status').textContent = termo ? `${lista.length} de ${total} ${pend}` : `${total} ${pend}`;
  atualizarBotao();
}

function tags(i) {
  const out = [];
  const t = (txt, cls) => { const e = document.createElement('span'); e.className = 'tag ' + cls; e.textContent = txt; out.push(e); };
  if (i.remover) t('remover', 'vermelha');
  if (i.dinheiro) t('dinheiro', 'verde');
  else if (i.temComprovante) t('comprovante', 'azul');
  return out;
}
function infoDe(i) {
  const d = document.createElement('div');
  d.className = 'info';
  d.textContent = [i.idade && i.idade + ' anos', i.cidade, i.comunidade, formatarTel(i.telefone), formatarData(diaBrasilia(i.data))].filter(Boolean).join(' · ');
  return d;
}
// Botão com feedback: vibra, trava enquanto a operação roda e mostra carregando.
let ocupado = false;
function botao(txt, cls, fn) {
  const b = document.createElement('button'); b.textContent = txt; b.className = cls;
  b.onclick = e => rodar(b, () => fn(e));
  return b;
}
async function rodar(b, fn) {
  if (ocupado || b.disabled) return;
  navigator.vibrate?.(12);
  ocupado = true; document.body.classList.add('ocupado');
  b.disabled = true; b.classList.add('carregando');
  try { await fn(); } finally {
    ocupado = false; document.body.classList.remove('ocupado');
    b.disabled = false; b.classList.remove('carregando');
  }
}

function acoesDe(i) {
  const d = document.createElement('div');
  d.className = 'acoes';
  if (i.temComprovante && !i.dinheiro) d.appendChild(botao('👁 Ver comprovante', 'mini azul', () => verComprovante(i)));
  if (i.dinheiro) d.appendChild(botao('Desfazer dinheiro', 'mini', () => acao(i, { acao: 'dinheiro', desfazer: true }, 'Dinheiro desmarcado')));
  else d.appendChild(botao('💵 Dinheiro', 'mini verde', () => {
    if (i.temComprovante && !confirm(`${i.nome} já tem comprovante. Trocar por DINHEIRO?`)) return;
    acao(i, { acao: 'dinheiro', substituir: i.temComprovante }, 'Marcado como DINHEIRO');
  }));
  d.appendChild(botaoRemover(i));
  return d;
}
function botaoRemover(i) {
  const remover = () => {
    if (!confirm(`Remover a inscrição de ${i.nome}?\n\nEla será APAGADA no Tally e a linha sai da planilha (não dá para desfazer). Se o Tally não aceitar, fica só marcada como REMOVER.`)) return;
    return removerNoTally(i);
  };
  if (!i.remover) return botao('🗑 Remover', 'mini vermelha', remover);
  const f = document.createDocumentFragment();
  f.append(botao('🗑 Tentar apagar de novo', 'mini vermelha', remover),
           botao('Desfazer', 'mini', () => acao(i, { acao: 'remover', valor: false }, 'Remoção desmarcada')));
  return f;
}

// O Chrome do Android não mostra PDF dentro da página, então o PDF.js desenha cada página como imagem.
// A biblioteca (pasta pdfjs/) só é baixada quando aparece o primeiro PDF.
const ehPdf = a => /pdf/i.test(a.tipo) || a.base64.startsWith('JVBERi'); // "%PDF-": às vezes o tipo vem genérico
let pdfjs;
async function carregarPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('./pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', document.baseURI).href;
  }
  return pdfjs;
}
async function desenharPdf(destino, base64) {
  destino.textContent = 'Abrindo o PDF…';
  let tarefa;
  try {
    const lib = await carregarPdfjs();
    tarefa = lib.getDocument({
      data: Uint8Array.from(atob(base64), c => c.charCodeAt(0)),
      standardFontDataUrl: new URL('pdfjs/standard_fonts/', document.baseURI).href,
      wasmUrl: new URL('pdfjs/wasm/', document.baseURI).href,
    });
    const doc = await tarefa.promise;
    for (let n = 1; n <= Math.min(doc.numPages, 10); n++) {
      if (!destino.isConnected) return; // fechou a janela no meio
      const pag = await doc.getPage(n);
      const larguraPx = (destino.clientWidth || 340) * Math.max(2, window.devicePixelRatio || 1);
      const viewport = pag.getViewport({ scale: larguraPx / pag.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
      await pag.render({ canvas, viewport }).promise;
      if (n === 1) destino.textContent = '';
      destino.appendChild(canvas);
    }
    if (doc.numPages > 10) destino.append(`Mostrando 10 de ${doc.numPages} páginas. Veja o resto no original.`);
  } catch (e) {
    console.error(e);
    destino.textContent = e.name === 'PasswordException' ? 'Esse PDF tem senha. Abra o original abaixo.' : 'Não consegui mostrar o PDF aqui. Abra o original abaixo.';
  } finally { if (tarefa) tarefa.destroy(); }
}

// Visualizar o comprovante já registrado (a API baixa do Drive/Tally e devolve a imagem).
const verComprovante = i => abrirVisor('arquivo', i.id, i.nome);
async function abrirVisor(acao, id, titulo) {
  rede(+1);
  try {
    const r = await fetch(`${cfg.url}?acao=${acao}&id=${encodeURIComponent(id)}&chave=${encodeURIComponent(cfg.chave)}`);
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro);
    const box = $('#visorConteudo'); box.innerHTML = '';
    const pdfs = [];
    for (const a of d.arquivos) {
      if (a.erro) { const p = document.createElement('p'); p.className = 'dica'; p.textContent = a.erro; box.appendChild(p); }
      else if (/^image\//.test(a.tipo)) { const img = document.createElement('img'); img.src = `data:${a.tipo};base64,${a.base64}`; box.appendChild(img); }
      else if (ehPdf(a)) { const p = document.createElement('div'); p.className = 'pdf-paginas'; box.appendChild(p); pdfs.push([p, a.base64]); }
      const l = document.createElement('a'); l.href = a.link; l.target = '_blank'; l.rel = 'noopener'; l.textContent = 'Abrir original ↗'; box.appendChild(l);
    }
    $('#visorTitulo').textContent = titulo || 'Comprovante';
    $('#visor').hidden = false;
    for (const [p, base64] of pdfs) await desenharPdf(p, base64); // depois de abrir: precisa da largura da janela
  } catch (e) { aviso('Não consegui abrir o comprovante: ' + e.message, true); }
  finally { rede(-1); }
}
$('#visorFechar').onclick = () => { $('#visor').hidden = true; $('#visorConteudo').innerHTML = ''; };
$('#visor').onclick = e => { if (e.target.id === 'visor') $('#visorFechar').click(); };

// Remover espera a resposta (precisa saber se o Tally apagou), com carregando no botão.
async function removerNoTally(i) {
  acoesEmAndamento++; rede(+1);
  try {
    const d = await post({ id: i.id, acao: 'remover', valor: true });
    if (d.apagado) {
      todas = todas.filter(x => x.id !== i.id);
      aviso(`✔ ${primeiroNome(i.nome)} apagada no Tally e na planilha.`);
    } else {
      i.remover = true;
      aviso(`Não apagou no Tally (${d.motivo || 'a API ainda não tem a remoção pelo Tally ativada'}). Ficou marcada como REMOVER.`, true);
    }
    salvarCache(); redesenhar();
  } catch (e) { aviso('Não deu certo: ' + e.message, true); }
  finally { acoesEmAndamento--; rede(-1); }
}

// Muda a tela na hora e grava por trás; se der erro, volta como estava.
function acao(i, extra, msg) {
  const antes = { ...i };
  if (extra.acao === 'dinheiro') { i.dinheiro = !extra.desfazer; i.temComprovante = !extra.desfazer; }
  if (extra.acao === 'remover') i.remover = extra.valor !== false;
  if (extra.acao === 'dinheiro' && !extra.desfazer) selecionada = null;
  redesenhar();
  aviso(`✔ ${msg}: ${primeiroNome(i.nome)}`);
  acoesEmAndamento++; rede(+1);
  post({ id: i.id, ...extra })
    .then(() => salvarCache())
    .catch(e => { Object.assign(i, antes); redesenhar(); aviso(`Não gravou (${primeiroNome(i.nome)}): ${e.message}`, true); })
    .finally(() => { acoesEmAndamento--; rede(-1); });
}
async function post(corpo) {
  const r = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita pré-verificação CORS
    body: JSON.stringify({ chave: cfg.chave, ...corpo }),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(d.erro);
  return d;
}

// ---------- abas ----------
const TITULOS = { home: 'Início', comprovantes: 'Comprovantes', financeiro: 'Financeiro', duplicados: 'Duplicidade', config: 'Configurações' };
function abrirAba(nome) {
  document.querySelectorAll('#abas button').forEach(x => x.classList.toggle('ativa', x.dataset.aba === nome));
  for (const [id, aba] of [['#abaHome', 'home'], ['#abaComprovantes', 'comprovantes'], ['#abaFinanceiro', 'financeiro'], ['#abaDuplicados', 'duplicados'], ['#abaConfig', 'config']]) $(id).hidden = nome !== aba;
  $('footer').hidden = nome !== 'comprovantes';
  $('#titulo').textContent = TITULOS[nome];
  if (nome === 'config') mostrarConfig(false);
  if (nome === 'financeiro') carregarFin();
  menu(false);
  scrollTo(0, 0);
}
function menu(abrir) { document.body.classList.toggle('menu-aberto', abrir); $('#fundoMenu').hidden = !abrir; }
$('#btnMenu').onclick = () => { navigator.vibrate?.(6); menu(!document.body.classList.contains('menu-aberto')); };
$('#fundoMenu').onclick = () => menu(false);
document.querySelectorAll('#abas button').forEach(b => b.onclick = () => { navigator.vibrate?.(6); abrirAba(b.dataset.aba); });
document.querySelectorAll('.card[data-ir]').forEach(c => c.onclick = () => {
  navigator.vibrate?.(8);
  const ir = c.dataset.ir;
  if (ir === 'duplicados') return abrirAba('duplicados');
  const todas = ir === 'todas';
  if ($('#chkTodas').checked !== todas) { $('#chkTodas').checked = todas; redesenhar(); }
  abrirAba('comprovantes');
});
// Veio do "Compartilhar" → Comprovantes; aberto pelo ícone → Início.
abrirAba(location.search.includes('compartilhado') ? 'comprovantes' : 'home');

// ---------- início (números) ----------
function desenharHome(qtdGrupos) {
  const ativas = todas.filter(i => !i.remover);
  const din = ativas.filter(i => i.dinheiro).length;
  const com = ativas.filter(i => i.temComprovante && !i.dinheiro).length;
  const sem = ativas.length - com - din;
  const pct = n => ativas.length ? Math.round(n * 100 / ativas.length) + '%' : '';
  $('#nTotal').textContent = ativas.length;
  $('#nCom').textContent = com; $('#dCom').textContent = pct(com);
  $('#nSem').textContent = sem; $('#dSem').textContent = pct(sem);
  $('#nDin').textContent = din; $('#dDin').textContent = pct(din);
  $('#nDup').textContent = qtdGrupos;
  $('#dDup').textContent = qtdGrupos ? 'grupo(s) para revisar' : 'nada para revisar';
  const q = JSON.parse(localStorage.getItem('cacheInscricoes') || 'null')?.quando;
  $('#statusHome').textContent = (q ? 'Atualizado às ' + new Date(q).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '') + ' · marcadas para remover não entram nos números';
  porDia(ativas);
  barras('#porCidade', ativas, 'cidade');
  barras('#porBairro', ativas, 'comunidade');
}
// Inscrições por dia: colunas do 1º dia até hoje (dias sem inscrição aparecem zerados)
function diaDe(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(diaBrasilia(s)); // o Tally grava em UTC
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
}
function porDia(lista) {
  const box = $('#porDia'), resumo = $('#resumoDia');
  const cont = {};
  for (const i of lista) { const d = diaDe(i.data); if (d) cont[+d] = (cont[+d] || 0) + 1; }
  const chaves = Object.keys(cont).map(Number).sort((a, b) => a - b);
  box.innerHTML = '';
  if (!chaves.length) { resumo.textContent = 'Sem datas para mostrar.'; return; }
  const agora = new Date(), hoje = +new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const dias = [];
  for (let d = new Date(chaves[0]); +d <= Math.max(hoje, chaves.at(-1)); d.setDate(d.getDate() + 1)) dias.push(+d);
  const max = Math.max(...dias.map(d => cont[d] || 0));
  const sem = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  for (const d of [...dias].reverse()) { // row-reverse: hoje fica à direita e visível sem rolar
    const n = cont[d] || 0, dt = new Date(d);
    const c = document.createElement('div');
    c.className = 'dia' + (d === hoje ? ' hoje' : '') + (n === max ? ' pico' : '');
    c.title = `${dt.toLocaleDateString('pt-BR')}: ${n} inscrição(ões)`;
    c.innerHTML = `<b>${n || ''}</b><span class="col"><i style="height:${n * 100 / max}%"></i></span>` +
      `<span class="dd">${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}</span><span class="ds">${d === hoje ? 'hoje' : sem[dt.getDay()]}</span>`;
    box.appendChild(c);
  }
  const total = dias.reduce((s, d) => s + (cont[d] || 0), 0);
  const pico = dias.find(d => (cont[d] || 0) === max), dp = new Date(pico);
  const ult7 = dias.slice(-7).reduce((s, d) => s + (cont[d] || 0), 0);
  resumo.innerHTML = `<span><b>${cont[hoje] || 0}</b> hoje</span><span><b>${ult7}</b> últimos 7 dias</span>` +
    `<span><b>${(total / dias.length).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</b> média/dia</span>` +
    `<span><b>${max}</b> recorde (${String(dp.getDate()).padStart(2, '0')}/${String(dp.getMonth() + 1).padStart(2, '0')})</span>`;
}
function barras(sel, lista, campo) {
  const grupos = {};
  for (const i of lista) {
    const v = String(i[campo] || '').trim() || 'Não informado';
    const k = normalizar(v).replace(/\s+/g, ' ');
    (grupos[k] = grupos[k] || { n: 0, nomes: {} }).n++;
    grupos[k].nomes[v] = (grupos[k].nomes[v] || 0) + 1;
  }
  const linhas = Object.values(grupos).map(g => ({ n: g.n, nome: Object.entries(g.nomes).sort((a, b) => b[1] - a[1])[0][0] })).sort((a, b) => b.n - a.n);
  const max = linhas[0]?.n || 1;
  const box = $(sel); box.innerHTML = '';
  const desenhar = todosItens => {
    box.innerHTML = '';
    for (const l of (todosItens ? linhas : linhas.slice(0, 8))) {
      const d = document.createElement('div'); d.className = 'barra-linha';
      d.innerHTML = '<span class="nome"></span><span class="trilho"><i></i></span><b></b>';
      d.querySelector('.nome').textContent = l.nome;
      d.querySelector('i').style.width = (l.n * 100 / max) + '%';
      d.querySelector('b').textContent = l.n;
      box.appendChild(d);
    }
    if (linhas.length > 8) box.appendChild(botao(todosItens ? 'Mostrar menos' : `Ver todos (${linhas.length})`, 'mini fantasma', () => desenhar(!todosItens)));
  };
  desenhar(false);
}

// ---------- duplicados ----------
const ignorados = () => JSON.parse(localStorage.getItem('dupIgnorados') || '[]');
$('#btnAtualizarDup').onclick = () => girar($('#btnAtualizarDup'), carregarDup);
async function girar(b, fn) {
  if (b.classList.contains('girando')) return;
  navigator.vibrate?.(8); b.classList.add('girando');
  try { await fn(); } finally { b.classList.remove('girando'); }
}
$('#chkIgnorados').onchange = desenharDup;


const nomeChave = n => normalizar(n).replace(/[^a-z ]/g, ' ').replace(/\b(de|da|do|dos|das|e)\b/g, ' ').replace(/\s+/g, ' ').trim();
function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const at = [i];
    for (let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = at;
  }
  return ant[b.length];
}
function parecidos(a, b) {
  const na = nomeChave(a.nome), nb = nomeChave(b.nome);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = na.split(' '), tb = nb.split(' ');
  const tel = x => String(x.telefone || '').replace(/\D/g, '').slice(-8);
  if (tel(a).length === 8 && tel(a) === tel(b) && ta[0] === tb[0]) return true;
  if (na.length >= 10 && distancia(na, nb) <= 2) return true;
  // um nome contém o outro (ex.: "Ana Souza" e "Ana Paula Souza")
  const [menor, maior] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return menor.length >= 2 && menor[0] === maior[0] && menor.every(p => maior.includes(p));
}

function grupos() {
  const pai = todas.map((_, i) => i);
  const raiz = i => (pai[i] === i ? i : (pai[i] = raiz(pai[i])));
  for (let i = 0; i < todas.length; i++)
    for (let j = i + 1; j < todas.length; j++)
      if (parecidos(todas[i], todas[j])) pai[raiz(i)] = raiz(j);
  const mapa = {};
  todas.forEach((x, i) => (mapa[raiz(i)] = mapa[raiz(i)] || []).push(x));
  return Object.values(mapa).filter(g => g.length > 1)
    .map(g => ({ chave: g.map(x => x.id).sort().join('|'), itens: g.sort((a, b) => String(a.data).localeCompare(String(b.data))) }));
}

const LETRAS = 'ABCDEFGHIJ';
const iguala = (campo, v) => /telefone|whats|celular/i.test(campo) ? String(v).replace(/\D/g, '').slice(-8) : normalizar(v).replace(/\s+/g, ' ').trim();

/** Tabela com o que muda entre as inscrições do grupo + resumo do que é igual. */
function comparacao(itens) {
  const box = document.createElement('div'); box.className = 'comparacao';
  const campos = (itens[0].campos || []).map(c => c[0]);
  const valor = (i, c) => ((i.campos || []).find(x => x[0] === c) || [])[1] || '';
  const iguais = [], difs = [];
  for (const c of campos) {
    const vs = itens.map(i => valor(i, c));
    if (vs.every(v => !v)) continue;
    (new Set(vs.map(v => iguala(c, v))).size === 1 ? iguais : difs).push([c, vs]);
  }
  if (!campos.length) { box.textContent = 'Atualize a API para ver a comparação.'; return box; }
  const t = document.createElement('table');
  const th = document.createElement('tr');
  th.innerHTML = '<th></th>' + itens.map((_, k) => `<th>${LETRAS[k]}</th>`).join('');
  t.appendChild(th);
  for (const [c, vs] of difs) {
    const tr = document.createElement('tr');
    const td0 = document.createElement('td'); td0.className = 'campo'; td0.textContent = c; tr.appendChild(td0);
    vs.forEach(v => {
      const td = document.createElement('td');
      if (/^https?:\/\//.test(v)) { const a = document.createElement('a'); a.href = v; a.target = '_blank'; a.textContent = 'ver imagem'; td.appendChild(a); }
      else td.textContent = v || '—';
      if (!v) td.className = 'vazio';
      tr.appendChild(td);
    });
    t.appendChild(tr);
  }
  const titulo = document.createElement('div'); titulo.className = 'subtitulo';
  titulo.textContent = difs.length ? `≠ Diferente em ${difs.length} campo(s)` : '≠ Nenhuma diferença — parece envio repetido';
  box.appendChild(titulo);
  if (difs.length) { const sc = document.createElement('div'); sc.className = 'rolar'; sc.appendChild(t); box.appendChild(sc); }
  if (iguais.length) {
    const p = document.createElement('div'); p.className = 'iguais';
    p.innerHTML = '<b>= Igual em:</b> ';
    p.append(iguais.map(([c]) => c.replace(/:$/, '')).join(' · '));
    box.appendChild(p);
  }
  return box;
}

function desenharDup() {
  const ign = ignorados();
  const todos = grupos();
  const pendentes = todos.filter(g => !ign.includes(g.chave) && g.itens.filter(x => !x.remover).length > 1);
  const mostrar = $('#chkIgnorados').checked ? todos : pendentes;
  $('#qtdDup').hidden = !pendentes.length; $('#qtdDup').textContent = pendentes.length;
  desenharHome(pendentes.length);
  $('#statusDup').textContent = todos.length
    ? `${pendentes.length} grupo(s) para revisar · ${todos.length - pendentes.length} resolvido(s)/ignorado(s)`
    : 'Nenhum possível duplicado encontrado. 🎉';
  const box = $('#grupos'); box.innerHTML = '';
  for (const g of mostrar) {
    const div = document.createElement('div');
    div.className = 'grupo' + (pendentes.includes(g) ? '' : ' resolvido');
    for (const i of g.itens) {
      const linha = document.createElement('div');
      linha.className = 'item' + (i.remover ? ' removido' : '');
      const nome = document.createElement('div'); nome.className = 'nome';
      const letra = document.createElement('span'); letra.className = 'letra'; letra.textContent = LETRAS[g.itens.indexOf(i)];
      nome.append(letra, i.nome || '(sem nome)', ...tags(i));
      if (!i.temComprovante) { const t = document.createElement('span'); t.className = 'tag cinza'; t.textContent = 'sem comprovante'; nome.appendChild(t); }
      const inf = infoDe(i); const hora = brasilia(i.data).slice(11, 16); if (hora) inf.textContent += ' ' + hora;
      const ac = document.createElement('div'); ac.className = 'acoes'; ac.appendChild(botaoRemover(i));
      linha.append(nome, inf, ac);
      div.appendChild(linha);
    }
    div.appendChild(comparacao(g.itens));
    const ehIgn = ign.includes(g.chave);
    div.appendChild(botao(ehIgn ? 'Voltar a revisar' : 'Não é duplicado', 'mini fantasma', () => {
      localStorage.setItem('dupIgnorados', JSON.stringify(ehIgn ? ign.filter(k => k !== g.chave) : [...ign, g.chave]));
      desenharDup();
    }));
    box.appendChild(div);
  }
}

function formatarTel(t) {
  const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t || '';
}
function formatarData(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  return m ? `${m[3]}/${m[2]}` : '';
}

// ---------- envio ----------
function atualizarBotao() {
  const b = $('#btnEnviar');
  const insc = inscricoes.find(i => i.id === selecionada);
  b.disabled = enviando || !arquivo || !insc;
  b.classList.toggle('carregando', enviando);
  b.textContent = enviando ? 'Enviando…'
    : !arquivo && !insc ? 'Escolha a imagem e a inscrição'
    : !arquivo ? 'Escolha a imagem'
    : !insc ? 'Escolha a inscrição'
    : `Enviar comprovante de ${primeiroNome(insc.nome)}`;
}
const primeiroNome = n => String(n || '').trim().split(/\s+/).slice(0, 2).join(' ');

$('#btnEnviar').onclick = async () => {
  const insc = inscricoes.find(i => i.id === selecionada);
  if (!arquivo || !insc) return;
  let substituir = false;
  if (insc.temComprovante) {
    if (!confirm(`${insc.nome} já tem comprovante. Substituir pelo novo?`)) return;
    substituir = true;
  }
  navigator.vibrate?.(12);
  enviando = true; ocupado = true; document.body.classList.add('ocupado'); atualizarBotao();
  try {
    const base64 = await paraBase64(arquivo);
    const d = await post({ id: insc.id, nomeArquivo: arquivo.name, tipo: arquivo.type, base64, substituir });
    aviso(`✔ Comprovante de ${d.nome} salvo.`);
    arquivo = null; selecionada = null; $('#inpArquivo').value = ''; $('#busca').value = '';
    insc.temComprovante = true; insc.dinheiro = false;
    salvarCache(); atualizarImagem(); redesenhar();
  } catch (e) {
    aviso('Não deu certo: ' + e.message, true);
  } finally {
    enviando = false; ocupado = false; document.body.classList.remove('ocupado'); atualizarBotao();
  }
};

function paraBase64(blob) {
  return new Promise((ok, falha) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1]);
    fr.onerror = () => falha(fr.error);
    fr.readAsDataURL(blob);
  });
}

let timerAviso;
function aviso(msg, erro = false) {
  const a = $('#aviso');
  a.textContent = msg;
  a.className = erro ? 'erro' : 'ok';
  a.hidden = false;
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => { a.hidden = true; }, erro ? 6000 : 3500);
}

// ---------- financeiro ----------
// Valor de cada lote e último dia dele (horário de Brasília). Mudou o preço ou o prazo? É só aqui.
const LOTES = [
  { nome: '1º lote', ate: '2027-01-01', valor: 20 },
  { nome: '2º lote', ate: '2027-01-17', valor: 25 },
  { nome: '3º lote', ate: '2027-01-21', valor: 30 }, // depois do prazo continua valendo o último lote
];
const MESES_FIXOS = ['2026-12', '2027-01'];
const CATEGORIAS = {
  Receita: ['Doação', 'Oferta', 'Rifa', 'Venda', 'Inscrição em dinheiro', 'Outros'],
  Despesa: ['Alimentação', 'Decoração', 'Material', 'Som e iluminação', 'Lembrancinhas', 'Transporte', 'Outros'],
};
let lancamentos = JSON.parse(localStorage.getItem('cacheFinanceiro') || '[]');
let finFiltro = '', finAberto = null, finSalvando = 0;
let finEdicao = null; // { id, tipo, novo, temArquivo } do formulário aberto
let finImagem = null;

const dinheiro = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
const somar = (l, f) => l.reduce((s, x) => s + f(x), 0);

// O Tally grava "aaaa-mm-dd hh:mm:ss" em UTC; converte para Brasília (UTC-3, sem horário de verão).
// Devolve "aaaa-mm-ddThh:mm…", ou só o dia quando não há hora.
function brasilia(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(String(s || ''));
  if (!m) return (/^\d{4}-\d{2}-\d{2}/.exec(String(s || '')) || [''])[0];
  return new Date(Date.parse(`${m[1]}T${m[2]}Z`) - 3 * 3600e3).toISOString();
}
const diaBrasilia = s => brasilia(s).slice(0, 10);
const loteDe = dia => LOTES.find(l => dia <= l.ate) || LOTES.at(-1);
function nomeMes(m) {
  const n = new Date(m + '-15T12:00').toLocaleDateString('pt-BR', { month: 'long' });
  return n[0].toUpperCase() + n.slice(1);
}

function calcularFin() {
  const insc = [], semData = [];
  for (const i of todas) {
    if (i.remover) continue;
    const dia = diaBrasilia(i.data);
    if (!dia) { semData.push(i); continue; }
    const lote = loteDe(dia);
    insc.push({ mes: dia.slice(0, 7), lote, valor: lote.valor, certo: i.temComprovante && !i.dinheiro, dinheiro: i.dinheiro });
  }
  const certas = insc.filter(i => i.certo), incertas = insc.filter(i => !i.certo);
  const receitas = lancamentos.filter(l => l.tipo === 'Receita'), despesas = lancamentos.filter(l => l.tipo === 'Despesa');
  const v = l => somar(l, x => x.valor);
  const receita = v(certas) + v(receitas);
  const meses = [...new Set([...MESES_FIXOS, ...insc.map(i => i.mes), ...receitas.map(r => r.data.slice(0, 7))])].sort();
  return { certas, incertas, receitas, despesas, semData, meses, receita, despesa: v(despesas), saldo: receita - v(despesas), incerto: v(incertas), v };
}

function tabela(cab, linhas) {
  const t = el('table', 'fin-tabela');
  const topo = el('tr'); cab.forEach(c => topo.append(el('th', '', c))); t.append(topo);
  for (const { cels, cls } of linhas) { const tr = el('tr', cls); cels.forEach(c => tr.append(el('td', '', c))); t.append(tr); }
  return t;
}

function desenharFin() {
  const c = calcularFin(), v = c.v;
  $('#fSaldo').textContent = dinheiro(c.saldo);
  $('#fRec').textContent = dinheiro(c.receita);
  $('#fDesp').textContent = dinheiro(c.despesa);
  $('#fInc').textContent = c.incerto ? `+ ${dinheiro(c.incerto)} sem certeza` : '';

  const doMes = (l, m) => l.filter(x => (x.mes || x.data.slice(0, 7)) === m);
  const conta = c.meses.filter(m => MESES_FIXOS.includes(m) || doMes(c.certas, m).length)
    .map(m => [nomeMes(m), doMes(c.certas, m)]);
  $('#finConta').replaceChildren(...[...conta, ['Total', c.certas]].map(([nome, l]) => {
    const d = el('div', nome === 'Total' ? 'total' : '');
    d.append(el('span', '', nome), el('b', '', dinheiro(v(l))), el('small', '', `${l.length} ${l.length === 1 ? 'inscrição' : 'inscrições'}`));
    return d;
  }));

  const linhaMes = (nome, l, cls) => ({ cls, cels: [nome, ...c.meses.map(m => dinheiro(v(doMes(l, m)))), dinheiro(v(l))] });
  $('#finMeses').replaceChildren(tabela(['', ...c.meses.map(nomeMes), 'Total'], [
    linhaMes('Conta da Paróquia', c.certas),
    linhaMes('Receitas cadastradas', c.receitas),
    linhaMes('Total', [...c.certas, ...c.receitas], 'total'),
    linhaMes('Sem certeza (fora do total)', c.incertas, 'incerto'),
  ]));

  const linhaIncerta = (nome, l) => ({ cls: 'incerto', cels: [nome, String(l.length), '', dinheiro(v(l))] });
  $('#finLotes').replaceChildren(tabela(['', 'Qtd.', 'Valor', 'Soma'], [
    ...LOTES.map(lt => { const l = c.certas.filter(i => i.lote === lt); return { cels: [lt.nome, String(l.length), dinheiro(lt.valor), dinheiro(v(l))] }; }),
    { cls: 'total', cels: ['Com comprovante', String(c.certas.length), '', dinheiro(v(c.certas))] },
    linhaIncerta('Sem certeza', c.incertas),
    linhaIncerta('· sem comprovante', c.incertas.filter(i => !i.dinheiro)),
    linhaIncerta('· dinheiro', c.incertas.filter(i => i.dinheiro)),
  ]));
  $('#finAviso').hidden = !c.semData.length;
  $('#finAviso').textContent = `${c.semData.length} inscrição(ões) sem data na planilha ficaram fora da conta.`;

  $('#finOrigens').replaceChildren(tabela(['', 'Qtd.', 'Soma'], [
    ...[['Conta', 'Conta'], ['Retiro', 'Retiro'], ['Devolução', 'Devolução (a igreja devolve)']].map(([o, nome]) => {
      const l = c.despesas.filter(d => d.origem === o); return { cels: [nome, String(l.length), dinheiro(v(l))] };
    }),
    { cls: 'total', cels: ['Total', String(c.despesas.length), dinheiro(c.despesa)] },
  ]));
  desenharLancamentos();
}

function desenharLancamentos() {
  const ul = $('#finLista'); ul.replaceChildren();
  const lista = lancamentos.filter(l => !finFiltro || l.tipo === finFiltro).sort((a, b) => b.data.localeCompare(a.data));
  if (!lista.length) ul.append(el('li', 'vazio', 'Nada cadastrado ainda.'));
  for (const l of lista) {
    const li = el('li', l.id === finAberto ? 'sel' : ''), topo = el('div', 'fin-item');
    const txt = el('div');
    txt.append(el('div', 'nome', l.descricao),
      el('div', 'info', [formatarData(l.data), l.categoria, l.origem, l.temArquivo && '📎 comprovante'].filter(Boolean).join(' · ')));
    topo.append(txt, el('b', l.tipo === 'Despesa' ? 'sai' : 'entra', (l.tipo === 'Despesa' ? '− ' : '+ ') + dinheiro(l.valor)));
    li.append(topo);
    if (l.id === finAberto) {
      const ac = el('div', 'acoes');
      if (l.temArquivo) ac.append(botao('👁 Ver', 'mini azul', () => abrirVisor('arquivoFin', l.id, l.descricao)));
      ac.append(botao('✏ Editar', 'mini', () => abrirForm(l.tipo, l)), botao('🗑 Excluir', 'mini vermelha', () => excluirFin(l)));
      li.append(ac);
    }
    li.onclick = e => { if (e.target.closest('.acoes') || ocupado) return; finAberto = finAberto === l.id ? null : l.id; desenharLancamentos(); };
    ul.append(li);
  }
}
document.querySelectorAll('#finFiltro button').forEach(b => b.onclick = () => {
  finFiltro = b.dataset.f;
  document.querySelectorAll('#finFiltro button').forEach(x => x.classList.toggle('ativo', x === b));
  desenharLancamentos();
});
$('#btnAtualizarFin').onclick = () => girar($('#btnAtualizarFin'), () => Promise.all([carregar(), carregarFin()]));

let finVersao = 0; // muda a cada gravação: descarta uma leitura que começou antes dela
async function carregarFin() {
  if (!cfg.url) return;
  const versao = finVersao;
  rede(+1);
  try {
    const r = await fetch(`${cfg.url}?acao=financeiro&chave=${encodeURIComponent(cfg.chave)}`);
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro);
    if (finSalvando || versao !== finVersao) return;
    lancamentos = d.lancamentos; salvarFinCache(); desenharFin();
    $('#statusFin').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    $('#statusFin').textContent = 'Não consegui atualizar os cadastros (' + e.message + '). Os valores podem estar desatualizados.';
  } finally { rede(-1); }
}
function salvarFinCache() { localStorage.setItem('cacheFinanceiro', JSON.stringify(lancamentos)); }

// ---- formulário ----
$('#finNovaReceita').onclick = () => abrirForm('Receita');
$('#finNovaDespesa').onclick = () => abrirForm('Despesa');
$('#finFechar').onclick = () => fecharForm();

function abrirForm(tipo, l) {
  finEdicao = { id: l?.id || crypto.randomUUID(), tipo, novo: !l, temArquivo: !!l?.temArquivo };
  $('#finFormTitulo').textContent = (l ? 'Editar ' : 'Nova ') + tipo.toLowerCase();
  $('#finDesc').value = l?.descricao || '';
  $('#finCat').value = l?.categoria || '';
  $('#finValor').value = l ? l.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  $('#finData').value = l?.data || diaBrasilia(new Date().toISOString());
  document.querySelectorAll('[name=finOrigem]').forEach(r => { r.checked = r.value === l?.origem; });
  $('#finSoDespesa').hidden = tipo !== 'Despesa';
  const usadas = lancamentos.filter(x => x.tipo === tipo).map(x => x.categoria);
  $('#finCats').replaceChildren(...[...new Set([...usadas, ...CATEGORIAS[tipo]])].map(c => { const o = el('option'); o.value = c; return o; }));
  usarImagemFin(null);
  $('#finForm').hidden = false;
  $('#finForm .fin-campos').scrollTop = 0;
}
function fecharForm() { if (finSalvando) return; $('#finForm').hidden = true; usarImagemFin(null); finEdicao = null; }

for (const id of ['#finCamera', '#finGaleria']) $(id).onchange = e => {
  if (e.target.files[0]) { usarImagemFin(e.target.files[0]); fecharCamera(); }
  e.target.value = '';
};

// ---- câmera dentro do app ----
// O <input capture> só sugere a câmera traseira e muitos aparelhos abrem a frontal; aqui o app escolhe.
let camFluxo = null, camPedido = 0;
$('#finAbrirCamera').onclick = abrirCamera;
$('#camFechar').onclick = fecharCamera;
$('#camDisparo').onclick = fotografar;
$('#camLuz').onclick = async () => {
  const ligar = !$('#camLuz').classList.contains('ligada');
  try {
    await camFluxo.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: ligar }] });
    $('#camLuz').classList.toggle('ligada', ligar);
  } catch (_) { aviso('Não consegui mudar a lanterna.', true); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden && camFluxo) fecharCamera(); });

async function abrirCamera() {
  const pedido = ++camPedido, video = $('#camVideo');
  $('#camera').hidden = false;
  $('#camErro').hidden = $('#camDisparo').disabled = $('#camLuz').hidden = true;
  $('#camLuz').classList.remove('ligada');
  const pedir = facingMode => navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode, width: { ideal: 2560 }, height: { ideal: 1440 } } });
  try {
    let fluxo;
    try { fluxo = await pedir({ exact: 'environment' }); }
    catch (e) {
      if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e;
      fluxo = await pedir('environment'); // aparelho sem câmera traseira: usa a que tiver
    }
    if (pedido !== camPedido) return fluxo.getTracks().forEach(t => t.stop()); // fechou enquanto abria
    camFluxo = fluxo;
    video.srcObject = fluxo;
    await video.play();
    if (pedido !== camPedido) return;
    $('#camDisparo').disabled = false;
    $('#camLuz').hidden = !fluxo.getVideoTracks()[0].getCapabilities?.().torch;
  } catch (e) {
    if (pedido !== camPedido) return;
    pararCamera();
    $('#camMotivo').textContent = e.name === 'NotAllowedError'
      ? 'O app está sem permissão para usar a câmera. Libere nas permissões do site ou do app, ou use a câmera do celular.'
      : 'Não consegui abrir a câmera aqui. Use a câmera do celular.';
    $('#camErro').hidden = false;
  }
}
function pararCamera() {
  camFluxo?.getTracks().forEach(t => t.stop());
  camFluxo = null; $('#camVideo').srcObject = null;
}
function fecharCamera() { camPedido++; pararCamera(); $('#camera').hidden = true; }
async function fotografar() {
  const video = $('#camVideo'), pedido = camPedido;
  if (!video.videoWidth) return;
  $('#camDisparo').disabled = true; navigator.vibrate?.(15);
  const cv = document.createElement('canvas');
  cv.width = video.videoWidth; cv.height = video.videoHeight;
  cv.getContext('2d').drawImage(video, 0, 0);
  const b = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', .92));
  if (pedido !== camPedido) return;
  if (!b) { $('#camDisparo').disabled = false; return aviso('A foto não saiu. Tente de novo.', true); }
  usarImagemFin(new File([b], 'comprovante.jpg', { type: 'image/jpeg' }));
  fecharCamera();
}
$('#finTirarFoto').onclick = () => usarImagemFin(null);
function usarImagemFin(f) {
  finImagem = f;
  const img = $('#finPreview');
  if (img.src) URL.revokeObjectURL(img.src);
  if (f) img.src = URL.createObjectURL(f); else img.removeAttribute('src');
  img.hidden = $('#finTirarFoto').hidden = !f;
  $('#finJaTem').hidden = !!f || !finEdicao?.temArquivo;
}

// "1.234,56", "1234,56", "1234.56" e "R$ 50" → número (NaN se não der para entender)
function lerValor(s) {
  s = String(s).replace(/R\$|\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : NaN;
}

// Foto de celular tem vários MB: reduz para no máximo 1800 px, que ainda deixa a nota legível.
async function reduzir(f) {
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    const cx = cv.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
    cx.drawImage(bmp, 0, 0, cv.width, cv.height);
    const b = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', .85));
    if (b && b.size < f.size) return new File([b], 'comprovante.jpg', { type: 'image/jpeg' });
  } catch (_) { /* formato que o navegador não abre: envia o original */ }
  return f;
}

$('#finForm form').onsubmit = e => { e.preventDefault(); rodar($('#finSalvar'), salvarForm); };
async function salvarForm() {
  const ed = finEdicao;
  const corpo = {
    acao: 'finSalvar', id: ed.id, tipo: ed.tipo, data: $('#finData').value,
    descricao: $('#finDesc').value.trim(), categoria: $('#finCat').value.trim(), valor: lerValor($('#finValor').value),
  };
  if (!corpo.descricao) return aviso('Informe a descrição.', true);
  if (!corpo.categoria) return aviso('Informe a categoria.', true);
  if (!(corpo.valor > 0)) return aviso('Confira o valor (ex.: 150,00).', true);
  if (!corpo.data) return aviso('Informe a data.', true);
  if (ed.tipo === 'Despesa') {
    corpo.origem = document.querySelector('[name=finOrigem]:checked')?.value;
    if (!corpo.origem) return aviso('Escolha a origem do dinheiro.', true);
  }
  finSalvando++; rede(+1);
  let salvou = false;
  try {
    if (ed.tipo === 'Despesa' && finImagem) {
      const f = await reduzir(finImagem);
      Object.assign(corpo, { base64: await paraBase64(f), tipoArquivo: f.type, nomeArquivo: f.name });
    }
    const { lancamento } = await post(corpo);
    lancamentos = [...lancamentos.filter(l => l.id !== lancamento.id), lancamento];
    finVersao++; salvou = true;
    salvarFinCache(); desenharFin();
    aviso(`✔ ${ed.tipo} salva: ${lancamento.descricao}`);
  } catch (e) { aviso('Não salvou: ' + e.message, true); }
  finally { finSalvando--; rede(-1); }
  if (salvou) fecharForm();
}

async function excluirFin(l) {
  if (!confirm(`Excluir "${l.descricao}" (${dinheiro(l.valor)})?${l.temArquivo ? '\n\nA foto do comprovante vai para a lixeira do Drive.' : ''}`)) return;
  finSalvando++; rede(+1);
  try {
    await post({ acao: 'finExcluir', id: l.id });
    lancamentos = lancamentos.filter(x => x.id !== l.id);
    finVersao++; salvarFinCache(); desenharFin();
    aviso('✔ Excluído: ' + l.descricao);
  } catch (e) { aviso('Não excluiu: ' + e.message, true); }
  finally { finSalvando--; rede(-1); }
}

// ---------- início ----------
pegarCompartilhado();
if (todas.length || lancamentos.length) redesenhar(); // mostra na hora a última lista salva
carregar();                    // e atualiza por trás
