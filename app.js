'use strict';

const $ = s => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
const icone = nome => { const m = document.createElement('span'); m.innerHTML = `<svg aria-hidden="true"><use href="#i-${nome}"/></svg>`; return m.firstChild; };
const lerLocal = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k)) ?? padrao; } catch (_) { return padrao; } };
const salvarLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { console.error(e); return false; } };

const cfg = {
  get url() { return localStorage.getItem('apiUrl') || ''; },
  get chave() { return localStorage.getItem('apiChave') || ''; },
  salvar(url, chave) { localStorage.setItem('apiUrl', url.trim()); localStorage.setItem('apiChave', chave.trim()); },
};

const cache = lerLocal('cacheInscricoes', null);
let todas = cache?.lista || [];  // todas as inscrições que este acesso pode ver (guardadas no aparelho)
let quando = cache?.quando || 0; // hora da última lista recebida

// ---------- acesso ----------
// A API diz o que esta chave abre; aqui só se esconde o resto (quem barra de verdade é a API).
const ABAS = {
  home: { nome: 'Início', ic: 'casa' },
  portaria: { nome: 'Portaria', ic: 'porta' },
  comprovantes: { nome: 'Comprovantes', curto: 'Comprov.', ic: 'nota' },
  financeiro: { nome: 'Financeiro', ic: 'din' },
  duplicados: { nome: 'Duplicidade', ic: 'copia' },
};
const MASTER = { master: true, abas: Object.keys(ABAS) };
// Aparelho que já usava o app antes dos usuários: a chave que existia é a do Master.
let acesso = lerLocal('acesso', null) || (cfg.chave && cache ? MASTER : null);
const pode = aba => !!acesso?.abas.includes(aba);

function receberAcesso(a) {
  const novo = a || MASTER; // API antiga não manda o acesso
  const mudou = JSON.stringify(novo) !== JSON.stringify(acesso);
  acesso = novo;
  salvarLocal('acesso', acesso);
  return mudou;
}
/** Apaga do aparelho o que era do acesso anterior. A fila da Portaria fica, com as fotos ainda não enviadas. */
function limparDados() {
  ['cacheInscricoes', 'cacheFinanceiro', 'acesso', 'portaria'].forEach(k => localStorage.removeItem(k));
  todas = []; quando = 0; lancamentos = []; acesso = null; pt = null; usuarios = []; selecionada = null;
}
function acessoCancelado() {
  limparDados();
  localStorage.removeItem('apiChave');
  abrirEntrar('Este acesso não vale mais. Peça um novo QR Code ao responsável.', true);
}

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

const URL_API = /^https:\/\/script\.google(usercontent)?\.com\//;

/** Passa a usar outra chave neste aparelho (QR Code, link ou digitada). */
async function entrar(url, chave) {
  if (!URL_API.test(url)) return aviso('Endereço inválido: precisa ser o link /exec do Apps Script.', true);
  if (!chave) return aviso('Informe a chave.', true);
  if (url !== cfg.url || chave !== cfg.chave) limparDados();
  cfg.salvar(url, chave);
  if (acesso) return abrirAba(primeiraAba());
  abrirEntrar('Conectando e baixando a lista…');
  await carregar();
}
// Link aberto pela câmera do celular ou colado no navegador.
function lerHash() {
  const c = extrairConfig(location.hash);
  if (!c) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (cfg.chave && (c.chave !== cfg.chave || c.url !== cfg.url) && !confirm('Trocar o acesso deste aparelho pelo do link?')) return false;
  entrar(c.url, c.chave);
  return true;
}
addEventListener('hashchange', lerHash);

function abrirEntrar(msg, erro = false, tentar = false) {
  mostrarTela('entrar');
  $('#entrarMsg').textContent = msg || 'Peça o QR Code de acesso ao responsável. Aponte a câmera para ele ou escolha a imagem que você recebeu.';
  $('#entrarMsg').classList.toggle('erro', erro);
  $('#btnTentar').hidden = !tentar;
  $('#config').hidden = true; $('#btnDigitar').hidden = false;
  $('#cfgUrl').value = cfg.url; $('#cfgChave').value = cfg.chave;
}
$('#btnTentar').onclick = () => { abrirEntrar('Conectando e baixando a lista…'); carregar(); };
$('#btnDigitar').onclick = () => { $('#config').hidden = false; $('#btnDigitar').hidden = true; $('#cfgUrl').focus(); };
$('#config').onsubmit = e => {
  e.preventDefault();
  const url = $('#cfgUrl').value.trim(), chave = $('#cfgChave').value.trim();
  const colado = extrairConfig(url) || extrairConfig(chave);
  if (colado) entrar(colado.url, colado.chave); else entrar(url, chave);
};
$('#btnLerQr').onclick = () => {
  if (!('BarcodeDetector' in window)) {
    return abrirEntrar('Este navegador não lê QR Code por aqui. Abra a câmera do celular, aponte para o QR Code e toque no link que aparecer.', true);
  }
  abrirCamera('qr');
};
$('#inpQr').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) lerFotoQr(f); };
async function acharQr(imagem) {
  const lidos = await new BarcodeDetector({ formats: ['qr_code'] }).detect(imagem);
  return lidos.map(l => extrairConfig(l.rawValue)).find(Boolean) || (lidos.length ? 'outro' : null);
}
async function procurarQr(pedido) {
  let avisou = false;
  while (pedido === camPedido) {
    try {
      const c = await acharQr($('#camVideo'));
      if (pedido !== camPedido) return;
      if (c && c !== 'outro') { navigator.vibrate?.(30); fecharCamera(); return entrar(c.url, c.chave); }
      if (c === 'outro' && !avisou) { avisou = true; aviso('Esse QR Code não é de acesso ao app.', true); }
    } catch (e) {
      if (e.name === 'NotSupportedError') { fecharCamera(); return abrirEntrar('Este celular não lê QR Code por aqui. Use a câmera do celular e toque no link que aparecer.', true); }
    }
    await new Promise(ok => setTimeout(ok, 180));
  }
}

