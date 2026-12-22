/* =====================================================================
   PRESTAÇÃO FUTEBOL — LEITURA DO PDF DO SITE (js/futebol/fut-pdf.js)
   Lê o PDF "Fechamento de Caixa: <BANCA>" baixado do site e devolve os
   blocos (gerentes) com os logins, no mesmo formato da prestação:
     pdf = { 'BLOCO': [ { login, producao, liquido } ] }   (centavos)
     producao = coluna "Entradas", liquido = coluna "Saldo Colaborador"
     totalBanca = { producao, liquido }  (linha "TOTAL BANCA")
     meta = { nome: 'BETPLAY MAIS', gerado: '21/12/2026 08:33' }
   A leitura é feita pela POSIÇÃO do texto na página (x / y), não pela
   ordem em que o PDF guarda o texto: assim nomes quebrados em 2 linhas,
   valores partidos em pedaços e blocos que continuam na página seguinte
   são montados certo.
   Global: window.FutebolPdf
     carregarBiblioteca()  → Promise<pdfjsLib>  (pdf.js 3.11.174, cdnjs)
     lerArquivo(file)      → Promise<{ok, pdf, totalBanca, meta, avisos} | {erro}>
     analisarItens(paginas)→ {ok, pdf, totalBanca, meta, avisos} | {erro}   (puro)
     converterItens(items, viewport, pagina) → itens {str,x,y,w,h,pagina}
     lerDinheiro(texto)    → centavos (inteiro) ou null
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && root.FutebolPdf) return;   // já carregado

  const VERSAO_PDFJS = '3.11.174';
  const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + VERSAO_PDFJS + '/';
  const URL_PDFJS = CDN + 'pdf.min.js';
  const URL_WORKER = CDN + 'pdf.worker.min.js';
  const MAX_BYTES = 40 * 1024 * 1024;
  const MAX_PAGINAS = 300;
  const ESPERA_BIBLIOTECA_MS = 25000;

  // ---------------------------------------------------------------- texto
  const txt = s => (s == null ? '' : String(s));
  const semAcento = s => txt(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();
  const limpa = s => txt(s).normalize('NFC').replace(/\s+/g, ' ').trim();

  function brl(cent) {
    const v = Math.round(Number(cent) || 0), a = Math.abs(v);
    const int = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (v < 0 ? '-' : '') + 'R$ ' + int + ',' + String(a % 100).padStart(2, '0');
  }

  // "R$ 1.799,00" | "-R$ 523,06" | "R$ -5,90" | "(R$ 5,90)" | "630,00" → centavos.
  // Número sem "R$" e sem centavos (ex.: Qtd. Apostas "70") NÃO é dinheiro → null.
  function lerDinheiro(texto) {
    let s = txt(texto).replace(/[−‒–—‐‑﹣－]/g, '-').replace(/\s+/g, '');
    if (!s) return null;
    let neg = false;
    const par = /^\((.*)\)$/.exec(s);
    if (par) { neg = true; s = par[1]; }
    const m = /^(-?)(R\$)?(-?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?(-?)$/i.exec(s);
    if (!m) return null;
    if (!m[2] && m[5] === undefined) return null;
    neg = neg || !!(m[1] || m[3] || m[6]);
    const v = parseInt(m[4].replace(/\./g, ''), 10) * 100 + (m[5] === undefined ? 0 : parseInt(m[5].padEnd(2, '0'), 10));
    return neg && v ? -v : v;
  }
  // quantos valores em dinheiro tem um texto de linha
  const RE_DINHEIRO = /(?:-\s*)?R\$\s*-?\s*\d[\d.]*(?:,\d{1,2})?|-?\d[\d.]*,\d{2}(?!\d)/g;
  const contarDinheiro = s => (txt(s).replace(/[−–—]/g, '-').match(RE_DINHEIRO) || []).length;

  function mediana(lista) {
    if (!lista.length) return 0;
    const o = lista.slice().sort((a, b) => a - b), k = o.length >> 1;
    return o.length % 2 ? o[k] : (o[k - 1] + o[k]) / 2;
  }

  // ------------------------------------------------ itens do pdf.js → itens
  // pdf.js: item.transform = [a,b,c,d,x,y] (y de baixo para cima), item.width.
  // viewport: o de page.getViewport({scale:1}) (usa viewport.transform) ou só
  // a altura da página (número ou {height}). Saída: y de cima para baixo (linha de base).
  function multiplicar(m1, m2) {   // igual a pdfjsLib.Util.transform
    return [
      m1[0] * m2[0] + m1[2] * m2[1], m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3], m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4], m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
  }
  function converterItens(items, viewport, pagina) {
    let vt;
    if (viewport && Array.isArray(viewport.transform) && viewport.transform.length === 6) vt = viewport.transform.map(Number);
    else {
      const alt = Number(viewport && typeof viewport === 'object' ? viewport.height : viewport) || 0;
      vt = [1, 0, 0, -1, 0, alt];
    }
    const escala = Math.hypot(vt[0], vt[1]) || 1;
    const out = [];
    for (const it of items || []) {
      if (!it || typeof it.str !== 'string' || !Array.isArray(it.transform) || it.transform.length < 6) continue;
      const t = multiplicar(vt, it.transform.map(Number));
      if (!isFinite(t[4]) || !isFinite(t[5])) continue;
      const h = Math.hypot(t[2], t[3]) || Math.abs(Number(it.height) || 0) * escala;
      out.push({ str: it.str, x: t[4], y: t[5], w: Math.abs(Number(it.width) || 0) * escala, h, pagina: Number(pagina) || 1 });
    }
    return out;
  }

  // ------------------------------------------------------------ análise
  function achatar(paginas) {
    const itens = [];
    if (!Array.isArray(paginas)) return itens;
    paginas.forEach((p, i) => {
      let lista, numPag = i + 1;
      if (Array.isArray(p)) lista = p;
      else if (p && Array.isArray(p.items)) { lista = p.items; numPag = Number(p.pagina) || numPag; }
      else if (p && Array.isArray(p.itens)) { lista = p.itens; numPag = Number(p.pagina) || numPag; }
      else if (p && typeof p.str === 'string') lista = [p];
      else lista = [];
      for (const it of lista) {
        if (!it || typeof it.str !== 'string') continue;
        const x = Number(it.x), y = Number(it.y);
        if (!isFinite(x) || !isFinite(y)) continue;
        itens.push({ str: it.str, x, y, w: Math.max(0, Number(it.w) || 0), h: Math.max(0, Number(it.h) || 0), pagina: Number(it.pagina) || numPag, ordem: itens.length });
      }
    });
    return itens;
  }

  // Cada item vira palavras (separadas por espaço) com x estimado pela
  // posição do caractere. Assim um item com 2 células coladas
  // ("R$ 0,00 R$ 0,00") também cai nas colunas certas.
  function palavras(itens, hRef) {
    const out = [];
    for (const it of itens) {
      const s = it.str.replace(/[   \t\r\n]/g, ' ');
      if (!s.trim()) continue;
      const h = it.h || hRef, len = s.length;
      const wReal = it.w > 0, w = wReal ? it.w : len * h * 0.5;
      const re = /\S+/g;
      let m;
      while ((m = re.exec(s))) {
        out.push({ t: m[0], x: it.x + w * m.index / len, w: w * m[0].length / len, y: it.y, h, pagina: it.pagina, item: it.ordem, wReal, ordem: out.length });
      }
    }
    return out;
  }

  // junta palavras da mesma linha (ordenadas por x)
  function juntar(pals) {
    let s = '';
    pals.forEach((p, i) => {
      if (i) {
        const a = pals[i - 1];
        const colado = a.item !== p.item && a.wReal && p.wReal &&
          (p.x - (a.x + a.w)) < 0.12 * Math.max(a.h, p.h) && Math.abs(p.y - a.y) < 0.2 * p.h;
        if (!colado) s += ' ';
      }
      s += p.t;
    });
    return s;
  }
  // junta palavras que podem estar em mais de uma linha (nome quebrado): de cima para baixo
  function juntarLinhas(pals, hRef) {
    const ord = pals.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    const grupos = [];
    for (const p of ord) {
      const g = grupos[grupos.length - 1];
      if (g && p.y - g.y <= 0.3 * hRef) g.pals.push(p); else grupos.push({ y: p.y, pals: [p] });
    }
    return grupos.map(g => juntar(g.pals.sort((a, b) => a.x - b.x || a.ordem - b.ordem))).join(' ');
  }

  function montarLinhas(pals, tol) {
    const ord = pals.slice().sort((a, b) => a.pagina - b.pagina || a.y - b.y || a.x - b.x);
    const linhas = [];
    let cur = null;
    for (const p of ord) {
      if (!cur || p.pagina !== cur.pagina || p.y - cur.y > tol) { cur = { pagina: p.pagina, y: p.y, pals: [] }; linhas.push(cur); }
      cur.pals.push(p);
    }
    for (const l of linhas) {
      l.pals.sort((a, b) => a.x - b.x || a.ordem - b.ordem);
      l.texto = limpa(juntar(l.pals));
      l.norm = norm(l.texto);
      l.palavrasN = l.norm.split(' ');
    }
    return linhas;
  }

  // colunas a partir das palavras do cabeçalho
  function chaveColuna(n) {
    const tem = w => n.indexOf(w) >= 0;
    if (tem('SALDO') && tem('COLABORADOR')) return 'saldoColaborador';
    if (tem('SALDO') && (tem('BANCA') || tem('FINAL'))) return 'saldoFinal';
    if (tem('COLABORADOR')) return 'colaborador';
    if (tem('ENTRADA') && tem('ABERTO')) return 'entradasAberto';
    if (tem('ENTRADA')) return 'entradas';
    if (tem('SAIDA')) return 'saidas';
    if (tem('LANCAMENTO')) return 'lancamentos';
    if (tem('RECEBIMENTO') || tem('PIX')) return 'recebimentos';
    if (tem('COMISS')) return 'comissoes';
    if (tem('QTD') || tem('APOSTA')) return 'qtdApostas';
    return null;
  }
  function montarColunas(pals, hRef) {
    const ord = pals.slice().sort((a, b) => a.x - b.x);
    const cels = [];
    for (const p of ord) {
      const c = cels[cels.length - 1];
      if (c && p.x <= c.dir + 0.8 * hRef) { c.pals.push(p); c.dir = Math.max(c.dir, p.x + p.w); }
      else cels.push({ pals: [p], esq: p.x, dir: p.x + p.w });
    }
    const centros = cels.map(c => (c.esq + c.dir) / 2);
    const chaves = cels.map(c => chaveColuna(norm(juntarLinhas(c.pals, hRef))));
    const idx = {};
    chaves.forEach((k, i) => { if (k && idx[k] === undefined) idx[k] = i; });
    if (cels.length === 10) {   // layout do site: posição fixa das colunas, se o nome não bateu
      if (idx.colaborador === undefined) idx.colaborador = 0;
      if (idx.entradas === undefined) idx.entradas = 1;
      if (idx.saldoColaborador === undefined) idx.saldoColaborador = 8;
    }
    if (idx.colaborador === undefined || idx.entradas === undefined || idx.saldoColaborador === undefined) return null;
    if (new Set([idx.colaborador, idx.entradas, idx.saldoColaborador]).size < 3) return null;
    return { centros, chaves, idx };
  }
  function colunaDe(col, p) {
    const c = p.x + p.w / 2;
    let melhor = 0, dist = Infinity;
    col.centros.forEach((x, i) => { const d = Math.abs(c - x); if (d < dist) { dist = d; melhor = i; } });
    return melhor;
  }

  const ehTitulo = l => /\/\s*comiss/i.test(l.texto);
  const ehTotalGerente = n => /^TOTAL (DO )?GERENTE\b/.test(n);
  const ehTotalBanca = n => /^TOTAL (DA )?BANCA$/.test(n);
  const nomeTitulo = l => { const m = /^(.*\S)\s*\/\s*comiss/i.exec(l.texto); return m ? limpa(m[1]) : ''; };

  function analisar(paginas) {
    const itens = achatar(paginas).filter(i => i.str.trim());
    if (!itens.length) return { erro: 'Não achei texto neste PDF. Use o PDF "Fechamento de Caixa" baixado do site (não pode ser foto nem PDF escaneado).' };
    const hRef = mediana(itens.map(i => i.h).filter(h => h > 0)) || 10;
    const linhas = montarLinhas(palavras(itens, hRef), Math.max(0.5, 0.3 * hRef));
    const avisos = [];
    const meta = { nome: '', gerado: '' };

    // 1) tipo de cada linha
    for (const l of linhas) {
      let m;
      if (ehTitulo(l)) { l.tipo = 'titulo'; l.nome = nomeTitulo(l); }
      else if (/^TOTAL DA BANCA$/.test(l.norm)) l.tipo = 'bancaTitulo';
      else if (/^LANCAMENTOS DE CAIXA\b/.test(l.norm) && !contarDinheiro(l.texto)) l.tipo = 'caixa';
      else if ((m = /^fechamento de caixa\s*:?\s*(.*)$/i.exec(l.texto))) {
        l.tipo = 'metaNome';
        const d = /^(.*?)\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{1,2}:\d{2})(?::\d{2})?$/.exec(m[1]);   // data na mesma linha
        l.valor = limpa(d ? d[1] : m[1]);
        if (d && !meta.gerado) meta.gerado = d[2] + ' ' + d[3].padStart(5, '0');
      }
      else if ((m = /^(\d{2}\/\d{2}\/\d{4})\s+(\d{1,2}:\d{2})(?::\d{2})?$/.exec(l.texto))) { l.tipo = 'metaData'; l.valor = m[1] + ' ' + m[2].padStart(5, '0'); }
      else if (contarDinheiro(l.texto) >= 2) l.tipo = 'valores';
      else l.tipo = 'outro';
    }
    // 2) cabeçalhos: linha com "Colaborador" + linhas vizinhas (cabeçalho quebrado em 2 linhas)
    linhas.forEach((l, i) => {
      if (l.tipo !== 'outro' || l.palavrasN.indexOf('COLABORADOR') < 0) return;
      const faixa = [l];
      // primeira linha de valores a partir de j, andando no sentido "passo" (mesma página)
      const valoresAPartir = (j, passo) => {
        for (let k = j; k >= 0 && k < linhas.length && linhas[k].pagina === l.pagina; k += passo) if (linhas[k].tipo === 'valores') return linhas[k];
        return null;
      };
      for (const passo of [-1, 1]) {
        for (let j = i + passo; j >= 0 && j < linhas.length; j += passo) {
          const o = linhas[j];
          if (o.pagina !== l.pagina || o.tipo !== 'outro' || Math.abs(o.y - l.y) > 1.3 * hRef) break;
          const v = valoresAPartir(j, passo);
          if (v && Math.abs(o.y - v.y) <= Math.abs(o.y - l.y)) break;   // mais perto de uma linha de valores: é pedaço de nome
          faixa.push(o);
        }
      }
      const pals = [].concat(...faixa.map(f => f.pals));
      const n = norm(juntarLinhas(pals, hRef));
      if (n.indexOf('ENTRADA') < 0 || n.indexOf('SALDO') < 0) return;   // ex.: tabela "Lançamentos de Caixa"
      const colunas = montarColunas(pals, hRef);
      if (!colunas) return;
      faixa.forEach(f => { f.tipo = 'cabecalhoParte'; });
      l.tipo = 'cabecalho'; l.colunas = colunas;
    });

    // 3) percorre na ordem da página (de cima para baixo, página por página)
    const blocos = [];
    let bloco = null, modo = 'inicio', colunas = null, achouCabecalho = false;
    const valores = [], soltas = [];
    for (const l of linhas) {
      switch (l.tipo) {
        case 'metaNome': if (!meta.nome) meta.nome = l.valor; break;
        case 'metaData': if (!meta.gerado) meta.gerado = l.valor; break;
        case 'titulo': {
          const chave = norm(l.nome);
          if (!chave) break;
          if (bloco && bloco.chave === chave && modo === 'bloco') break;   // mesmo bloco continuando
          let b = blocos.find(x => x.chave === chave);
          if (b) avisos.push(`O nome "${l.nome}" aparece mais de uma vez no PDF; juntei os logins num bloco só.`);
          else { b = { nome: l.nome, chave, linhas: [], total: null }; blocos.push(b); }
          bloco = b; modo = 'bloco';
          break;
        }
        case 'bancaTitulo': bloco = null; modo = 'banca'; break;
        case 'caixa': bloco = null; modo = 'caixa'; break;
        case 'cabecalho': colunas = l.colunas; achouCabecalho = true; break;
        case 'valores':
          if (modo === 'caixa') break;
          if (!colunas) { l.semColunas = true; valores.push(l); break; }
          l.colunasUsadas = colunas; l.ctx = modo === 'bloco' ? bloco : (modo === 'banca' ? 'banca' : null);
          valores.push(l);
          break;
        case 'outro':
          if (modo === 'bloco' && colunas) { l.ctx = bloco; l.colunasUsadas = colunas; soltas.push(l); }
          break;
        default: break;
      }
    }
    if (!blocos.length || !achouCabecalho) {
      return { erro: 'Este PDF não parece ser o "Fechamento de Caixa" do site: não achei os gerentes nem a tabela (Colaborador, Entradas, Saldo Colaborador).' };
    }

    // 4) células de cada linha de valores
    for (const l of valores) {
      if (l.semColunas) continue;
      const col = l.colunasUsadas;
      l.celulas = col.centros.map(() => []);
      l.nomePals = [];
      for (const p of l.pals) {
        const c = colunaDe(col, p);
        if (c === col.idx.colaborador) l.nomePals.push(p); else l.celulas[c].push(p);
      }
      l.rotuloLinha = norm(juntar(l.nomePals));
    }
    // 5) pedaços de nome em outra linha (nome quebrado): vão para a linha de valores mais perto
    for (const s of soltas) {
      const col = s.colunasUsadas;
      const pals = s.pals.filter(p => colunaDe(col, p) === col.idx.colaborador && p.h <= 1.6 * hRef);
      if (!pals.length) continue;
      let alvo = null, dist = Infinity;
      for (const v of valores) {
        if (v.semColunas || v.ctx !== s.ctx || v.pagina !== s.pagina || ehTotalGerente(v.rotuloLinha) || ehTotalBanca(v.rotuloLinha)) continue;
        const d = Math.abs(v.y - s.y);
        if (d < dist) { dist = d; alvo = v; }
      }
      if (alvo && dist <= 2.6 * hRef) alvo.nomePals.push(...pals);
    }

    // 6) monta os blocos
    let totalBanca = null, foraDeBloco = 0;
    for (const l of valores) {
      if (l.semColunas) { foraDeBloco++; continue; }
      const col = l.colunasUsadas;
      const rotulo = limpa(juntarLinhas(l.nomePals, hRef));
      const n = norm(rotulo);
      const valor = k => lerDinheiro(juntar(l.celulas[col.idx[k]].slice().sort((a, b) => a.x - b.x)));
      let producao = valor('entradas'), liquido = valor('saldoColaborador');
      const onde = l.ctx && l.ctx !== 'banca' ? ` no bloco "${l.ctx.nome}"` : '';
      if (producao === null || liquido === null) {
        const falta = [producao === null && 'as Entradas', liquido === null && 'o Saldo Colaborador'].filter(Boolean).join(' nem ');
        avisos.push(`Não consegui ler ${falta} de "${rotulo || 'linha sem nome'}"${onde}; ficou R$ 0,00. Confira no PDF.`);
        if (producao === null) producao = 0;
        if (liquido === null) liquido = 0;
      }
      if (ehTotalBanca(n)) {
        if (totalBanca) avisos.push('O PDF tem mais de uma linha TOTAL BANCA; usei a primeira.');
        else totalBanca = { producao, liquido };
        continue;
      }
      if (ehTotalGerente(n)) {
        if (l.ctx && l.ctx !== 'banca') {
          if (l.ctx.total) avisos.push(`O bloco "${l.ctx.nome}" tem mais de uma linha TOTAL GERENTE; usei a primeira.`);
          else l.ctx.total = { producao, liquido };
        }
        continue;
      }
      if (!l.ctx || l.ctx === 'banca') { foraDeBloco++; continue; }
      if (!rotulo) avisos.push(`Uma linha${onde} está sem nome de login (${brl(producao)} de entradas). Confira no PDF.`);
      if (l.ctx.total) avisos.push(`O login "${rotulo}" aparece depois do TOTAL GERENTE${onde}. Confira no PDF.`);
      l.ctx.linhas.push({ login: rotulo, producao, liquido });
    }
    if (foraDeBloco) avisos.push(`${foraDeBloco === 1 ? '1 linha com valores ficou' : foraDeBloco + ' linhas com valores ficaram'} fora dos blocos de gerente e não ${foraDeBloco === 1 ? 'entrou' : 'entraram'}.`);

    // 7) conferências
    const pdf = {};
    let somaP = 0, somaL = 0;
    for (const b of blocos) {
      pdf[b.nome] = b.linhas;
      const p = b.linhas.reduce((t, x) => t + x.producao, 0), q = b.linhas.reduce((t, x) => t + x.liquido, 0);
      somaP += p; somaL += q;
      if (!b.total) { avisos.push(`O bloco "${b.nome}" não tem a linha TOTAL GERENTE (o PDF pode estar cortado). Confira.`); continue; }
      if (p !== b.total.producao) avisos.push(`O bloco "${b.nome}" não fecha: a soma dos logins dá ${brl(p)} de Entradas, mas o TOTAL GERENTE do PDF diz ${brl(b.total.producao)}.`);
      if (q !== b.total.liquido) avisos.push(`O bloco "${b.nome}" não fecha: a soma dos logins dá ${brl(q)} de Saldo Colaborador, mas o TOTAL GERENTE do PDF diz ${brl(b.total.liquido)}.`);
    }
    if (!totalBanca) avisos.push('Não achei a linha TOTAL BANCA no fim do PDF (o PDF pode estar incompleto). Confira.');
    else {
      if (somaP !== totalBanca.producao) avisos.push(`A soma dos blocos dá ${brl(somaP)} de Entradas, mas o TOTAL BANCA do PDF diz ${brl(totalBanca.producao)}.`);
      if (somaL !== totalBanca.liquido) avisos.push(`A soma dos blocos dá ${brl(somaL)} de Saldo Colaborador, mas o TOTAL BANCA do PDF diz ${brl(totalBanca.liquido)}.`);
    }
    if (!meta.nome) avisos.push('Não achei o título "Fechamento de Caixa: ..." no PDF. Confira se é o relatório certo.');
    return { ok: true, pdf, totalBanca, meta, avisos };
  }

  function analisarItens(paginas) {
    try { return analisar(paginas); }
    catch (e) { return { erro: 'Não consegui entender o PDF (' + (e && e.message ? e.message : String(e)) + ').' }; }
  }

  // ------------------------------------------------------------ pdf.js
  let promessaBiblioteca = null;
  function bibliotecaPronta() {
    const lib = root.pdfjsLib || root['pdfjs-dist/build/pdf'];
    return lib && typeof lib.getDocument === 'function' ? lib : null;
  }
  function prepararWorker(lib) {
    try { if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = URL_WORKER; } catch (_) { /* nada */ }
    return lib;
  }
  function carregarBiblioteca() {
    const pronta = bibliotecaPronta();
    if (pronta) return Promise.resolve(prepararWorker(pronta));
    if (promessaBiblioteca) return promessaBiblioteca;
    promessaBiblioteca = new Promise((resolve, reject) => {
      const doc = root.document;
      if (!doc || !doc.createElement) { promessaBiblioteca = null; reject(new Error('Leitor de PDF indisponível aqui.')); return; }
      const s = doc.createElement('script');
      let feito = false, relogio = null;
      const terminar = (lib) => {
        if (feito) return;
        feito = true;
        if (relogio) clearTimeout(relogio);
        if (lib) { resolve(prepararWorker(lib)); return; }
        promessaBiblioteca = null;   // deixa tentar de novo
        try { if (s.parentNode) s.parentNode.removeChild(s); } catch (_) { /* nada */ }
        reject(new Error('Não consegui carregar o leitor de PDF. Confira a internet e tente de novo.'));
      };
      s.src = URL_PDFJS;
      s.async = true;
      s.setAttribute('data-futebol-pdfjs', VERSAO_PDFJS);
      s.onload = () => terminar(bibliotecaPronta());
      s.onerror = () => terminar(null);
      relogio = setTimeout(() => terminar(null), ESPERA_BIBLIOTECA_MS);
      (doc.head || doc.documentElement || doc.body).appendChild(s);
    });
    return promessaBiblioteca;
  }

  function lerBytesDoArquivo(file) {
    if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
    return new Promise((resolve, reject) => {
      if (!root.FileReader) { reject(new Error('Este navegador não lê arquivos.')); return; }
      const fr = new root.FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('falha ao ler o arquivo'));
      fr.readAsArrayBuffer(file);
    });
  }
  function pareceePdf(bytes) {
    const n = Math.min(bytes.length, 1024);
    for (let i = 0; i + 4 < n; i++) if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46) return true; // %PDF
    return false;
  }

  async function lerArquivo(file) {
    let tarefa = null, docPdf = null;
    try {
      if (!file) return { erro: 'Escolha o arquivo PDF do site.' };
      const nome = txt(file.name);
      if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(nome)) return { erro: 'Esse arquivo não é PDF. Escolha o PDF "Fechamento de Caixa" baixado do site.' };
      if (file.size > MAX_BYTES) return { erro: 'Esse PDF é grande demais para ser o "Fechamento de Caixa" do site.' };
      const bytes = new Uint8Array(await lerBytesDoArquivo(file));
      if (!bytes.length) return { erro: 'O arquivo está vazio.' };
      if (!pareceePdf(bytes)) return { erro: 'Esse arquivo não é um PDF válido. Baixe de novo o "Fechamento de Caixa" no site.' };
      let lib;
      try { lib = await carregarBiblioteca(); }
      catch (e) { return { erro: (e && e.message) || 'Não consegui carregar o leitor de PDF.' }; }
      // isEvalSupported:false = proteção contra PDF malicioso (fontes com código)
      tarefa = lib.getDocument({ data: bytes, isEvalSupported: false, cMapUrl: CDN + 'cmaps/', cMapPacked: true });
      docPdf = await tarefa.promise;
      const total = docPdf.numPages || 0;
      if (!total) return { erro: 'O PDF não tem páginas.' };
      if (total > MAX_PAGINAS) return { erro: 'Esse PDF tem páginas demais para ser o "Fechamento de Caixa" do site.' };
      const paginas = [];
      for (let n = 1; n <= total; n++) {
        const pag = await docPdf.getPage(n);
        const vp = pag.getViewport({ scale: 1 });
        const conteudo = await pag.getTextContent();
        paginas.push(converterItens(conteudo && conteudo.items, vp, n));
        try { if (pag.cleanup) pag.cleanup(); } catch (_) { /* nada */ }
      }
      return analisarItens(paginas);
    } catch (e) {
      const nomeErro = e && e.name;
      if (nomeErro === 'PasswordException') return { erro: 'Esse PDF tem senha. Baixe de novo do site, sem senha.' };
      if (nomeErro === 'InvalidPDFException') return { erro: 'Esse arquivo não é um PDF válido. Baixe de novo o "Fechamento de Caixa" no site.' };
      return { erro: 'Não consegui ler o PDF' + (e && e.message ? ' (' + e.message + ')' : '') + '. Tente de novo.' };
    } finally {
      try { if (docPdf && docPdf.destroy) docPdf.destroy(); else if (tarefa && tarefa.destroy) tarefa.destroy(); } catch (_) { /* nada */ }
    }
  }

  const api = { carregarBiblioteca, lerArquivo, analisarItens, converterItens, lerDinheiro, VERSAO_PDFJS };
  if (NODE) module.exports = api;
  if (!NODE || typeof window !== 'undefined') root.FutebolPdf = api;
})(typeof window !== 'undefined' ? window : globalThis);
