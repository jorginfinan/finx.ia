/* =====================================================================
   PRESTAÇÃO FUTEBOL — RESUMO NO INÍCIO
   No ramo Futebol, o Início mostra a semana do Futebol no lugar do painel do JB:
   - #ftiResumo  (cartão "Resumo da semana")
   - #ftiAvisos  (cartão "Pendências do Futebol")
   - #ftiBody / #ftiFoot (tabela "Prestações da semana")
   Os cartões estão no index.html (div com data-ramo="FUTEBOL"; Pendências e tabela com
   data-perm="fut_view") e só aparecem com body.ramo-futebol (css/futebol-inicio.css).

   SÓ LEITURA: lê a prestação salva (FutebolBanco.lerEstado, que não fixa a empresa) e calcula
   numa CÓPIA (FutebolNucleo.criar clona o estado). Se a Prestação desta aba tem algo ainda não
   gravado, usa a cópia do que está na tela (PrestacaoFutebol.estadoNaoGravado).
   A conferência com o Financeiro e o caixa (a mesma que a Prestação faz ao abrir: aprovações,
   recusas, pagamentos desfeitos, recebimentos confirmados ou estornados no caixa) é aplicada só
   nessa cópia, para os números baterem com o que a Prestação mostra. Nada é gravado daqui.
   (Quem só tem fut_view: a Prestação não faz essa conferência para esse usuário — só quem tem
   fut_edit grava as aprovações —, então lá o pagamento pode aparecer "aguardando" enquanto o
   Início já mostra o que o Financeiro fez.)
   Dinheiro em CENTAVOS (como no resto do módulo).
   ===================================================================== */