// ---------- conversa com a API ----------
let pendentesRede = 0; // chamadas em andamento (mostra a linha de progresso no topo)
function rede(n) { pendentesRede = Math.max(0, pendentesRede + n); $('#sinc').hidden = !pendentesRede; }

async function resposta(url, opcoes = {}, prazo = 90000) {
  const corte = new AbortController(), timer = setTimeout(() => corte.abort(), prazo);
  let texto;
  try { texto = await (await fetch(url, { ...opcoes, signal: corte.signal })).text(); }
  catch (_) { throw Object.assign(new Error('sem conexão com a planilha'), { semRede: true }); }
  finally { clearTimeout(timer); }
  let d;
  try { d = JSON.parse(texto); } catch (_) { throw new Error('a planilha não respondeu direito, tente de novo'); }
  if (!d.ok) throw Object.assign(new Error(d.erro), { codigo: d.codigo });
  return d;
}
const ler = (acao, extra = {}, prazo) => resposta(`${cfg.url}?${new URLSearchParams({ acao, ...extra, chave: cfg.chave })}`, {}, prazo);
const post = (corpo, prazo) => resposta(cfg.url, {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita pré-verificação CORS
  body: JSON.stringify({ chave: cfg.chave, ...corpo }),
}, prazo);

// Uma chamada só traz todas as inscrições; pendentes, duplicados e números saem dela.
let acoesEmAndamento = 0, carregando = null;
function carregar() { return (carregando ??= buscarTudo().finally(() => { carregando = null; })); }
async function buscarTudo() {
  if (!cfg.url || !cfg.chave) return abrirEntrar();
  const chave = cfg.chave, versao = ptVersao, primeira = !acesso;
  rede(+1);
  try {
    const d = await ler('todas');
    if (chave !== cfg.chave) return void setTimeout(carregar); // trocou o acesso no meio
    const mudou = receberAcesso(d.acesso);
    if (d.portaria && versao === ptVersao) { receberPortaria(d.portaria); enviarFila(); }
    if (acoesEmAndamento) setTimeout(carregar, 1500); // não sobrescreve o que acabou de ser marcado
    else { todas = d.inscricoes; quando = Date.now(); salvarCache(); }
    if (primeira) abrirAba(primeiraAba());
    else if (mudou) { if (!pode(abaAtual) && ABAS[abaAtual]) abrirAba(primeiraAba()); else mostrarBarra(); }
    redesenhar();
    navigator.storage?.persist?.(); // pede ao celular para não apagar a lista salva
  } catch (e) {
    if (chave !== cfg.chave) return;
    if (e.codigo === 'CHAVE') return acessoCancelado();
    if (primeira) abrirEntrar('Não consegui baixar a lista: ' + e.message + '.', true, true);
    else if (abaAtual !== 'portaria') aviso('Sem conexão com a planilha. Mostrando a última lista salva.', true);
  } finally { rede(-1); }
}
function salvarCache() { salvarLocal('cacheInscricoes', { quando, lista: todas }); }
function redesenhar() {
  if (selecionada && !filtradas().some(i => i.id === selecionada)) selecionada = null;
  if (pode('home')) desenharHome();
  if (pode('portaria')) desenharPortaria();
  if (pode('comprovantes')) desenharLista();
  if (pode('duplicados')) desenharDup();
  if (pode('financeiro')) desenharFin();
}

// ---------- telas ----------
const SUBTELAS = { usuarios: ['Usuários', 'mais'], usuario: ['Acesso', 'usuarios'], mais: ['Mais'], entrar: ['Retiro'] };
let abaAtual = 'home';
const primeiraAba = () => Object.keys(ABAS).find(pode) || 'mais';

