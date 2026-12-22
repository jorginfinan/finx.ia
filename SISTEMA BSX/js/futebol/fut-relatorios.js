/* =====================================================================
   RELATÓRIOS FUTEBOL PARA OS DIRETORES (js/futebol/fut-relatorios.js)
   PDF para compartilhar no WhatsApp. Global: window.FutebolRelatorios
   - recebimentos(dados) / pagamentos(dados) / fechamento(dados) -> canvas
     no mesmo modelo das planilhas atuais (moldura azul-marinho, faixa
     amarela com a data, coluna SITUAÇÃO preta, "R$ -" no estilo contábil).
   - montarPdf(paginas, opcoes) -> Uint8Array: PDF 1.4 mínimo, montado byte
     a byte, uma imagem JPEG por página (funciona no Node, sem DOM).
   - pdfDeCanvas(canvasOuLista, opcoes) -> Blob 'application/pdf' (navegador).
   Todos os valores em CENTAVOS INTEIROS (92832 = R$ 928,32); só se divide
   por 100 na hora de formatar. Sem bibliotecas externas.
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && root.FutebolRelatorios) return;   // já carregado

  const FONTE = 'Calibri, Carlito, "Segoe UI", system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif';
  // Cores do sistema (modalidade Futebol): verde-escuro da barra lateral, verde da marca, vermelho/verde de valores
  const COR = {
    marinho: '#0a1a12',      // fundo escuro do sistema (moldura e barra de título) — var(--navy)
    amarelo: '#4ade80',      // barra da data: verde da marca — var(--brand-2)
    preto: '#0f172a',        // texto e bordas
    celula: '#13291d',       // fundo da célula SITUAÇÃO — var(--navy-2)
    branco: '#ffffff',
    verde: '#4ade80',        // verde sobre fundo escuro
    verdeTxt: '#15803d',     // verde sobre branco (valores positivos)
    vermelho: '#b91c1c',     // vermelho sobre branco
    vermelhoClaro: '#f87171', // vermelho legível sobre fundo escuro
    laranja: '#fbbf24',
    cinza: '#64748b',
    linhaSuave: '#e2e8f0',
    aviso: '#d97706',
    subtitulo: '#8db3a0'
  };
  // AGUARDANDO = pagamento enviado e ainda não aprovado no Financeiro (mesma cor do PG PARCIAL)
  const SITUACOES = { 'PAGO': COR.verde, 'EM ABERTO': COR.vermelhoClaro, 'PG PARCIAL': COR.laranja, 'AGUARDANDO': COR.laranja };

  const lista = v => (Array.isArray(v) ? v : []);
  const texto = v => (v === null || v === undefined ? '' : String(v));
  const centavos = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
  const somar = (linhas, campo, filtro) => linhas.reduce((s, l) => (!filtro || filtro(l) ? s + centavos(l && l[campo]) : s), 0);
  const escolher = (valor, reserva) => (valor === undefined || valor === null || valor === '' ? reserva : centavos(valor));

  /* -------------------------------------------------------------------
     Formatação: 92832 -> "928,32"; 2113316 -> "21.133,16"; 0 -> "-";
     -56 -> "-0,56". Só aritmética inteira.
     ------------------------------------------------------------------- */
  function formatarValor(valor) {
    let n = centavos(valor);
    if (n === 0) return '-';
    const negativo = n < 0;
    if (negativo) n = -n;
    const reais = Math.floor(n / 100);
    const cent = n - reais * 100;
    const inteiro = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (negativo ? '-' : '') + inteiro + ',' + String(cent).padStart(2, '0');
  }

  function formatarPct(p) {
    const n = Number(p);
    if (p === null || p === undefined || p === '' || !Number.isFinite(n)) return '';
    return String(Math.round(n * 100) / 100).replace('.', ',') + '%';
  }

  function agora() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function subtitulo(empresa, semana) {
    const e = texto(empresa).trim(), s = texto(semana).trim();
    return [e, s ? 'semana ' + s : ''].filter(Boolean).join(' · ');
  }

  function situacao(valor) {
    const t = texto(valor).trim().toUpperCase();
    return { texto: t, cor: SITUACOES[t] || COR.branco };
  }

  // Colunas a partir de larguras: [{ x, w }]
  function colunas(x0, larguras) {
    let x = x0;
    return larguras.map(w => { const c = { x, w }; x += w; return c; });
  }

  /* -------------------------------------------------------------------
     Ferramentas de desenho (mesmo estilo de imagem.js: o texto encolhe até
     70% do tamanho e, se ainda não couber, é cortado com "…" nesse mesmo
     tamanho mínimo). Base do texto = 'middle': o y passado é o centro
     vertical da célula.
     Nomes com o mesmo começo (vendedores de uma rede, ex.: "REDE LUCAS OYES
     (JOAO VICTOR)") não podem ficar iguais depois do corte:
       - com o = { altura } (altura da linha), o nome que não cabe numa linha
         vai para duas linhas ("REDE LUCAS OYES" / "(JOAO VICTOR)");
       - se nem assim couber, o corte preserva a parte final que diferencia
         (entre parênteses ou depois de " · ", " - ", " / "): "REDE LU… (JOAO VICTOR)".
     ------------------------------------------------------------------- */
  const SEPARADORES = [' · ', ' - ', ' – ', ' — ', ' / ', ' | '];

  function ferramentas(ctx) {
    const fonte = (peso, tam) => `${peso} ${tam}px ${FONTE}`;
    const largura = (t, peso, tam) => { ctx.font = fonte(peso, tam); return ctx.measureText(texto(t)).width; };
    const ret = (x, y, w, h, cor) => { ctx.fillStyle = cor; ctx.fillRect(x, y, w, h); };
    const cabe = (s, max) => ctx.measureText(s).width <= max;

    // Corta o fim com "…" (fecho = ')' mantém o parêntese fechado: "(JOAO VI…)")
    const cortarFim = (s, max, fecho = '') => {
      while (s.length > 1 && !cabe(s.trimEnd() + '…' + fecho, max)) s = s.slice(0, -1);
      return s.trimEnd() + '…' + fecho;
    };

    // Parte final que diferencia: { inicio, junta, fim, parentese }
    const partes = s => {
      const p = /^(.*\S)(\s+)(\([^()]+\))$/.exec(s);
      if (p) return { inicio: p[1], junta: p[2], fim: p[3], parentese: true };
      let i = -1, sep = '';
      SEPARADORES.forEach(x => { const j = s.lastIndexOf(x); if (j > i) { i = j; sep = x; } });
      if (i > 0 && s.slice(i + sep.length).trim()) return { inicio: s.slice(0, i), junta: sep, fim: s.slice(i + sep.length), parentese: false };
      return null;
    };

    // Texto que não cabe nem no tamanho mínimo (fonte já ajustada em ctx)
    const encurtar = (s, max) => {
      const pt = partes(s);
      if (!pt) return cortarFim(s, max);
      for (let k = pt.inicio.length - 1; k >= 1; k--) {
        const c = pt.inicio.slice(0, k).trimEnd() + '…' + pt.junta + pt.fim;
        if (cabe(c, max)) return c;
      }
      if (cabe('…' + pt.fim, max)) return '…' + pt.fim;
      return pt.parentese ? cortarFim(pt.fim.slice(0, -1), max, ')') : cortarFim(pt.fim, max);
    };

    // Duas linhas dentro da altura da célula; prefere quebrar antes do
    // parêntese / depois do separador, senão no espaço mais equilibrado.
    const duasLinhas = (s, max, altura, tam, peso) => {
      const maior = Math.min(Math.round(tam * 0.8), Math.floor((altura - 4) / 2.2));
      const menor = Math.max(10, Math.round(tam * 0.6));
      if (maior < menor) return null;
      const quebras = [];
      for (let i = 1; i < s.length - 1; i++) if (s[i] === ' ') quebras.push(i);
      if (!quebras.length) return null;
      const dividir = i => [s.slice(0, i).trimEnd(), s.slice(i + 1).trimStart()];
      const pt = partes(s);
      const preferida = pt ? s.length - pt.fim.length - (pt.parentese ? pt.junta.length : 1) : -1;
      ctx.font = fonte(peso, tam);
      const custo = i => { const [a, b] = dividir(i); return Math.max(ctx.measureText(a).width, ctx.measureText(b).width); };
      const equilibradas = quebras.slice().sort((a, b) => custo(a) - custo(b));
      const tentativas = quebras.includes(preferida) ? [[preferida], equilibradas] : [equilibradas];
      for (const lista of tentativas) {
        for (let t = maior; t >= menor; t--) {
          ctx.font = fonte(peso, t);
          for (const i of lista) {
            const [a, b] = dividir(i);
            if (a && b && cabe(a, max) && cabe(b, max)) return { tam: t, linhas: [a, b] };
          }
        }
      }
      return null;
    };

    const txt = (t, x, y, o = {}) => {
      const { tam = 24, peso = 400, cor = COR.preto, alinhar = 'left', max, sublinhar = false, altura } = o;
      let s = tam, conteudo = texto(t);
      if (!conteudo) return 0;
      ctx.textAlign = alinhar; ctx.textBaseline = 'middle'; ctx.fillStyle = cor;
      ctx.font = fonte(peso, s);
      if (max && max > 0) {
        const minimo = Math.max(8, Math.round(tam * 0.7));
        while (!cabe(conteudo, max) && s > minimo) { s -= 1; ctx.font = fonte(peso, s); }
        if (!cabe(conteudo, max)) {
          const duas = altura ? duasLinhas(conteudo, max, altura, tam, peso) : null;
          if (duas) {
            const lh = Math.round(duas.tam * 1.12);
            ctx.font = fonte(peso, duas.tam);
            ctx.fillText(duas.linhas[0], x, y - lh / 2);
            ctx.fillText(duas.linhas[1], x, y + lh / 2);
            return Math.max(ctx.measureText(duas.linhas[0]).width, ctx.measureText(duas.linhas[1]).width);
          }
          // Não cabe nem encolhido: corta no próprio tamanho mínimo (como imagem.js)
          ctx.font = fonte(peso, s);
          conteudo = encurtar(conteudo, max);
        }
      }
      ctx.fillText(conteudo, x, y);
      const w = ctx.measureText(conteudo).width;
      if (sublinhar) {
        const x0 = alinhar === 'center' ? x - w / 2 : alinhar === 'right' ? x - w : x;
        ctx.fillRect(Math.round(x0), Math.round(y + s * 0.52), Math.round(w), Math.max(2, Math.round(s / 14)));
      }
      return w;
    };

    // Moldura desenhada para dentro do retângulo (sem meio-pixel borrado)
    const moldura = (x, y, w, h, e = 3, cor = COR.preto) => {
      ret(x, y, w, e, cor); ret(x, y + h - e, w, e, cor);
      ret(x, y, e, h, cor); ret(x + w - e, y, e, h, cor);
    };
    const linhaH = (x, y, w, e = 3, cor = COR.preto) => ret(x, Math.round(y - e / 2), w, e, cor);
    const linhaV = (x, y, h, e = 3, cor = COR.preto) => ret(Math.round(x - e / 2), y, e, h, cor);

    // Célula contábil: "R$" à esquerda e o número à direita; zero vira "-"
    // recuado como no Excel (R$ -).
    const dinheiro = (x, w, yc, valor, o = {}) => {
      const { tam = 24, peso = 400, cor = COR.preto, corRS = cor, pesoRS = peso, pad = 12 } = o;
      const v = centavos(valor);
      const wRS = txt('R$', x + pad, yc, { tam, peso: pesoRS, cor: corRS });
      const direita = x + w - pad;
      if (v === 0) {
        txt('-', direita - largura('00', peso, tam), yc, { tam, peso, cor, alinhar: 'right' });
      } else {
        txt(formatarValor(v), direita, yc, { tam, peso, cor, alinhar: 'right', max: Math.max(24, w - 2 * pad - wRS - 8) });
      }
    };

    return { txt, ret, moldura, linhaH, linhaV, dinheiro, largura };
  }

  function criarCanvas(w, h) {
    const doc = root.document;
    if (!doc || typeof doc.createElement !== 'function') throw new Error('FutebolRelatorios: canvas indisponível (é preciso um navegador)');
    const c = doc.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  // Duas passadas: mede a altura numa tela pequena e pinta na tela final.
  function desenhar(W, pintar) {
    const medida = criarCanvas(W, 10);
    const altura = Math.max(1, Math.ceil(pintar(medida.getContext('2d'), 10)));
    const canvas = criarCanvas(W, altura);
    pintar(canvas.getContext('2d'), altura);
    return canvas;
  }

  /* ===================================================================
     Visual do sistema (comum aos 3 relatórios): faixa escura no topo com o
     título, cartões brancos de canto arredondado, pílula de SITUAÇÃO e rodapé.
     A disposição das informações segue a planilha; o visual é o do sistema.
     =================================================================== */
  const PAL = {
    escuro: COR.marinho, verdeMarca: COR.verde, texto: '#0f172a', suave: '#64748b', borda: '#dbe3de',
    fundoCab: '#f3f6f4', linha: '#edf1ee', pos: '#15803d', neg: '#b91c1c',
    fundoPos: '#ecfdf3', fundoNeg: '#fef2f2', avisoFundo: '#fef3c7', avisoTxt: '#92400e'
  };
  const PILULA = { 'PAGO': ['#dcfce7', '#15803d'], 'EM ABERTO': ['#fee2e2', '#b91c1c'], 'PG PARCIAL': ['#fef3c7', '#92400e'], 'AGUARDANDO': ['#fef3c7', '#92400e'] };

  function visual(ctx, k) {
    // retângulo arredondado (sem suporte a caminho, vira retângulo simples)
    const caixa = (x, y, w, h, r, fundo, borda) => {
      if (typeof ctx.beginPath === 'function' && typeof ctx.arcTo === 'function') {
        ctx.beginPath(); ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
        if (fundo) { ctx.fillStyle = fundo; ctx.fill(); }
        if (borda) { ctx.strokeStyle = borda; ctx.lineWidth = 2; ctx.stroke(); }
      } else {
        if (borda) k.ret(x, y, w, h, borda);
        if (fundo) k.ret(x + (borda ? 2 : 0), y + (borda ? 2 : 0), w - (borda ? 4 : 0), h - (borda ? 4 : 0), fundo);
      }
    };
    // Faixa do topo + aviso (PARCIAL). Devolve o y onde o conteúdo começa.
    const faixaTopo = (W, M, y, titulo, d) => {
      const HB = 150, meio = (W - 2 * M) / 2 - 60;
      caixa(M, y, W - 2 * M, HB, 22, PAL.escuro);
      k.txt([texto(d.empresa).trim(), 'FUTEBOL'].filter(Boolean).join(' · '), M + 40, y + 44, { tam: 22, peso: 800, cor: PAL.verdeMarca, max: meio });
      k.txt(titulo, M + 40, y + 100, { tam: 50, peso: 800, cor: COR.branco, max: meio });
      if (texto(d.semana).trim()) k.txt('Semana ' + texto(d.semana).trim(), W - M - 40, y + 56, { tam: 32, peso: 700, cor: COR.branco, alinhar: 'right', max: meio });
      if (texto(d.data).trim()) k.txt(texto(d.data).trim(), W - M - 40, y + 102, { tam: 25, cor: COR.subtitulo, alinhar: 'right', max: meio });
      y += HB + 16;
      if (texto(d.aviso).trim()) {
        caixa(M, y, W - 2 * M, 56, 14, PAL.avisoFundo);
        k.txt(texto(d.aviso).trim(), W / 2, y + 29, { tam: 26, peso: 700, cor: PAL.avisoTxt, alinhar: 'center', max: W - 2 * M - 40 });
        y += 56 + 16;
      }
      return y + 8;
    };
    const pilula = (sit, cx, yc, w) => {
      const [fundo, cor] = PILULA[sit] || ['#f1f5f9', PAL.suave];
      if (!sit) return;
      caixa(Math.round(cx - w / 2), Math.round(yc - 17), w, 34, 17, fundo);
      k.txt(sit, cx, yc + 1, { tam: 19, peso: 800, cor, alinhar: 'center', max: w - 16 });
    };
    // Cabeçalho de colunas: [{ x, w, t, alinhar, cor }]
    const cabecalho = (x, w, y, h, cols) => {
      caixa(x, y, w, h, 10, PAL.fundoCab);
      cols.forEach(c => {
        const xx = c.alinhar === 'right' ? c.x + c.w - 12 : c.alinhar === 'center' ? c.x + c.w / 2 : c.x + 10;
        k.txt(c.t, xx, y + h / 2 + 1, { tam: 17, peso: 800, cor: c.cor || PAL.suave, alinhar: c.alinhar || 'left', max: c.w - 20 });
      });
    };
    const rodape = (W, M, y, d) => {
      k.txt('FINX.IA · Prestação Futebol', M, y + 14, { tam: 20, peso: 700, cor: PAL.suave, max: W / 2 - M });
      k.txt('Gerado em ' + (d.geradoEm || agora()), W - M, y + 14, { tam: 20, cor: PAL.suave, alinhar: 'right' });
      return y + 28 + M;
    };
    return { caixa, faixaTopo, pilula, cabecalho, rodape };
  }

  /* ===================================================================
     1) RECEBIMENTOS — SUPERVISOR | VALOR | SITUAÇÃO | RESTA PAGAR | ADIANTAMENTO | PAGO
     dados = { empresa, semana, data, aviso?, geradoEm?,
               linhas:[{ nome, valor, situacao, resta, adiantamento, pago }],
               total:{ valor, resta, adiantamento, pago } }
     =================================================================== */
  function recebimentos(dados) {
    const d = dados || {};
    const linhas = lista(d.linhas).filter(Boolean);
    const t = d.total || {};
    const total = {
      valor: escolher(t.valor, somar(linhas, 'valor')),
      resta: escolher(t.resta, somar(linhas, 'resta')),
      adiantamento: escolher(t.adiantamento, somar(linhas, 'adiantamento')),
      pago: escolher(t.pago, somar(linhas, 'pago'))
    };
    const W = 1600, M = 40, P = 20, CH = 46, RH = 50, F = 27, V = 24, TOT = 64;
    const cols = colunas(M + P, [330, 220, 210, 240, 230, 250]);   // 1480 = largura útil do cartão
    const n = linhas.length, hLista = n ? n * RH : 70;

    return desenhar(W, (ctx, H) => {
      const k = ferramentas(ctx), v = visual(ctx, k);
      k.ret(0, 0, W, H, COR.branco);
      const T = v.faixaTopo(W, M, M, 'RECEBIMENTOS', d);
      const hCard = P + CH + hLista + 12 + TOT + P;
      v.caixa(M, T, W - 2 * M, hCard, 18, COR.branco, PAL.borda);
      v.cabecalho(M + P, W - 2 * M - 2 * P, T + P, CH, [
        { ...cols[0], t: 'SUPERVISOR' }, { ...cols[1], t: 'VALOR', alinhar: 'right' }, { ...cols[2], t: 'SITUAÇÃO', alinhar: 'center' },
        { ...cols[3], t: 'RESTA PAGAR', alinhar: 'right' }, { ...cols[4], t: 'ADIANTAMENTO', alinhar: 'right', cor: PAL.neg }, { ...cols[5], t: 'PAGO', alinhar: 'right', cor: PAL.pos }]);
      let y = T + P + CH;
      if (!n) k.txt('Nenhuma prestação a receber nesta semana', W / 2, y + 35, { tam: 24, cor: PAL.suave, alinhar: 'center', max: W - 2 * M - 40 });
      linhas.forEach((l, i) => {
        const yc = y + RH / 2 + 1, sit = situacao(l.situacao).texto;
        k.txt(l.nome, cols[0].x + 10, yc, { tam: F, peso: 600, cor: PAL.texto, max: cols[0].w - 20, altura: RH });
        k.dinheiro(cols[1].x, cols[1].w, yc, l.valor, { tam: V, cor: PAL.texto, corRS: PAL.suave });
        v.pilula(sit, cols[2].x + cols[2].w / 2, yc, 176);
        k.dinheiro(cols[3].x, cols[3].w, yc, l.resta, { tam: V, peso: 800, pesoRS: 400, cor: PAL.texto, corRS: PAL.suave });
        k.dinheiro(cols[4].x, cols[4].w, yc, l.adiantamento, { tam: V, cor: PAL.neg, corRS: PAL.suave });
        k.dinheiro(cols[5].x, cols[5].w, yc, l.pago, { tam: V, cor: PAL.pos, corRS: PAL.suave });
        if (i < n - 1) k.ret(M + P, y + RH - 1, W - 2 * M - 2 * P, 1, PAL.linha);
        y += RH;
      });
      y = T + P + CH + hLista + 12;
      v.caixa(M + P, y, W - 2 * M - 2 * P, TOT, 14, PAL.fundoPos);
      const yt = y + TOT / 2 + 1;
      k.txt('TOTAL', cols[0].x + 10, yt, { tam: 24, peso: 800, cor: PAL.escuro });
      k.dinheiro(cols[1].x, cols[1].w, yt, total.valor, { tam: V, peso: 800, cor: PAL.escuro });
      k.dinheiro(cols[3].x, cols[3].w, yt, total.resta, { tam: V, peso: 800, cor: PAL.escuro });
      k.dinheiro(cols[4].x, cols[4].w, yt, total.adiantamento, { tam: V, peso: 800, cor: PAL.neg });
      k.dinheiro(cols[5].x, cols[5].w, yt, total.pago, { tam: V, peso: 800, cor: PAL.pos });
      return v.rodape(W, M, T + hCard + 18, d);
    });
  }

  /* ===================================================================
     2) PAGAMENTOS — SUPERVISOR | VALOR | SITUAÇÃO | PAGO POR, e TOTAL / EM ABERTO / PAGO
     dados = { empresa, semana, data, aviso?, geradoEm?,
               linhas:[{ nome, valor, situacao, pagoPor, obs? }],   situacao: PAGO | EM ABERTO | PG PARCIAL | AGUARDANDO
               total:{ total, emAberto, pago } }   (EM ABERTO inclui o que está AGUARDANDO)
     Sem "pago por", a coluna mostra a observação (ex.: "recusado no Financeiro").
     =================================================================== */
  function pagamentos(dados) {
    const d = dados || {};
    const linhas = lista(d.linhas).filter(Boolean);
    const t = d.total || {};
    const ehPago = l => situacao(l.situacao).texto === 'PAGO';
    const total = {
      total: escolher(t.total, somar(linhas, 'valor')),
      emAberto: escolher(t.emAberto, somar(linhas, 'valor', l => !ehPago(l))),
      pago: escolher(t.pago, somar(linhas, 'valor', ehPago))
    };
    const W = 1400, M = 40, P = 20, CH = 46, RH = 50, F = 27, V = 24, KPI = 92;
    const LU = W - 2 * M - 2 * P;                                    // 1280
    const cols = colunas(M + P, [470, 250, 230, LU - 950]);
    const n = linhas.length, hLista = n ? n * RH : 70;

    return desenhar(W, (ctx, H) => {
      const k = ferramentas(ctx), v = visual(ctx, k);
      k.ret(0, 0, W, H, COR.branco);
      const T = v.faixaTopo(W, M, M, 'PAGAMENTOS', d);
      const hCard = P + CH + hLista + 16 + KPI + P;
      v.caixa(M, T, W - 2 * M, hCard, 18, COR.branco, PAL.borda);
      v.cabecalho(M + P, LU, T + P, CH, [{ ...cols[0], t: 'SUPERVISOR' }, { ...cols[1], t: 'VALOR', alinhar: 'right' }, { ...cols[2], t: 'SITUAÇÃO', alinhar: 'center' }, { ...cols[3], t: 'PAGO POR' }]);
      let y = T + P + CH;
      if (!n) k.txt('Nenhum pagamento nesta semana', W / 2, y + 35, { tam: 24, cor: PAL.suave, alinhar: 'center', max: LU - 40 });
      linhas.forEach((l, i) => {
        const yc = y + RH / 2 + 1;
        k.txt(l.nome, cols[0].x + 10, yc, { tam: F, peso: 600, cor: PAL.texto, max: cols[0].w - 20, altura: RH });
        k.dinheiro(cols[1].x, cols[1].w, yc, l.valor, { tam: V, peso: 700, cor: PAL.texto, corRS: PAL.suave, pesoRS: 400 });
        v.pilula(situacao(l.situacao).texto, cols[2].x + cols[2].w / 2, yc, 176);
        if (texto(l.pagoPor).trim()) k.txt(l.pagoPor, cols[3].x + 14, yc, { tam: 22, cor: PAL.suave, max: cols[3].w - 24, altura: RH });
        else if (texto(l.obs).trim()) k.txt(l.obs, cols[3].x + 14, yc, { tam: 20, peso: 600, cor: PAL.avisoTxt, max: cols[3].w - 24, altura: RH });
        if (i < n - 1) k.ret(M + P, y + RH - 1, LU, 1, PAL.linha);
        y += RH;
      });
      // TOTAL / EM ABERTO / PAGO lado a lado
      y = T + P + CH + hLista + 16;
      const wK = (LU - 2 * 16) / 3;
      [['TOTAL', total.total, PAL.fundoCab, PAL.escuro], ['EM ABERTO', total.emAberto, PAL.fundoNeg, PAL.neg], ['PAGO', total.pago, PAL.fundoPos, PAL.pos]].forEach(([rot, val, fundo, cor], i) => {
        const x = M + P + i * (wK + 16);
        v.caixa(x, y, wK, KPI, 14, fundo);
        k.txt(rot, x + 20, y + 28, { tam: 19, peso: 800, cor });
        k.txt((centavos(val) < 0 ? '-' : '') + 'R$ ' + (centavos(val) ? formatarValor(Math.abs(centavos(val))) : '0,00'), x + wK - 20, y + 62, { tam: 32, peso: 800, cor, alinhar: 'right', max: wK - 40 });
      });
      return v.rodape(W, M, T + hCard + 18, d);
    });
  }

  /* ===================================================================
     3) FECHAMENTO (paisagem) — visual do sistema, mesma disposição da planilha:
     ENTRADAS | SAÍDAS | quadro FECHAMENTO (saldo total, negativo da semana
     passada, saldo real, divisão dos sócios, SALDOS por conta, negativo que
     fica e devendo à BSX).
     dados = { empresa, semana, data, aviso?, geradoEm?,
               entradas:[{ nome, valor, conta }], totalEntradas,
               saidas:[{ conta, nome, valor }], totalSaidas,
               saldoTotal, negativoAnterior, saldoReal,
               divisao:[{ nome, pct, valor }],
               saldos:[{ nome, recebimentos, pagamentos, total }],
               negativoNovo, devendoBsx }
     =================================================================== */
  function fechamento(dados) {
    const d = dados || {};
    const ent = lista(d.entradas).filter(Boolean);
    const sai = lista(d.saidas).filter(Boolean);
    const div = lista(d.divisao).filter(Boolean);
    const sal = lista(d.saldos).filter(Boolean);
    const totalEntradas = escolher(d.totalEntradas, somar(ent, 'valor'));
    const totalSaidas = escolher(d.totalSaidas, somar(sai, 'valor'));
    const saldoReal = centavos(d.saldoReal);

    const C = PAL;
    const W = 2200, M = 40, G = 24;
    const WE = 620, WS = 620, WF = W - 2 * M - 2 * G - WE - WS;   // 832
    const XE = M, XS = XE + WE + G, XF = XS + WS + G;
    const P = 20;                             // respiro interno dos cartões
    const TT = 66, CH = 42, RH = 50, TOT = 68; // título, cabeçalho, linha, total
    const F = 23;
    const reais = (v, traco) => { const n = centavos(v); if (!n) return traco ? '-' : 'R$ 0,00'; return (n < 0 ? '-' : '') + 'R$ ' + formatarValor(Math.abs(n)); };
    const cor = v => (centavos(v) < 0 ? C.neg : C.pos);

    // altura do quadro FECHAMENTO (calculada antes para alinhar os três cartões)
    const H_KV = 58, H_REAL = 84, H_SUB = 48, H_SOC = 46, H_SCAB = 40, H_SAL = 44;
    const altFech = TT + 12 + H_KV * 2 + 14 + H_REAL + 18 + H_SUB + Math.max(1, div.length) * H_SOC + (saldoReal <= 0 ? 44 : 0)
      + 18 + H_SUB + H_SCAB + Math.max(1, sal.length) * H_SAL + 18 + 14 + H_KV * 2 + P;
    const nLin = Math.max(1, ent.length, sai.length);
    const altLista = Math.max(TT + CH + nLin * RH + 24 + TOT + P, altFech);

    return desenhar(W, (ctx, H) => {
      const k = ferramentas(ctx), v = visual(ctx, k), caixa = v.caixa;
      k.ret(0, 0, W, H, COR.branco);
      const y0 = v.faixaTopo(W, M, M, 'FECHAMENTO', d);
      let y = y0;
      const T = y;

      // ---- cartão com título
      const cartao = (x, w, h, titulo, marca, direita) => {
        caixa(x, T, w, h, 18, COR.branco, C.borda);
        caixa(x + P, T + 19, 8, 28, 4, marca);
        k.txt(titulo, x + P + 20, T + 34, { tam: 28, peso: 800, cor: C.escuro, max: w - 2 * P - 220 });
        if (direita) k.txt(direita, x + w - P, T + 34, { tam: 20, cor: C.suave, alinhar: 'right', max: 260 });
      };
      const cabecalho = (x, w, yy, cols) => v.cabecalho(x + P - 8, w - 2 * P + 16, yy, CH, cols);
      const vazio = (x, w, yy, msg) => k.txt(msg, x + w / 2, yy + RH / 2 + 4, { tam: 21, cor: C.suave, alinhar: 'center', max: w - 2 * P });
      const total = (x, w, valor, rotulo, fundo, corV) => {
        const yy = T + altLista - P - TOT;
        caixa(x + P, yy, w - 2 * P, TOT, 14, fundo);
        k.txt(rotulo, x + P + 20, yy + TOT / 2 + 1, { tam: 22, peso: 800, cor: C.escuro });
        k.txt(reais(valor), x + w - P - 20, yy + TOT / 2 + 1, { tam: 32, peso: 800, cor: corV, alinhar: 'right', max: w - 2 * P - 160 });
      };
      const qtd = n => (n === 1 ? '1 lançamento' : n + ' lançamentos');

      // ---- ENTRADAS: supervisor | valor | recebido por
      cartao(XE, WE, altLista, 'ENTRADAS', '#16a34a', qtd(ent.length));
      const cE = colunas(XE + P, [250, 170, WE - 2 * P - 420]);
      cabecalho(XE, WE, T + TT, [{ ...cE[0], t: 'SUPERVISOR' }, { ...cE[1], t: 'VALOR', alinhar: 'right' }, { ...cE[2], t: 'RECEBIDO POR' }]);
      let yy = T + TT + CH;
      if (!ent.length) vazio(XE, WE, yy, 'Nada recebido ainda');
      ent.forEach((l, i) => {
        const yc = yy + RH / 2 + 1;
        k.txt(texto(l.nome), cE[0].x + 10, yc, { tam: F, peso: 600, cor: C.texto, max: cE[0].w - 16, altura: RH });
        k.txt(reais(l.valor, true), cE[1].x + cE[1].w - 10, yc, { tam: F, peso: 700, cor: centavos(l.valor) < 0 ? C.neg : C.texto, alinhar: 'right', max: cE[1].w - 14 });
        k.txt(texto(l.conta), cE[2].x + 14, yc, { tam: 20, cor: C.suave, max: cE[2].w - 18, altura: RH });
        if (i < ent.length - 1) k.ret(XE + P, yy + RH - 1, WE - 2 * P, 1, C.linha);
        yy += RH;
      });
      total(XE, WE, totalEntradas, 'TOTAL', C.fundoPos, C.pos);

      // ---- SAÍDAS: pago por | supervisor | valor
      cartao(XS, WS, altLista, 'SAÍDAS', '#dc2626', qtd(sai.length));
      const cS = colunas(XS + P, [150, 260, WS - 2 * P - 410]);
      cabecalho(XS, WS, T + TT, [{ ...cS[0], t: 'PAGO POR' }, { ...cS[1], t: 'SUPERVISOR' }, { ...cS[2], t: 'VALOR', alinhar: 'right' }]);
      yy = T + TT + CH;
      if (!sai.length) vazio(XS, WS, yy, 'Nenhum pagamento confirmado');
      sai.forEach((l, i) => {
        const yc = yy + RH / 2 + 1;
        k.txt(texto(l.conta), cS[0].x + 10, yc, { tam: 20, cor: C.suave, max: cS[0].w - 14, altura: RH });
        k.txt(texto(l.nome), cS[1].x + 10, yc, { tam: F, peso: 600, cor: C.texto, max: cS[1].w - 16, altura: RH });
        k.txt(reais(l.valor, true), cS[2].x + cS[2].w - 10, yc, { tam: F, peso: 700, cor: C.neg, alinhar: 'right', max: cS[2].w - 14 });
        if (i < sai.length - 1) k.ret(XS + P, yy + RH - 1, WS - 2 * P, 1, C.linha);
        yy += RH;
      });
      total(XS, WS, totalSaidas, 'TOTAL', C.fundoNeg, C.neg);

      // ---- FECHAMENTO
      cartao(XF, WF, altLista, 'FECHAMENTO', C.escuro, '');
      const xi = XF + P + 8, wi = WF - 2 * P - 16, xd = xi + wi;
      yy = T + TT + 12;
      const kv = (rotulo, valor, o = {}) => {
        const yc = yy + (o.h || H_KV) / 2 + 1;
        k.txt(rotulo, xi, o.sub ? yc - 10 : yc, { tam: o.tamR || 24, peso: 700, cor: o.corR || C.texto, max: wi - 300 });
        if (o.sub) k.txt(o.sub, xi, yc + 14, { tam: 16, cor: C.suave, max: wi - 300 });
        k.txt(o.texto !== undefined ? o.texto : reais(valor, o.traco), xd, yc, { tam: o.tamV || 28, peso: 800, cor: o.corV || C.texto, alinhar: 'right', max: 300 });
        yy += o.h || H_KV;
      };
      const divisor = () => { k.ret(xi, yy + 6, wi, 2, C.linha); yy += 14; };
      const subtitulo2 = t => { k.txt(t, xi, yy + H_SUB / 2 + 4, { tam: 19, peso: 800, cor: C.suave }); yy += H_SUB; };

      kv('SALDO TOTAL', d.saldoTotal, { corV: cor(d.saldoTotal) });
      kv('NEGATIVO SEMANA PASSADA', d.negativoAnterior, { corR: C.neg, corV: centavos(d.negativoAnterior) ? C.neg : C.suave, traco: true });
      divisor();
      caixa(xi - 8, yy, wi + 16, H_REAL, 14, saldoReal < 0 ? C.fundoNeg : C.fundoPos);
      k.txt('SALDO REAL', xi + 10, yy + H_REAL / 2 + 1, { tam: 30, peso: 800, cor: C.escuro });
      k.txt(reais(saldoReal), xd - 10, yy + H_REAL / 2 + 1, { tam: 42, peso: 800, cor: cor(saldoReal), alinhar: 'right', max: 420 });
      yy += H_REAL + 18;

      subtitulo2('DIVISÃO ENTRE SÓCIOS');
      if (!div.length) { vazio(xi, wi, yy - 4, 'Sem sócios cadastrados'); yy += H_SOC; }
      div.forEach((s, i) => {
        const yc = yy + H_SOC / 2 + 1;
        k.txt(texto(s.nome), xi, yc, { tam: 24, peso: 700, cor: C.texto, max: wi * 0.5, altura: H_SOC });
        k.txt(formatarPct(s.pct), xi + wi * 0.6, yc, { tam: 22, peso: 700, cor: C.suave, alinhar: 'center', max: 110 });
        k.txt(reais(s.valor, true), xd, yc, { tam: 25, peso: 800, cor: centavos(s.valor) ? C.pos : C.suave, alinhar: 'right', max: 260 });
        if (i < div.length - 1) k.ret(xi, yy + H_SOC - 1, wi, 1, C.linha);
        yy += H_SOC;
      });
      if (saldoReal <= 0) {
        k.txt(saldoReal < 0 ? 'Saldo real negativo: não divide; o negativo fica guardado para as próximas semanas.' : 'Saldo real zerado: nada a dividir.', xi, yy + 22, { tam: 19, cor: C.suave, max: wi });
        yy += 44;
      }
      yy += 18;

      subtitulo2('SALDOS');
      const cT = colunas(xi - 8, [wi + 16 - 3 * 178, 178, 178, 178]);
      v.cabecalho(xi - 8, wi + 16, yy, H_SCAB, [{ ...cT[0], t: 'CONTA' }, { ...cT[1], t: 'RECEBIMENTOS', alinhar: 'right' }, { ...cT[2], t: 'PAGAMENTOS', alinhar: 'right' }, { ...cT[3], t: 'TOTAL', alinhar: 'right' }]);
      yy += H_SCAB;
      if (!sal.length) { vazio(xi, wi, yy - 4, 'Nenhuma conta'); yy += H_SAL; }
      sal.forEach((s, i) => {
        const yc = yy + H_SAL / 2 + 1;
        k.txt(texto(s.nome), cT[0].x + 10, yc, { tam: 21, peso: 700, cor: C.texto, max: cT[0].w - 14, altura: H_SAL });
        k.txt(reais(s.recebimentos, true), cT[1].x + cT[1].w - 10, yc, { tam: 21, cor: C.texto, alinhar: 'right', max: cT[1].w - 14 });
        k.txt(reais(s.pagamentos, true), cT[2].x + cT[2].w - 10, yc, { tam: 21, cor: C.texto, alinhar: 'right', max: cT[2].w - 14 });
        k.txt(reais(s.total, true), cT[3].x + cT[3].w - 10, yc, { tam: 21, peso: 800, cor: centavos(s.total) ? cor(s.total) : C.suave, alinhar: 'right', max: cT[3].w - 14 });
        if (i < sal.length - 1) k.ret(xi, yy + H_SAL - 1, wi, 1, C.linha);
        yy += H_SAL;
      });
      yy += 18; divisor();
      kv('NEGATIVO SEMANA PASSADA', d.negativoNovo, { tamR: 22, corR: C.neg, corV: centavos(d.negativoNovo) ? C.neg : C.suave, traco: true, sub: 'vai para a próxima semana' });
      kv('DEVENDO A BSX HOJE', d.devendoBsx, { tamR: 22, corV: centavos(d.devendoBsx) ? C.neg : C.suave, traco: true });

      return v.rodape(W, M, T + altLista + 18, d);
    });
  }

  /* ===================================================================
     PDF mínimo (1.4), montado byte a byte: catálogo, páginas, /Info e, por
     página, um objeto Page + um fluxo de conteúdo + uma imagem JPEG
     (/DCTDecode, os bytes do JPEG entram sem alteração).
     paginas = [{ larguraPx, alturaPx, jpeg: Uint8Array }], opcoes = { titulo }
     =================================================================== */
  function bytesAscii(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c > 127) throw new Error('montarPdf: caractere não ASCII na estrutura do PDF');
      out[i] = c;
    }
    return out;
  }

  function paraBytes(dado) {
    if (dado instanceof Uint8Array) return dado;
    if (dado instanceof ArrayBuffer) return new Uint8Array(dado);
    if (ArrayBuffer.isView(dado)) return new Uint8Array(dado.buffer, dado.byteOffset, dado.byteLength);
    if (Array.isArray(dado)) return Uint8Array.from(dado);
    throw new TypeError('montarPdf: "jpeg" precisa ser um Uint8Array');
  }

  // Lê largura, altura e nº de componentes no marcador SOFn do JPEG.
  function infoJpeg(b) {
    if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('montarPdf: os bytes não são de um JPEG (falta FFD8)');
    let i = 2;
    while (i + 3 < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
      if (m === 0xD9 || m === 0xDA) break;
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        if (i + 9 >= b.length) break;
        return { altura: (b[i + 5] << 8) | b[i + 6], largura: (b[i + 7] << 8) | b[i + 8], componentes: b[i + 9] };
      }
      i += 2 + len;
    }
    return null;
  }

  // Texto do /Info em UTF-16BE com BOM, em hexadecimal (aceita acentos).
  function textoPdf(s) {
    let hex = '<FEFF';
    const t = texto(s);
    for (let i = 0; i < t.length; i++) hex += t.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    return hex + '>';
  }

  function numPdf(v) {
    if (Number.isInteger(v)) return String(v);
    return v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  function dataPdf() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  }

  function montarPdf(paginas, opcoes) {
    const pags = Array.isArray(paginas) ? paginas : [paginas];
    if (!pags.length || !pags[0]) throw new Error('montarPdf: nenhuma página');
    const n = pags.length;
    const partes = [];
    const offsets = [];
    let tamanho = 0;
    const add = bytes => { partes.push(bytes); tamanho += bytes.length; };
    const addTxt = s => add(bytesAscii(s));
    // Objetos: 1 catálogo, 2 páginas, 3 info; depois 3 por página (page, conteúdo, imagem)
    const idPag = i => 4 + 3 * i, idCont = i => 5 + 3 * i, idImg = i => 6 + 3 * i;
    const ultimo = 3 + 3 * n;
    const abrir = id => { offsets[id] = tamanho; addTxt(`${id} 0 obj\n`); };

    // "%PDF-1.4\n%âãÏÓ\n" (comentário binário recomendado pela especificação)
    add(Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A));
    abrir(1); addTxt('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    abrir(2); addTxt(`<< /Type /Pages /Kids [${pags.map((_, i) => `${idPag(i)} 0 R`).join(' ')}] /Count ${n} >>\nendobj\n`);
    const titulo = opcoes && texto(opcoes.titulo) ? ` /Title ${textoPdf(opcoes.titulo)}` : '';
    abrir(3); addTxt(`<< /Producer (FINX.IA)${titulo} /CreationDate (${dataPdf()}) >>\nendobj\n`);

    pags.forEach((p, i) => {
      if (!p) throw new Error(`montarPdf: página ${i + 1} vazia`);
      const jpeg = paraBytes(p.jpeg);
      const info = infoJpeg(jpeg);
      let wpx = Math.round(Number(p.larguraPx)), hpx = Math.round(Number(p.alturaPx));
      if (!(wpx > 0) || !(hpx > 0)) {
        if (!info) throw new Error(`montarPdf: página ${i + 1} sem largura/altura`);
        wpx = info.largura; hpx = info.altura;
      }
      if (info && (info.largura !== wpx || info.altura !== hpx)) {
        throw new Error(`montarPdf: página ${i + 1}: o JPEG tem ${info.largura}x${info.altura} px, mas foi informado ${wpx}x${hpx}`);
      }
      const espaco = info && info.componentes === 1 ? '/DeviceGray' : info && info.componentes === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      const largPt = wpx >= hpx ? 842 : 595;
      const L = numPdf(largPt), A = numPdf(largPt * hpx / wpx);
      const nome = `/Im${i + 1}`;

      abrir(idPag(i));
      addTxt(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${L} ${A}] /Resources << /XObject << ${nome} ${idImg(i)} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${idCont(i)} 0 R >>\nendobj\n`);

      const conteudo = bytesAscii(`q\n${L} 0 0 ${A} 0 0 cm\n${nome} Do\nQ\n`);
      abrir(idCont(i));
      addTxt(`<< /Length ${conteudo.length} >>\nstream\n`); add(conteudo); addTxt('endstream\nendobj\n');

      abrir(idImg(i));
      addTxt(`<< /Type /XObject /Subtype /Image /Width ${wpx} /Height ${hpx} /ColorSpace ${espaco} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
      add(jpeg); addTxt('\nendstream\nendobj\n');
    });

    // Tabela xref: cada entrada tem exatamente 20 bytes ("nnnnnnnnnn ggggg n \n")
    const inicioXref = tamanho;
    let xref = `xref\n0 ${ultimo + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= ultimo; id++) xref += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
    addTxt(xref);
    addTxt(`trailer\n<< /Size ${ultimo + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`);

    const saida = new Uint8Array(tamanho);
    let pos = 0;
    partes.forEach(b => { saida.set(b, pos); pos += b.length; });
    return saida;
  }

  // Navegador: canvas (ou lista de canvas) -> Blob PDF, uma página por canvas.
  function pdfDeCanvas(canvasOuLista, opcoes) {
    const telas = (Array.isArray(canvasOuLista) ? canvasOuLista : [canvasOuLista]).filter(Boolean);
    if (!telas.length) throw new Error('pdfDeCanvas: nenhum canvas');
    const paginas = telas.map((c, i) => {
      const url = c.toDataURL('image/jpeg', 0.92);
      const virgula = url.indexOf(',');
      if (!/^data:image\/jpeg/i.test(url) || virgula < 0) throw new Error(`pdfDeCanvas: o navegador não gerou JPEG para a página ${i + 1}`);
      const bin = root.atob(url.slice(virgula + 1));
      const bytes = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      return { larguraPx: c.width, alturaPx: c.height, jpeg: bytes };
    });
    return new root.Blob([montarPdf(paginas, opcoes)], { type: 'application/pdf' });
  }

  const api = { recebimentos, pagamentos, fechamento, montarPdf, pdfDeCanvas, formatarValor };
  root.FutebolRelatorios = api;
  if (NODE) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
