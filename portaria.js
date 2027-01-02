'use strict';
// Portaria: funciona com a lista salva no aparelho. Marcar grava primeiro na fila (localStorage) e só depois
// envia, por trás. Nada aqui espera a API: dá para marcar durante o carregamento, sem internet ou com ela lenta.

let pt = lerLocal('portaria', null); // última situação recebida: { ciclo, chegadas: { id: hora }, pagos: { id: 'dinheiro' | 'conferir' } }
let ptVersao = 0;                    // muda a cada envio: descarta uma leitura que começou antes dele
let ptEnviando = false, ptFalhas = 0, ptErro = '', ptTimer = 0;

// Fila: { id: { quando, em, ciclo, v, pago?, refez? } }. quando = hora da chegada, ou null para desfazer. v identifica a marcação.
const filaPt = () => lerLocal('filaPortaria', {});
const salvarFilaPt = f => salvarLocal('filaPortaria', f);
const chegadaDe = (id, f = filaPt()) => (f[id] ? f[id].quando : pt?.chegadas[id]) || 0;

function receberPortaria(p) {
  if (pt && pt.ciclo !== p.ciclo) aviso('A Portaria foi zerada pelo Master.');
  pt = p;
  salvarLocal('portaria', pt);
  const f = filaPt();
  for (const id of Object.keys(f)) {
    if (!f[id].ciclo) f[id].ciclo = pt.ciclo; // marcada antes da primeira resposta da API
    else if (f[id].ciclo !== pt.ciclo) delete f[id];
  }
  salvarFilaPt(f);
  conferirCicloFotos(pt.ciclo);
}

function marcarChegada(i, chegou, pago) {
  navigator.vibrate?.(15);
  const f = filaPt(), agora = Date.now(), antes = f[i.id];
  f[i.id] = { quando: chegou ? agora : null, em: agora, ciclo: pt?.ciclo || '', v: crypto.randomUUID(), pago };
  if (chegou && antes) f[i.id].refez = antes.quando ? antes.refez : antes.em; // desfez e marcou de novo antes de enviar
  if (!chegou) largarFoto(i.id);
  if (!salvarFilaPt(f)) return aviso('Não consegui guardar a marcação: o celular está sem espaço.', true);
  desenharPortaria();
  aviso(chegou ? `${i.nome} chegou.` : `${i.nome} voltou para Pendentes.`); // a linha sai da aba aberta
  const busca = $('#ptBusca');
  if (chegou && busca.value) { busca.focus({ preventScroll: true }); busca.select(); } // o próximo nome já substitui o atual
  enviarFila();
}

/** Envia o que está na fila, em lotes. O que for marcado durante o envio vai no lote seguinte. */
async function enviarFila() {
  if (!pt && acesso) desenharStatusPt(); // sai quando a primeira resposta chegar (buscarTudo chama de novo)
  if (ptEnviando || !pt || !cfg.chave || !pode('portaria')) return;
  clearTimeout(ptTimer);
  const itens = Object.entries(filaPt()).slice(0, 100);
  if (!itens.length) { desenharStatusPt(); return enviarFotos(); }
  const chave = cfg.chave;
  ptEnviando = true; desenharStatusPt();
  let certo = false;
  try {
    const d = await post({ acao: 'portaria', ciclo: pt.ciclo, itens: itens.map(([id, x]) => ({ id, quando: x.quando, em: x.em, pago: x.pago, refez: x.refez })) }, 30000);
    if (chave !== cfg.chave) return;
    const f = filaPt();
    for (const [id, x] of itens) if (f[id]?.v === x.v) delete f[id]; // remarcada no meio: continua na fila
    salvarFilaPt(f);
    ptVersao++; ptFalhas = 0; ptErro = ''; certo = true;
    receberPortaria(d.portaria);
    if (d.sumiram?.length) aviso(`${d.sumiram.length} marcação(ões) de inscrição que já foi apagada.`, true);
  } catch (e) {
    if (chave !== cfg.chave) return;
    if (e.codigo === 'CHAVE') return acessoCancelado();
    ptFalhas++; ptErro = e.semRede ? 'rede' : e.message;
  } finally {
    ptEnviando = false;
    if (chave === cfg.chave && acesso) {
      desenharPortaria();
      if (certo) enviarFotos();
      if (Object.keys(filaPt()).length) ptTimer = setTimeout(enviarFila, certo ? 0 : Math.min(60000, 3000 * 2 ** (ptFalhas - 1)));
    }
  }
}