function mostrarTela(nome) {
  abaAtual = nome;
  document.querySelectorAll('main').forEach(m => { m.hidden = m.id.toLowerCase() !== 'tela' + nome; });
  document.querySelectorAll('header [data-para]').forEach(b => { b.hidden = !b.dataset.para.split(' ').includes(nome); });
  $('#titulo').textContent = ABAS[nome]?.nome || SUBTELAS[nome][0];
  const volta = nome === 'entrar' ? (acesso && 'mais') : SUBTELAS[nome]?.[1] || (naBarra().includes(nome) ? '' : ABAS[nome] && 'mais');
  $('#btnVoltar').hidden = !volta;
  $('#btnVoltar').onclick = () => abrirAba(volta);
  mostrarBarra();
  scrollTo(0, 0);
}
/** Até 4 abas cabem na barra ao lado de "Mais"; a que sobrar fica dentro de Mais. */
const naBarra = () => Object.keys(ABAS).filter(pode).slice(0, 4);
function mostrarBarra() {
  const itens = [...naBarra().map(a => [a, ABAS[a].curto || ABAS[a].nome, ABAS[a].ic]), ['mais', 'Mais', 'mais']];
  const ativa = naBarra().includes(abaAtual) ? abaAtual : 'mais';
  $('#barra').hidden = abaAtual === 'entrar';
  $('#barra').replaceChildren(...itens.map(([a, nome, ic]) => {
    const b = el('button'); b.append(icone(ic), el('span', '', nome));
    if (a === ativa) b.setAttribute('aria-current', 'page');
    if (a === 'mais' && qtdDup && !naBarra().includes('duplicados')) b.append(el('i', 'ponto'));
    b.onclick = () => { navigator.vibrate?.(6); abrirAba(a); };
    return b;
  }));
}
function abrirAba(nome) {
  if (ABAS[nome] && !pode(nome)) nome = primeiraAba();
  mostrarTela(nome);
  if (nome === 'financeiro') carregarFin();
  if (nome === 'portaria') { desenharPortaria(); atualizarPortaria(); }
  if (nome === 'mais') desenharMais();
  if (nome !== 'portaria' && ABAS[nome] && pode('portaria') && pagosMudaram()) carregar(); // pagamentos marcados na Portaria
  if (nome === 'usuarios') carregarUsuarios();
}
function linhaMenu(ic, nome, det, fn, perigo) {
  const b = el('button', 'linha alta'), r = el('span', 'rot'), p = el('span', 'ponta dica', det || '');
  const t = el('span', perigo ? 'coral' : '', nome);
  r.append(icone(ic), t); p.append(icone('ir')); b.append(r, p); b.onclick = fn;
  return b;
}
// Aparência: sem nada salvo, acompanha o celular.
function linhaTema() {
  const d = el('div', 'linha alta tema'), r = el('span', 'rot'), c = el('div', 'chips'), atual = localStorage.getItem('tema') || '';
  c.setAttribute('role', 'group'); c.setAttribute('aria-label', 'Aparência');
  for (const [v, nome] of [['', 'Auto'], ['claro', 'Claro'], ['escuro', 'Escuro']]) {
    const b = el('button', v === atual ? 'ativo' : '', nome);
    b.setAttribute('aria-pressed', v === atual);
    b.onclick = () => { v ? localStorage.setItem('tema', v) : localStorage.removeItem('tema'); aplicarTema(); desenharMais(); };
    c.append(b);
  }
  r.append(icone('lua'), el('span', '', 'Aparência')); d.append(r, c);
  return d;
}
function desenharMais() {
  const l = [];
  if (pode('duplicados') && !naBarra().includes('duplicados')) l.push(linhaMenu('copia', 'Duplicidade', qtdDup ? `${qtdDup} para revisar` : 'Nada para revisar', () => abrirAba('duplicados')));
  if (acesso.master) l.push(linhaMenu('gente', 'Usuários', '', () => abrirAba('usuarios')));
  l.push(linhaMenu('gira', 'Atualizar os dados', quando ? hora(quando) : '', atualizar));
  l.push(linhaTema());
  l.push(linhaMenu('cel', 'Trocar o acesso deste aparelho', '', () => abrirEntrar()));
  if (acesso.master) l.push(segurar(linhaMenu('zera', 'Zerar a Portaria', 'Segure 3 s', null, true), 3000, 'Segure por 3 segundos para zerar a Portaria.', abrirZerar));
  $('#maisLista').replaceChildren(...l);
  $('#maisAcesso').textContent = acesso.master ? 'Este aparelho usa o acesso Master.' : 'Este aparelho abre: ' + acesso.abas.map(a => ABAS[a].nome).join(', ') + '.';
}
async function atualizar() {
  navigator.vibrate?.(8);
  await Promise.all([carregar(), pode('financeiro') && carregarFin()]);
  if (abaAtual === 'mais') desenharMais();
}
document.querySelectorAll('[data-atualiza], #statusHome').forEach(b => { b.onclick = atualizar; });
document.querySelectorAll('[data-limpa]').forEach(b => {
  const campo = $('#' + b.dataset.limpa);
  campo.addEventListener('input', () => { b.hidden = !campo.value; });
  b.onclick = () => { campo.value = ''; campo.dispatchEvent(new Event('input')); campo.focus(); };
});
const hora = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// ---------- comprovantes ----------
let arquivo = null, arquivoUrl = ''; // imagem escolhida ou compartilhada
let selecionada = null;              // id da inscrição aberta na lista
let filtro = 'sem';
const FILTROS = {
  sem: ['Sem comprovante', i => !i.temComprovante && !i.remover],
  com: ['Com comprovante', i => i.temComprovante && !i.dinheiro && !i.remover],
  dinheiro: ['Dinheiro', i => i.dinheiro && !i.remover],
  todas: ['Todas', () => true],
};
const filtradas = () => todas.filter(FILTROS[filtro][1]);

