/* =====================================================================
   IMAGEM DA PRESTAÇÃO FUTEBOL (js/futebol/fut-imagem.js)
   Global: window.desenharImagemFutebol(info) → canvas.
   Canvas 1080 px, mesmo padrão do VG em
   js/video-game.js desenharImagem, com as cores do tema Futebol).
   info = { titulo, empresa, semana, resultados[], acrescimos[], deducoes[],
            totalSites, totalAcrescimos, totalDeducoes, total,
            sociedade?, rede?, observacao? }  — valores em centavos
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && typeof root.desenharImagemFutebol === 'function') return;   // já carregado
  const FONTE = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const brl = c => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const COR = { fundo: '#0a1a12', verde: '#22c55e', verdeClaro: '#4ade80', faixa: '#ecfdf3', texto: '#0f172a', cinza: '#475569', vermelho: '#b91c1c', ambar: '#b45309', linha: '#e2e8f0' };

  function desenharImagemFutebol(info) {
    const W = 1080, M = 48, IN = M + 24, FIM = W - M - 24;
    const COLB = 760; // coluna "base" / "venda bruta"
    const pintar = ctx => {
      const txt = (t, x, y, o = {}) => {
        const { tam = 28, peso = 400, cor = COR.texto, alinhar = 'left', max } = o;
        let s = tam, texto = String(t ?? '');
        ctx.textAlign = alinhar; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = cor;
        ctx.font = `${peso} ${s}px ${FONTE}`;
        if (max) {
          while (ctx.measureText(texto).width > max && s > Math.round(tam * 0.7)) { s -= 1; ctx.font = `${peso} ${s}px ${FONTE}`; }
          if (ctx.measureText(texto).width > max) { while (texto.length > 1 && ctx.measureText(texto + '…').width > max) texto = texto.slice(0, -1); texto += '…'; }
        }
        ctx.fillText(texto, x, y);
      };
      const caixa = (x, y, w, h, r, cor, borda) => {
        ctx.beginPath(); ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
        ctx.fillStyle = cor; ctx.fill();
        if (borda) { ctx.strokeStyle = borda; ctx.lineWidth = 2; ctx.stroke(); }
      };
      const linha = y => { ctx.fillStyle = COR.linha; ctx.fillRect(M, y, W - 2 * M, 2); };

      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, ctx.canvas.height);

      // Cabeçalho
      ctx.fillStyle = COR.fundo; ctx.fillRect(0, 0, W, 196);
      ctx.fillStyle = COR.verde; ctx.fillRect(0, 190, W, 6);
      const ehRede = info.tipo === 'rede';
      txt(ehRede ? 'PRESTAÇÃO DA REDE · FUTEBOL' : 'PRESTAÇÃO DE CONTAS · FUTEBOL', M, 62, { tam: 22, peso: 700, cor: COR.verdeClaro });
      txt(info.titulo, M, 126, { tam: 50, peso: 800, cor: '#ffffff', max: W - 2 * M - 330 });
      txt(info.periodo, W - M, 126, { tam: 34, peso: 700, cor: '#ffffff', alinhar: 'right' });
      txt(ehRede ? `${info.empresa} · responsável: ${info.responsavel}` : info.empresa + ' · semana de segunda a domingo', M, 170, { tam: 24, peso: 500, cor: '#cbd5e1', max: 760 });
      let y = 232;

      const secao = (titulo, colB, colC) => {
        caixa(M, y, W - 2 * M, 54, 12, '#f1f5f9');
        const cab = { tam: 19, peso: 700, cor: COR.cinza };
        txt(titulo, IN, y + 35, cab);
        if (colB) txt(colB, COLB, y + 35, { ...cab, alinhar: 'right' });
        if (colC) txt(colC, FIM, y + 35, { ...cab, alinhar: 'right' });
        y += 54;
      };
      const item = (rot, b, v, o = {}) => {
        txt(rot, IN, y + 42, { tam: 27, peso: o.peso || 500, cor: o.corRot || '#334155', max: (b !== null && b !== undefined) ? COLB - 190 - IN : FIM - 230 - IN });
        if (b !== null && b !== undefined) txt(brl(b), COLB, y + 42, { tam: 25, cor: '#64748b', alinhar: 'right', max: 180 });
        txt(v, FIM, y + 42, { tam: 28, peso: o.pesoV || 600, cor: o.cor || COR.texto, alinhar: 'right', max: 220 });
        y += 62; linha(y);
      };
      const soma = (rot, v, cor) => {
        y += 8; caixa(M, y, W - 2 * M, 62, 12, COR.faixa);
        txt(rot, IN, y + 41, { tam: 26, peso: 800, cor: COR.fundo });
        txt(brl(v), FIM, y + 41, { tam: 28, peso: 800, cor: cor || COR.fundo, alinhar: 'right' });
        y += 62 + 24;
      };

      if (ehRede) {
        // Rede: quanto cada gerência manda (igual ao quadro "REDE ..." da planilha)
        secao('SUPERVISÃO', null, 'VALOR');
        info.linhas.forEach(l => item(l.nome, null, brl(l.valor), { cor: l.valor < 0 ? COR.vermelho : COR.texto }));
        soma('Total da rede', info.totalRede, info.totalRede < 0 ? COR.vermelho : null);
        if (info.sociedade) {
          secao('SOCIEDADE ' + info.sociedade.pct + '%', null, 'VALOR');
          info.sociedade.linhas.forEach(l => item(l[0], null, l[1], { cor: l[2] || COR.texto }));
          y += 16;
        }
        if ((info.acrescimos || []).length) {
          secao('ACRÉSCIMOS (DEPOIS DA DIVISÃO)', null, 'VALOR');
          info.acrescimos.forEach(a => item(a.nome, null, brl(a.valor), { cor: a.valor < 0 ? COR.vermelho : COR.texto }));
          y += 16;
        }
      } else {
      // Resultados
      secao('RESULTADOS', 'VENDA BRUTA', 'VENDA LÍQUIDA');
      info.resultados.forEach(r => item(r.nome, r.producao, brl(r.valor), { cor: r.valor < 0 ? COR.vermelho : COR.texto }));
      soma('Total sites', info.totalSites, info.totalSites < 0 ? COR.vermelho : null);

      // Acréscimos
      if (info.acrescimos.length) {
        secao('ACRÉSCIMOS', null, 'VALOR');
        info.acrescimos.forEach(a => item(a.nome, null, brl(a.valor), { cor: a.valor < 0 ? COR.vermelho : COR.texto }));
        soma('Total acréscimos', info.totalAcrescimos, info.totalAcrescimos < 0 ? COR.vermelho : null);
      }

      // Deduções
      if (info.deducoes.length) {
        secao('DEDUÇÕES', 'BASE', 'VALOR');
        info.deducoes.forEach(d => item(d.nome, d.base ?? null, '− ' + brl(d.valor), { cor: COR.vermelho }));
        soma('Total deduções', info.totalDeducoes, COR.vermelho);
      }

      // Sociedade
      if (info.sociedade) {
        secao('SOCIEDADE ' + info.sociedade.pct + '%', null, 'VALOR');
        info.sociedade.linhas.forEach(l => item(l[0], null, l[1], { cor: l[2] || COR.texto }));
        y += 16;
      }

      // Rede
      if (info.rede) {
        secao(info.rede.nome, null, 'VALOR');
        info.rede.linhas.forEach(l => item(l.nome, null, brl(l.valor), { cor: l.valor < 0 ? COR.vermelho : COR.texto }));
        soma('Total da rede', info.rede.total, info.rede.total < 0 ? COR.vermelho : null);
      }
      }

      // Faixa final
      const t = info.total;
      const [rotulo, cor] = t > 0 ? ['TOTAL À PAGAR', COR.fundo] : t < 0 ? ['TOTAL À LHE PAGAR', COR.ambar] : ['ZERADO', '#166534'];
      y += 8; caixa(M, y, W - 2 * M, 112, 20, cor);
      txt(rotulo, IN + 8, y + 70, { tam: 34, peso: 800, cor: '#ffffff', max: 560 });
      txt(brl(Math.abs(t)), FIM - 8, y + 72, { tam: 46, peso: 800, cor: '#ffffff', alinhar: 'right', max: 400 });
      y += 112 + 36;
      if (info.observacao) { txt(info.observacao, M, y, { tam: 22, peso: 600, cor: COR.ambar, max: W - 2 * M }); y += 40; }
      txt(`Gerado em ${info.geradoEm || ''}`, W / 2, y, { tam: 20, cor: '#94a3b8', alinhar: 'center' });
      return y + 32;
    };
    const medida = document.createElement('canvas'); medida.width = W; medida.height = 10;
    const altura = Math.ceil(pintar(medida.getContext('2d')));
    medida.width = 0; medida.height = 0;   // solta a memória do canvas de medir (iPhone tem limite de canvas)
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = altura;
    pintar(canvas.getContext('2d'));
    return canvas;
  }

  root.desenharImagemFutebol = desenharImagemFutebol;
  if (NODE) module.exports = { desenharImagemFutebol };
})(typeof window !== 'undefined' ? window : globalThis);