(function () {
  'use strict';
  if (window.__FUT_INICIO_LOADED__) return;
  window.__FUT_INICIO_LOADED__ = true;

  const ESPERA_RAMO_MS = 15000;
  const VIGIA_TELA_MS = 1000;      // Prestação desta aba gravando: confere (só na memória) até terminar
  const MAX_VIGIA_TELA = 300;      // ...por no máximo 5 min (erro ao salvar fica "sujo" para sempre)
  const RELER_MS = 300;            // gravou durante a leitura: lê o banco de novo
  const MAX_RELEITURAS = 3;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = c => ((Math.round(Number(c) || 0)) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const SIT = { enviar: ['A ENVIAR', 'enviar'], aberto: ['EM ABERTO', 'aberto'], parcial: ['PARCIAL', 'parcial'], pago: ['PAGO', 'pago'], zerado: ['ZERADO', 'zerado'] };
  const ORDEM_SIT = { parcial: 0, aberto: 1, enviar: 2, pago: 3, zerado: 4 };
  const plural = (n, um, varios) => (n === 1 ? um : varios.replace('#', n));

  const ramoAtual = () => { try { return window.RamoEmpresa && typeof window.RamoEmpresa.atual === 'function' ? window.RamoEmpresa.atual() : null; } catch (_) { return null; } };
  const logado = () => { try { return !!(window.UserAuth && typeof window.UserAuth.currentUser === 'function' && window.UserAuth.currentUser()); } catch (_) { return false; } };
  const podeVer = () => { try { return !!(window.UserAuth && typeof window.UserAuth.can === 'function' && window.UserAuth.can('fut_view') === true); } catch (_) { return false; } };
  const podeFinanceiro = () => { try { return !!(window.UserAuth && typeof window.UserAuth.can === 'function' && window.UserAuth.can('financeiro_view') === true); } catch (_) { return false; } };
  // para onde cada aviso / linha leva (só navegação: nada é lançado daqui)
  const TELAS_FUT = { semana: 'fut-semana', fechamento: 'fut-fechamento', vales: 'fut-vales', cadastro: 'fut-cadastro' };
  const ABAS_FECH = ['recebimentos', 'pagamentos', 'fechamento'];
  function inicioVisivel() {
    const el = $('pageInicio');
    return !!el && !el.classList.contains('hidden') && el.style.display !== 'none';
  }
  function naoGravadoDaTela() {
    try {
      const P = window.PrestacaoFutebol;
      return P && typeof P.estadoNaoGravado === 'function' ? P.estadoNaoGravado() : null;
    } catch (_) { return null; }
  }

  let carga = 0;          // só a última atualização pinta a tela
  let dados = null;       // resultado da última leitura (a busca da tabela filtra sem ler de novo)
  let releituras = 0;
  let vigiaRamo = null;
  let vigiaTela = null;
  const empresaSelecionada = () => { try { return String((typeof window.getCompany === 'function' && window.getCompany()) || '').trim().toUpperCase(); } catch (_) { return ''; } };

  // ---------------------------------------------------------------- leitura
  async function esperarRamo() {
    const t0 = Date.now();
    let r = ramoAtual();
    while (r == null && Date.now() - t0 < ESPERA_RAMO_MS) { await espera(250); r = ramoAtual(); }
    return r;
  }
  // O ramo não veio a tempo (rede lenta): quando vier, e se for Futebol, carrega sozinho (até 2 min)
  function vigiarRamo() {
    if (vigiaRamo) return;
    let n = 0;
    vigiaRamo = setInterval(() => {
      n++;
      const r = ramoAtual();
      if (r != null || n > 60) {
        clearInterval(vigiaRamo); vigiaRamo = null;
        if (r === 'FUTEBOL' && inicioVisivel()) atualizar();
      }
    }, 2000);
  }

  // Prestação desta aba com algo por gravar: quando terminar de gravar, lê o banco de novo.
  // Só olha a memória da aba (nenhuma consulta) e para se o Início sair da tela.
  function vigiarTela() {
    if (vigiaTela) return;
    let n = 0;
    vigiaTela = setInterval(() => {
      n++;
      const parar = () => { clearInterval(vigiaTela); vigiaTela = null; };
      if (!inicioVisivel() || n > MAX_VIGIA_TELA) { parar(); return; }
      if (!naoGravadoDaTela()) { parar(); atualizar(true); }
    }, VIGIA_TELA_MS);
  }

  // ---- recebimentos (entradas): baixa de cobrança ou entrada avulsa — igual ao fut-app.js
  function todosRecebimentos(st) {
    const out = [];
    for (const [cobId, l] of Object.entries(st.baixas || {})) {
      for (const b of (l || [])) if (b && b.tipo === 'pagamento' && b.sentido === 'entrada') out.push({ tipo: 'baixa', cobId, id: b.id, obj: b });
    }
    for (const a of (st.avulsos || [])) if (a && a.tipo === 'entrada') out.push({ tipo: 'avulso', id: a.id, obj: a });
    return out;
  }
  function nomeCob(N, cobId) {
    const r = (N.st.redes || []).find(x => x.id === cobId);
    return r ? r.nome : ((N.gerente(cobId) || {}).nome || String(cobId));
  }
  const nomeAlvo = (N, alvo) => (alvo.tipo === 'baixa' ? nomeCob(N, alvo.cobId) : alvo.obj.descricao);

  // Mesma conferência da Prestação (fut-app.js sincronizarAgora), só na cópia:
  //  pagamentos pendentes/recusados → aprovado / recusado · aprovados desfeitos no Financeiro → reverte
  //  recebimentos com caixa pendente/erro → confirmado no caixa · estorno que terminou → tira o recebimento
  async function aplicarFinanceiro(N) {
    const B = window.FutebolBanco;
    if (!B) return;
    const st = N.st;
    const pag = N.codigosPagamento()
      .filter(x => (x.status === 'pendente' || x.status === 'recusado') && !x.aprovadoAguardando)
      .map(x => x.codigo).filter(Boolean);
    const aprov = typeof N.codigosAprovadosDaSemana === 'function' ? (N.codigosAprovadosDaSemana() || []).filter(Boolean) : [];
    const codsPag = [...new Set(pag.concat(aprov))];
    const recs = typeof B.statusRecebimentos === 'function'
      ? todosRecebimentos(st).filter(x => x.obj.codigo && (x.obj.estorno || x.obj.caixa === 'pendente' || x.obj.caixa === 'erro')) : [];
    const detRec = {};
    for (const x of recs) if (!x.obj.estorno) detRec[x.obj.codigo] = { gerenteNome: nomeAlvo(N, x), valorCent: x.obj.valor };
    const codsRec = [...new Set(recs.map(x => x.obj.codigo))];

    let rp = null, rr = null;
    try { if (codsPag.length && typeof B.statusPagamentos === 'function') rp = await B.statusPagamentos(codsPag); } catch (_) { rp = null; }
    try { if (codsRec.length) rr = await B.statusRecebimentos(codsRec, detRec); } catch (_) { rr = null; }

    // sem acesso / sem conexão: fica o que está salvo
    if (rp && rp.ok && rp.status) {
      for (const cod of pag) {
        const s = rp.status[cod];
        if (!s) continue;
        try {
          if (s.status === 'aprovado') N.aprovarPagamento(cod, s.valorCent, { em: s.em, por: s.por });
          else if (s.status === 'recusado' || s.status === 'sumiu') N.recusarPagamento(cod);
        } catch (_) { /* um código com problema não derruba o resumo */ }
      }
      for (const cod of aprov) {
        const s = rp.status[cod];
        if (!s || (s.status !== 'recusado' && s.status !== 'sumiu') || typeof N.reverterAprovacao !== 'function') continue;
        try { N.reverterAprovacao(cod, 'pagamento desfeito no Financeiro'); } catch (_) {}
      }
    }
    if (rr && rr.ok && rr.status) {
      for (const cod of codsRec) {
        const s = rr.status[cod];
        const alvo = s ? todosRecebimentos(st).find(x => x.obj.codigo === cod) : null;
        if (!alvo) continue;
        const o = alvo.obj;
        try {
          if (o.estorno || s.estornado) {
            if (!(s.estornado || !s.noCaixa)) continue;
            if (alvo.tipo === 'baixa') N.removerBaixa(alvo.cobId, alvo.id); else N.rmAvulso(alvo.id);
          } else if (s.noCaixa && o.caixa !== 'ok') {
            const d = { codigo: cod, status: 'ok' };
            if (alvo.tipo === 'baixa') N.marcarCaixa(alvo.cobId, alvo.id, d); else N.marcarCaixaAvulso(alvo.id, d);
          }
        } catch (_) {}
      }
    }
  }

  // A semana aberta não foi fechada e a semana seguinte também já terminou (hoje > fim + 7 dias).
  // (hoje > fim seria o tempo todo: a prestação é feita depois do domingo.) Devolve o rótulo da
  // semana seguinte ("21/12 a 27/12/2026") ou null.
  function semanaAtrasada(st) {
    try {
      const s = st.semana || {}, iso = /^\d{4}-\d{2}-\d{2}$/;
      if (st.fechada || !iso.test(String(s.ini || '')) || !iso.test(String(s.fim || ''))) return null;
      const dia = (d0, n) => { const d = new Date(d0 + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
      const h = new Date(), hoje = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
      const fimSeguinte = dia(s.fim, 7);
      if (!(hoje > fimSeguinte)) return null;
      const f = d => d.split('-').reverse().slice(0, 2).join('/');
      return `${f(dia(s.ini, 7))} a ${f(fimSeguinte)}/${fimSeguinte.slice(0, 4)}`;
    } catch (_) { return null; }
  }

  // op.ocupado: a Prestação desta aba está no meio de uma operação de dinheiro (recebimento indo
  // para o caixa / estorno): o que está 'pendente' é dela, não é falha
  function montar(N, op) {
    const opc = op || {};
    const st = N.st, calc = N.calcular();
    const temPdf = !!st.pdf;
    const temBaixa = c => ((st.baixas || {})[c.id] || []).length > 0;
    const enviada = c => {
      try { return N.imagensCob(c).every(k => N.envioImg(calc, k) === 'ok'); } catch (_) { return true; }
    };
    // mesma regra da tela da Prestação da semana (fut-app.js situacao)
    function situacao(c) {
      if (c.total === 0 && !temBaixa(c)) return 'zerado';
      if (c.baixa.status === 'pago') return 'pago';
      if (c.baixa.status === 'parcial') return 'parcial';
      if (st.fechada) return 'aberto';
      if (!enviada(c)) return 'enviar';
      return 'aberto';
    }
    // aguardando aprovação no Financeiro = foi para a fila (tem código); sem código = o envio falhou
    const naFila = p => p && p.status === 'pendente' && p.codigo && !p.aprovadoAguardando;
    const linhas = calc.cobs.map(c => {
      let fila = 0;
      try { fila = (N.pendentesDe(c.id) || []).filter(naFila).reduce((t, p) => t + (Number(p.valor) || 0), 0); } catch (_) { fila = 0; }
      return {
        id: c.id, nome: c.nome, total: c.total, sit: situacao(c),
        falta: c.baixa.status === 'pago' ? 0 : Math.abs(c.baixa.resta),
        acertado: Math.abs(Number(c.baixa.pago) || 0),
        aguardando: fila,
      };
    }).filter(l => l.sit !== 'zerado');
    linhas.sort((a, b) => (ORDEM_SIT[a.sit] - ORDEM_SIT[b.sit]) || (b.falta - a.falta) || a.nome.localeCompare(b.nome, 'pt-BR'));

    const soma = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
    const rec = calc.cobs.filter(c => c.total > 0), pag = calc.cobs.filter(c => c.total < 0);
    const recTot = soma(rec, c => c.total);
    const recFalta = soma(rec, c => c.baixa.status === 'pago' ? 0 : Math.max(0, c.baixa.resta));
    const pagTot = soma(pag, c => -c.total);
    const pagFalta = soma(pag, c => c.baixa.status === 'pago' ? 0 : Math.max(0, -c.baixa.resta));

    const and = (typeof N.pagamentosEmAndamento === 'function' ? N.pagamentosEmAndamento() : []) || [];
    const aguard = and.filter(naFila);
    const falhou = and.filter(x => x.status === 'pendente' && !x.codigo && !x.aprovadoAguardando);
    const recus = and.filter(x => x.status === 'recusado' && !x.aprovadoAguardando);
    const depoisFechar = and.filter(x => x.aprovadoAguardando);
    const semCaixaTodos = typeof N.recebimentosSemCaixa === 'function' ? N.recebimentosSemCaixa() : [];
    const estornosTodos = typeof N.estornosPendentes === 'function' ? N.estornosPendentes() : [];
    const lancando = opc.ocupado ? semCaixaTodos.filter(x => x.caixa === 'pendente') : [];
    const desfazendo = opc.ocupado ? estornosTodos.filter(x => x.estorno && x.estorno.status === 'pendente') : [];
    const semCaixa = semCaixaTodos.filter(x => !lancando.includes(x));
    const estornos = estornosTodos.filter(x => !desfazendo.includes(x));
    const naoEnviadas = (st.fechada || !temPdf) ? 0 : calc.cobs.filter(c => c.total !== 0 && !enviada(c)).length;
    const novos = (temPdf && !st.fechada && st.pdfInfo && Array.isArray(st.pdfInfo.novos)) ? st.pdfInfo.novos.length : 0;
    const vales = (st.vales || []).filter(v => v && !v.quitado && (Number(v.saldo) || 0) > 0);

    const maior = rec.filter(c => c.baixa.status !== 'pago' && c.baixa.resta > 0).sort((a, b) => b.baixa.resta - a.baixa.resta)[0] || null;

    let rotulo = '';
    try { rotulo = N.rotuloSemana(); } catch (_) { rotulo = ''; }

    // pendências (o que precisa de alguém), na ordem do que é mais urgente; ir = aonde o toque leva
    // (o "tentar de novo" do caixa fica na Prestação: daqui nada é lançado)
    const SEMANA = { tela: 'semana' }, PAGAMENTOS = { tela: 'fechamento', aba: 'pagamentos' };
    const av = [];
    const atrasada = semanaAtrasada(st);
    if (atrasada) av.push({ tipo: 'aviso', txt: `A semana ${rotulo} ainda não foi fechada e a semana ${atrasada} já terminou.`, ir: { tela: 'fechamento' } });
    if (st.fechada) av.push({ tipo: 'info', txt: 'Semana fechada. Para lançar a semana nova, use "Começar próxima semana" na Prestação.', ir: SEMANA });
    if (!temPdf) av.push({ tipo: 'aviso', txt: 'O PDF desta semana ainda não foi importado.', ir: SEMANA });
    else if (st.pdfInfo && !st.pdfInfo.confere) av.push({ tipo: 'aviso', txt: `O PDF não fecha com as prestações (diferença ${brl(st.pdfInfo.diferenca)}).`, ir: SEMANA });
    if (novos) av.push({ tipo: 'aviso', txt: `${plural(novos, '1 vendedor novo', '# vendedores novos')} no PDF sem cadastro.`, ir: SEMANA });
    if (falhou.length) av.push({ tipo: 'critico', txt: `${plural(falhou.length, '1 pagamento não foi', '# pagamentos não foram')} para o Financeiro (${brl(soma(falhou, x => x.valor))}). Use "tentar de novo".`, ir: PAGAMENTOS });
    if (recus.length) av.push({ tipo: 'critico', txt: `${plural(recus.length, '1 pagamento recusado', '# pagamentos recusados')} no Financeiro: cancele ou envie de novo.`, ir: PAGAMENTOS });
    if (semCaixa.length) av.push({ tipo: 'critico', txt: `${plural(semCaixa.length, '1 recebimento não foi', '# recebimentos não foram')} para o caixa (${brl(soma(semCaixa, x => x.valor))}). Use "tentar de novo".`, ir: SEMANA });
    if (estornos.length) av.push({ tipo: 'critico', txt: `${plural(estornos.length, '1 recebimento desfeito não terminou', '# recebimentos desfeitos não terminaram')} no caixa.`, ir: SEMANA });
    if (lancando.length || desfazendo.length) av.push({ tipo: 'info', txt: 'Lançando no caixa agora (Prestação da semana).', ir: SEMANA });
    if (aguard.length) av.push({ tipo: 'aviso', txt: `${plural(aguard.length, '1 pagamento aguardando', '# pagamentos aguardando')} aprovação no Financeiro (${brl(soma(aguard, x => x.valor))}).`, ir: podeFinanceiro() ? { tela: 'fin' } : PAGAMENTOS });
    if (depoisFechar.length) av.push({ tipo: 'info', txt: `${plural(depoisFechar.length, '1 pagamento aprovado depois de fechar entra', '# pagamentos aprovados depois de fechar entram')} na próxima semana.`, ir: PAGAMENTOS });
    if (naoEnviadas) av.push({ tipo: 'aviso', txt: `${plural(naoEnviadas, '1 prestação ainda não foi enviada', '# prestações ainda não foram enviadas')} ao gerente.`, ir: { tela: 'semana', filtro: 'enviar' } });
    return {
      rotulo, fechada: !!st.fechada, temPdf, linhas, avisos: av,
      recTot, recFalta, pagTot, pagFalta,
      // nota "no Financeiro" do resumo: só pagamentos aos gerentes (os avulsos ficam nas pendências)
      aguardandoValor: soma(aguard.filter(x => x.tipo === 'cobranca'), x => x.valor),
      maior: maior ? { nome: maior.nome, valor: maior.baixa.resta } : null,
      vales: { qtd: vales.length, valor: soma(vales, v => Number(v.saldo) || 0) },
    };
  }

  // ---------------------------------------------------------------- tela
  const botaoAbrir = (txt = 'Abrir Prestação da semana') => `<button type="button" class="btn fti-btn" data-fti-a="abrir">${esc(txt)}</button>`;
  function pintarTudo(resumo, avisos, corpo, rodape) {
    const r = $('ftiResumo'), a = $('ftiAvisos'), b = $('ftiBody'), f = $('ftiFoot');
    if (r && resumo != null) r.innerHTML = resumo;
    if (a && avisos != null) a.innerHTML = avisos;
    if (b && corpo != null) b.innerHTML = corpo;
    if (f && rodape != null) f.innerHTML = rodape;
  }
  const linhaUnica = txt => `<tr><td colspan="5" class="muted">${esc(txt)}</td></tr>`;
  function pintarMensagem(txt, comBotao, rotuloBotao) {
    dados = null;
    pintarTudo(`<p class="muted">${esc(txt)}</p>${comBotao ? botaoAbrir(rotuloBotao) : ''}`, '<p class="muted">—</p>', linhaUnica('—'), '');
  }
  function pintarErro(txt) {
    dados = null;
    pintarTudo(`<p class="fti-erro">${esc(txt)}</p><button type="button" class="btn ghost fti-btn" data-fti-a="atualizar">Tentar de novo</button>`, '<p class="muted">—</p>', linhaUnica('—'), '');
  }

  const linhaVales = d => `<div class="maior fti-vales"><span>Vales em aberto:</span> <strong>${d.vales.qtd ? `${d.vales.qtd} · ${brl(d.vales.valor)}` : '—'}</strong></div>`;
  function htmlResumo(d) {
    const cab = `<div class="fti-semana"><span>Semana ${esc(d.rotulo)}</span><span class="fti-selo ${d.fechada ? 'zerado' : 'pago'}">${d.fechada ? 'FECHADA' : 'ABERTA'}</span></div>`;
    // sem o PDF a Prestação não mostra totais (só a área de importar): aqui também não
    if (!d.temPdf) return `${cab}<p class="muted">Importe o PDF da semana para ver os totais.</p>${botaoAbrir()}<hr>${linhaVales(d)}`;
    const recebido = Math.max(0, d.recTot - d.recFalta), pago = Math.max(0, d.pagTot - d.pagFalta);
    const pct = d.recTot > 0 ? ` (${(recebido / d.recTot * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)` : '';
    const fila = d.aguardandoValor > 0 ? ` <small class="fti-nota">${brl(d.aguardandoValor)} no Financeiro</small>` : '';
    return `${cab}
      <ul class="kpis">
        <li><span>A receber dos gerentes:</span> <strong>${brl(d.recTot)}</strong></li>
        <li><span>Recebido:</span> <strong>${brl(recebido)}${pct}</strong></li>
        <li><span>Falta receber:</span> <strong class="${d.recFalta ? 'fti-pos' : ''}">${brl(d.recFalta)}</strong></li>
        <li><span>A pagar aos gerentes:</span> <strong>${brl(d.pagTot)}</strong></li>
        <li><span>Pago (aprovado no Financeiro):</span> <strong>${brl(pago)}</strong></li>
        <li><span>Falta pagar:</span> <strong class="${d.pagFalta ? 'fti-neg' : ''}">${brl(d.pagFalta)}${fila}</strong></li>
      </ul>
      <hr>
      <div class="maior"><span>Maior em aberto:</span> <strong>${d.maior ? `${esc(d.maior.nome)} — ${brl(d.maior.valor)}` : '—'}</strong></div>
      ${linhaVales(d)}`;
  }
  // destino do toque: data-fti-tela (+ filtro / aba da Prestação ou id da cobrança)
  const atIr = ir => (ir ? ` data-fti-tela="${esc(ir.tela)}"${ir.filtro ? ` data-fti-filtro="${esc(ir.filtro)}"` : ''}${ir.aba ? ` data-fti-aba="${esc(ir.aba)}"` : ''}${ir.id ? ` data-fti-id="${esc(ir.id)}"` : ''}` : '');
  function htmlAvisos(d) {
    if (!d.avisos.length) return '<p class="muted">Tudo certo por aqui.</p>';
    return d.avisos.map(x => `<button type="button" class="fti-aviso ${x.tipo}" data-fti-a="abrir"${atIr(x.ir)}>${esc(x.txt)}<span class="fti-link">${x.ir && x.ir.tela === 'fin' ? 'Financeiro ›' : 'abrir ›'}</span></button>`).join('');
  }
  function htmlTabela(d) {
    const busca = String(($('ftiBusca') || {}).value || '').trim().toLowerCase();
    if (!d.temPdf) return { corpo: linhaUnica('O PDF desta semana ainda não foi importado.'), rodape: '' };
    const lista = d.linhas.filter(l => !busca || l.nome.toLowerCase().includes(busca));
    const corpo = lista.map(l => {
      const valor = l.total > 0 ? `<span class="fti-pos">Gerente paga ${brl(l.total)}</span>`
        : l.total < 0 ? `<span class="fti-neg">Empresa paga ${brl(-l.total)}</span>` : '<span>Zerado</span>';
      const fila = l.aguardando > 0 ? `<small class="fti-nota">${brl(l.aguardando)} no Financeiro</small>` : '';
      return `<tr class="fti-linha" data-fti-a="abrir"${atIr({ tela: 'semana', id: l.id })} title="Abrir a prestação deste gerente">
        <td>${esc(l.nome)}</td><td>${valor}</td><td><span class="fti-selo ${SIT[l.sit][1]}">${SIT[l.sit][0]}</span></td>
        <td>${brl(l.acertado)}</td><td>${l.falta ? brl(l.falta) : '—'}${fila}</td></tr>`;
    }).join('') || linhaUnica(busca ? 'Nenhum gerente encontrado.' : 'Nenhuma prestação com valor nesta semana.');
    const rodape = `<tr><td colspan="2">A receber ${brl(d.recTot)}</td><td colspan="3">Falta receber ${brl(d.recFalta)}</td></tr>
      <tr><td colspan="2">A pagar ${brl(d.pagTot)}</td><td colspan="3">Falta pagar ${brl(d.pagFalta)}</td></tr>`;
    return { corpo, rodape };
  }
  function pintar() {
    if (!dados) return;
    const t = htmlTabela(dados);
    pintarTudo(htmlResumo(dados), htmlAvisos(dados), t.corpo, t.rodape);
  }

  // ---------------------------------------------------------------- atualizar
  async function atualizar(releitura) {
    const meu = ++carga;
    if (!releitura) releituras = 0;
    if (!logado()) return;                      // a tela de login ainda está aberta
    // cartões só aparecem no Futebol (ou com o tema Futebol em cache enquanto o ramo não chega)
    if (!dados && ramoAtual() !== 'JB' && ramoAtual() !== 'VG') pintarTudo('<p class="muted">Carregando…</p>', '<p class="muted">Carregando…</p>', linhaUnica('Carregando…'), '');
    const ramo = await esperarRamo();
    if (meu !== carga) return;
    if (ramo == null) {
      // os cartões do Futebol só aparecem com o ramo Futebol (em cache): avisa em vez de ficar "Carregando…"
      pintarErro('Não consegui confirmar o ramo da empresa. Confira a conexão.');
      vigiarRamo();
      return;
    }
    if (ramo !== 'FUTEBOL') return;
    if (!podeVer()) { pintarMensagem('Seu usuário não tem acesso à Prestação Futebol.'); return; }
    const B = window.FutebolBanco, NU = window.FutebolNucleo, M = window.FutebolMotor;
    if (!B || typeof B.lerEstado !== 'function' || !NU || !M) { pintarErro('Os arquivos da Prestação Futebol não carregaram. Recarregue a página.'); return; }
    const sujaAntes = !!naoGravadoDaTela();
    let r;
    try { r = await B.lerEstado(); } catch (e) { r = { erro: (e && e.message) || 'erro' }; }
    if (meu !== carga) return;
    if (!r || !r.ok) {
      pintarErro((r && r.faltaTabela) ? 'A Prestação Futebol ainda não está pronta no banco (falta rodar o SQL).' : `Não consegui carregar o resumo do Futebol. ${(r && r.erro) || ''}`.trim());
      return;
    }
    // A Prestação aberta nesta aba é de outra empresa (trocou e ficou "só consulta"): não mistura
    const viva = empresaSelecionada();
    if (r.empresaNome && viva && String(r.empresaNome).trim().toUpperCase() !== viva) {
      pintarMensagem(`A Prestação aberta nesta aba é da empresa ${r.empresaNome}. Recarregue a página para ver o resumo da ${viva}.`);
      return;
    }
    // Prestação desta aba com mudança ainda não gravada: vale o que está na tela
    let estado = r.estado;
    const tela = naoGravadoDaTela();
    const usaTela = !!(tela && tela.estado && (!tela.empresaId || !r.empresaId || tela.empresaId === r.empresaId));
    if (usaTela) estado = tela.estado;
    if (!estado) { pintarMensagem('A Prestação Futebol desta empresa ainda não foi começada.', true, 'Começar na Prestação da semana'); return; }
    let N;
    try { N = NU.criar(estado, M); } catch (e) { pintarErro('Os dados salvos da prestação estão com problema. Abra a Prestação da semana.'); return; }
    await aplicarFinanceiro(N);
    if (meu !== carga) return;
    try { dados = montar(N, { ocupado: usaTela && !!tela.ocupado }); } catch (e) { console.error('[Futebol · Início]', e); pintarErro('Não consegui montar o resumo da semana.'); return; }
    pintar();
    if (usaTela) vigiarTela();                  // ainda gravando: quando terminar, lê o banco de novo
    else if (sujaAntes && releituras < MAX_RELEITURAS) {
      // terminou de gravar durante a leitura: o que veio do banco pode ser de antes da gravação
      releituras++;
      setTimeout(() => { if (meu === carga && inicioVisivel()) atualizar(true); }, RELER_MS);
    }
  }

  // ---------------------------------------------------------------- ligações
  // Toque num aviso / numa linha: abre a Prestação já no lugar certo (gaveta do gerente, filtro "A enviar",
  // aba Pagamentos…) pelo PrestacaoFutebol.abrir(tela, intencao); "aguardando aprovação" vai para o
  // Financeiro só para quem tem financeiro_view. Sem a Prestação carregada: só abre a Prestação da semana.
  function abrirDestino(el) {
    const at = k => { try { return String(el.getAttribute('data-fti-' + k) || ''); } catch (_) { return ''; } };
    try {
      const tela = at('tela');
      if (tela === 'fin' && podeFinanceiro() && typeof window.showPage === 'function') { window.showPage('fin'); return; }
      const t = TELAS_FUT[tela] ? tela : (tela === 'fin' ? 'fechamento' : 'semana');
      const it = {};
      if (at('filtro')) it.filtro = at('filtro');
      if (at('id')) it.gaveta = at('id');
      const aba = tela === 'fin' ? 'pagamentos' : at('aba');
      if (ABAS_FECH.includes(aba)) it.fechAba = aba;
      const P = window.PrestacaoFutebol;
      if (P && typeof P.abrir === 'function' && typeof window.showPage === 'function') P.abrir(t, it);
      else if (window.showPage) window.showPage(TELAS_FUT[t]);
    } catch (_) { try { window.showPage && window.showPage('fut-semana'); } catch (__) {} }
  }
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest ? e.target.closest('#pageInicio [data-fti-a]') : null;
    if (!el) return;
    const a = el.getAttribute('data-fti-a');
    if (a === 'abrir') abrirDestino(el);
    else if (a === 'atualizar') {
      // ramo não veio (falha ao ler as empresas): pede de novo
      if (ramoAtual() == null) { try { const R = window.RamoEmpresa; if (R && typeof R.recarregar === 'function') { const p = R.recarregar(); if (p && p.catch) p.catch(() => {}); } } catch (_) {} }
      atualizar();
    }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'ftiBusca' && dados) {
      const t = htmlTabela(dados);
      pintarTudo(null, null, t.corpo, t.rodape);
    }
  });

  // Roteador (js/nav.js) chama window.onShow_pageInicio ao abrir o Início
  const anterior = window.onShow_pageInicio;
  window.onShow_pageInicio = function () {
    if (typeof anterior === 'function') { try { anterior.apply(this, arguments); } catch (_) {} }
    atualizar();
  };
  function primeira() { if (inicioVisivel()) atualizar(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', primeira);
  else primeira();

  window.FutebolInicio = { atualizar: () => atualizar() };
})();