$('#inpArquivo').onchange = e => { if (e.target.files[0]) usarArquivo(e.target.files[0]); e.target.value = ''; };
$('#btnTirar').onclick = () => usarArquivo(null);
$('#verEscolhida').onclick = verArquivo;
function usarArquivo(f) {
  if (arquivoUrl) URL.revokeObjectURL(arquivoUrl);
  arquivo = f; arquivoUrl = f ? URL.createObjectURL(f) : '';
  $('#escolhida').hidden = !f;
  if (f) { $('#nomeArquivo').textContent = f.name || 'Imagem compartilhada'; $('#verEscolhida').replaceChildren(miniatura()); }
  desenharLista();
}
function miniatura() {
  if (!arquivo.type.startsWith('image/')) return el('span', '', 'PDF');
  const img = el('img'); img.src = arquivoUrl; img.alt = 'Imagem escolhida'; return img;
}
function verArquivo() {
  if (!arquivo.type.startsWith('image/')) return;
  $('#visorTitulo').textContent = 'Imagem escolhida';
  $('#visorConteudo').replaceChildren(miniatura()); $('#visor').hidden = false;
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

$('#busca').oninput = () => desenharLista();
const normalizar = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function desenharLista() {
  const conta = f => todas.filter(FILTROS[f][1]).length;
  $('#filtros').replaceChildren(...['sem', ...(['com', 'dinheiro'].includes(filtro) ? [filtro] : []), 'todas'].map(f => {
    const b = el('button', f === filtro ? 'ativa' : '', `${FILTROS[f][0]} ${conta(f)}`);
    b.onclick = () => { filtro = f; selecionada = null; desenharLista(); };
    return b;
  }));
  const termo = normalizar($('#busca').value).trim(), digitos = termo.replace(/\D/g, '');
  const lista = filtradas().filter(i => {
    if (!termo) return true;
    const texto = normalizar([i.nome, i.cidade, i.comunidade, i.contato].join(' '));
    return termo.split(/\s+/).every(t => texto.includes(t)) || (digitos.length >= 3 && String(i.telefone).replace(/\D/g, '').includes(digitos));
  });
  $('#lista').replaceChildren(...lista.map(linhaInscricao));
  if (!lista.length) $('#lista').append(el('li', 'vazio', termo ? 'Ninguém encontrado com essa busca.' : 'Ninguém nesta lista.'));
}
function linhaInscricao(i) {
  const li = el('li'), aberta = i.id === selecionada, b = el('button', 'pessoa'), txt = el('div');
  const info = el('div', 'info', [i.idade && i.idade + ' anos', i.comunidade || i.cidade, formatarData(diaBrasilia(i.data))].filter(Boolean).join(' · '));
  situacao(i).forEach(([t, cls]) => info.append(' · ', el('em', cls, t)));
  txt.append(el('div', 'nome', i.nome || '(sem nome)'), info);
  b.append(txt); b.setAttribute('aria-expanded', aberta);
  b.onclick = () => { if (ocupado) return; navigator.vibrate?.(6); selecionada = aberta ? null : i.id; desenharLista(); };
  if (!aberta) { b.append(icone('ir')); li.append(b); return li; }
  li.className = 'sel';
  const cab = el('div', 'cabeca'), cp = el('button', 'so-icone');
  cp.append(icone('copia')); cp.setAttribute('aria-label', 'Copiar nome');
  cp.onclick = () => copiar(i.nome, 'Nome copiado: ' + i.nome);
  cab.append(b, cp); li.append(cab, painelDe(i));
  return li;
}
function situacao(i) {
  const s = [];
  if (i.dinheiro) s.push(i.pago === 'dinheiro' ? ['pago em dinheiro', 'bom'] : ['dinheiro', 'azul']);
  else if (i.temComprovante) s.push(['com comprovante', 'bom']);
  else if (i.pago === 'conferir') s.push(['Pix a conferir', 'azul']);
  if (i.remover) s.push(['marcada para remover', '']);
  return s;
}
async function copiar(texto, msg) {
  navigator.vibrate?.(8);
  try { await navigator.clipboard.writeText(texto || ''); aviso(msg); } catch (_) { aviso('Não consegui copiar.', true); }
}

/** Dados e botões da pessoa aberta. */
function painelDe(i) {
  const p = el('div', 'painel'), dl = el('dl');
  for (const [t, v] of [['Cidade', i.cidade], ['Telefone', formatarTel(i.telefone)], ['Contato', i.contato]]) if (v) {
    const d = el('div'); d.append(el('dt', '', t + ': '), el('dd', '', v)); dl.append(d);
  }
  p.append(dl);
  if (arquivo && arquivo.type.startsWith('image/')) { const pv = el('button', 'previa'); pv.append(miniatura()); pv.onclick = verArquivo; p.append(pv); }
  const linha1 = el('div', 'par');
  if (arquivo) linha1.append(botao(i.temComprovante ? 'Trocar comprovante' : 'Enviar comprovante', 'primario', () => enviarComprovante(i)));
  else if (i.temComprovante && !i.dinheiro) linha1.append(botao('Ver comprovante', 'primario', () => verComprovante(i)));
  else linha1.append(botao('Enviar imagem', 'primario', () => $('#inpArquivo').click()));
  if (i.dinheiro) linha1.append(botao('Desfazer dinheiro', 'secundario', () => acao(i, { acao: 'dinheiro', desfazer: true }, 'Dinheiro desmarcado')));
  else linha1.append(botao('Dinheiro', 'secundario', () => {
    if (i.temComprovante && !confirm(`${i.nome} já tem comprovante. Trocar por DINHEIRO?`)) return;
    acao(i, { acao: 'dinheiro', substituir: i.temComprovante }, 'Marcado como DINHEIRO');
  }));
  const linha2 = el('div', 'par'); linha2.append(...botoesRemover(i));
  p.append(linha1, linha2);
  return p;
}
async function enviarComprovante(i) {
  if (!arquivo) return;
  if (i.temComprovante && !confirm(`${i.nome} já tem comprovante. Substituir pelo novo?`)) return;
  acoesEmAndamento++; rede(+1);
  try {
    const d = await post({ id: i.id, nomeArquivo: arquivo.name, tipo: arquivo.type, base64: await paraBase64(arquivo), substituir: i.temComprovante }, 180000);
    i.temComprovante = true; i.dinheiro = false; i.pago = ''; selecionada = null; $('#busca').value = ''; $('[data-limpa=busca]').hidden = true;
    salvarCache(); usarArquivo(null); redesenhar();
    aviso(`Comprovante de ${d.nome} salvo.`);
  } catch (e) { aviso('Não deu certo: ' + e.message, true); }
  finally { acoesEmAndamento--; rede(-1); }
}

/** Para as inscrições repetidas: dados completos numa linha. */
function infoDe(i) {
  const h = brasilia(i.data).slice(11, 16);
  return el('div', 'info', [i.idade && i.idade + ' anos', i.cidade, i.comunidade, formatarTel(i.telefone), [formatarData(diaBrasilia(i.data)), h].filter(Boolean).join(' ')].filter(Boolean).join(' · '));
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

function botoesRemover(i) {
  const remover = () => {
    if (!confirm(`Remover a inscrição de ${i.nome}?\n\nEla será APAGADA no Tally e a linha sai da planilha (não dá para desfazer). Se o Tally não aceitar, fica só marcada como REMOVER.`)) return;
    return removerNoTally(i);
  };
  if (!i.remover) return [botao('Remover inscrição', 'texto perigo', remover)];
  return [botao('Apagar de novo', 'texto perigo', remover),
          botao('Desfazer remoção', 'texto', () => acao(i, { acao: 'remover', valor: false }, 'Remoção desmarcada'))];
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
    const d = await ler(acao, { id });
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
      aviso(`${primeiroNome(i.nome)} apagada no Tally e na planilha.`);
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
  if (extra.acao === 'dinheiro') { i.dinheiro = i.temComprovante = !extra.desfazer; if (extra.desfazer) { i.pago = ''; delete pt?.pagos?.[i.id]; } }
  if (extra.acao === 'remover') i.remover = extra.valor !== false;
  if (extra.acao === 'dinheiro' && !extra.desfazer) selecionada = null;
  redesenhar();
  aviso(`${msg}: ${primeiroNome(i.nome)}`);
  acoesEmAndamento++; rede(+1);
  post({ id: i.id, ...extra })
    .then(() => salvarCache())
    .catch(e => { Object.assign(i, antes); redesenhar(); aviso(`Não gravou (${primeiroNome(i.nome)}): ${e.message}`, true); })
    .finally(() => { acoesEmAndamento--; rede(-1); });
}
// ---------- início (números) ----------
function desenharHome() {
  const ativas = todas.filter(i => !i.remover);
  const din = ativas.filter(i => i.dinheiro).length;
  const com = ativas.filter(i => i.temComprovante && !i.dinheiro).length;
  const sem = ativas.length - com - din;
  $('#nTotal').textContent = quando ? ativas.length : '–';
  const linhas = [['Com comprovante', com, 'com', 'var(--azul)'], ['Sem comprovante', sem, 'sem', 'var(--coral)'], ['Dinheiro', din, 'dinheiro', 'var(--neutro)']];
  $('#faixa').replaceChildren(...linhas.filter(l => l[1]).map(([, n, , cor]) => { const i = el('i'); i.style.cssText = `flex:${n};background:${cor}`; return i; }));
  $('#situacoes').replaceChildren(...linhas.map(([nome, n, f, cor]) => {
    const abre = pode('comprovantes'), l = el(abre ? 'button' : 'div', 'linha'), r = el('span', 'rot'), p = el('span', 'ponta'), b = el('i', 'bola');
    b.style.background = cor; r.append(b, nome); p.append(el('b', '', n)); if (abre) p.append(icone('ir'));
    l.append(r, p);
    if (abre) l.onclick = () => { navigator.vibrate?.(8); filtro = f; selecionada = null; $('#busca').value = ''; $('[data-limpa=busca]').hidden = true; desenharLista(); abrirAba('comprovantes'); };
    return l;
  }));
  $('#statusHome').textContent = quando ? 'Atualizado ' + hora(quando) : 'Atualizar';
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
  const dm = d => { const x = new Date(d); return String(x.getDate()).padStart(2, '0') + '/' + String(x.getMonth() + 1).padStart(2, '0'); };
  while (dias.length < 7) { const d = new Date(dias[0]); d.setDate(d.getDate() - 1); dias.unshift(+d); }
  for (const d of [...dias].reverse()) { // row-reverse: hoje fica à direita; arraste para ver os dias antigos
    const n = cont[d] || 0, c = el('div', 'dia' + (d === hoje ? ' hoje' : '')), i = el('i');
    i.style.height = n * 74 / max + 'px'; c.title = `${dm(d)}: ${n} inscrição(ões)`;
    c.append(el('b', '', n), i, el('span', '', d === hoje ? 'hoje' : dm(d)));
    box.append(c);
  }
  const usados = dias.filter(d => d >= chaves[0]), total = usados.reduce((s, d) => s + (cont[d] || 0), 0);
  const ult7 = dias.slice(-7).reduce((s, d) => s + (cont[d] || 0), 0);
  resumo.textContent = `${ult7} nos últimos 7 dias · média ${(total / usados.length).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} · recorde ${max} (${dm(dias.find(d => cont[d] === max))})`;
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
  const max = linhas[0]?.n || 1, box = $(sel);
  const desenhar = tudo => {
    box.replaceChildren(...linhas.slice(0, tudo ? undefined : 4).map(l => {
      const d = el('div', 'barra-linha'), t = el('span', 'trilho'), i = el('i');
      i.style.width = l.n * 100 / max + '%'; t.append(i); d.append(el('span', 'n', l.nome), t, el('b', '', l.n)); return d;
    }));
    if (linhas.length > 4) box.append(botao(tudo ? 'Mostrar menos' : `Ver todos (${linhas.length})`, 'texto', () => desenhar(!tudo)));
  };
  desenhar(false);
}

// ---------- duplicados ----------
let qtdDup = 0;
const ignorados = () => lerLocal('dupIgnorados', []);
$('#chkIgnorados').onchange = () => desenharDup();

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
  titulo.textContent = difs.length ? `Diferente em ${difs.length} campo(s)` : 'Nenhuma diferença: parece envio repetido';
  box.appendChild(titulo);
  if (difs.length) { const sc = document.createElement('div'); sc.className = 'rolar'; sc.appendChild(t); box.appendChild(sc); }
  if (iguais.length) {
    const p = document.createElement('div'); p.className = 'iguais';
    p.innerHTML = 'Igual em: ';
    p.append(iguais.map(([c]) => c.replace(/:$/, '')).join(' · '));
    box.appendChild(p);
  }
  return box;
}

function desenharDup() {
  const ign = ignorados(), todos = grupos();
  const pendentes = todos.filter(g => !ign.includes(g.chave) && g.itens.filter(x => !x.remover).length > 1);
  if (qtdDup !== pendentes.length) { qtdDup = pendentes.length; mostrarBarra(); }
  $('#statusDup').textContent = todos.length
    ? `${pendentes.length} grupo(s) para revisar · ${todos.length - pendentes.length} resolvido(s)`
    : 'Nenhum possível duplicado.';
  $('#grupos').replaceChildren(...($('#chkIgnorados').checked ? todos : pendentes).map(g => {
    const div = el('div', 'grupo' + (pendentes.includes(g) ? '' : ' resolvido'));
    g.itens.forEach((i, k) => {
      const linha = el('div', 'item' + (i.remover ? ' removido' : '')), txt = el('div'), info = infoDe(i);
      (i.temComprovante || i.remover ? situacao(i) : [['sem comprovante', '']]).forEach(([t, cls]) => info.append(' · ', el('em', cls, t)));
      txt.append(el('div', 'nome', i.nome || '(sem nome)'), info);
      linha.append(el('span', 'letra', LETRAS[k]), txt);
      if (!i.remover) { const [b] = botoesRemover(i); b.textContent = 'Remover'; linha.append(b); div.append(linha); }
      else { const ac = el('div', 'par'); ac.append(...botoesRemover(i)); div.append(linha, ac); }
    });
    const ehIgn = ign.includes(g.chave);
    div.append(comparacao(g.itens), botao(ehIgn ? 'Voltar a revisar' : 'Não é duplicado', 'texto', () => {
      salvarLocal('dupIgnorados', ehIgn ? ign.filter(k => k !== g.chave) : [...ign, g.chave]);
      desenharDup();
    }));
    return div;
  }));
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

const primeiroNome = n => String(n || '').trim().split(/\s+/).slice(0, 2).join(' ');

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
let lancamentos = lerLocal('cacheFinanceiro', []);
let finFiltro = '', finAberto = null, finSalvando = 0;
let finEdicao = null; // { id, tipo, novo, temArquivo } do formulário aberto
let finImagem = null;

const dinheiro = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
    insc.push({ mes: dia.slice(0, 7), lote, valor: lote.valor, certo: i.temComprovante && !i.dinheiro, dinheiro: i.dinheiro, recebido: i.pago === 'dinheiro' });
  }
  const certas = insc.filter(i => i.certo), incertas = insc.filter(i => !i.certo);
  const receitas = lancamentos.filter(l => l.tipo === 'Receita'), despesas = lancamentos.filter(l => l.tipo === 'Despesa');
  const v = l => somar(l, x => x.valor);
  const receita = v(certas) + v(receitas);
  const meses = [...new Set([...MESES_FIXOS, ...insc.map(i => i.mes), ...receitas.map(r => r.data.slice(0, 7))])].sort();
  return { certas, incertas, receitas, despesas, semData, meses, receita, despesa: v(despesas), saldo: receita - v(despesas), incerto: v(incertas), v };
}

