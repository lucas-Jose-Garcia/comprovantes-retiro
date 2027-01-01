'use strict';
// Gera o QR Code de um texto (modo byte, correção L, versões 1 a 20) sem depender de internet.
// qrMatriz(texto) devolve uma matriz de true/false; qrSvg(texto) devolve o desenho pronto.

const QR_EC = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28]; // correção por bloco
const QR_BLOCOS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];

function qrModulosLivres(v) { // módulos que sobram para dados
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
function qrMult(x, y) { // produto no corpo GF(256)
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z;
}
function qrDivisor(grau) {
  const r = Array(grau).fill(0); r[grau - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grau; i++) {
    for (let j = 0; j < grau; j++) { r[j] = qrMult(r[j], raiz); if (j + 1 < grau) r[j] ^= r[j + 1]; }
    raiz = qrMult(raiz, 2);
  }
  return r;
}
function qrResto(dados, div) {
  const r = Array(div.length).fill(0);
  for (const b of dados) {
    const f = b ^ r.shift(); r.push(0);
    div.forEach((c, i) => { r[i] ^= qrMult(c, f); });
  }
  return r;
}

function qrMatriz(texto) {
  const bytes = [...new TextEncoder().encode(texto)];
  let v = 1, cap;
  for (; ; v++) {
    if (v > 20) throw new Error('Texto grande demais para o QR Code.');
    cap = (qrModulosLivres(v) >> 3) - QR_EC[v - 1] * QR_BLOCOS[v - 1];
    if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break;
  }
  // dados
  const bits = [];
  const por = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  por(4, 4); por(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => por(b, 8));
  por(0, Math.min(4, cap * 8 - bits.length));
  por(0, (8 - bits.length % 8) % 8);
  const cod = [];
  for (let i = 0; i < bits.length; i += 8) cod.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0xEC; cod.length < cap; p ^= 0xEC ^ 0x11) cod.push(p);
  // blocos com correção, intercalados
  const nb = QR_BLOCOS[v - 1], ec = QR_EC[v - 1], total = qrModulosLivres(v) >> 3;
  const curtos = nb - total % nb, tam = Math.floor(total / nb) - ec, div = qrDivisor(ec), blocos = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const d = cod.slice(k, k += tam + (i < curtos ? 0 : 1));
    blocos.push([d, qrResto(d, div)]);
  }
  const fim = [];
  for (let i = 0; i <= tam; i++) blocos.forEach(([d]) => { if (i < d.length) fim.push(d[i]); });
  for (let i = 0; i < ec; i++) blocos.forEach(([, e]) => fim.push(e[i]));

  // desenho fixo
  const n = v * 4 + 17;
  const m = Array.from({ length: n }, () => Array(n).fill(false)), fixo = m.map(l => l.slice());
  const pinta = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = !!on; fixo[y][x] = true; } };
  for (let i = 0; i < n; i++) { pinta(6, i, i % 2 === 0); pinta(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy)); pinta(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  if (v > 1) {
    const q = Math.floor(v / 7) + 2, passo = Math.ceil((v * 4 + 4) / (q * 2 - 2)) * 2, pos = [6];
    for (let i = 0, p = n - 7; i < q - 1; i++, p -= passo) pos.splice(1, 0, p);
    pos.forEach((x, i) => pos.forEach((y, j) => {
      if ((!i && !j) || (!i && j === q - 1) || (i === q - 1 && !j)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pinta(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  if (v >= 7) {
    let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
    const b = v << 12 | r;
    for (let i = 0; i < 18; i++) { const x = n - 11 + i % 3, y = Math.floor(i / 3); pinta(x, y, b >>> i & 1); pinta(y, x, b >>> i & 1); }
  }
  const formato = masc => {
    const d = 1 << 3 | masc; let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = (d << 10 | r) ^ 0x5412, bit = i => b >>> i & 1;
    for (let i = 0; i <= 5; i++) pinta(8, i, bit(i));
    pinta(8, 7, bit(6)); pinta(8, 8, bit(7)); pinta(7, 8, bit(8));
    for (let i = 9; i < 15; i++) pinta(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) pinta(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) pinta(8, n - 15 + i, bit(i));
    pinta(8, n - 8, true);
  };
  formato(0);
  // dados em zigue-zague
  let k = 0;
  for (let dir = n - 1; dir >= 1; dir -= 2) {
    if (dir === 6) dir = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = dir - j, y = ((dir + 1) & 2) === 0 ? n - 1 - vert : vert;
      if (!fixo[y][x] && k < fim.length * 8) { m[y][x] = !!(fim[k >> 3] >>> (7 - (k & 7)) & 1); k++; }
    }
  }
  // escolhe a máscara mais fácil de ler
  const MASC = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
  const mascara = i => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixo[y][x] && !MASC[i](x, y)) m[y][x] = !m[y][x]; };
  let melhor = 0, menor = Infinity;
  for (let i = 0; i < 8; i++) {
    mascara(i); formato(i);
    const p = qrPenalidade(m); if (p < menor) { menor = p; melhor = i; }
    mascara(i);
  }
  mascara(melhor); formato(melhor);
  return m;
}
function qrPenalidade(m) {
  const n = m.length; let p = 0, escuros = 0;
  const linhas = [...m, ...m.map((_, x) => m.map(l => l[x]))].map(l => l.map(b => (b ? '1' : '0')).join(''));
  for (const s of linhas) {
    for (const r of s.match(/0{5,}|1{5,}/g) || []) p += r.length - 2;
    for (const alvo of ['10111010000', '00001011101']) for (let i = s.indexOf(alvo); i >= 0; i = s.indexOf(alvo, i + 1)) p += 40;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    escuros += m[y][x];
    if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3;
  }
  return p + Math.floor(Math.abs(escuros * 20 - n * n * 10) / (n * n)) * 10;
}
function qrSvg(texto) {
  const m = qrMatriz(texto), n = m.length + 8; // margem de 4 módulos, exigida pelos leitores
  const d = m.map((l, y) => l.map((b, x) => (b ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('');
  return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR Code de acesso"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#16213D" d="${d}"/></svg>`;
}