/** Traz as chegadas marcadas nos outros celulares. */
async function atualizarPortaria() {
  if (!pt || !cfg.chave || !pode('portaria') || ptEnviando) return;
  if (Object.keys(filaPt()).length) return enviarFila(); // a resposta do envio já traz as chegadas
  const versao = ptVersao, chave = cfg.chave;
  try {
    const d = await ler('portaria', {}, 30000);
    if (chave !== cfg.chave || versao !== ptVersao) return;
    ptErro = '';
    const mudou = receberAcesso(d.acesso);
    receberPortaria(d.portaria);
    if (mudou) { if (ABAS[abaAtual] && !pode(abaAtual)) abrirAba(primeiraAba()); else mostrarBarra(); carregar(); }
  } catch (e) {
    if (chave !== cfg.chave) return;
    if (e.codigo === 'CHAVE') return acessoCancelado();
    if (e.codigo === 'PERMISSAO') return void carregar(); // o Master tirou a aba deste acesso
    ptErro = e.semRede ? 'rede' : e.message;
  }
  desenharPortaria();
}
setInterval(() => { if (abaAtual === 'portaria' && !document.hidden) atualizarPortaria(); }, 30000);
addEventListener('online', () => { ptFalhas = fotoFalhas = 0; enviarFila(); });
addEventListener('offline', () => desenharStatusPt());
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarPortaria(); });

// ---------- tela ----------
let ptFiltro = 'pendentes';
const PT_FILTROS = { pendentes: 'Pendentes', chegaram: 'Chegaram' };
function trocarFiltroPt(f) { navigator.vibrate?.(6); ptFiltro = f; desenharPortaria(); scrollTo(0, 0); }
$('#ptBusca').oninput = () => { desenharPortaria(); scrollTo(0, 0); };

function desenharPortaria() {
  const f = filaPt(), ativas = todas.filter(i => !i.remover && i.nome);
  const chegaram = ativas.filter(i => chegadaDe(i.id, f)).length, conta = { pendentes: ativas.length - chegaram, chegaram };
  $('#ptTotal').textContent = ativas.length;
  $('#ptChegaram').textContent = chegaram;
  desenharStatusPt(f);
  if (abaAtual !== 'portaria') return;
  $('#ptFiltros').replaceChildren(...Object.keys(PT_FILTROS).map(k => {
    const b = el('button', k === ptFiltro ? 'ativa' : '', `${PT_FILTROS[k]} ${conta[k]}`);
    b.setAttribute('aria-pressed', k === ptFiltro);
    b.onclick = () => trocarFiltroPt(k);
    return b;
  }));
  const termos = normalizar($('#ptBusca').value).trim().split(/\s+/).filter(Boolean);
  const achadas = ativas.map(i => ({ i, n: normalizar(i.nome).trim(), h: chegadaDe(i.id, f) })).filter(x => termos.every(t => x.n.includes(t)));
  const comeca = x => (!termos.length ? 0 : x.n.startsWith(termos[0]) ? 0 : (' ' + x.n).includes(' ' + termos[0]) ? 1 : 2);
  const lista = achadas.filter(x => !!x.h === (ptFiltro === 'chegaram'));
  // Pendentes em ordem alfabética; em Chegaram, quem chegou por último vem primeiro.
  lista.sort((a, b) => comeca(a) - comeca(b) || b.h - a.h || a.n.localeCompare(b.n));
  $('#ptLista').replaceChildren(...lista.map(({ i, h }) => linhaPortaria(i, h)));
  const outra = ptFiltro === 'chegaram' ? 'pendentes' : 'chegaram', naOutra = termos.length ? achadas.length - lista.length : 0;
  if (!lista.length && !naOutra) {
    $('#ptLista').append(el('li', 'vazio', !ativas.length ? 'A lista ainda está sendo baixada.'
      : termos.length ? 'Ninguém com esse nome na lista.'
      : ptFiltro === 'chegaram' ? 'Ninguém chegou ainda.' : 'Todos já chegaram.'));
  }
  if (naOutra) { // a busca também achou gente na outra aba: sem isso pareceria que a pessoa não está inscrita
    const li = el('li'), b = el('button', 'pessoa pt-outra');
    b.append(el('span', '', `${naOutra} com esse nome em ${PT_FILTROS[outra]}`), icone('ir'));
    b.onclick = () => trocarFiltroPt(outra);
    li.append(b); $('#ptLista').append(li);
  }
}
function linhaPortaria(i, quandoChegou) {
  const li = el('li', 'pessoa'), txt = el('div'), pg = pagamentoDe(i);
  const info = el('div', 'info', [i.idade && i.idade + ' anos', !pg.texto && i.cidade].filter(Boolean).join(' · ')); // o aviso ocupa o lugar da cidade
  if (pg.texto) info.append(info.textContent && ' · ', el('em', pg.bom ? 'bom' : '', pg.texto));
  txt.append(el('div', 'nome', i.nome), info);
  const b = el('button', 'chegou' + (quandoChegou ? ' sim' : ''));
  if (quandoChegou) {
    b.append(icone('ok'), hora(quandoChegou)); b.setAttribute('aria-label', `${i.nome} chegou às ${hora(quandoChegou)}. Desfazer`);
    b.onclick = () => { 
      const extra = pg.texto === 'Paga em dinheiro' || pg.texto === 'Sem comprovante' || !pg.texto ? '' : '\n\nO pagamento marcado na Portaria também será desfeito.';
      if (confirm(`Desfazer a chegada de ${i.nome}?${extra}`)) marcarChegada(i, false);
    };
  } else { b.textContent = 'Chegou'; b.setAttribute('aria-label', `Chegou: ${i.nome}`); b.onclick = () => (pg.falta ? abrirPagamento(i) : marcarChegada(i, true)); }
  li.append(txt, b);
  return li;
}
function desenharStatusPt(f = filaPt()) {
  const n = new Set([...Object.keys(f), ...fotosPt.keys()]).size, s = $('#ptStatus'), erro = ptErro || fotoErro, fora = !navigator.onLine || erro === 'rede';
  s.className = 'pt-status' + (fora || erro ? ' fora' : '');
  s.replaceChildren(...(fora || erro ? [icone('nuvem')] : []),
    fora ? `Sem internet · ${n ? n + ' na fila, ' : ''}pode continuar`
      : erro ? `Ainda não enviou (${erro}) · ${n} na fila`
      : n ? `Enviando ${n}… pode continuar`
      : pt ? 'Tudo enviado' : 'Baixando a lista…');
}