function tabela(cab, linhas) {
  const t = el('table');
  const topo = el('tr'); cab.forEach(c => topo.append(el('th', '', c))); t.append(topo);
  for (const { cels, cls } of linhas) { const tr = el('tr', cls); cels.forEach(c => tr.append(el('td', '', c))); t.append(tr); }
  return t;
}

function desenharFin() {
  const c = calcularFin(), v = c.v;
  $('#fSaldo').textContent = dinheiro(c.saldo);
  $('#fRec').textContent = dinheiro(c.receita);
  $('#fDesp').textContent = (c.despesa ? '− ' : '') + dinheiro(c.despesa);
  $('#fInc').textContent = dinheiro(c.incerto);

  const doMes = (l, m) => l.filter(x => (x.mes || x.data.slice(0, 7)) === m);
  const conta = c.meses.filter(m => MESES_FIXOS.includes(m) || doMes(c.certas, m).length)
    .map(m => [nomeMes(m), doMes(c.certas, m)]);
  $('#finConta').replaceChildren(...[...conta, ['Total', c.certas]].map(([nome, l]) => {
    const d = el('div', 'linha alta'), n = el('span', '', nome);
    n.append(el('small', '', `${l.length} ${l.length === 1 ? 'inscrição' : 'inscrições'}`));
    d.append(n, el('b', '', dinheiro(v(l))));
    return d;
  }));

  const linhaMes = (nome, l, cls) => ({ cls, cels: [nome, ...c.meses.map(m => dinheiro(v(doMes(l, m)))), dinheiro(v(l))] });
  $('#finMeses').replaceChildren(tabela(['', ...c.meses.map(nomeMes), 'Total'], [
    linhaMes('Conta da Paróquia', c.certas),
    linhaMes('Receitas cadastradas', c.receitas),
    linhaMes('Total', [...c.certas, ...c.receitas], 'total-linha'),
    linhaMes('Sem certeza (fora do total)', c.incertas, 'incerto'),
  ]));

  const linhaIncerta = (nome, l) => ({ cls: 'incerto', cels: [nome, String(l.length), '', dinheiro(v(l))] });
  $('#finLotes').replaceChildren(tabela(['', 'Qtd.', 'Valor', 'Soma'], [
    ...LOTES.map(lt => { const l = c.certas.filter(i => i.lote === lt); return { cels: [lt.nome, String(l.length), dinheiro(lt.valor), dinheiro(v(l))] }; }),
    { cls: 'total-linha', cels: ['Com comprovante', String(c.certas.length), '', dinheiro(v(c.certas))] },
    linhaIncerta('Sem certeza', c.incertas),
    linhaIncerta('· sem comprovante', c.incertas.filter(i => !i.dinheiro)),
    linhaIncerta('· dinheiro', c.incertas.filter(i => i.dinheiro && !i.recebido)),
    ...(c.incertas.some(i => i.recebido) ? [linhaIncerta('· dinheiro já recebido na Portaria', c.incertas.filter(i => i.recebido))] : []),
  ]));
  $('#finAviso').hidden = !c.semData.length;
  $('#finAviso').textContent = `${c.semData.length} inscrição(ões) sem data na planilha ficaram fora da conta.`;

  $('#finOrigens').replaceChildren(tabela(['', 'Qtd.', 'Soma'], [
    ...[['Conta', 'Conta'], ['Retiro', 'Retiro'], ['Devolução', 'Devolução (a igreja devolve)']].map(([o, nome]) => {
      const l = c.despesas.filter(d => d.origem === o); return { cels: [nome, String(l.length), dinheiro(v(l))] };
    }),
    { cls: 'total-linha', cels: ['Total', String(c.despesas.length), dinheiro(c.despesa)] },
  ]));
  desenharLancamentos();
}

