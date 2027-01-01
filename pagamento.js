'use strict';
// Portaria: pagamento de quem chega sem comprovante. Dinheiro e "conferir depois" vão junto com a chegada, na fila
// do portaria.js. A foto do Pix pode ser grande, então fica no IndexedDB e é enviada depois, uma de cada vez.

// ---------- fotos guardadas no aparelho ----------
let banco;
function usarBanco(modo, fn) {
  banco ??= new Promise((ok, falha) => {
    const p = indexedDB.open('comprovantes', 1);
    p.onupgradeneeded = () => p.result.createObjectStore('fotos', { keyPath: 'id' });
    p.onsuccess = () => ok(p.result); p.onerror = () => { banco = null; falha(p.error); };
  });
  return banco.then(b => new Promise((ok, falha) => {
    const t = b.transaction('fotos', modo), r = fn(t.objectStore('fotos'));
    t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => falha(t.error);
  }));
}
const fotosPt = new Map(); // id → { v, ciclo }: o que ainda falta enviar
let fotoEnviando = false, fotoFalhas = 0, fotoErro = '', fotoTimer = 0;

async function carregarFotos() {
  try { for (const { id, v, ciclo } of await usarBanco('readonly', s => s.getAll())) fotosPt.set(id, { v, ciclo }); }
  catch (e) { console.error(e); }
  desenharPortaria(); enviarFotos();
}
async function guardarFoto(id, arquivo) {
  const x = { v: crypto.randomUUID(), ciclo: pt?.ciclo || '' };
  await usarBanco('readwrite', s => s.put({ id, arquivo, nome: arquivo.name, ...x }));
  fotosPt.set(id, x);
}
function largarFoto(id) {
  fotosPt.delete(id);
  return usarBanco('readwrite', s => s.delete(id)).catch(console.error);
}
/** A Portaria foi zerada: as fotos que não saíram do aparelho são descartadas, como o resto da fila. */
function conferirCicloFotos(ciclo) {
  for (const [id, x] of fotosPt) { if (!x.ciclo) x.ciclo = ciclo; else if (x.ciclo !== ciclo) largarFoto(id); }
}

async function enviarFotos() {
  if (fotoEnviando || !pt || !cfg.chave || !pode('portaria')) return;
  clearTimeout(fotoTimer);
  const f = filaPt(), id = [...fotosPt.keys()].find(k => !f[k]); // a chegada vai primeiro
  if (!id) return;
  const { v } = fotosPt.get(id), chave = cfg.chave;
  fotoEnviando = true;
  let certo = false;
  try {
    const foto = await usarBanco('readonly', s => s.get(id));
    if (foto) {
      try {
        await post({ id, portaria: true, nomeArquivo: foto.nome, tipo: foto.arquivo.type, base64: await paraBase64(foto.arquivo) }, 180000);
      } catch (e) {
        if (e.codigo === 'SUMIU') aviso('Um comprovante não foi enviado: a inscrição foi apagada.', true);
        else if (e.codigo !== 'JA_TEM') throw e; // JA_TEM: o envio anterior chegou, só a resposta se perdeu
      }
    }
    certo = true; fotoFalhas = 0; fotoErro = '';
    if (fotosPt.get(id)?.v === v) await largarFoto(id); // trocada no meio: a nova continua na fila
    const i = todas.find(x => x.id === id);
    if (i && foto) { i.temComprovante = true; i.dinheiro = false; i.pago = ''; salvarCache(); }
    if (pt?.pagos) { delete pt.pagos[id]; salvarLocal('portaria', pt); }
  } catch (e) {
    if (chave !== cfg.chave) return;
    if (e.codigo === 'CHAVE') return acessoCancelado();
    fotoFalhas++; fotoErro = e.semRede ? 'rede' : e.message;
    const x = fotosPt.get(id);
    if (x && !e.semRede) { fotosPt.delete(id); fotosPt.set(id, x); } // não deixa uma foto com problema travar as outras
  } finally {
    fotoEnviando = false;
    if (acesso) {
      desenharPortaria();
      if (fotosPt.size) fotoTimer = setTimeout(enviarFotos, certo ? 0 : Math.min(60000, 3000 * 2 ** (fotoFalhas - 1)));
    }
  }
}

// ---------- situação do pagamento ----------
/** { falta, texto, bom }: falta = precisa abrir a tela de pagamento antes de marcar a chegada. */
function pagamentoDe(i, f = filaPt()) {
  if (i.temComprovante && !i.dinheiro) return { falta: false };
  if (fotosPt.has(i.id)) return { falta: false, texto: 'Comprovante na fila', bom: true };
  const pago = f[i.id] ? f[i.id].pago : pt?.pagos?.[i.id];
  if (pago === 'dinheiro') return { falta: false, texto: 'Pago em dinheiro', bom: true };
  return { falta: true, texto: pago === 'conferir' ? 'Pix a conferir' : i.dinheiro ? 'Paga em dinheiro' : 'Sem comprovante' };
}
/** A Portaria já sabe de um pagamento que a lista das outras abas ainda não mostra. */
const pagosMudaram = () => !!pt?.pagos && todas.some(i => (i.pago || '') !== (pt.pagos[i.id] || ''));

// ---------- tela ----------
let pagando = null, pagFoto = null; // inscrição aberta e arquivo escolhido

function abrirPagamento(i) {
  navigator.vibrate?.(8);
  pagando = i;
  const dia = diaBrasilia(i.data), lote = dia && loteDe(dia);
  $('#pagNome').textContent = i.nome;
  $('#pagValor').textContent = lote ? dinheiro(lote.valor) : ''; $('#pagValor').hidden = !lote;
  $('#pagInfo').textContent = [lote?.nome, pagamentoDe(i).texto].filter(Boolean).join(' · ');
  usarFotoPag(null);
  $('#pagForm').hidden = false;
}
function fecharPagamento() { $('#pagForm').hidden = true; usarFotoPag(null); pagando = null; }
function usarFotoPag(f) {
  pagFoto = f;
  const img = $('#pagPreview'), imagem = !!f?.type.startsWith('image/');
  if (img.src) URL.revokeObjectURL(img.src);
  if (imagem) img.src = URL.createObjectURL(f); else img.removeAttribute('src');
  img.hidden = !imagem;
  $('#pagArquivo').textContent = f && !imagem ? f.name : '';
  $('#pagOpcoes').hidden = !!f; $('#pagConfere').hidden = !f;
}
function pagar(pago) { const i = pagando; fecharPagamento(); marcarChegada(i, true, pago); }

$('#pagFechar').onclick = fecharPagamento;
$('#pagForm').onclick = e => { if (e.target.id === 'pagForm' && !pagFoto) fecharPagamento(); };
$('#pagDinheiro').onclick = () => pagar('dinheiro');
$('#pagDepois').onclick = () => pagar('conferir');
$('#pagCamera').onclick = () => abrirCamera('foto', usarFotoPag);
$('#pagGaleria').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) usarFotoPag(f); };
$('#pagTrocar').onclick = () => usarFotoPag(null);
$('#pagConfirmar').onclick = () => rodar($('#pagConfirmar'), async () => {
  const i = pagando;
  try { await guardarFoto(i.id, await reduzir(pagFoto)); }
  catch (e) { console.error(e); return aviso('Não consegui guardar a imagem: o celular está sem espaço.', true); }
  pagar('conferir'); // se a foto não chegar, a planilha mostra que falta conferir
});