// ---------- zerar (só o Master, e só com internet) ----------
// Mais → segurar 3 s → digitar ZERAR. Depois do dia 22/01 a cópia na planilha é obrigatória (quem garante é a API).
const COPIA_OPCIONAL_ATE = '2027-01-22';
const copiaObrigatoria = () => diaBrasilia(new Date().toISOString()) > COPIA_OPCIONAL_ATE;
let zerando = false;

/** Chama fn só depois de segurar o botão (dedo, mouse ou Enter) por ms; um toque rápido mostra a dica. */
function segurar(b, ms, dica, fn) {
  let timer = 0, abriu = false;
  const soltar = () => { clearTimeout(timer); timer = 0; b.classList.remove('segurando'); };
  const apertar = () => {
    if (timer) return;
    abriu = false; b.classList.add('segurando');
    timer = setTimeout(() => { soltar(); if (!b.isConnected) return; abriu = true; navigator.vibrate?.(40); fn(); }, ms);
  };
  b.classList.add('segurar'); b.style.setProperty('--segurar', ms + 'ms');
  b.onpointerdown = e => { if (e.button === 0) apertar(); };
  b.onpointerup = b.onpointerleave = b.onpointercancel = b.onblur = soltar;
  b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); apertar(); } };
  b.onkeyup = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (timer) aviso(dica); soltar(); } };
  b.oncontextmenu = e => e.preventDefault(); // o Android abriria o menu do toque longo
  b.onclick = () => { if (!abriu) aviso(dica); abriu = false; };
  return b;
}

function resumoZerar() {
  const f = filaPt(), chegadas = todas.filter(i => chegadaDe(i.id, f)).length;
  const pagos = todas.filter(i => (f[i.id] ? f[i.id].pago : pt?.pagos?.[i.id])).length;
  $('#zerarResumo').textContent = `${chegadas} ${chegadas === 1 ? 'chegada' : 'chegadas'} e ${pagos} ${pagos === 1 ? 'pagamento marcado' : 'pagamentos marcados'} na Portaria`;
}
async function abrirZerar() {
  const obrigatoria = copiaObrigatoria();
  $('#zerarPalavra').value = ''; $('#zerarBtn').disabled = true;
  $('#zerarCopia').checked = true; $('#zerarCopia').disabled = obrigatoria;
  $('#zerarCopiaDica').textContent = obrigatoria ? 'Obrigatória depois de 22/01. Fica na aba “Cópias da Portaria” da planilha.' : 'Fica na aba “Cópias da Portaria” da planilha.';
  resumoZerar();
  $('#zerarForm').hidden = false;
  await atualizarPortaria(); // os números podem ter mudado nos outros celulares
  resumoZerar();
}
function fecharZerar() { if (!zerando) $('#zerarForm').hidden = true; }
const palavraCerta = () => $('#zerarPalavra').value.trim().toUpperCase() === 'ZERAR';
$('#zerarPalavra').oninput = () => { $('#zerarBtn').disabled = zerando || !palavraCerta(); };
$('#zerarFechar').onclick = fecharZerar;
$('#zerarForm').onclick = e => { if (e.target.id === 'zerarForm') fecharZerar(); };
$('#zerarForm form').onsubmit = async e => {
  e.preventDefault();
  if (zerando || !palavraCerta()) return;
  const b = $('#zerarBtn');
  zerando = true; b.disabled = true; b.classList.add('carregando'); rede(+1);
  try {
    const d = await post({ acao: 'portariaZerar', confirma: 'ZERAR', copia: $('#zerarCopia').checked });
    ptVersao++; ptErro = '';
    receberPortaria(d.portaria); desenharPortaria();
    zerando = false; fecharZerar();
    aviso('Portaria zerada.' + (d.copiadas ? ` Cópia de ${d.copiadas} ${d.copiadas === 1 ? 'pessoa' : 'pessoas'} guardada na planilha.` : ''));
  } catch (err) { aviso('Não zerou: ' + err.message, true); }
  finally { zerando = false; b.classList.remove('carregando'); b.disabled = !palavraCerta(); rede(-1); }
};