function desenharLancamentos() {
  const ul = $('#finLista'); ul.replaceChildren();
  const lista = lancamentos.filter(l => !finFiltro || l.tipo === finFiltro).sort((a, b) => b.data.localeCompare(a.data));
  if (!lista.length) ul.append(el('li', 'vazio', 'Nada cadastrado ainda.'));
  for (const l of lista) {
    const li = el('li'), topo = el('button', 'pessoa');
    const txt = el('div');
    txt.append(el('div', 'nome', l.descricao),
      el('div', 'info', [formatarData(l.data), l.categoria, l.origem, l.temArquivo && 'com comprovante'].filter(Boolean).join(' · ')));
    topo.append(txt, el('span', 'valor ' + (l.tipo === 'Despesa' ? 'sai' : 'entra'), (l.tipo === 'Despesa' ? '− ' : '+ ') + dinheiro(l.valor)));
    li.append(topo);
    if (l.id === finAberto) {
      const ac = el('div', 'par');
      if (l.temArquivo) ac.append(botao('Ver', 'texto', () => abrirVisor('arquivoFin', l.id, l.descricao)));
      ac.append(botao('Editar', 'texto', () => abrirForm(l.tipo, l)), botao('Excluir', 'texto perigo', () => excluirFin(l)));
      li.append(ac);
    }
    topo.setAttribute('aria-expanded', l.id === finAberto);
    topo.onclick = () => { if (ocupado) return; finAberto = finAberto === l.id ? null : l.id; desenharLancamentos(); };
    ul.append(li);
  }
}
document.querySelectorAll('#finFiltro button').forEach(b => b.onclick = () => {
  finFiltro = b.dataset.f;
  document.querySelectorAll('#finFiltro button').forEach(x => x.classList.toggle('ativo', x === b));
  desenharLancamentos();
});
document.querySelectorAll('#finAbas button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#finAbas button').forEach(x => { x.classList.toggle('ativa', x === b); $('#' + x.dataset.v).hidden = x !== b; });
});

