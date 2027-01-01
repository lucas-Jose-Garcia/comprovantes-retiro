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
$('#ptBusca').oninput = () => { desenharPortaria(); scrollTo(0, 0); };

function desenharPortaria() {
  const f = filaPt(), ativas = todas.filter(i => !i.remover && i.nome);
  $('#ptTotal').textContent = ativas.length;
  $('#ptChegaram').textContent = ativas.filter(i => chegadaDe(i.id, f)).length;
  desenharStatusPt(f);
  if (abaAtual !== 'portaria') return;
  const termos = normalizar($('#ptBusca').value).trim().split(/\s+/).filter(Boolean);
  const lista = ativas.map(i => ({ i, n: normalizar(i.nome).trim() })).filter(x => termos.every(t => x.n.includes(t)));
  const comeca = x => (!termos.length ? 0 : x.n.startsWith(termos[0]) ? 0 : (' ' + x.n).includes(' ' + termos[0]) ? 1 : 2);
  lista.sort((a, b) => comeca(a) - comeca(b) || a.n.localeCompare(b.n));
  $('#ptLista').replaceChildren(...lista.map(({ i }) => linhaPortaria(i, chegadaDe(i.id, f))));
  if (!lista.length) $('#ptLista').append(el('li', 'vazio', ativas.length ? 'Ninguém com esse nome na lista.' : 'A lista ainda está sendo baixada.'));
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

/** Só o Master, e só com internet: apaga as chegadas da planilha e das filas de todos os celulares. */
async function zerarPortaria() {
  const n = todas.filter(i => chegadaDe(i.id)).length;
  if (!confirm(`Zerar a Portaria?\n\nAs chegadas de todos os celulares serão apagadas (${n} neste momento), junto com os pagamentos marcados na Portaria (dinheiro e Pix a conferir). Os comprovantes já enviados ficam. Não dá para desfazer.`)) return;
  rede(+1);
  try {
    const d = await post({ acao: 'portariaZerar' });
    ptVersao++; ptErro = '';
    receberPortaria(d.portaria); desenharPortaria();
    aviso('Portaria zerada.');
  } catch (e) { aviso('Não zerou: ' + e.message, true); }
  finally { rede(-1); }
}
