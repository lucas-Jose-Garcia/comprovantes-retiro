'use strict';
// Usuários (só o Master): cada acesso é um token com as abas que ele abre. O QR Code leva o endereço do site, o da API e o token.
// O nome é opcional e só aparece aqui, para o Master: não vai no QR Code nem é pedido para entrar.

let usuarios = [];
let usuario = null; // acesso aberto na tela; sem id = novo
const finalDe = a => 'final ' + a.chave.slice(-4);
const linkDe = a => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}#url=${cfg.url}&chave=${a.chave}`;

async function carregarUsuarios() {
  desenharUsuarios();
  if (!usuarios.length) $('#statusUsuarios').textContent = 'Carregando…';
  rede(+1);
  try { usuarios = (await ler('acessos')).acessos; $('#statusUsuarios').textContent = usuarios.length ? '' : 'Nenhum usuário criado ainda.'; desenharUsuarios(); }
  catch (e) { $('#statusUsuarios').textContent = 'Não consegui carregar os usuários: ' + e.message + '.'; }
  finally { rede(-1); }
}
function desenharUsuarios() {
  $('#listaUsuarios').replaceChildren(...usuarios.map(a => {
    const b = el('button', 'linha alta'), t = el('span'), abas = a.abas.map(x => ABAS[x].nome).join(', ');
    t.append(a.nome || abas, el('small', '', a.nome ? `${abas} · ${finalDe(a)}` : finalDe(a))); b.append(t, icone('ir'));
    b.onclick = () => abrirUsuario(a);
    return b;
  }));
}
$('#btnNovoUsuario').onclick = () => abrirUsuario({ abas: ['portaria'] });

function abrirUsuario(a) {
  usuario = { ...a, abas: [...a.abas] };
  abrirAba('usuario');
  desenharUsuario();
}
function desenharUsuario() {
  const novo = !usuario.id;
  $('#titulo').textContent = novo ? 'Novo usuário' : usuario.nome || 'Acesso ' + finalDe(usuario);
  if ($('#usNome').value !== (usuario.nome || '')) $('#usNome').value = usuario.nome || '';
  $('#usQr').hidden = $('#usAcoes').hidden = novo; $('#usCriar').hidden = !novo;
  if (!novo) { $('#qrCaixa').innerHTML = qrSvg(linkDe(usuario)); $('#usFinal').textContent = (usuario.nome ? `Acesso ${finalDe(usuario)}. ` : '') + 'O QR Code vale como senha: mostre só para a pessoa certa.'; }
  $('#usAbas').replaceChildren(...Object.entries(ABAS).map(([aba, { nome }]) => {
    const b = el('button', 'linha'); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', usuario.abas.includes(aba));
    b.append(el('span', '', nome), el('span', 'chave'));
    b.onclick = () => trocarAba(aba);
    return b;
  }));
}
let salvandoUsuario = Promise.resolve(); // um salvamento por vez, na ordem dos toques
function trocarAba(aba) {
  const u = usuario, antes = u.abas, abas = antes.includes(aba) ? antes.filter(a => a !== aba) : [...antes, aba];
  if (!abas.length) return aviso('Deixe pelo menos uma aba. Para tirar tudo, cancele o acesso.', true);
  navigator.vibrate?.(8);
  u.abas = abas; desenharUsuario();
  if (u.id) salvarUsuario(u, { abas });
}
$('#usNome').oninput = () => { usuario.nome = $('#usNome').value; };
$('#usNome').onchange = () => { // ao sair do campo
  const u = usuario;
  u.nome = u.nome.trim();
  if (!u.id) return;
  desenharUsuario(); salvarUsuario(u, { nome: u.nome });
};
$('#usNome').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
function salvarUsuario(u, mudanca) {
  rede(+1);
  salvandoUsuario = salvandoUsuario.then(() => post({ acao: 'acessoSalvar', id: u.id, ...mudanca }))
    .then(({ acesso: a }) => { usuarios = usuarios.map(x => (x.id === a.id ? a : x)); })
    .catch(e => {
      const salvo = usuarios.find(x => x.id === u.id);
      if (salvo) Object.assign(u, mudanca.abas ? { abas: [...salvo.abas] } : { nome: salvo.nome || '' });
      if (usuario === u && abaAtual === 'usuario') desenharUsuario();
      aviso('Não salvou: ' + e.message, true);
    })
    .finally(() => rede(-1));
}
$('#usCriar').onclick = () => rodar($('#usCriar'), async () => {
  try {
    const { acesso: a } = await post({ acao: 'acessoSalvar', abas: usuario.abas, nome: usuario.nome });
    usuarios.push(a);
    if (abaAtual === 'usuario') { usuario = { ...a, abas: [...a.abas] }; desenharUsuario(); scrollTo(0, 0); }
    aviso('Acesso criado. Mostre o QR Code para o novo usuário.');
  } catch (e) { aviso('Não criou: ' + e.message, true); }
});
$('#usCopiar').onclick = () => copiar(linkDe(usuario), 'Link copiado. Ele vale como senha: mande só para a pessoa certa.');
$('#usCancelar').onclick = () => rodar($('#usCancelar'), async () => {
  const u = usuario;
  if (!confirm(`Cancelar o acesso ${u.nome ? `de ${u.nome} (${finalDe(u)})` : finalDe(u)}?\n\nO celular que usa ele perde o acesso assim que tiver internet.`)) return;
  try {
    await post({ acao: 'acessoExcluir', id: u.id });
    usuarios = usuarios.filter(x => x.id !== u.id);
    aviso('Acesso cancelado.');
    if (abaAtual === 'usuario' && usuario === u) abrirAba('usuarios');
  } catch (e) { aviso('Não cancelou: ' + e.message, true); }
});