let finVersao = 0; // muda a cada gravação: descarta uma leitura que começou antes dela
async function carregarFin() {
  if (!cfg.url) return;
  const versao = finVersao;
  rede(+1);
  try {
    const d = await ler('financeiro');
    if (!pode('financeiro')) return;
    if (finSalvando || versao !== finVersao) return;
    lancamentos = d.lancamentos; salvarFinCache(); desenharFin();
    $('#statusFin').textContent = '';
  } catch (e) {
    $('#statusFin').textContent = 'Não consegui atualizar os cadastros (' + e.message + '). Os valores podem estar desatualizados.';
  } finally { rede(-1); }
}
function salvarFinCache() { salvarLocal('cacheFinanceiro', lancamentos); }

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
  const f = e.target.files[0];
  if (f && id === '#finCamera' && camModo === 'qr') lerFotoQr(f);
  else if (f && id === '#finGaleria') usarImagemFin(f);
  else if (f) { camUsar(f); fecharCamera(); }
  e.target.value = '';
};

// ---- câmera dentro do app ----
// O <input capture> só sugere a câmera traseira e muitos aparelhos abrem a frontal; aqui o app escolhe.
let camFluxo = null, camPedido = 0, camModo = 'foto', camUsar = null; // camUsar recebe a foto
$('#finAbrirCamera').onclick = () => abrirCamera('foto', usarImagemFin);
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

