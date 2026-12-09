'use strict';

const $ = s => document.querySelector(s);
const cfg = {
  get url() { return localStorage.getItem('apiUrl') || ''; },
  get chave() { return localStorage.getItem('apiChave') || ''; },
  salvar(url, chave) { localStorage.setItem('apiUrl', url.trim()); localStorage.setItem('apiChave', chave.trim()); },
};

let arquivo = null;      // File/Blob escolhido ou compartilhado
let inscricoes = [];     // lista vinda da API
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
  $('#config').hidden = !mostrar;
  $('#cfgUrl').value = cfg.url;
  $('#cfgChave').value = cfg.chave;
  $('#cfgCancelar').hidden = !cfg.url;
}
$('#btnConfig').onclick = () => mostrarConfig($('#config').hidden);
$('#cfgCancelar').onclick = () => mostrarConfig(false);
$('#cfgSalvar').onclick = () => {
  let url = $('#cfgUrl').value.trim(), chave = $('#cfgChave').value.trim();
  const colado = extrairConfig(url) || extrairConfig(chave);
  if (colado) ({ url, chave } = colado);
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return aviso('Endereço inválido: precisa ser o link /exec do Apps Script.', true);
  if (!chave) return aviso('Informe a chave.', true);
  cfg.salvar(url, chave);
  mostrarConfig(false);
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
$('#chkTodas').onchange = carregar;
$('#btnAtualizar').onclick = carregar;

async function carregar() {
  if (!cfg.url) { mostrarConfig(true); $('#status').textContent = 'Configure a API para carregar as inscrições.'; return; }
  $('#status').textContent = 'Carregando…';
  try {
    const acao = $('#chkTodas').checked ? 'todas' : 'pendentes';
    const r = await fetch(`${cfg.url}?acao=${acao}&chave=${encodeURIComponent(cfg.chave)}`);
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro);
    inscricoes = d.inscricoes;
    if (selecionada && !inscricoes.some(i => i.id === selecionada)) selecionada = null;
    desenharLista();
  } catch (e) {
    $('#status').textContent = 'Erro ao carregar: ' + e.message;
  }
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
    if (i.temComprovante) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'já tem'; nome.appendChild(t); }
    const info = document.createElement('div');
    info.className = 'info';
    info.textContent = [i.idade && i.idade + ' anos', i.cidade, i.comunidade, formatarTel(i.telefone), formatarData(i.data)].filter(Boolean).join(' · ');
    li.append(nome, info);
    li.onclick = () => { selecionada = selecionada === i.id ? null : i.id; desenharLista(); atualizarBotao(); };
    ul.appendChild(li);
  }
  const total = inscricoes.length;
  const pend = $('#chkTodas').checked ? 'inscrições' : (total === 1 ? 'inscrição sem comprovante' : 'inscrições sem comprovante');
  $('#status').textContent = termo ? `${lista.length} de ${total} ${pend}` : `${total} ${pend}`;
  atualizarBotao();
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
  enviando = true; atualizarBotao();
  try {
    const base64 = await paraBase64(arquivo);
    const r = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita pré-verificação CORS
      body: JSON.stringify({ chave: cfg.chave, id: insc.id, nomeArquivo: arquivo.name, tipo: arquivo.type, base64, substituir }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.erro);
    aviso(`✔ Comprovante de ${d.nome} salvo.`);
    arquivo = null; selecionada = null; $('#inpArquivo').value = ''; $('#busca').value = '';
    atualizarImagem();
    await carregar();
  } catch (e) {
    aviso('Não deu certo: ' + e.message, true);
  } finally {
    enviando = false; atualizarBotao();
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

// ---------- início ----------
pegarCompartilhado();
carregar();