async function lerFotoQr(f) {
  if (!('BarcodeDetector' in window)) {
    return abrirEntrar('Este navegador não lê QR Code de imagem. Peça o link de acesso ao responsável e abra por ele.', true);
  }
  let c = null;
  try {
    const img = await createImageBitmap(f);
    c = await acharQr(img);
    const maior = Math.max(img.width, img.height);
    if (!c && maior > 1200) { // foto muito grande: o leitor às vezes só acha na versão reduzida
      c = await acharQr(await createImageBitmap(img, { resizeWidth: Math.round(img.width * 1000 / maior), resizeHeight: Math.round(img.height * 1000 / maior), resizeQuality: 'high' }));
    }
  } catch (e) { console.error(e); }
  if (c === 'outro') return aviso('Esse QR Code não é de acesso ao app.', true);
  if (!c) return aviso('Não achei um QR Code nessa imagem. Tente uma em que ele apareça inteiro e nítido.', true);
  fecharCamera(); entrar(c.url, c.chave);
}
async function abrirCamera(modo, usar) {
  const pedido = ++camPedido, video = $('#camVideo');
  camModo = modo; camUsar = usar;
  $('#camera').classList.toggle('qr', modo === 'qr'); $('#camMira').hidden = modo !== 'qr';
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
    if (modo === 'qr') procurarQr(pedido);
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
  camUsar(new File([b], 'comprovante.jpg', { type: 'image/jpeg' }));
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
    aviso(`${ed.tipo} salva: ${lancamento.descricao}`);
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
    aviso('Excluído: ' + l.descricao);
  } catch (e) { aviso('Não excluiu: ' + e.message, true); }
  finally { finSalvando--; rede(-1); }
}
