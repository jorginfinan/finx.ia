/* =====================================================================
   PRESTAÇÃO FUTEBOL — TELAS (js/futebol/fut-app.js)
   Global: window.PrestacaoFutebol = { abrir(tela), recarregar() }
           tela = 'semana' | 'fechamento' | 'vales' | 'cadastro'
   Ganchos do roteador (js/nav.js): window.onShow_pageFutSemana etc.

   3 peças em todas as telas: LINHA (.ft-item) · GAVETA (.ft-gaveta) · FOLHA (.ft-folha).
   - As telas são desenhadas em #futSemanaRoot / #futFechamentoRoot / #futValesRoot / #futCadastroRoot.
   - Gavetas, folhas, menus e avisos ficam em <div id="futCamadas" class="ft-app"> (no <body>).
   - Regras e estado: FutebolNucleo (fut-nucleo.js). Banco: FutebolBanco (fut-dados.js).
   - Dinheiro em CENTAVOS. Recebimento vai direto para o caixa; pagamento da empresa
     vai para aprovação no Financeiro (PAGAMENTOS PENDENTES) e só vale depois de aprovado.
   - Atributos próprios data-ft-* (os data-tab / data-edit / data-perm etc. do sistema
     têm donos globais e não podem aparecer aqui dentro).
   - GRAVAR ANTES (write-ahead): antes de mexer no caixa / na fila do Financeiro, o código que vai
     ser usado é gerado (FutebolBanco.novoCodigo) e SALVO no estado. Se essa gravação não der certo,
     nada vai para o caixa. Toda nova tentativa usa o mesmo código (o banco não lança duas vezes).
   - Empresa trocada em outra aba: a tela fica só para consulta até recarregar a página.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__FUT_APP_LOADED__) return;
  window.__FUT_APP_LOADED__ = true;

  // ---------------------------------------------------------------- constantes
  const TELAS = {
    semana: { raiz: 'futSemanaRoot', secao: 'pageFutSemana', rota: 'fut-semana', titulo: 'Prestação da semana' },
    fechamento: { raiz: 'futFechamentoRoot', secao: 'pageFutFechamento', rota: 'fut-fechamento', titulo: 'Fechamento' },
    vales: { raiz: 'futValesRoot', secao: 'pageFutVales', rota: 'fut-vales', titulo: 'Vales' },
    cadastro: { raiz: 'futCadastroRoot', secao: 'pageFutCadastro', rota: 'fut-cadastro', titulo: 'Cadastro Futebol' },
  };
  const NOMES_TELA = Object.keys(TELAS);
  const ESPERA_RAMO_MS = 6000;
  const SALVAR_MS = 400;
  const SINCRONIZAR_MS = 60000;
  const EMPRESA_REL = 'BETPLAY';
  const AVISO_PARCIAL = 'PARCIAL — semana ainda aberta';
  const SIT = { enviar: ['A ENVIAR', 's-enviar'], aberto: ['EM ABERTO', 's-aberto'], parcial: ['PARCIAL', 's-parcial'], pago: ['PAGO', 's-pago'], zerado: ['ZERADO', 's-zerado'] };
  const TIPOS_REL = { recebimentos: 'Recebimentos', pagamentos: 'Pagamentos', fechamento: 'Fechamento' };
  const CLS_SIT = { 'PAGO': 'pago', 'PG PARCIAL': 'parcial', 'EM ABERTO': 'aberto', 'AGUARDANDO': 'aguarda' };
  const MSG_EMPRESA = 'A empresa mudou em outra aba. Recarregue a página.';
  const MSG_ATUALIZAR = 'Falta atualizar um arquivo da Prestação Futebol. Recarregue a página (Ctrl + F5) e tente de novo.';

  // Ações que qualquer um com fut_view pode usar (não mudam a prestação)
  const LIVRE = new Set(['ir', 'ir-pagamentos', 'menu', 'filtro', 'enviar-proxima', 'abrir-cob', 'fechar-gaveta', 'fechar-folha', 'nav', 'aba',
    'ver-conta', 'copiar-img', 'copiar-msg', 'baixar-img', 'desfazer-toast', 'pdf-baixar', 'pdf-compartilhar', 'fech-aba', 'vf', 'abrir-vale',
    'cad-aba', 'cad-filtro', 'abrir-ger', 'abrir-rede', 'abrir-faixa', 'secao', 'mais-login', 'hist-abrir', 'hist-recarregar',
    'tentar-de-novo', 'recarregar', 'perdidos-ok', 'avisos-ok', 'recarregar-pagina', 'conferi']);
  const FOLHA_LIVRE = new Set(['imagem', 'relatorio', 'historico', 'pdf']);
  // Ações que mudam a prestação (salvam no banco). Dinheiro e PDF salvam por conta própria.
  const GRAVA = new Set(['ignorar-bloco', 'desfazer-ignorar', 'vincular-bloco', 'ok-inativar', 'reativar', 'cancelar-inativacao', 'sim-enviada',
    'nao-enviada', 'img-colada', 'copiar-msg-avancar', 'enviar-mobile', 'ja-mandei', 'rm-campo', 'rm-avulsa', 'sp-auto', 'ok-ajuste',
    'ok-devendo', 'ok-datas', 'ok-vale', 'ok-quitar', 'desfazer-quitacao', 'ok-corrigir-vale', 'ok-excluir-vale', 'ok-fechar', 'ok-reabrir', 'ok-neg',
    'salvar-ger', 'salvar-rede', 'salvar-faixa', 'add-conta', 'rm-conta']);
  const INICIO_OK = new Set(['tentar-de-novo', 'comecar-semente', 'comecar-vazio', 'recarregar', 'recarregar-pagina']);

  // ---------------------------------------------------------------- utilitários (sem depender do núcleo)
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const num = c => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl = c => ((Number(c) || 0) < 0 ? '-' : '') + 'R$ ' + num(Math.abs(Number(c) || 0));
  const clone = o => JSON.parse(JSON.stringify(o));
  const lerValor = t => window.FutebolNucleo.lerValor(t);
  const lerPct = t => window.FutebolNucleo.lerPct(t);
  const mesmo = (a, b) => String(a) === String(b);
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cssEsc = s => (window.CSS && typeof window.CSS.escape === 'function') ? window.CSS.escape(String(s)) : String(s).replace(/["\\]/g, '\\$&');
  const mobile = () => { try { return !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches); } catch (_) { return false; } };
  const agora = () => new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // A prestação de segunda é da semana que terminou no domingo: a primeira semana começa nela
  function diaDaSemanaPassada() { const d = new Date(); d.setDate(d.getDate() - 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function hoje() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  const temPermissao = () => { try { return !!(window.UserAuth && typeof window.UserAuth.can === 'function' && window.UserAuth.can('fut_edit') === true); } catch (_) { return false; } };
  // empresa trocada em outra aba → só consulta até recarregar a página
  const podeEditar = () => !app.empresaMudou && temPermissao();
  const ramoAtual = () => { try { return window.RamoEmpresa && typeof window.RamoEmpresa.atual === 'function' ? window.RamoEmpresa.atual() : null; } catch (_) { return null; } };
  function audit(acao, dados) { try { const p = window.AuditLog?.log?.(acao, dados || {}); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (_) { /* sem auditoria */ } }
  const semTags = t => String(t || '').replace(/<[^>]+>/g, '');
  const MAI = t => String(t || '').toUpperCase();

  // ---------------------------------------------------------------- estado do app
  let N = null, st = null;           // núcleo e estado (trocados juntos em trocarEstado)
  let C = null;                      // camadas: { raiz, camada, toast, arquivo }
  const app = {
    fase: 'inicial',                 // inicial | carregando | semRamo | outroRamo | faltaArquivo | faltaTabela | erro | primeiro | pronto
    ramo: null, erroCarga: '', versao: 0, empresaId: null,
    sujo: false, salvando: false, timer: null, erroSalvar: null, motivo: 'usuario',
    ocupado: 0, sincronizando: false, iniciando: null, ultimaCarga: 0, salvouEm: 0, criando: false,
    mudancas: 0, gravadoAte: 0,       // contador de mudanças / até qual mudança o banco já tem
    recarregarPendente: false,        // conflito durante uma operação de dinheiro: recarrega no fim dela
    empresaMudou: false, empresaNome: '', empresaNova: '', saidaComPendencia: false,
    sincPromessa: null,
  };
  const ui = {
    tela: 'semana', filtro: 'todas', busca: '',
    gaveta: null, folha: null, menu: null,
    pdfConferido: false, etapa: {}, ultimaConta: {}, verConta: false, spEdit: null, fechAba: 'recebimentos',
    cadAba: 'gerentes', cadFiltro: 'ativos', cadBusca: '', valeFiltro: 'abertos', valeGer: '', valeBusca: '',
    rascunho: null, rascRede: null, rascFaixa: null,
    semanas: null, arquivos: {}, lendoPdf: false, perdidos: null, avisos: null, renderDepois: false,
  };
  // Memória desta aba sobre o caixa (não vai para o banco)
  const emVoo = new Set();             // códigos que estão indo para o caixa agora
  const geradosSemTentar = new Set();  // códigos gerados aqui que ainda não foram mandados ao caixa
  const confirmados = { caixa: new Map(), estornos: new Map() };   // REC → { codigo, tx } · REC → estorno (o caixa confirmou)
  const avisadosDesfeitos = new Set(); // pagamentos desfeitos no Financeiro já avisados (semana fechada)

  function trocarEstado(estado, versao) {
    N = window.FutebolNucleo.criar(estado, window.FutebolMotor);
    st = N.st;
    if (versao !== undefined) app.versao = versao;
  }
  function limparUi() {
    ui.gaveta = null; ui.folha = null; ui.menu = null; ui.rascunho = null; ui.rascRede = null; ui.rascFaixa = null; ui.spEdit = null;
  }

  // ---------------------------------------------------------------- textos
  const valorTexto = (c, grande) => c > 0 ? `<span class="ft-v pos">${grande ? 'GERENTE PAGA' : 'Gerente paga'} <b>${grande ? brl(c) : num(c)}</b></span>`
    : c < 0 ? `<span class="ft-v neg">${grande ? 'EMPRESA PAGA' : 'Empresa paga'} <b>${grande ? brl(-c) : num(-c)}</b></span>`
      : `<span class="ft-v zero">${grande ? 'ZERADO' : 'Zerado'}</span>`;
  const selo = k => `<span class="ft-selo ${SIT[k][1]}">${SIT[k][0]}</span>`;
  function resumoAcordo(g) {
    const s = g.supervisor || {}, p = [];
    if (g.sociedade) p.push(`Sociedade ${g.sociedade.pct}%`);
    if (s.escalonado) p.push(`Escalonado (${s.pctComFaixa}% com faixa · ${s.pctSemFaixa}% abaixo de R$ 5 mil)`);
    else if (s.pct) p.push(`${s.pct}% · ${s.base === 'liquido' ? 'direto no líquido' : 'líquido − despesas'}`);
    if (s.ajudaFixa) p.push(`${brl(s.ajudaFixa)} fixo`);
    const pcts = [...new Set((g.logins || []).filter(l => l.pct > 0).map(l => l.pct))];
    if (pcts.length) p.push(`corretores ${pcts.join('/')}%`);
    if (g.rede && g.rede.pct) { const r = st.redes.find(x => x.id === g.rede.id); p.push(`rede ${r ? (N.gerente(r.responsavel) || {}).nome || '' : ''} ${g.rede.pct}%`); }
    return p.join(' + ') || 'sem comissão';
  }
  const nomeCurto = id => esc(((N.gerente(id) || {}).nome || id).split(/[\s(]/)[0]);

  // ---------------------------------------------------------------- envio (imagens "id|visao")
  // visao 'gerente' (vai para ele), 'empresa' (com o % do responsável, vai para o responsável)
  // ou 'rede' (id da rede: a cobrança da rede, vai para o responsável).
  // Rede Lucas = 4 imagens: Lucas (dele) · JV com 15% do Lucas · Rede (cobrança) · JV (para o JV).
  const imagensDe = cob => N.imagensCob(cob);
  const partesImg = key => { const [id, visao] = String(key).split('|'); return { id, visao: visao || 'gerente' }; };
  const destinoImg = (cob, key) => { const p = partesImg(key); return p.visao === 'gerente' ? p.id : cob.responsavel; };
  const nomeDe = id => ((N.gerente(id) || st.redes.find(r => r.id === id)) || {}).nome || id;
  const nome2 = id => esc(((N.gerente(id) || {}).nome || id).split(/[\s(]+/).slice(0, 2).join(' '));
  function rotuloImg(cob, key) {
    const { id, visao } = partesImg(key);
    if (visao === 'rede') return 'Rede · cobrança';
    if (visao === 'empresa') return `${nome2(id)} c/ ${((N.gerente(id) || {}).rede || {}).pct}% do ${nomeCurto(cob.responsavel)}`;
    if (cob.tipo === 'rede' && id !== cob.responsavel) return `${nome2(id)} · para ele`;
    return esc((N.gerente(id) || {}).nome || id);
  }
  const assinatura = (calc, key) => N.assinaturaImg(calc, key);
  const envioImg = (calc, key) => N.envioImg(calc, key);
  function estadoEnvio(calc, cob) {
    const imgs = imagensDe(cob), est = imgs.map(g => envioImg(calc, g));
    return { imgs, est, feitas: est.filter(e => e === 'ok').length, mudou: est.includes('mudou'), todas: est.every(e => e === 'ok') };
  }
  const naoEnviada = (calc, cob) => !st.fechada && cob.total !== 0 && !estadoEnvio(calc, cob).todas;
  const recebe = cob => cob.baixa.resta > 0 || (cob.baixa.resta === 0 && cob.total > 0);   // falta o gerente pagar?
  // quanto ainda dá para mandar ao Financeiro (pagamento da empresa), já descontado o que está aguardando
  const livrePagar = cob => Math.max(0, Math.max(0, -cob.baixa.resta) - (cob.pendente || 0));
  function situacao(calc, cob) {
    if (cob.total === 0 && !(st.baixas[cob.id] || []).length) return 'zerado';
    if (cob.baixa.status === 'pago') return 'pago';
    if (cob.baixa.status === 'parcial') return 'parcial';
    if (st.fechada) return 'aberto';
    if (!estadoEnvio(calc, cob).todas) return 'enviar';
    return 'aberto';
  }
  // botão de acertar a cobrança (Receber / Pagar) ou null quando não há o que lançar agora
  function acerto(cob) {
    if (recebe(cob)) return { rotulo: 'Receber', falta: Math.abs(cob.baixa.resta) };
    const livre = livrePagar(cob);
    return livre > 0 ? { rotulo: 'Pagar', falta: livre } : null;
  }
  const temAviso = (calc, cob) => cob.gerencias.some(gid => ((calc.res[gid] || {}).avisos || []).length);
  const assinaturaPdf = () => st.pdfInfo ? `${st.pdfInfo.diferenca}|${st.pdfInfo.naoAtribuidos.length}|${st.pdfInfo.duplicados.length}` : '';
  const pdfConferido = () => !!ui.pdfConferido && ui.pdfConferido === assinaturaPdf();
  const podeEnviar = () => st.pdf && st.pdfInfo && (st.pdfInfo.confere || pdfConferido());
  function textoAbertas(calc) {
    const ab = calc.cobs.filter(c => c.baixa.status !== 'pago' && (c.total !== 0 || (st.baixas[c.id] || []).length));
    if (!ab.length) return '';
    const rec = ab.filter(c => c.baixa.resta > 0), pag = ab.filter(c => c.baixa.resta < 0);
    const partes = [rec.length && `${rec.length} a receber (${brl(rec.reduce((t, c) => t + c.baixa.resta, 0))})`, pag.length && `${pag.length} a pagar (${brl(pag.reduce((t, c) => t - c.baixa.resta, 0))})`].filter(Boolean);
    return `${partes.join(' e ')} ${ab.length === 1 ? 'vai' : 'vão'} como Semana passada`;
  }
  const ehRecebimento = b => !!b && b.tipo === 'pagamento' && b.sentido === 'entrada';
  const semCaixa = cobId => (st.baixas[cobId] || []).filter(b => ehRecebimento(b) && b.caixa && b.caixa !== 'ok' && !b.estorno && !(b.codigo && emVoo.has(b.codigo)));
  const comEstorno = cobId => (st.baixas[cobId] || []).filter(b => ehRecebimento(b) && b.estorno);

  // ---------------------------------------------------------------- raízes e camadas
  const raizDe = tela => document.getElementById(TELAS[tela].raiz);
  const raizAtual = () => raizDe(ui.tela);
  function secaoVisivel(tela) {
    const el = document.getElementById(TELAS[tela].secao);
    return !!el && !el.classList.contains('hidden') && (!el.style || el.style.display !== 'none');
  }
  const algumaVisivel = () => NOMES_TELA.some(secaoVisivel);
  function garantirCamadas() {
    if (C && C.raiz && C.raiz.parentNode) return C;
    let el = document.getElementById('futCamadas');
    if (!el) { el = document.createElement('div'); el.id = 'futCamadas'; document.body.appendChild(el); }
    el.className = 'ft-app';
    el.innerHTML = '';
    const camada = document.createElement('div');
    camada.setAttribute('data-ft-camada', '');
    const toastEl = document.createElement('div');
    toastEl.className = 'ft-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    const arquivo = document.createElement('input');
    arquivo.type = 'file';
    arquivo.accept = 'application/pdf,.pdf';
    arquivo.hidden = true;
    arquivo.setAttribute('data-ft-arquivo', '');
    arquivo.setAttribute('aria-hidden', 'true');
    el.appendChild(camada); el.appendChild(toastEl); el.appendChild(arquivo);
    ligarEventos(el, true);
    C = { raiz: el, camada, toast: toastEl, arquivo };
    return C;
  }
  function prepararRaiz(tela) {
    const r = raizDe(tela);
    if (!r) return null;
    if (!r.classList.contains('ft-app')) r.classList.add('ft-app');
    if (!r.__ftLigado) { ligarEventos(r, false); r.__ftLigado = true; }
    return r;
  }

  // ---------------------------------------------------------------- render
  let agendado = false;
  const agendar = () => { if (!agendado) { agendado = true; requestAnimationFrame(() => { agendado = false; render(); }); } };
  // Alguém está digitando num campo do Futebol? (o texto ainda não foi aplicado: só vale no 'change')
  function campoEmEdicao() {
    const el = document.activeElement;
    if (!el || !el.tagName) return false;
    const tag = String(el.tagName).toUpperCase();
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
    try { return !!(el.closest && el.closest('.ft-app')); } catch (_) { return false; }
  }
  // Redesenho de fundo (aprovações, recarga automática): não apaga o que está sendo digitado.
  // Desenha quando o campo perder o foco (focusout) ou mudar (change).
  function renderSeguro() {
    if (campoEmEdicao()) { ui.renderDepois = true; pintarStatus(); return; }
    ui.renderDepois = false;
    render();
  }
  function render() {
    agendado = false; ui.renderDepois = false;
    garantirCamadas();
    const raiz = prepararRaiz(ui.tela);
    if (!raiz) return;
    const ativo = document.activeElement, chave = ativo && ativo.dataset ? ativo.dataset.ftK : null;
    const sel = chave && ativo && 'selectionStart' in ativo ? [ativo.selectionStart, ativo.selectionEnd] : null;
    const corpoGav = C.camada.querySelector ? C.camada.querySelector('.ft-gaveta-corpo') : null;
    const rolagem = corpoGav ? corpoGav.scrollTop : 0;
    for (const t of NOMES_TELA) { const r = raizDe(t); if (r && r !== raiz && r.innerHTML) r.innerHTML = ''; }
    if (app.fase !== 'pronto' || !N) {
      raiz.innerHTML = cabecalho() + telaInicio();
      C.camada.innerHTML = '';
      return;
    }
    const calc = N.calcular();
    const corpo = ({ semana: telaSemana, fechamento: telaFechamento, vales: telaVales, cadastro: telaCadastro })[ui.tela](calc);
    raiz.innerHTML = cabecalho() + corpo + '<div class="ft-espaco-barra"></div>';
    // fora das telas do Futebol nenhuma gaveta/folha cobre a página do sistema (ui.folha fica guardada
    // e volta quando a tela do Futebol aparecer de novo)
    C.camada.innerHTML = algumaVisivel() ? camadaGaveta(calc) + camadaFolha(calc) : '';
    desenhar(raiz, calc);
    desenhar(C.camada, calc);
    const novoCorpo = C.camada.querySelector ? C.camada.querySelector('.ft-gaveta-corpo') : null;
    if (rolagem && novoCorpo) novoCorpo.scrollTop = rolagem;
    if (chave) {
      const seletor = `[data-ft-k="${cssEsc(chave)}"]`;
      const el = (raiz.querySelector && raiz.querySelector(seletor)) || (C.camada.querySelector && C.camada.querySelector(seletor));
      if (el && el.focus) { el.focus(); if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (_) { /* select/checkbox */ } }
    }
  }
  function desenhar(el, calc) {
    if (!el || !el.querySelectorAll) return;
    el.querySelectorAll('canvas[data-ft-img]').forEach(cv => {
      try {
        const p = partesImg(cv.dataset.ftImg);
        const info = N.infoImagem(calc, p.id, p.visao, agora());
        if (!info || typeof window.desenharImagemFutebol !== 'function') return;
        const img = window.desenharImagemFutebol(info);
        cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
      } catch (e) { console.error('[Futebol] imagem', e); }
    });
    el.querySelectorAll('canvas[data-ft-rel]').forEach(cv => {
      if (!window.FutebolRelatorios) return;
      try {
        const h = cv.dataset.ftHist, snap = h ? ui.arquivos[h] : null;
        if (h && !snap) return;
        const img = window.FutebolRelatorios[cv.dataset.ftRel](dadosRelatorio(cv.dataset.ftRel, calc, snap));
        cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
      } catch (e) { console.error('[Futebol] relatório', e); }
    });
  }

  // ---------------------------------------------------------------- peças
  // o = { v, id, x } → data-ft-v / data-ft-id / data-ft-x
  function at(o) {
    if (!o) return '';
    return Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `data-ft-${k}="${esc(v)}"`).join(' ');
  }
  const botao = (txt, a, o, cls = '') => `<button type="button" class="btn ${/\b(primary|ghost)\b/.test(cls) ? '' : 'secondary '}${cls}" data-ft-a="${a}" ${at(o)}>${txt}</button>`;
  function menuPontos(id, itens) {
    const vis = itens.filter(Boolean);
    if (!vis.length) return '';
    return `<div class="ft-menu"><button type="button" class="btn ft-pontos" data-ft-a="menu" data-ft-v="${esc(id)}" aria-label="mais opções">⋯</button>
      ${ui.menu === id ? `<div class="ft-menu-lista">${vis.map(([t, a, o]) => `<button type="button" data-ft-a="${a}" ${at(o)}>${t}</button>`).join('')}</div>` : ''}</div>`;
  }
  const lista = (cab, linhas, vazio) => `<div class="ft-lista"><div class="ft-cab">${cab.map(c => `<span>${c}</span>`).join('')}</div>${linhas || `<div class="ft-nada">${vazio || 'Nada aqui.'}</div>`}</div>`;
  const chips = (itens, atual, acao) => `<div class="ft-chips">${itens.filter(Boolean).map(([v, t]) => `<button type="button" class="ft-chip ${atual === v ? 'on' : ''}" data-ft-a="${acao}" data-ft-v="${esc(v)}">${t}</button>`).join('')}</div>`;
  const campo = (rot, input, dica) => `<label class="ft-campo"><span>${rot}</span>${input}${dica ? `<small>${dica}</small>` : ''}</label>`;
  const inVal = (k, valor, extra = '') => `<input type="text" inputmode="decimal" class="ft-in num" data-ft-k="${esc(k)}" value="${valor === '' || valor === undefined ? '' : num(valor)}" ${extra}>`;
  function gavetaHtml({ titulo, sub, nav, topo, corpo, principal, menu, largura }) {
    return `<div class="ft-fundo" data-ft-a="fechar-gaveta"></div>
      <aside class="ft-gaveta ${largura || ''}" role="dialog" aria-label="${esc(titulo)}">
        <header class="ft-gaveta-cab"><div class="ft-gaveta-tit"><b>${esc(titulo)}</b>${sub ? `<small>${sub}</small>` : ''}</div>
          ${nav || ''}<button type="button" class="ft-x" data-ft-a="fechar-gaveta" aria-label="fechar">✕</button></header>
        ${topo || ''}
        <div class="ft-gaveta-corpo">${corpo}</div>
        <footer class="ft-gaveta-rod">${principal || ''}${menu || ''}</footer>
      </aside>`;
  }
  function folhaHtml({ titulo, corpo, principal, largura }) {
    return `<div class="ft-fundo ft-fundo-folha" data-ft-a="fechar-folha"></div>
      <div class="ft-folha ${largura || ''}" role="dialog" aria-label="${esc(titulo)}"><div class="ft-folha-cab"><span>${esc(titulo)}</span><button type="button" class="ft-x" data-ft-a="fechar-folha" aria-label="fechar">✕</button></div>
      <div class="ft-folha-corpo">${corpo}</div>${principal ? `<div class="ft-folha-rod">${principal}</div>` : ''}</div>`;
  }

  // ---------------------------------------------------------------- cabeçalho (título + gravação)
  function statusHtml() {
    if (app.fase !== 'pronto') return '';
    const partes = [];
    if (!podeEditar()) partes.push('<span class="ft-so-ver">Só consulta</span>');
    if (app.ocupado) partes.push('<span>Aguarde…</span>');
    else if (app.sincronizando) partes.push('<span>Conferindo aprovações…</span>');
    if (app.erroSalvar) partes.push(`<span class="erro">Não salvou</span>${botao('Não salvou — tentar de novo', 'salvar-de-novo', null, 'btn-sm ft-salvar-erro')}`);
    else if (app.salvando || app.sujo) partes.push('<span>Salvando…</span>');
    else if (app.salvouEm) partes.push('<span class="ok">Salvo</span>');
    return partes.join(' ');
  }
  function pintarStatus() {
    const r = raizAtual();
    const el = r && r.querySelector ? r.querySelector('[data-ft-status]') : null;
    if (el) el.innerHTML = statusHtml();
  }
  function cabecalho() {
    const emp = app.empresaMudou ? `<div class="ft-faixa erro grande"><span><b>${esc(MSG_EMPRESA)}</b> ${app.empresaNova ? `Agora está selecionada a empresa <b>${esc(app.empresaNova)}</b>. ` : ''}Esta tela ficou só para consulta para não misturar as prestações de empresas diferentes.</span>${botao('Recarregar', 'recarregar-pagina', null, 'btn-sm primary')}</div>` : '';
    const perd = ui.perdidos && ui.perdidos.length ? `<div class="ft-perdidos"><b>Atenção:</b> estes lançamentos já foram (ou podem ter ido) para o caixa / Financeiro, mas não estão nos dados que foram recarregados. Confira no Financeiro antes de lançar de novo:
      <ul>${ui.perdidos.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${botao('Entendi', 'perdidos-ok', null, 'btn-sm')}</div>` : '';
    const avs = ui.avisos && ui.avisos.length ? `<div class="ft-perdidos"><b>Mudou no Financeiro / caixa:</b>
      <ul>${ui.avisos.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${botao('Entendi', 'avisos-ok', null, 'btn-sm')}</div>` : '';
    return `<div class="ft-cab-pagina"><h2>${esc(TELAS[ui.tela].titulo)}</h2><div class="ft-status" data-ft-status>${statusHtml()}</div></div>${emp}${perd}${avs}`;
  }

  // ---------------------------------------------------------------- telas de início (antes de ter a prestação)
  function telaInicio() {
    const card = (tit, txt, acoes) => `<div class="card ft-inicio"><h3>${tit}</h3>${txt}${acoes ? `<div class="ft-acoes-inicio">${acoes}</div>` : ''}</div>`;
    const deNovo = botao('Tentar de novo', 'tentar-de-novo', null, 'primary');
    switch (app.fase) {
      case 'semRamo': return card('Não consegui saber o ramo desta empresa', '<p>A Prestação Futebol só abre para empresas do ramo Futebol. Confira a internet e tente de novo.</p>', deNovo);
      case 'outroRamo': return card('Esta empresa não é do ramo Futebol', `<p>A Prestação Futebol é só para empresas do ramo Futebol. Esta empresa é do ramo <b>${esc((window.RamoEmpresa && window.RamoEmpresa.nome ? window.RamoEmpresa.nome(app.ramo) : app.ramo) || '')}</b>.</p>`, '');
      case 'faltaArquivo': return card('Faltam arquivos da Prestação Futebol', '<p>Algum arquivo do módulo não carregou. Recarregue a página (Ctrl + F5).</p>', '');
      case 'faltaTabela': return card('Falta rodar o SQL db/futebol-prestacao.sql', '<p>As tabelas da Prestação Futebol ainda não existem no banco. Peça para quem cuida do sistema rodar o arquivo <code>db/futebol-prestacao.sql</code> no Supabase e depois clique em "Tentar de novo".</p>', deNovo);
      case 'erro': return card('Não consegui abrir a prestação', `<p>${esc(app.erroCarga || 'Erro ao carregar.')}</p>`, deNovo);
      case 'primeiro': {
        if (!podeEditar()) return card('A Prestação Futebol ainda não foi começada', '<p>Peça para quem tem permissão de lançar abrir esta tela e começar a prestação.</p>', deNovo);
        const S = window.FutebolSemente, r = S && typeof S.resumo === 'function' ? S.resumo() : null;
        const txtSem = r ? `Começar com o cadastro da planilha (${r.gerentes} gerentes, ${r.redes} redes, ${r.tabelas} tabelas, ${r.socios} sócios)` : '';
        return card('Começar a Prestação Futebol', `<p>É a primeira vez que esta empresa usa a Prestação Futebol. Escolha como começar:</p>
          <p class="muted ft-pequeno">Com o cadastro da planilha já entram os gerentes, as redes, as tabelas de faixas, os sócios e as contas. Tudo pode ser corrigido depois em Cadastro Futebol.</p>`,
          (r ? botao(esc(txtSem), 'comecar-semente', null, 'primary') : '') + botao('Começar vazio', 'comecar-vazio', null, r ? '' : 'primary'));
      }
      default: return card('Carregando a prestação…', '<p class="muted">Só um instante.</p>', '');
    }
  }

  // ================================================================ TELA: PRESTAÇÃO DA SEMANA
  function botaoTopo(calc) {
    const pode = podeEditar();
    if (st.fechada) return pode ? ['Começar próxima semana', 'folha', { v: 'novaSemana' }] : ['Ir para o fechamento', 'ir', { v: 'fechamento' }];
    if (!st.pdf) return pode ? ['Importar PDF do site', 'importar', null] : null;
    if (!podeEnviar()) return ['Conferir PDF', 'folha', { v: 'pdf' }];
    if (pode) {
      const env = calc.cobs.filter(c => naoEnviada(calc, c)).length;
      if (env) return [`Enviar próxima (${env})`, 'enviar-proxima', null];
    }
    const ab = calc.cobs.filter(c => ['aberto', 'parcial'].includes(situacao(calc, c))).length;
    if (ab) return [`Ver em aberto (${ab})`, 'filtro', { v: 'aberto' }];
    return ['Ir para o fechamento', 'ir', { v: 'fechamento' }];
  }
  function cabSemana(calc) {
    const bt = botaoTopo(calc), pode = podeEditar();
    return `<div class="ft-topo">
      <div class="ft-semana"><b>${N.rotuloSemana()}</b>
        <span class="ft-selo ${st.fechada ? 's-fechada' : 's-aberta'}">${st.fechada ? 'FECHADA' : 'ABERTA'}</span></div>
      <div class="ft-topo-acoes">${bt ? botao(bt[0], bt[1], bt[2], 'primary ft-principal') : ''}${menuPontos('semana', [
        st.pdf && !st.fechada && pode && ['Trocar PDF', 'importar'],
        pode && !st.fechada && !N.semanaTemDinheiro() && ['Mudar as datas da semana', 'folha', { v: 'datas' }],
        pode && ['Atualizar aprovações', 'sincronizar'],
        ['Recarregar os dados', 'recarregar'],
      ])}</div>
    </div>`;
  }
  const PASSA = { todas: () => true, enviar: (s, calc, c) => naoEnviada(calc, c), aberto: s => s === 'aberto' || s === 'parcial', pagos: s => s === 'pago' || s === 'zerado' };
  function cobsFiltradas(calc) {
    const b = ui.busca.trim().toUpperCase();
    return calc.cobs.filter(c => (ui.filtro === 'conferir' ? temAviso(calc, c) : (PASSA[ui.filtro] || PASSA.todas)(situacao(calc, c), calc, c))
      && (!b || c.nome.toUpperCase().includes(b) || c.gerencias.some(g => ((N.gerente(g) || {}).nome || '').toUpperCase().includes(b))));
  }
  // ‹ › na gaveta seguem a lista que está na tela (filtro e busca); se a cobrança não estiver nela, usa todas
  function listaNav(calc) {
    const f = ui.tela === 'semana' ? cobsFiltradas(calc) : calc.cobs;
    return ui.gaveta && f.some(c => c.id === ui.gaveta.id) ? f : calc.cobs;
  }
  const blocoNovo = (i, bloco) => i.novos.some(b => b.bloco === bloco);
  function qtdConferir() {
    const i = st.pdfInfo; if (!i) return 0;
    return i.naoAtribuidos.filter(x => !blocoNovo(i, x.bloco)).length + i.duplicados.length + i.loginsNovos.length;
  }
  function linhaCob(calc, cob) {
    const sit = situacao(calc, cob), env = estadoEnvio(calc, cob), pode = podeEditar();
    const subs = [];
    if (cob.tipo === 'rede' && cob.gerencias.length > 1) subs.push(`Rede: ${cob.gerencias.map(nomeCurto).join(' + ')}`);
    if (cob.sociedadeCfg) subs.push(`Sociedade ${cob.sociedadeCfg.pct}%`);
    const marcas = [];
    if (env.mudou) marcas.push('<span class="ft-marca m-ambar">mudou depois de enviar</span>');
    if (env.imgs.length > 1 && sit === 'enviar' && env.feitas) marcas.push(`<span class="ft-marca">${env.feitas}/${env.imgs.length} enviadas</span>`);
    if (sit === 'parcial') marcas.push(`<span class="ft-marca">falta ${num(Math.abs(cob.baixa.resta))}</span>`);
    if (cob.pendente) marcas.push(`<span class="ft-marca m-ambar">aguardando aprovação ${num(cob.pendente)}</span>`);
    if (cob.recusado) marcas.push(`<span class="ft-marca m-verm">recusado no Financeiro ${num(cob.recusado)}</span>`);
    if (semCaixa(cob.id).length) marcas.push('<span class="ft-marca m-verm">não foi para o caixa</span>');
    if (comEstorno(cob.id).length) marcas.push('<span class="ft-marca m-verm">estorno não terminou</span>');
    if (st.fechada && (sit === 'aberto' || sit === 'parcial')) marcas.push('<span class="ft-marca">foi para a próxima semana</span>');
    if (sit === 'pago' && cob.baixa.carregarProxima) marcas.push(`<span class="ft-marca m-azul">${cob.baixa.carregarProxima < 0 ? 'a favor do gerente' : 'gerente devolve'} ${num(Math.abs(cob.baixa.carregarProxima))} na próxima</span>`);
    if ((sit === 'pago' || sit === 'parcial') && naoEnviada(calc, cob) && !env.mudou) marcas.push('<span class="ft-marca m-ambar">imagem não enviada</span>');
    let b = '';
    if (!st.fechada && pode) {
      const ac = acerto(cob);
      if (naoEnviada(calc, cob)) b = botao('Abrir', 'abrir-cob', { id: cob.id }, 'btn-sm');
      else if ((sit === 'aberto' || sit === 'parcial') && ac) b = botao(ac.rotulo, 'folha', { v: 'baixa', id: cob.id }, 'btn-sm');
      else if (sit === 'aberto' || sit === 'parcial') b = botao('Ver', 'abrir-cob', { id: cob.id }, 'btn-sm');
    } else b = botao('Ver', 'abrir-cob', { id: cob.id }, 'btn-sm');
    return `<div class="ft-item" data-ft-a="abrir-cob" data-ft-id="${esc(cob.id)}">
      <div class="ft-c1"><b>${temAviso(calc, cob) ? '<span class="ft-aviso" title="tem algo para conferir">⚠</span>' : ''}${esc(cob.nome)}</b>${subs.length ? `<small>${subs.join(' · ')}</small>` : ''}</div>
      <div class="ft-c2">${valorTexto(cob.total)}</div>
      <div class="ft-c3">${selo(sit)}${marcas.join('')}</div>
      <div class="ft-c4">${b}</div></div>`;
  }
  function faixasDinheiro() {
    const pode = podeEditar(), out = [];
    // recebimento sem confirmação do caixa (falhou, ou a gravação/aba parou antes) e que não está indo agora
    const semCx = recebimentosParaTentar();
    if (semCx.length) out.push(`<div class="ft-faixa erro">✗ ${semCx.length === 1 ? '1 recebimento não foi' : `${semCx.length} recebimentos não foram`} para o caixa (${brl(semCx.reduce((t, x) => t + x.valor, 0))}). ${pode ? botao('Tentar de novo', 'caixa-todos', null, 'btn-sm') : ''}</div>`);
    const est = estornosParaTentar();
    if (est.length) out.push(`<div class="ft-faixa erro">✗ ${est.length === 1 ? '1 recebimento desfeito: o estorno não terminou' : `${est.length} recebimentos desfeitos: os estornos não terminaram`} no caixa (${brl(est.reduce((t, x) => t + x.valor, 0))}). ${pode ? botao('Tentar de novo', 'caixa-todos', null, 'btn-sm') : ''}</div>`);
    const and = N.pagamentosEmAndamento();
    const rc = and.filter(x => x.status === 'recusado' && !x.aprovadoAguardando);
    const fa = and.filter(x => x.status === 'pendente' && !x.codigo && !x.aprovadoAguardando);
    if (rc.length) out.push(`<button type="button" class="ft-faixa erro" data-ft-a="ir-pagamentos">✗ ${rc.length === 1 ? '1 pagamento recusado' : `${rc.length} pagamentos recusados`} no Financeiro: cancele ou envie de novo. <span class="ft-link">ver ›</span></button>`);
    if (fa.length) out.push(`<button type="button" class="ft-faixa erro" data-ft-a="ir-pagamentos">✗ ${fa.length === 1 ? '1 pagamento não foi' : `${fa.length} pagamentos não foram`} para o Financeiro. <span class="ft-link">tentar de novo ›</span></button>`);
    return out.join('');
  }
  function telaSemana(calc) {
    const pode = podeEditar(), bt = botaoTopo(calc);
    if (!st.pdf) {
      if (!pode) return cabSemana(calc) + '<div class="card ft-vazio"><p>O PDF desta semana ainda não foi importado.</p></div>';
      return cabSemana(calc) + faixasDinheiro() + `<div class="card ft-vazio">
        <button type="button" class="ft-drop" data-ft-a="importar" ${ui.lendoPdf ? 'disabled' : ''}><span class="ft-drop-ico">⬆</span>
          ${ui.lendoPdf ? '<b>Lendo o PDF…</b><span class="muted">Isso leva alguns segundos.</span>'
          : `<b>Arraste aqui o PDF do site</b><span class="muted">"Fechamento de Caixa" da semana, baixado do site. O sistema lê cada gerente e monta as prestações.</span>
          <span class="btn primary ft-falso">Importar PDF do site</span>`}</button></div>`;
    }
    const rec = calc.cobs.filter(c => c.total > 0), pag = calc.cobs.filter(c => c.total < 0);
    const soma = (arr, f) => arr.reduce((t, c) => t + f(c), 0);
    const recTot = soma(rec, c => c.total), recFalta = soma(rec, c => c.baixa.status === 'pago' ? 0 : Math.max(0, c.baixa.resta));
    const pagTot = soma(pag, c => -c.total), pagFalta = soma(pag, c => c.baixa.status === 'pago' ? 0 : Math.max(0, -c.baixa.resta));
    const i = st.pdfInfo, nConf = qtdConferir();
    const conta = f => calc.cobs.filter(c => PASSA[f](situacao(calc, c), calc, c)).length;
    const nAviso = calc.cobs.filter(c => temAviso(calc, c)).length;
    const itens = cobsFiltradas(calc);
    const acertadas = calc.cobs.every(c => ['pago', 'zerado'].includes(situacao(calc, c)));
    const semEnvio = calc.cobs.filter(c => naoEnviada(calc, c)).length, comValor = calc.cobs.filter(c => c.total !== 0).length;
    return cabSemana(calc) + `
      <div class="ft-resumo">
        <span>A receber <b>${num(recTot)}</b> · falta <b class="${recFalta ? 'pos' : ''}">${num(recFalta)}</b></span>
        <span>A pagar <b>${num(pagTot)}</b> · falta <b class="${pagFalta ? 'neg' : ''}">${num(pagFalta)}</b></span>
      </div>
      <button type="button" class="ft-faixa ${i.confere ? 'ok' : (pdfConferido() ? 'ambar' : 'erro')}" data-ft-a="folha" data-ft-v="pdf">
        ${i.confere ? `✓ PDF confere: ${brl(i.somaAtribuida)} = total do site` : `✗ PDF não fecha com as prestações: diferença de ${brl(i.diferenca)}${pdfConferido() ? ' (conferido)' : ''}`}
        <span class="ft-link">ver leitura</span></button>
      ${i.novos.length && !st.fechada && pode ? `<button type="button" class="ft-faixa ambar" data-ft-a="folha" data-ft-v="novos">⚠ ${i.novos.length === 1 ? 'Vendedor novo' : `${i.novos.length} vendedores novos`} no PDF sem cadastro (${esc(i.novos.map(b => b.bloco).join(', '))}). Confirme se é para cadastrar <span class="ft-link">resolver ›</span></button>` : ''}
      ${nConf ? `<button type="button" class="ft-faixa ambar" data-ft-a="folha" data-ft-v="pdf">⚠ ${nConf} ${nConf === 1 ? 'coisa' : 'coisas'} para conferir <span class="ft-link">›</span></button>` : ''}
      ${faixasDinheiro()}
      ${acertadas && !st.fechada ? (semEnvio
        ? `<div class="ft-faixa ambar grande">Tudo acertado, mas ${semEnvio} ${semEnvio === 1 ? 'prestação ainda não teve a imagem enviada' : 'prestações ainda não tiveram a imagem enviada'}. ${pode ? botao('Enviar próxima', 'enviar-proxima', null, 'btn-sm') : ''}</div>`
        : `<div class="ft-faixa ok grande">Semana em dia: ${comValor}/${comValor} enviadas e acertadas. ${botao('Ir para o fechamento', 'ir', { v: 'fechamento' }, 'btn-sm primary')}</div>`) : ''}
      ${st.fechada ? `<div class="ft-faixa cinza">Semana fechada · só consulta. O que ficou em aberto já vai como "Semana passada". Para lançar a semana nova, use "Começar próxima semana".</div>` : ''}
      <div class="card ft-card-lista">
        <div class="ft-filtros">${chips([['todas', `Todas ${calc.cobs.length}`], ['enviar', `A enviar ${conta('enviar')}`], ['aberto', `Em aberto ${conta('aberto')}`], ['pagos', `Pagos ${conta('pagos')}`], nAviso && ['conferir', `⚠ ${nAviso}`]], ui.filtro, 'filtro')}
          <input type="search" class="ft-in ft-busca" placeholder="buscar gerente" data-ft-c="busca" data-ft-k="busca" value="${esc(ui.busca)}"></div>
        ${lista(['Gerente', 'Resultado', 'Situação', ''], itens.map(c => linhaCob(calc, c)).join(''))}
      </div>
      <div class="ft-barra">${bt ? botao(bt[0], bt[1], bt[2], 'primary') : ''}</div>`;
  }

  // ---------------------------------------------------------------- gaveta da cobrança
  const lin = (t, v, cls = '') => `<div class="ft-lin ${cls}"><span>${t}</span><b>${v}</b></div>`;
  function principalCob(calc, cob, aba, sit) {
    const fech = !!st.fechada, pode = podeEditar();
    const prox = botao('Próximo ›', 'nav', { v: 1 }, 'primary ft-grande');
    if (fech || !pode) return prox;
    if (naoEnviada(calc, cob)) return podeEnviar() ? botaoEnvio(calc, cob, aba) : botao('Conferir o PDF antes de enviar', 'folha', { v: 'pdf' }, 'primary ft-grande');
    const ac = acerto(cob);
    if ((sit === 'aberto' || sit === 'parcial') && ac) return botao(`${ac.rotulo} ${brl(ac.falta)}`, 'folha', { v: 'baixa', id: cob.id }, 'primary ft-grande');
    return prox;
  }
  function gavetaCob(calc) {
    const cob = calc.cobs.find(c => c.id === ui.gaveta.id);
    if (!cob) { ui.gaveta = null; return ''; }
    const todas = listaNav(calc), pos = todas.findIndex(c => c.id === cob.id);
    const imgs = imagensDe(cob), aba = imgs.includes(ui.gaveta.aba) ? ui.gaveta.aba : (imgs.find(id => envioImg(calc, id) !== 'ok') || imgs[0]);
    ui.gaveta.aba = aba;
    const pa = partesImg(aba), ehRedeImg = pa.visao === 'rede';
    const gid = ehRedeImg ? cob.responsavel : pa.id;
    const g = N.gerente(gid), r = calc.res[gid], sit = situacao(calc, cob);
    const dest = destinoImg(cob, aba), nDest = imgs.filter(k => destinoImg(cob, k) === dest).length;
    const fech = !!st.fechada, bloq = fech || !podeEditar();
    const nav = `<div class="ft-nav"><button type="button" data-ft-a="nav" data-ft-v="-1" ${pos <= 0 ? 'disabled' : ''} aria-label="anterior">‹</button><span>${pos + 1} de ${todas.length}</span><button type="button" data-ft-a="nav" data-ft-v="1" ${pos >= todas.length - 1 ? 'disabled' : ''} aria-label="próxima">›</button></div>`;
    const topo = `<div class="ft-gaveta-total">${valorTexto(cob.total, true)}${selo(sit)}</div>
      ${imgs.length > 1 ? `<div class="ft-abas">${imgs.map(k => `<button type="button" class="${k === aba ? 'on' : ''}" data-ft-a="aba" data-ft-v="${esc(k)}">${envioImg(calc, k) === 'ok' ? '✓ ' : ''}${rotuloImg(cob, k)}</button>`).join('')}</div>
        <div class="ft-para">Esta imagem vai para <b>${esc((N.gerente(dest) || {}).nome || dest)}</b>${nDest > 1 ? ` (${imgs.filter(k => destinoImg(cob, k) === dest).indexOf(aba) + 1} de ${nDest} imagens para ele)` : ''}</div>` : ''}`;
    if (ehRedeImg) return gavetaRedeImg(calc, cob, aba, nav, topo, sit);
    if (!g || !r) return gavetaHtml({ titulo: cob.nome, sub: '', nav, topo, corpo: `<div class="ft-alerta">Esta imagem não está disponível: ${esc(nomeDe(gid))} está fora das prestações desta semana (inativo). Confira a rede no Cadastro.</div>`, principal: botao('Próximo ›', 'nav', { v: 1 }, 'primary ft-grande'), menu: '' });
    // resumo (na aba "com o % do responsável" entram também as deduções que só a empresa vê)
    const ded = r.deducoes.filter(d => pa.visao === 'empresa' || !d.soEmpresa);
    const comissoes = ded.filter(d => d.tipo !== 'despesa').reduce((t, d) => t + d.valor, 0);
    const despesas = ded.filter(d => d.tipo === 'despesa').reduce((t, d) => t + d.valor, 0);
    let corpo = '';
    if ((r.avisos || []).length) corpo += `<div class="ft-alerta">⚠ ${r.avisos.map(esc).join('<br>⚠ ')} ${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="definir-pct" data-ft-id="${esc(g.id)}">Definir %</button>`}</div>`;
    corpo += `<div class="ft-bloco"><div class="ft-bloco-sub">${esc(resumoAcordo(g))}</div>
      ${lin('Líquido do site', num(r.liquido))}${lin('Comissões', comissoes ? '−' + num(comissoes) : '0,00')}${lin('Despesas', despesas ? '−' + num(despesas) : '0,00')}${lin('Acréscimos', (r.totalAcrescimos > 0 ? '+' : '') + num(r.totalAcrescimos))}
      <button type="button" class="ft-link" data-ft-a="ver-conta">${ui.verConta ? '▾' : '▸'} ver conta detalhada</button>
      ${ui.verConta ? `<div class="ft-detalhe">${r.resultados.map(x => lin(`Site ${esc(x.nome)} · produção ${num(x.producao)}`, num(x.valor))).join('')}
        ${r.deducoes.map(d => lin(esc(d.nome) + (d.base !== undefined ? ` <small>base ${num(d.base)}</small>` : '') + (d.soEmpresa ? ' <small>(só empresa)</small>' : ''), '−' + num(d.valor), 'menor')).join('')}
        ${r.acrescimos.map(x => lin(esc(x.nome), num(x.valor), 'menor')).join('')}
        ${N.loginsDoGerente(g).filter(l => l.liquido || l.producao).map(l => lin(`<small>login ${esc(l.login)}</small>`, `<small>${num(l.liquido)}</small>`, 'menor')).join('')}</div>` : ''}
    </div>`;
    // rede
    if (cob.tipo === 'rede') {
      const resp = esc((N.gerente(cob.responsavel) || {}).nome || '');
      corpo += `<div class="ft-nota">${pa.visao === 'empresa'
        ? `Esta é a prestação do ${esc(g.nome)} já com os ${g.rede.pct}% do ${resp} (${brl(r.comissaoRede)}). É ela que entra na cobrança da rede.`
        : gid === cob.responsavel ? `Só a prestação do ${esc(g.nome)}. A cobrança da rede (${brl(cob.total)}) está na aba "Rede · cobrança".`
          : g.rede && g.rede.pct ? `Imagem para o ${esc(g.nome)}: sem os ${g.rede.pct}% do ${resp} (só a empresa vê).` : `Prestação do ${esc(g.nome)} dentro da rede.`}</div>`;
    }
    // sociedade
    if (cob.sociedadeCfg && cob.sociedade && cob.tipo === 'individual') {
      const s = cob.sociedade, p = cob.sociedadeCfg.pct;
      corpo += `<div class="ft-bloco soc"><div class="ft-bloco-tit">Sociedade ${p}%</div>${s.parteEmpresa !== undefined
        ? `Parte da empresa <b>${brl(s.parteEmpresa)}</b> · parte do sócio <b>${brl(s.parteSocio)}</b>${s.dividaAbatida ? ` · dívida abatida <b>${brl(s.dividaAbatida)}</b>` : ''}${cob.dividaAtual ? ` (fica ${brl(cob.dividaAtual)})` : ''}`
        : `A empresa manda o inteiro <b>${brl(s.enviado)}</b> e guarda <b>${brl(s.dividaNova)}</b> (${p}%) como dívida. Dívida total: <b>${brl(cob.dividaAtual)}</b>.`}
        <small class="muted">A dívida guardada se corrige no Cadastro.</small></div>`;
    }
    // ajustes
    corpo += `<div class="ft-bloco"><div class="ft-bloco-tit">Ajustes desta semana ${bloq ? '' : botao('+ Ajuste', 'folha', { v: 'ajuste', id: g.id }, 'btn-sm')}</div>${ajustes(g, bloq)}</div>`;
    corpo += blocoFinanceiro(cob);
    corpo += blocoImagem(calc, cob, aba);
    return gavetaHtml({ titulo: cob.nome, sub: cob.tipo === 'rede' ? `Rede: ${cob.gerencias.map(id => esc((N.gerente(id) || {}).nome || id)).join(' + ')}` : '', nav, topo, corpo,
      principal: principalCob(calc, cob, aba, sit), menu: menuGaveta(calc, cob, aba, g) });
  }
  // ---- peças da gaveta da cobrança
  function blocoImagem(calc, cob, key) {
    const e = envioImg(calc, key);
    return `<div class="ft-bloco ft-img-bloco"><button type="button" class="ft-mini" data-ft-a="folha" data-ft-v="imagem" data-ft-id="${esc(key)}" title="ampliar"><canvas data-ft-img="${esc(key)}"></canvas></button>
      <div><div class="ft-bloco-tit">Imagem ${e === 'ok' ? '<span class="ft-selo s-pago">ENVIADA</span>' : e === 'mudou' ? '<span class="ft-marca m-ambar">mudou depois de enviar</span>' : ''}</div>
        <small class="muted">Clique para ampliar.</small>
        ${(st.baixas[cob.id] || []).length ? `<div class="ft-bloco-tit" style="margin-top:12px">Recebido / pago</div>${listaBaixas(cob)}` : ''}
      </div></div>`;
  }
  // Pagamentos da empresa enviados ao Financeiro (aguardando / recusados) desta cobrança
  function blocoFinanceiro(cob) {
    const itens = st.pendentes[cob.id] || [];
    if (!itens.length) return '';
    return `<div class="ft-bloco"><div class="ft-bloco-tit">Pagamentos no Financeiro</div>${itens.map(p => linhaPendente(cob.id, p)).join('')}
      <small class="muted">Só conta como pago depois que o Financeiro aprovar.</small></div>`;
  }
  function chipPagamento(item, pago) {
    // pago: 'pendente' | 'recusado' (cobrança: item.status; avulso: a.pago)
    if (item.aprovadoAguardando) return '<span class="ft-chip-din ok">Aprovado · entra na próxima semana</span>';
    if (pago === 'recusado') return '<span class="ft-chip-din recusado">Recusado no Financeiro</span>';
    if (!item.codigo || item.erro) return `<span class="ft-chip-din erro" title="${esc(item.erro || '')}">Não foi para o Financeiro</span>`;
    return '<span class="ft-chip-din aguarda">Aguardando aprovação</span>';
  }
  // Cancelar / Reenviar / tentar de novo de um pagamento de cobrança que está no Financeiro
  function acoesPendente(cobId, p) {
    if (!podeEditar() || p.aprovadoAguardando) return '';
    const bt = (a, t) => `<button type="button" class="ft-link" data-ft-a="${a}" data-ft-id="${esc(cobId)}" data-ft-v="${esc(p.id)}">${t}</button>`;
    let acoes = '';
    if (p.status === 'recusado') acoes = bt('reenviar-pend', 'reenviar');
    else if (!p.codigo || p.erro) acoes = bt('reenviar-pend', 'tentar de novo');
    return acoes + bt('cancelar-pend', 'cancelar');
  }
  function linhaPendente(cobId, p) {
    return `<div class="ft-dinheiro"><span>pagar ao gerente · ${esc(p.conta || '—')}</span><b>${num(p.valor)}</b>${chipPagamento(p, p.status)}${acoesPendente(cobId, p)}</div>`;
  }
  function chipCaixa(obj) {
    if (obj.estorno) return chipEstorno(obj);
    if (obj.codigo && emVoo.has(obj.codigo)) return '<span class="ft-chip-din cinza">lançando no caixa…</span>';
    if (obj.caixa === 'ok') return '<span class="ft-chip-din ok">no caixa</span>';
    if (obj.caixa === 'erro') return `<span class="ft-chip-din erro" title="${esc(obj.caixaErro || '')}">não foi para o caixa</span>`;
    if (obj.caixa === 'pendente') return '<span class="ft-chip-din cinza">caixa não confirmado</span>';
    return '';
  }
  // Recebimento sendo desfeito: o estorno foi guardado, mas o caixa ainda não confirmou
  function chipEstorno(obj) {
    const e = obj.estorno || {};
    if (e.codigo && emVoo.has(e.codigo)) return '<span class="ft-chip-din cinza">desfazendo no caixa…</span>';
    return `<span class="ft-chip-din erro" title="${esc(e.erro || '')}">estorno não terminou</span>`;
  }
  function listaBaixas(cob) {
    const pode = podeEditar(), bloq = !!st.fechada || !pode;
    return (st.baixas[cob.id] || []).map(b => {
      let extra = '';
      if (b.sentido === 'saida' && b.tipo === 'pagamento') {
        extra = `<span class="ft-chip-din ok">aprovado no Financeiro${b.aprovadoPor ? ' · ' + esc(b.aprovadoPor) : ''}</span>`;
      } else if (b.tipo === 'pagamento' && b.estorno) {
        extra = chipEstorno(b);
        if (pode) extra += `<button type="button" class="ft-link" data-ft-a="estorno-de-novo" data-ft-id="${esc(cob.id)}" data-ft-v="${esc(b.id)}">tentar de novo</button>`;
      } else if (b.tipo === 'pagamento') {
        extra = chipCaixa(b);
        if (pode && b.caixa && b.caixa !== 'ok') extra += `<button type="button" class="ft-link" data-ft-a="caixa-de-novo" data-ft-id="${esc(cob.id)}" data-ft-v="${esc(b.id)}">tentar de novo</button>`;
        if (!bloq) extra += `<button type="button" class="ft-link" data-ft-a="rm-baixa" data-ft-id="${esc(cob.id)}" data-ft-v="${esc(b.id)}">desfazer</button>`;
      } else if (!bloq) extra = `<button type="button" class="ft-link" data-ft-a="rm-baixa" data-ft-id="${esc(cob.id)}" data-ft-v="${esc(b.id)}">desfazer</button>`;
      return `<div class="ft-dinheiro"><span>${b.sentido === 'saida' ? 'pago ao gerente' : 'recebido'} · ${b.tipo === 'adiantamento' ? 'já contado no caixa antes' : esc(b.conta || '—')}</span><b>${num(b.valor)}</b>${extra}</div>`;
    }).join('');
  }
  function menuGaveta(calc, cob, key, g) {
    const fech = !!st.fechada, pode = podeEditar(), edita = pode && !fech;
    const dest = destinoImg(cob, key), faltam = imagensDe(cob).filter(k => destinoImg(cob, k) === dest && envioImg(calc, k) !== 'ok');
    const ac = acerto(cob);
    return menuPontos('gav', [
      edita && faltam.length > 1 && [`Marcar as ${faltam.length} imagens do ${nomeCurto(dest)} como enviadas`, 'ja-mandei', { id: cob.id, v: dest }],
      ['Baixar imagem', 'baixar-img', { id: key }],
      ['Copiar mensagem', 'copiar-msg'],
      ['Copiar imagem de novo', 'copiar-img', { id: key }],
      edita && st.enviadas[key] && ['Marcar como não enviada', 'nao-enviada', { id: key }],
      edita && envioImg(calc, key) !== 'ok' && ['Marcar como enviada', 'sim-enviada', { id: key }],
      edita && naoEnviada(calc, cob) && cob.baixa.status !== 'pago' && ac && [ac.rotulo, 'folha', { v: 'baixa', id: cob.id }],
      g && ['Abrir cadastro', 'abrir-ger', { id: g.id }],
      cob.tipo === 'rede' && ['Abrir cadastro da rede', 'abrir-rede', { id: cob.id }],
    ]);
  }
  // Envio: imagem por imagem. Quando o mesmo gerente recebe mais de uma imagem, a mensagem vai só na última dele.
  function botaoEnvio(calc, cob, key) {
    const imgs = imagensDe(cob), dest = destinoImg(cob, key);
    if (envioImg(calc, key) === 'ok') {
      const prox = imgs.find(k => envioImg(calc, k) !== 'ok') || key;
      return botao(imgs.length > 1 ? 'Próxima imagem ›' : 'Próximo ›', 'aba', { v: prox }, 'primary ft-grande');
    }
    const doDest = imgs.filter(k => destinoImg(cob, k) === dest && envioImg(calc, k) !== 'ok');
    const nome = imgs.length > 1 ? ` · ${nomeCurto(dest)}` : '';
    if (mobile()) {
      if (doDest.length && doDest.every(k => ui.etapa[k] === assinatura(calc, k))) return botao(`Já mandei${nome} · marcar ${doDest.length > 1 ? `as ${doDest.length} imagens` : 'como enviada'}`, 'ja-mandei', { id: cob.id, v: dest }, 'primary ft-grande');
      return botao(`Enviar no WhatsApp${nome}${doDest.length > 1 ? ` (${doDest.length} imagens)` : ''}`, 'enviar-mobile', { id: cob.id, v: dest }, 'primary ft-grande');
    }
    const ultimaDoDest = doDest.length === 1;
    if (ui.etapa[key] === assinatura(calc, key)) {
      return ultimaDoDest ? botao(`2. Copiar mensagem${nome}`, 'copiar-msg-avancar', { id: key }, 'primary ft-grande')
        : botao(`Colei · próxima imagem do ${nomeCurto(dest)} ›`, 'img-colada', { id: key }, 'primary ft-grande');
    }
    return botao(`1. Copiar imagem${imgs.length > 1 ? ` · ${rotuloImg(cob, key)}` : ''}`, 'copiar-img-passo', { id: key }, 'primary ft-grande');
  }
  // Aba "Rede · cobrança": quanto cada gerência manda, sociedade e total
  function gavetaRedeImg(calc, cob, key, nav, topo, sit) {
    const info = N.infoImagem(calc, cob.id, 'rede', '');
    if (!info) return gavetaHtml({ titulo: cob.nome, nav, topo, corpo: '<div class="ft-alerta">Rede não encontrada.</div>', principal: botao('Próximo ›', 'nav', { v: 1 }, 'primary ft-grande') });
    let corpo = `<div class="ft-bloco"><div class="ft-bloco-tit">Supervisão</div>${info.linhas.map(l => lin(esc(l.nome), num(l.valor))).join('')}${lin('Total da rede', num(info.totalRede), 'forte')}</div>`;
    if (info.sociedade) corpo += `<div class="ft-bloco soc"><div class="ft-bloco-tit">Sociedade ${info.sociedade.pct}%</div>${info.sociedade.linhas.map(l => lin(esc(l[0]), esc(l[1]))).join('')}<small class="muted">A dívida guardada se corrige no cadastro da rede.</small></div>`;
    if ((info.acrescimos || []).length) corpo += `<div class="ft-bloco"><div class="ft-bloco-tit">Acréscimos (depois da divisão)</div>${info.acrescimos.map(a => lin(esc(a.nome), num(a.valor))).join('')}</div>`;
    corpo += '<div class="ft-nota">Os ajustes (semana passada, adiantamento, vale…) se lançam na aba de cada gerente.</div>';
    corpo += blocoFinanceiro(cob);
    corpo += blocoImagem(calc, cob, key);
    return gavetaHtml({ titulo: cob.nome, sub: `Rede: ${cob.gerencias.map(id => esc((N.gerente(id) || {}).nome || id)).join(' + ')}`, nav, topo, corpo,
      principal: principalCob(calc, cob, key, sit), menu: menuGaveta(calc, cob, key, null) });
  }
  function ajustes(g, bloq) {
    const l = N.lanc(g.id), linhas = [];
    const auto = N.semanaPassadaAuto(g), sp = N.semanaPassadaDe(g), editado = l.semanaPassada !== undefined;
    if (ui.spEdit === g.id && !bloq) {
      linhas.push(`<div class="ft-aj"><span>Semana passada</span><span class="ft-aj-acao">${inVal('sp-' + g.id, sp, `data-ft-c="sp" data-ft-id="${esc(g.id)}"`)}<button type="button" class="ft-link" data-ft-a="sp-auto" data-ft-id="${esc(g.id)}">voltar ao automático (${num(auto)})</button></span></div>`);
    } else if (sp || editado) {
      linhas.push(`<div class="ft-aj"><span>Semana passada · ${editado ? '<b>editado</b>' : 'automático'}</span><span class="ft-aj-acao"><b class="${sp < 0 ? 'neg' : ''}">${num(sp)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="sp-editar" data-ft-id="${esc(g.id)}" aria-label="editar">✎</button>`}</span></div>`);
    }
    if (l.adiantamento) linhas.push(`<div class="ft-aj"><span>Adiantamento <small>(a empresa mandou)</small></span><span class="ft-aj-acao"><b>${num(l.adiantamento)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="rm-campo" data-ft-id="${esc(g.id)}" data-ft-v="adiantamento">remover</button>`}</span></div>`);
    if (l.credito) linhas.push(`<div class="ft-aj"><span>Crédito <small>(o gerente depositou antes)</small></span><span class="ft-aj-acao"><b class="neg">−${num(l.credito)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="rm-campo" data-ft-id="${esc(g.id)}" data-ft-v="credito">remover</button>`}</span></div>`);
    const off = l.despesasOff || {};
    for (const d of window.FutebolMotor.despesasDaSemana(g, st.semana).filter(d => d.valor)) {
      const fora = !!off[d.nome];
      linhas.push(`<label class="ft-aj ${fora ? 'riscado' : ''}"><span><input type="checkbox" ${fora ? '' : 'checked'} ${bloq ? 'disabled' : ''} data-ft-c="desp" data-ft-id="${esc(g.id)}" data-ft-v="${esc(d.nome)}" data-ft-k="desp-${esc(g.id)}-${esc(d.nome)}"> ${esc(d.nome)} <small>${fora ? 'não cobrar nesta semana' : 'fixa'}</small></span><b>${num(d.valor)}</b></label>`);
    }
    for (const a of (l.avulsas || [])) linhas.push(`<div class="ft-aj"><span>${esc(a.nome)} <small>avulsa${a.abateBase ? ' · desconta da base' : ''}</small></span><span class="ft-aj-acao"><b>${num(a.valor)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="rm-avulsa" data-ft-id="${esc(g.id)}" data-ft-v="${esc(a.id)}">remover</button>`}</span></div>`);
    for (const x of N.valesDaSemana(g.id)) {
      linhas.push(`<div class="ft-aj vale"><span>Vale ${esc(x.vale.cod)} · falta ${num(x.saldoAntes)}${x.vale.obs ? ` · <small>${esc(x.vale.obs)}</small>` : ''}</span>
        <span class="ft-aj-acao"><small>descontar nesta semana</small>${inVal('vale-' + x.vale.id, x.aplicado || '', `placeholder="0,00" data-ft-c="vale" data-ft-id="${esc(g.id)}" data-ft-v="${esc(x.vale.id)}" ${bloq ? 'disabled' : ''}`)}</span></div>`);
    }
    return linhas.join('') || '<div class="muted ft-pequeno">Nenhum ajuste nesta semana.</div>';
  }

  // ================================================================ TELA: FECHAMENTO (modelo da planilha)
  // 3 abas iguais às abas da planilha: RECEBIMENTOS · PAGAMENTOS DA SEMANA · FECHAMENTO. Cada uma vira PDF.
  const dataLonga = d => (d || new Date()).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const rs = (c, zeroTraco = true) => c === 0 && zeroTraco ? '<span class="ft-rs">R$</span><span>-</span>' : `<span class="ft-rs">${c < 0 ? '-R$' : 'R$'}</span><span>${num(Math.abs(c))}</span>`;
  const dataRel = () => (st.fechada ? dataLonga(new Date(st.fechada.em)) : dataLonga());
  function cabPlanilha(titulo, data) { return `<div class="ft-pl-data">${esc(data)}${st.fechada ? '' : ' <small>(semana aberta: parcial)</small>'}</div><div class="ft-pl-tit">${titulo}</div>`; }
  function telaFechamento(calc) {
    const pode = podeEditar();
    if (!st.pdf) return `<div class="card ft-vazio"><p>Ainda não há prestações nesta semana.</p>${botao('Ir para a Prestação da semana', 'ir', { v: 'semana' }, 'primary')} ${botao('Semanas anteriores (PDF)', 'folha', { v: 'historico' })}</div>`;
    const fech = st.fechada, aba = ui.fechAba;
    const txtAb = textoAbertas(calc);
    const somaPct = st.socios.reduce((t, x) => t + Number(x.pct), 0);
    const P = N.relPagamentos(calc), R = N.relRecebimentos(calc);
    const acaoSemana = pode ? (fech ? botao('Começar próxima semana', 'folha', { v: 'novaSemana' }, 'primary ft-principal') : botao('Fechar semana', 'folha', { v: 'fechar' }, 'primary ft-principal')) : '';
    const topo = `<div class="ft-topo"><div class="ft-semana"><b>${N.rotuloSemana()}</b><span class="ft-selo ${fech ? 's-fechada' : 's-aberta'}">${fech ? 'FECHADA' : 'ABERTA'}</span></div>
        <div class="ft-topo-acoes">${botao('📄 PDF', 'folha', { v: 'relatorio', id: aba }, 'ft-principal')}${acaoSemana}${menuPontos('fech', [
          ['PDF com os 3 relatórios', 'folha', { v: 'relatorio', id: 'todos' }],
          ['Semanas anteriores (PDF)', 'folha', { v: 'historico' }],
          pode && ['Atualizar aprovações', 'sincronizar'],
          pode && !fech && ['Corrigir negativo guardado', 'folha', { v: 'neg' }],
          pode && fech && ['Reabrir semana', 'folha', { v: 'reabrir' }],
        ])}</div></div>
      ${chips([['recebimentos', `Recebimentos ${R.linhas.length}`], ['pagamentos', `Pagamentos ${P.linhas.length}`], ['fechamento', 'Fechamento']], aba, 'fech-aba')}
      ${!fech && txtAb && aba === 'fechamento' ? `<div class="ft-faixa ambar">⚠ Em aberto: ${txtAb}.</div>` : ''}
      ${Math.abs(somaPct - 100) > 1e-9 ? `<div class="ft-faixa erro">Os % dos sócios somam ${somaPct}%. Corrija em Cadastro › Configurações antes de fechar.</div>` : ''}
      ${faixasDinheiro()}`;
    const corpo = aba === 'pagamentos' ? abaPagamentos(calc, P) : aba === 'fechamento' ? abaFechamento(calc) : abaRecebimentos(calc, R);
    return topo + corpo + (fech ? proximaSemana() : '')
      + `<div class="ft-barra">${botao('📄 PDF', 'folha', { v: 'relatorio', id: aba })}${pode ? (fech ? botao('Começar próxima semana', 'folha', { v: 'novaSemana' }, 'primary') : botao('Fechar semana', 'folha', { v: 'fechar' }, 'primary')) : ''}</div>`;
  }
  function abaRecebimentos(calc, R) {
    const edita = !st.fechada && podeEditar();
    const linhas = R.linhas.map(l => {
      const acao = edita && l.situacao !== 'PAGO' ? botao('Receber', 'folha', { v: 'baixa', id: l.id }, 'btn-sm') : '';
      return `<div class="ft-pl-lin clicavel" data-ft-a="abrir-cob" data-ft-id="${esc(l.id)}">
        <span class="c-nome">${esc(MAI(l.nome))}</span><span class="c-val">${rs(l.valor)}</span>
        <span class="c-sit ${CLS_SIT[l.situacao] || ''}">${l.situacao}</span><span class="c-val forte">${rs(l.resta)}</span>
        <span class="c-val neg">${rs(l.adiantamento)}</span><span class="c-val pos">${rs(l.pago)}</span><span class="c-acao">${acao}</span></div>`;
    }).join('') || '<div class="ft-nada">Nenhuma prestação a receber nesta semana.</div>';
    return `<div class="ft-pl rec">${cabPlanilha('RECEBIMENTOS', dataRel())}
      <div class="ft-pl-cab"><span>SUPERVISOR</span><span>VALOR</span><span>SITUAÇÃO</span><span>RESTA PAGAR</span><span>ADIANTAMENTO</span><span>PAGO</span><span></span></div>
      ${linhas}
      <div class="ft-pl-tot"><span>TOTAL:</span><span class="c-val">${rs(R.total.valor)}</span><span>TOTAL:</span><span class="c-val">${rs(R.total.resta)}</span><span class="c-val neg">${rs(R.total.adiantamento)}</span><span class="c-val pos">${rs(R.total.pago)}</span><span></span></div></div>
      <p class="muted ft-pequeno">Diferença de até R$ 1,00 conta como PAGO. ADIANTAMENTO = dinheiro que o gerente já tinha mandado antes (não soma de novo no caixa). Cada recebimento lançado vai direto para o caixa. Clique numa linha para abrir a prestação.</p>`;
  }
  function acoesAvulso(a) {
    const pode = podeEditar(), fech = !!st.fechada;
    if (!pode || a.aprovadoAguardando || a.pago === true) return '';
    const m = 'av' + a.id;
    if (a.pago === false) return fech ? '' : botao('Enviar para aprovação', 'folha', { v: 'pagarAvulso', id: a.id }, 'btn-sm') + menuPontos(m, [['Remover', 'rm-avulso', { id: a.id }]]);
    if (a.pago === 'recusado') return botao('Reenviar', 'reenviar-avulso', { id: a.id }, 'btn-sm') + menuPontos(m, [['Voltar para em aberto', 'desfazer-pag-avulso', { id: a.id }], !fech && ['Remover', 'rm-avulso', { id: a.id }]]);
    // 'pendente'
    const falhou = !a.codigo || a.erro;
    return (falhou ? botao('Tentar de novo', 'reenviar-avulso', { id: a.id }, 'btn-sm') : '')
      + menuPontos(m, [['Cancelar o envio', 'desfazer-pag-avulso', { id: a.id }], !fech && ['Remover', 'rm-avulso', { id: a.id }]]);
  }
  function abaPagamentos(calc, P) {
    const fech = !!st.fechada, pode = podeEditar();
    const linhas = P.linhas.map(l => {
      let acao = '', marca = '';
      if (l.tipo === 'cobranca') {
        const cob = calc.cobs.find(c => c.id === l.id), ac = cob ? acerto(cob) : null;
        if (!fech && pode && l.situacao !== 'PAGO' && ac && ac.rotulo === 'Pagar') acao = botao('Pagar', 'folha', { v: 'baixa', id: l.id }, 'btn-sm');
        marca = (st.pendentes[l.id] || []).map(p => `<span class="ft-pend-lin">${num(p.valor)} ${chipPagamento(p, p.status)}${acoesPendente(l.id, p)}</span>`).join('');
      } else {
        const a = st.avulsos.find(x => mesmo(x.id, l.id));
        if (a) { acao = acoesAvulso(a); if (a.pago === 'pendente' || a.pago === 'recusado' || a.aprovadoAguardando) marca = chipPagamento(a, a.pago); }
      }
      const clic = l.tipo === 'cobranca' ? 'clicavel" data-ft-a="abrir-cob" data-ft-id="' + esc(l.id) : '';
      const pagoPor = l.pagoPor ? esc(MAI(l.pagoPor)) : (l.obs ? `<small>${esc(l.obs)}</small>` : '');
      return `<div class="ft-pl-lin ${clic}"><span class="c-nome">${esc(MAI(l.nome))}${l.tipo === 'cobranca' ? ' <small>prestação</small>' : ''}</span><span class="c-val">${rs(l.valor)}</span>
        <span class="c-sit ${CLS_SIT[l.situacao] || ''}">${l.situacao}</span><span class="c-txt${marca ? ' com-pend' : ''}">${pagoPor}${marca ? ' ' + marca : ''}</span><span class="c-acao">${acao}</span></div>`;
    }).join('') || '<div class="ft-nada">Nenhum pagamento nesta semana.</div>';
    const and = N.pagamentosEmAndamento().filter(x => x.status === 'pendente' && !x.aprovadoAguardando);
    return `${and.length ? `<div class="ft-faixa ambar">${and.length === 1 ? '1 pagamento aguardando' : `${and.length} pagamentos aguardando`} aprovação no Financeiro (${brl(and.reduce((t, x) => t + x.valor, 0))}). ${pode ? botao('Atualizar aprovações', 'sincronizar', null, 'btn-sm') : ''}</div>` : ''}
      <div class="ft-pl pag">${cabPlanilha('PAGAMENTOS', dataRel())}
      <div class="ft-pl-cab"><span>SUPERVISOR</span><span>VALOR</span><span>SITUAÇÃO</span><span>PAGO POR:</span><span></span></div>
      ${linhas}
      <div class="ft-pl-resumo"><div><span class="neg">TOTAL:</span>${rs(P.total.total)}</div><div><span class="neg">EM ABERTO</span>${rs(P.total.emAberto)}</div><div><span class="pos">PAGO</span>${rs(P.total.pago)}</div></div></div>
      ${fech || !pode ? '' : `<div class="ft-mov-cab"><span class="muted ft-pequeno">Prestações em que a empresa paga o gerente entram sozinhas. Juros, financeiro, retiradas etc.: use "+ Pagamento". Todo pagamento vai para o Financeiro aprovar.</span>${botao('+ Pagamento', 'folha', { v: 'avulso', x: 'saida' }, 'btn-sm')}</div>`}`;
  }
  function abaFechamento(calc) {
    const F = N.relFechamento(calc), fech = st.fechada, pode = podeEditar(), edita = !fech && pode;
    const data = dataRel();
    const ent = F.entradas.map(e => `<div class="ft-fc-lin"><span class="c-nome">${esc(MAI(e.nome))}</span><span class="c-val">${rs(e.valor)}</span><span class="c-txt">${esc(MAI(e.conta))}</span></div>`).join('') || '<div class="ft-nada">Nada recebido ainda.</div>';
    const sai = F.saidas.map(x => `<div class="ft-fc-lin"><span class="c-txt">${esc(MAI(x.conta))}</span><span class="c-nome">${esc(MAI(x.nome))}</span><span class="c-val">${rs(x.valor)}</span></div>`).join('') || '<div class="ft-nada">Nenhuma saída paga.</div>';
    const cor = v => v < 0 ? 'neg' : 'pos';
    const avulsas = st.avulsos.filter(a => a.tipo === 'entrada');
    const linhaAv = a => a.estorno
      ? `<span>${esc(a.descricao)} ${num(a.valor)} ${chipEstorno(a)}${pode ? ` <button type="button" class="ft-link" data-ft-a="estorno-avulso-de-novo" data-ft-id="${esc(a.id)}">tentar de novo</button>` : ''}</span>`
      : `<span>${esc(a.descricao)} ${num(a.valor)} ${chipCaixa(a)}${pode && a.caixa && a.caixa !== 'ok' ? ` <button type="button" class="ft-link" data-ft-a="caixa-avulso-de-novo" data-ft-id="${esc(a.id)}">tentar de novo</button>` : ''}${edita ? ` <button type="button" class="ft-link" data-ft-a="rm-avulso" data-ft-id="${esc(a.id)}">remover</button>` : ''}</span>`;
    return `<div class="ft-fc">
      <div class="ft-fc-col"><div class="ft-fc-tit">ENTRADAS</div><div class="ft-fc-cab"><span>SUPERVISOR</span><span>VALOR</span><span>RECEBIDO POR:</span></div>${ent}
        <div class="ft-fc-tot pos">${rs(F.totalEntradas, false)}</div>
        ${avulsas.length ? `<div class="ft-fc-av">${avulsas.map(linhaAv).join('')}</div>` : ''}
        ${edita ? botao('+ Entrada avulsa', 'folha', { v: 'avulso', x: 'entrada' }, 'btn-sm ghost') : ''}</div>
      <div class="ft-fc-col"><div class="ft-fc-tit">SAÍDAS</div><div class="ft-fc-cab"><span>PAGO POR:</span><span>SUPERVISOR</span><span>VALOR</span></div>${sai}
        <div class="ft-fc-tot"><span class="neg">R$</span> ${num(F.totalSaidas)}</div>
        ${fech ? '' : `<button type="button" class="ft-link" data-ft-a="fech-aba" data-ft-v="pagamentos">pagamentos em aberto e aguardando aprovação ficam em Pagamentos ›</button>`}</div>
      <div class="ft-fc-col painel"><div class="ft-fc-tit">FECHAMENTO</div><div class="ft-fc-data">${esc(data)}${fech ? '' : ' <small>(semana aberta: parcial)</small>'}</div>
        <div class="ft-fc-kv"><span class="azul">SALDO TOTAL:</span><b class="${cor(F.saldoTotal)}">${rs(F.saldoTotal, false)}</b></div>
        <div class="ft-fc-kv"><span class="neg">NEGATIVO SEMANA PASSADA</span><b>${rs(F.negativoAnterior, false)}</b></div>
        <div class="ft-fc-kv"><span class="azul">SALDO REAL:</span><b class="${cor(F.saldoReal)}">${rs(F.saldoReal, false)}</b></div>
        ${F.divisao.map(d => `<div class="ft-fc-socio"><b>${esc(MAI(d.nome))}</b><span class="pos">${rs(d.valor, false)}</span><span class="pos">${d.pct}%</span></div>`).join('')}
        ${F.saldoReal < 0 ? `<div class="ft-nota">Saldo real negativo: não divide; ${brl(-F.saldoReal)} fica guardado para as próximas semanas.</div>` : F.saldoReal === 0 ? '<div class="ft-nota">Saldo real zerado: nada a dividir.</div>' : ''}
        <div class="ft-fc-sub pos">SALDOS</div>
        <div class="ft-fc-saldos"><span>NOME</span><span>RECEBIMENTOS</span><span>PAGAMENTOS</span><span>TOTAL</span>
          ${F.saldos.map(x => `<span class="c-n">${esc(MAI(x.nome))}</span><span class="c-val">${rs(x.recebimentos)}</span><span class="c-val">${rs(x.pagamentos)}</span><span class="c-val ${x.total < 0 ? 'neg' : 'pos'}">${rs(x.total)}</span>`).join('')}</div>
        <div class="ft-fc-kv menor"><span>NEGATIVO SEMANA PASSADA <small class="muted">(vai para a próxima semana)</small></span><b class="neg">${rs(F.negativoNovo)}</b></div>
        <div class="ft-fc-kv menor"><span>DEVENDO A BSX HOJE</span><b>${rs(F.devendoBsx)}${edita ? ` <button type="button" class="ft-link" data-ft-a="folha" data-ft-v="devendo" aria-label="editar">✎</button>` : ''}</b></div>
      </div></div>`;
  }
  function proximaSemana() {
    const p = st.fechada.proxima;
    const saindo = id => N.saiNaProxima(id);
    const sp = Object.entries(p.semanaPassada).filter(([id]) => !saindo(id)), sai = Object.entries(p.semanaPassada).filter(([id]) => saindo(id));
    const dv = Object.entries(p.dividas).filter(([, v]) => v);
    return `<div class="card"><h3>Vai para a próxima semana</h3>
      ${sp.length ? sp.map(([id, v]) => `<div class="ft-lin"><span>Semana passada · ${esc((N.gerente(id) || {}).nome || id)}</span><b class="${v < 0 ? 'neg' : ''}">${num(v)}${v < 0 ? ' <small>(a favor do gerente)</small>' : ''}</b></div>`).join('') : '<div class="muted">Nenhum saldo em aberto.</div>'}
      ${sai.map(([id, v]) => `<div class="ft-lin"><span>${esc((N.gerente(id) || {}).nome || id)} sai (fica inativo)</span><b>${num(v)} <small>fica guardado</small></b></div>`).join('')}
      ${dv.map(([id, v]) => `<div class="ft-lin"><span>Dívida da sociedade · ${esc(((st.redes.find(r => r.id === id) || N.gerente(id)) || {}).nome || id)}</span><b>${num(v)}</b></div>`).join('')}
      <div class="ft-lin"><span>Negativo guardado</span><b>${num(p.negativoAnterior)}</b></div>
      ${st.fechada.valesDebitados.length ? `<div class="ft-lin"><span>Vales baixados</span><b>${st.fechada.valesDebitados.map(d => `${esc((st.vales.find(v => v.id === d.valeId) || {}).cod || d.valeId)} −${num(d.valor)}`).join(' · ')}</b></div>` : ''}</div>`;
  }

  // ================================================================ TELA: VALES
  const corProg = pct => pct < 25 ? 'pr-r' : pct < 75 ? 'pr-a' : 'pr-v';
  function telaVales(calc) {
    const pode = podeEditar();
    const abertos = st.vales.filter(v => !v.quitado), falta = abertos.reduce((t, v) => t + v.saldo, 0);
    const b = ui.valeBusca.trim().toUpperCase();
    const vis = st.vales.filter(v => (ui.valeFiltro === 'abertos' ? !v.quitado : v.quitado) && (!ui.valeGer || v.gerenteId === ui.valeGer)
      && (!b || (v.cod + ' ' + v.obs + ' ' + ((N.gerente(v.gerenteId) || {}).nome || '')).toUpperCase().includes(b)));
    const aplicado = v => Object.entries(st.lanc).filter(([gid]) => calc.res[gid]).reduce((t, [, l]) => t + ((l.valesAplicados || {})[v.id] || 0), 0);
    const linhas = vis.map(v => {
      const pct = v.valor ? Math.round((1 - v.saldo / v.valor) * 100) : 100, ap = st.fechada ? 0 : aplicado(v);
      return `<div class="ft-item" data-ft-a="abrir-vale" data-ft-id="${esc(v.id)}">
        <div class="ft-c1"><b>${esc((N.gerente(v.gerenteId) || {}).nome || v.gerenteId)} · ${esc(v.cod)}</b>${ap ? `<small>↳ nesta semana −${num(ap)} (baixa ao fechar)</small>` : ''}</div>
        <div class="ft-c2"><span><b>${num(v.saldo)}</b> <small class="muted">de ${num(v.valor)}</small></span></div>
        <div class="ft-c3"><span class="ft-barra-prog ${corProg(pct)}"><i style="width:${pct}%"></i></span><small>${pct}%</small></div>
        <div class="ft-c4"><small class="muted">${esc(v.obs)}</small></div></div>`;
    }).join('');
    return `<div class="ft-topo"><div class="ft-semana"><b>${abertos.length} vale(s) em aberto · faltam ${brl(falta)}</b></div>
        <div class="ft-topo-acoes">${pode ? botao('+ Novo vale', 'folha', { v: 'novoVale' }, 'primary ft-principal') : ''}</div></div>
      <div class="card ft-card-lista"><div class="ft-filtros">${chips([['abertos', `Em aberto ${abertos.length}`], ['quitados', `Quitados ${st.vales.length - abertos.length}`]], ui.valeFiltro, 'vf')}
        <select class="ft-in" data-ft-c="valeGer" data-ft-k="valeGer"><option value="">Todos os gerentes</option>${[...new Set(st.vales.map(v => v.gerenteId))].map(id => `<option value="${esc(id)}" ${ui.valeGer === id ? 'selected' : ''}>${esc((N.gerente(id) || {}).nome || id)}</option>`).join('')}</select>
        <input type="search" class="ft-in ft-busca" placeholder="buscar código / obs" data-ft-c="valeBusca" data-ft-k="valeBusca" value="${esc(ui.valeBusca)}"></div>
      ${lista(['Gerente · vale', 'Falta', 'Pago', 'Como vai pagar'], linhas, ui.valeFiltro === 'abertos' ? 'Nenhum vale em aberto.' : 'Nenhum vale quitado.')}
      <p class="muted ft-pequeno" style="padding:0 14px 12px">O desconto de cada semana se escolhe na prestação do gerente e só baixa do vale quando a semana é fechada.</p></div>
      <div class="ft-barra">${pode ? botao('+ Novo vale', 'folha', { v: 'novoVale' }, 'primary') : ''}</div>`;
  }
  function gavetaVale() {
    const v = st.vales.find(x => x.id === ui.gaveta.id);
    if (!v) { ui.gaveta = null; return ''; }
    const pct = v.valor ? Math.round((1 - v.saldo / v.valor) * 100) : 100;
    const corpo = `<div class="ft-bloco"><div class="ft-lin"><span>Falta</span><b>${brl(v.saldo)}</b></div><div class="ft-lin"><span>Valor do vale</span><b>${brl(v.valor)}</b></div>
        <span class="ft-barra-prog grande ${corProg(pct)}"><i style="width:${pct}%"></i></span><small>${pct}% pago</small>
        <div class="ft-lin"><span>Como vai pagar</span><b>${esc(v.obs || '—')}</b></div><div class="ft-lin"><span>Período</span><b>${esc(v.periodo || '—')}</b></div></div>
      <div class="ft-bloco"><div class="ft-bloco-tit">Histórico</div><ul class="ft-hist">${(v.log || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
    const fech = !!st.fechada, pode = podeEditar(), semDesconto = !N.valeTeveDesconto(v);
    const menu = fech || !pode ? '' : menuPontos('vale', [
      semDesconto && ['Corrigir valor', 'folha', { v: 'corrigirVale', id: v.id }],
      semDesconto && ['Excluir vale', 'folha', { v: 'excluirVale', id: v.id }],
      v.quitadoManual && ['Desfazer quitação', 'desfazer-quitacao', { id: v.id }],
    ]);
    return gavetaHtml({ titulo: `${(N.gerente(v.gerenteId) || {}).nome || ''} · vale ${v.cod}`, sub: v.quitado ? 'QUITADO' : 'em aberto', corpo, menu,
      principal: !pode ? '<span class="muted ft-pequeno">Só consulta.</span>' : fech ? '<span class="muted ft-pequeno">Semana fechada: mudanças no vale só na próxima semana.</span>' : v.quitado ? '' : botao('Quitar vale', 'folha', { v: 'quitar', id: v.id }, 'primary ft-grande') });
  }

  // ================================================================ TELA: CADASTRO
  function telaCadastro(calc) {
    const pode = podeEditar();
    const abas = `<div class="ft-topo"><div>${chips([['gerentes', 'Gerentes'], ['config', 'Configurações']], ui.cadAba, 'cad-aba')}</div>
      <div class="ft-topo-acoes">${ui.cadAba === 'gerentes' && pode ? botao('+ Novo gerente', 'novo-ger', null, 'primary ft-principal') : ''}</div></div>`;
    if (ui.cadAba === 'config') return abas + telaConfig();
    const b = ui.cadBusca.trim().toUpperCase();
    const ativos = st.gerentes.filter(g => g.ativo !== false), inativos = st.gerentes.filter(g => g.ativo === false);
    const vis = (ui.cadFiltro === 'ativos' ? ativos : inativos).filter(g => !b || g.nome.toUpperCase().includes(b)).sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));
    const linhas = vis.map(g => {
      const cob = N.cobrancaDe(calc, g.id);
      const div = cob && cob.sociedadeCfg && cob.dividaAtual ? ` · dívida ${num(cob.dividaAtual)}` : '';
      return `<div class="ft-item" data-ft-a="abrir-ger" data-ft-id="${esc(g.id)}"><div class="ft-c1"><b>${esc(g.nome)}</b><small>${esc(g.blocoPdf ? 'PDF: ' + g.blocoPdf + (g.loginsPdf ? ' (' + g.loginsPdf.join(', ') + ')' : '') : 'sem bloco no PDF')}</small></div>
        <div class="ft-c2 ft-texto">${esc(resumoAcordo(g))}${div}</div>
        <div class="ft-c3">${g.ativo === false ? `<span class="ft-selo s-zerado">INATIVO</span>${g.saldoInicial ? `<small>guardado ${num(g.saldoInicial)}${g.saldoAConfirmar ? ' (conferir)' : ''}</small>` : ''}` : g.inativarNaProxima ? '<span class="ft-selo s-parcial">SAI NA PRÓXIMA</span>' : '<span class="ft-selo s-pago">ATIVO</span>'}</div><div class="ft-c4"></div></div>`;
    }).join('');
    return abas + `<div class="card ft-card-lista"><div class="ft-filtros">${chips([['ativos', `Ativos ${ativos.length}`], ['inativos', `Inativos ${inativos.length}`]], ui.cadFiltro, 'cad-filtro')}
      <input type="search" class="ft-in ft-busca" placeholder="buscar" data-ft-c="cadBusca" data-ft-k="cadBusca" value="${esc(ui.cadBusca)}"></div>
      ${lista(['Gerente', 'Como ganha', 'Situação', ''], linhas)}</div>
      <div class="ft-barra">${pode ? botao('+ Novo gerente', 'novo-ger', null, 'primary') : ''}</div>`;
  }
  function blocosPdf() { return Object.keys(st.pdf || {}); }
  function abrirGerente(id, secao) {
    const g = id ? N.gerente(id) : null;
    const base = g ? clone(g) : { id: '', nome: '', ativo: true, blocoPdf: '', plano: 'personalizado', supervisor: { pct: 0, base: 'liquido_menos_despesas' }, logins: [], despesas: [] };
    const rede = g ? N.redeDe(g.id) : null;
    base._redeId = rede ? rede.id : '';
    base._redePct = g && g.rede && g.rede.pct ? g.rede.pct : 0;
    base._divida = g && g.sociedade ? (st.dividas[g.id] || 0) : 0;
    ui.rascunho = { g: base, orig: JSON.stringify(base), novo: !g };
    ui.gaveta = { tipo: 'ger', id: id || '', secao: secao || 'ganha' };
  }
  function gavetaGer() {
    const R = ui.rascunho; if (!R) { ui.gaveta = null; return ''; }
    const g = R.g, s = g.supervisor || (g.supervisor = {});
    const pode = podeEditar(), dis = pode ? '' : ' disabled';
    const mudou = JSON.stringify(g) !== R.orig;
    const blocos = blocosPdf(); if (g.blocoPdf && !blocos.includes(g.blocoPdf)) blocos.push(g.blocoPdf);
    const loginsBloco = ((st.pdf || {})[g.blocoPdf] || []).map(l => l.login);
    // prévia desta semana com o rascunho
    let previa = '';
    try {
      const gp = clone(g); gp.rede = g._redeId && g._redePct ? { id: g._redeId, pct: g._redePct } : (g._redeId ? { id: g._redeId } : undefined);
      const r = N.previewGerente(gp);
      previa = g.sociedade ? `Nesta semana: resultado antes de dividir <b>${brl(r.totalEmpresa)}</b>` : `Nesta semana: ${valorTexto(r.totalImagemGerente)}`;
    } catch (e) { previa = ''; }
    const secao = (id, tit, resumo, corpo) => `<div class="ft-sanfona ${ui.gaveta.secao === id ? 'on' : ''}"><button type="button" class="ft-sanfona-cab" data-ft-a="secao" data-ft-v="${id}"><b>${ui.gaveta.secao === id ? '▾' : '▸'} ${tit}</b><small>${resumo}</small></button>${ui.gaveta.secao === id ? `<div class="ft-sanfona-corpo">${corpo}</div>` : ''}</div>`;
    const rIn = (k, val, t = 'text', extra = '') => `<input type="text" ${t === 'money' || t === 'pct' ? 'inputmode="decimal"' : ''} class="ft-in ${t === 'money' || t === 'pct' ? 'num' : ''}" data-ft-r="${esc(k)}" data-ft-t="${t}" data-ft-k="r-${esc(k)}" value="${t === 'money' ? (val ? num(val) : '') : esc(val ?? '')}" ${extra}${dis}>`;
    const planoSel = `<select class="ft-in" data-ft-r="plano" data-ft-t="plano" data-ft-k="r-plano"${dis}>${Object.entries(N.PLANOS).map(([k, p]) => `<option value="${k}" ${g.plano === k ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>`;
    const ganha = `${campo('Modelo', planoSel, 'escolher um modelo preenche os campos; depois tudo pode ser ajustado')}
      ${g.sociedade ? `<div class="ft-campos">${campo('% do sócio', rIn('sociedade.pct', g.sociedade.pct, 'pct'))}${campo('Dívida guardada hoje', rIn('_divida', g._divida, 'money'))}</div>
        ${campo('Dívida da semana negativa', `<select class="ft-in" data-ft-r="sociedade.dividaSobre" data-ft-t="text" data-ft-k="r-dsobre"${dis}><option value="enviado" ${g.sociedade.dividaSobre !== 'resultado' ? 'selected' : ''}>50% do que a empresa mandou (−1.013 → 506,50)</option><option value="resultado" ${g.sociedade.dividaSobre === 'resultado' ? 'selected' : ''}>50% do resultado, somando o adiantamento (−1.218 → 609,00)</option></select>`, 'pergunta em aberto: qual dos dois?')}`
        : `<label class="ft-check"><input type="checkbox" data-ft-r="escalonado" data-ft-t="bool" data-ft-k="r-esc" ${s.escalonado ? 'checked' : ''}${dis}> Escalonado pela produção</label>
        <div class="ft-campos">${s.escalonado ? campo('% com faixa', rIn('supervisor.pctComFaixa', s.pctComFaixa, 'pct')) + campo('% abaixo de R$ 5 mil', rIn('supervisor.pctSemFaixa', s.pctSemFaixa, 'pct')) : campo('% do gerente', rIn('supervisor.pct', s.pct, 'pct'))}
          ${campo('Ajuda fixa por semana', rIn('supervisor.ajudaFixa', s.ajudaFixa, 'money'))}</div>
        <div class="ft-radio"><span>Base da comissão</span>
          <label><input type="radio" name="ftBase" data-ft-r="supervisor.base" data-ft-t="text" value="liquido_menos_despesas" data-ft-k="r-base1" ${s.base !== 'liquido' ? 'checked' : ''}${dis}> Líquido − despesas <small>tira corretores e despesas marcadas</small></label>
          <label><input type="radio" name="ftBase" data-ft-r="supervisor.base" data-ft-t="text" value="liquido" data-ft-k="r-base2" ${s.base === 'liquido' ? 'checked' : ''}${dis}> Direto no líquido <small>despesas não diminuem a comissão</small></label></div>`}`;
    const nLog = (g.logins || []).length, nCor = (g.logins || []).filter(l => l.pct > 0).length;
    const tabs = st.tabelas.filter(t => t.id !== 'escalonado');
    const logins = `${(g.logins || []).map((l, i) => `<div class="ft-login"><input type="text" class="ft-in" data-ft-r="logins.${i}.login" data-ft-t="text" data-ft-k="r-l${i}" value="${esc(l.login)}" placeholder="login no PDF"${dis}>
        <span class="ft-pct">${rIn(`logins.${i}.pct`, l.pct, 'pct')}%</span>
        <button type="button" class="ft-link" data-ft-a="mais-login" data-ft-v="${i}">${ui.gaveta.maisLogin === i ? 'menos' : 'mais'}</button>
        ${pode ? `<button type="button" class="ft-link" data-ft-a="rm-login" data-ft-v="${i}">remover</button>` : ''}
        ${ui.gaveta.maisLogin === i ? `<div class="ft-login-mais">${campo('Apelido na imagem', rIn(`logins.${i}.apelido`, l.apelido))}${campo('Ajuda por faixa', `<select class="ft-in" data-ft-r="logins.${i}.tabelaAjudaId" data-ft-t="text" data-ft-k="r-lt${i}"${dis}><option value="">nenhuma</option>${tabs.map(t => `<option value="${esc(t.id)}" ${l.tabelaAjudaId === t.id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select>`)}</div>` : ''}</div>`).join('') || '<div class="muted ft-pequeno">Sem corretores: todos os logins do bloco são do gerente.</div>'}
      ${pode ? botao('+ Login', 'add-login', null, 'btn-sm') : ''}`;
    const desp = `${(g.despesas || []).map((d, i) => `<div class="ft-desp"><input type="text" class="ft-in" data-ft-r="despesas.${i}.nome" data-ft-t="text" data-ft-k="r-dn${i}" value="${esc(d.nome)}" placeholder="descrição"${dis}>
        ${rIn(`despesas.${i}.valor`, d.valor, 'money')}
        <select class="ft-in" data-ft-r="despesas.${i}.freq" data-ft-t="text" data-ft-k="r-df${i}"${dis}><option value="semanal" ${d.freq === 'semanal' ? 'selected' : ''}>toda semana</option><option value="mensal" ${d.freq !== 'semanal' ? 'selected' : ''}>todo mês, dia</option></select>
        ${d.freq !== 'semanal' ? `<input type="text" class="ft-in ft-dias" data-ft-r="despesas.${i}.dias" data-ft-t="dias" data-ft-k="r-dd${i}" value="${(d.dias || []).join(', ')}" placeholder="20"${dis}>` : ''}
        <label class="ft-check"><input type="checkbox" data-ft-r="despesas.${i}.abateBase" data-ft-t="bool" data-ft-k="r-da${i}" ${d.abateBase !== false && s.base !== 'liquido' ? 'checked' : ''} ${s.base === 'liquido' || !pode ? 'disabled' : ''}> desconta da base</label>
        <label class="ft-check"><input type="checkbox" data-ft-r="despesas.${i}.ativa" data-ft-t="bool" data-ft-k="r-dt${i}" ${d.ativa !== false ? 'checked' : ''}${dis}> ativa</label>
        ${pode ? `<button type="button" class="ft-link" data-ft-a="rm-desp" data-ft-v="${i}">remover</button>` : ''}</div>`).join('') || '<div class="muted ft-pequeno">Nenhuma despesa fixa.</div>'}
      ${pode ? botao('+ Despesa', 'add-desp', null, 'btn-sm') : ''}`;
    const redeAtual = st.redes.find(x => x.id === g._redeId);
    const ehResp = redeAtual && redeAtual.responsavel === g.id;
    const rede = `${campo('Faz parte de', `<select class="ft-in" data-ft-r="_redeId" data-ft-t="text" data-ft-k="r-rede"${dis}><option value="">nenhuma</option>${st.redes.map(x => `<option value="${esc(x.id)}" ${g._redeId === x.id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select>`)}
      ${g._redeId && !ehResp ? campo('% para o responsável', rIn('_redePct', g._redePct, 'pct'), 'sai da imagem do gerente; a empresa cobra junto da rede') : ''}
      ${ehResp ? '<div class="ft-nota">É o responsável desta rede: a cobrança da rede sai no nome dele.</div>' : ''}`;
    const resumoRede = redeAtual ? `${redeAtual.nome}${ehResp ? ' (responsável)' : g._redePct ? ` · ${g._redePct}%` : ''}` : 'não faz parte';
    const nDesp = (g.despesas || []).length;
    const topo = `<div class="ft-gaveta-topo">
      ${linhaSituacaoGer(R)}
      ${avisoAtivoRede(R)}
      <div class="ft-campos">${campo('Nome', rIn('nome', g.nome))}
        ${campo('Nome no PDF', `<select class="ft-in" data-ft-r="blocoPdf" data-ft-t="text" data-ft-k="r-bloco"${dis}><option value="">nenhum</option>${blocos.map(b => `<option value="${esc(b)}" ${b === g.blocoPdf ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`)}</div>
      ${g.blocoPdf ? `<label class="ft-check"><input type="checkbox" data-ft-r="_soAlguns" data-ft-t="bool" data-ft-k="r-so" ${g.loginsPdf ? 'checked' : ''}${dis}> usar só alguns logins deste bloco</label>
        ${g.loginsPdf ? `<div class="ft-logins-pdf">${loginsBloco.map(l => `<label class="ft-check"><input type="checkbox" data-ft-r="_lpdf" data-ft-t="lpdf" value="${esc(l)}" data-ft-k="r-lp-${esc(l)}" ${g.loginsPdf.includes(l) ? 'checked' : ''}${dis}> ${esc(l)}</label>`).join('')}</div>` : ''}` : ''}
      ${(g.extrasPdf || []).map(x => `<div class="ft-nota">Também usa do bloco ${esc(x.bloco)}: ${esc((x.logins || []).join(', '))}</div>`).join('')}
      ${previa ? `<div class="ft-previa">${previa}</div>` : ''}</div>`;
    const corpo = secao('ganha', 'Como ele ganha', esc(resumoAcordo(g)), ganha)
      + secao('logins', 'Logins e corretores', `${nLog} login(s) · ${nCor} com %`, logins)
      + secao('despesas', 'Despesas fixas', nDesp ? `${nDesp} despesa(s)` : 'nenhuma', desp)
      + secao('rede', 'Rede', esc(resumoRede), rede);
    const aviso = !pode ? '<div class="ft-alerta dentro">Só consulta: você não tem permissão para mudar o cadastro.</div>'
      : st.fechada ? '<div class="ft-alerta dentro">Semana fechada: o cadastro só muda depois de "Começar próxima semana" (ou reabrindo esta).</div>' : '';
    return gavetaHtml({ titulo: R.novo ? 'Novo gerente' : g.nome, topo: aviso + topo, corpo, largura: 'larga',
      principal: st.fechada || !pode ? '' : mudou ? botao('Salvar', 'salvar-ger', null, 'primary ft-grande') : '<span class="muted ft-pequeno">Sem alterações.</span>',
      menu: mudou && pode ? botao('Desfazer alterações', 'cancelar-ger', null, 'ghost btn-sm') : '' });
  }
  function avisoAtivoRede(R) {
    const g = R.g, o = JSON.parse(R.orig);
    return o._redeId !== g._redeId && !R.novo && N.temMovimento(g.id) ? '<div class="ft-alerta">Ele tem movimento nesta semana: mudar de rede só a partir da próxima semana.</div>' : '';
  }
  // Situação do gerente: ATIVO / SAI NA PRÓXIMA SEMANA / INATIVO, com o botão para mudar
  function linhaSituacaoGer(R) {
    const g = R.novo ? null : N.gerente(R.g.id);
    if (!g) return '';
    const edita = !st.fechada && podeEditar();
    let sl, acao = '', nota;
    if (g.ativo === false) {
      sl = '<span class="ft-selo s-zerado">INATIVO</span>';
      nota = `Fora das prestações e dos relatórios.${g.saldoInicial ? ` Saldo guardado: <b>${brl(g.saldoInicial)}</b>${g.saldoAConfirmar ? ' (a conferir)' : ''}; se voltar, entra como Semana passada.` : ''}`;
      if (edita) acao = botao('Reativar', 'reativar', { id: g.id }, 'btn-sm');
    } else if (g.inativarNaProxima) {
      sl = '<span class="ft-selo s-parcial">SAI NA PRÓXIMA SEMANA</span>';
      nota = 'Continua nesta semana porque já tem movimento.';
      if (edita) acao = botao('Cancelar', 'cancelar-inativacao', { id: g.id }, 'btn-sm ghost');
    } else {
      sl = '<span class="ft-selo s-pago">ATIVO</span>';
      nota = 'Inativo sai das prestações e dos relatórios.';
      if (edita) acao = botao('Inativar gerente', 'folha', { v: 'inativar', id: g.id }, 'btn-sm');
    }
    return `<div class="ft-situacao">${sl}<small class="muted">${nota}</small>${acao}</div>`;
  }
  function telaConfig() {
    const pode = podeEditar(), dis = pode && !st.fechada ? '' : ' disabled';
    const somaPct = st.socios.reduce((t, s) => t + Number(s.pct), 0), okPct = Math.abs(somaPct - 100) < 1e-9;
    return `<div class="ft-grid2">
      <div class="card ft-card-lista"><div class="ft-card-cab"><h3>Redes</h3>${pode ? botao('+ Nova rede', 'nova-rede', null, 'btn-sm') : ''}</div>
        ${lista(['Rede', 'Responsável', 'Sociedade', ''], st.redes.map(r => `<div class="ft-item" data-ft-a="abrir-rede" data-ft-id="${esc(r.id)}"><div class="ft-c1"><b>${esc(r.nome)}</b><small>${r.gerencias.map(nomeCurto).join(' + ') || 'sem membros'}</small></div><div class="ft-c2 ft-texto">${esc((N.gerente(r.responsavel) || {}).nome || '—')}</div><div class="ft-c3">${r.sociedade ? `<span class="ft-selo s-azul">SOCIEDADE ${r.sociedade.pct}%</span>` : '—'}</div><div class="ft-c4"></div></div>`).join(''))}</div>
      <div class="card ft-card-lista"><div class="ft-card-cab"><h3>Tabelas de faixas</h3></div>
        ${lista(['Tabela', 'Faixas', '', ''], st.tabelas.map(t => `<div class="ft-item" data-ft-a="abrir-faixa" data-ft-id="${esc(t.id)}"><div class="ft-c1"><b>${esc(t.nome)}</b></div><div class="ft-c2 ft-texto">${t.faixas.length} faixas</div><div class="ft-c3"></div><div class="ft-c4"></div></div>`).join(''))}</div>
      <div class="card"><div class="ft-card-cab"><h3>Sócios</h3><span class="ft-selo ${okPct ? 's-pago' : 's-erro'}">${somaPct}% ${okPct ? '✓' : '— precisa dar 100%'}</span></div>
        ${st.socios.map((s, i) => `<div class="ft-lin"><span>${esc(s.nome)}</span><span class="ft-pct"><input type="text" inputmode="decimal" class="ft-in num" data-ft-c="socio" data-ft-v="${i}" data-ft-k="socio-${i}" value="${esc(s.pct)}"${dis}>%</span></div>`).join('')}
        <small class="muted">Só divide quando o saldo real da semana é positivo.</small></div>
      <div class="card"><div class="ft-card-cab"><h3>Contas</h3></div>
        ${st.contas.map((c, i) => `<div class="ft-lin"><span>${esc(c)}</span>${pode ? `<button type="button" class="ft-link" data-ft-a="rm-conta" data-ft-v="${i}">remover</button>` : ''}</div>`).join('') || '<div class="muted ft-pequeno">Nenhuma conta.</div>'}
        ${pode ? `<div class="ft-add"><input type="text" class="ft-in" placeholder="nova conta" data-ft-k="novaConta">${botao('+ Conta', 'add-conta', null, 'btn-sm')}</div>` : ''}</div>
      <div class="card"><div class="ft-card-cab"><h3>Mensagem do WhatsApp</h3></div>
        <textarea class="ft-in ft-msg" data-ft-c="msg" data-ft-k="msg" rows="4"${pode ? '' : ' disabled'}>${esc(st.mensagemModelo)}</textarea><small class="muted">O @ fica para você marcar a pessoa no grupo.</small></div>
    </div>`;
  }
  function gavetaRede() {
    const R = ui.rascRede; if (!R) { ui.gaveta = null; return ''; }
    const r = R.r, mudou = JSON.stringify(r) !== R.orig, pode = podeEditar(), dis = pode ? '' : ' disabled';
    const corpo = `${campo('Nome', `<input type="text" class="ft-in" data-ft-rr="nome" data-ft-k="rr-nome" value="${esc(r.nome)}"${dis}>`)}
      ${campo('Responsável (a cobrança sai no nome dele)', `<select class="ft-in" data-ft-rr="responsavel" data-ft-k="rr-resp"${dis}><option value="" ${r.responsavel ? '' : 'selected'}>escolha…</option>${st.gerentes.filter(g => g.ativo !== false).map(g => `<option value="${esc(g.id)}" ${r.responsavel === g.id ? 'selected' : ''}>${esc(g.nome)}</option>`).join('')}</select>`)}
      <label class="ft-check"><input type="checkbox" data-ft-rr="_soc" data-ft-k="rr-soc" ${r.sociedade ? 'checked' : ''}${dis}> Sociedade (divide o resultado da rede)</label>
      ${r.sociedade ? `<div class="ft-campos">${campo('% do sócio', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-rr="_socPct" data-ft-k="rr-pct" value="${esc(r.sociedade.pct)}"${dis}>`)}${campo('Dívida guardada hoje', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-rr="_divida" data-ft-k="rr-div" value="${num(R.divida)}"${dis}>`)}</div>` : ''}
      <div class="ft-bloco"><div class="ft-bloco-tit">Membros</div>${r.gerencias.map(id => `<div class="ft-lin"><span>${esc((N.gerente(id) || {}).nome || id)}${id === r.responsavel ? ' <small>(responsável)</small>' : ''}</span></div>`).join('') || '<div class="muted">Nenhum. O responsável entra como primeiro membro ao salvar.</div>'}<small class="muted">Para incluir ou tirar alguém, use a ficha do gerente (seção Rede).</small></div>`;
    return gavetaHtml({ titulo: R.novo ? 'Nova rede' : r.nome, corpo, topo: st.fechada ? '<div class="ft-alerta dentro">Semana fechada: mudanças só na próxima semana.</div>' : '',
      principal: st.fechada || !pode ? '' : (mudou || R.novo || R.dividaMudou) ? botao('Salvar', 'salvar-rede', null, 'primary ft-grande') : '<span class="muted ft-pequeno">Sem alterações.</span>' });
  }
  function gavetaFaixa() {
    const R = ui.rascFaixa; if (!R) { ui.gaveta = null; return ''; }
    const mudou = JSON.stringify(R.t) !== R.orig, pode = podeEditar(), dis = pode ? '' : ' disabled';
    const corpo = `<div class="ft-faixas-cab"><span>A partir de (produção)</span><span>Ajuda</span><span></span></div>
      ${R.t.faixas.map((f, i) => `<div class="ft-faixas-lin"><input type="text" inputmode="decimal" class="ft-in num" data-ft-ff="${i}.min" data-ft-k="ff-${i}-min" value="${num(f.min)}"${dis}><input type="text" inputmode="decimal" class="ft-in num" data-ft-ff="${i}.valor" data-ft-k="ff-${i}-v" value="${num(f.valor)}"${dis}>${pode ? `<button type="button" class="ft-link" data-ft-a="rm-faixa" data-ft-v="${i}">remover</button>` : '<span></span>'}</div>`).join('')}
      ${pode ? botao('+ Faixa', 'add-faixa', null, 'btn-sm') : ''}
      ${R.t.id === 'escalonado' ? '<p class="muted ft-pequeno">Produção a partir de R$ 5.000,00 entra na faixa; abaixo disso a comissão é de 15%.</p>' : ''}`;
    return gavetaHtml({ titulo: R.t.nome, corpo, topo: st.fechada ? '<div class="ft-alerta dentro">Semana fechada: mudanças só na próxima semana.</div>' : '',
      principal: st.fechada || !pode ? '' : mudou ? botao('Salvar', 'salvar-faixa', null, 'primary ft-grande') : '<span class="muted ft-pequeno">Sem alterações.</span>' });
  }

  // ================================================================ GAVETAS / FOLHAS
  function camadaGaveta(calc) {
    if (!ui.gaveta) return '';
    const f = ({ cob: gavetaCob, vale: gavetaVale, ger: gavetaGer, rede: gavetaRede, faixa: gavetaFaixa })[ui.gaveta.tipo];
    return f ? f(calc) : '';
  }
  const chipsContas = c => `<div class="ft-chips">${st.contas.map(x => `<button type="button" class="ft-chip ${c.conta === x ? 'on' : ''}" data-ft-a="conta" data-ft-v="${esc(x)}">${esc(x)}</button>`).join('') || '<span class="muted ft-pequeno">Cadastre as contas em Cadastro Futebol › Configurações.</span>'}</div>`;
  function camadaFolha(calc) {
    if (!ui.folha) return '';
    const F = ui.folha, c = F.campos;
    if (F.tipo === 'baixa') {
      const cob = calc.cobs.find(x => x.id === F.id); if (!cob) return '';
      const rec = recebe(cob), falta = rec ? Math.abs(cob.baixa.resta) : livrePagar(cob);
      if (c.valor === undefined) c.valor = num(Math.max(0, falta));
      if (!c.conta) c.conta = ui.ultimaConta[cob.id] || st.contas[0];
      const ja = st.baixas[cob.id] || [], pend = cob.pendente || 0;
      return folhaHtml({ titulo: `${rec ? 'Receber de' : 'Pagar para'} ${cob.nome}`, corpo: `
        <div class="ft-lin"><span>${valorTexto(cob.total)}${ja.length ? ` · já lançado ${num(ja.reduce((t, b) => t + b.valor, 0))}` : ''}${pend ? ` · aguardando ${num(pend)}` : ''}</span><b>falta ${num(falta)}</b></div>
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`)}
        ${c.tipo !== 'adiantamento' ? `<div class="ft-campo"><span>${rec ? 'Entrou na conta' : 'Sai da conta'}</span>${chipsContas(c)}</div>` : ''}
        ${rec ? `<label class="ft-check ft-pequeno"><input type="checkbox" data-ft-f="adiant" data-ft-k="f-ad" ${c.tipo === 'adiantamento' ? 'checked' : ''}> este dinheiro já foi contado no caixa antes (só quita, não soma de novo no fechamento)</label>` : ''}
        <small class="muted">${rec ? (c.tipo === 'adiantamento' ? 'Não vai para o caixa de novo.' : 'O recebimento entra direto no caixa (Financeiro).') : 'O pagamento vai para o Financeiro aprovar (Pagamentos pendentes). Só conta como pago depois da aprovação.'}</small>
        <div class="ft-frase" data-ft-frase>${fraseBaixa(cob, c.valor)}</div>
        ${ja.length ? `<div class="ft-bloco-tit">Já lançado</div>${listaBaixas(cob)}` : ''}`,
        principal: botao(rec ? 'Confirmar recebimento' : 'Enviar para aprovação', 'ok-baixa', null, 'primary ft-grande') });
    }
    if (F.tipo === 'ajuste') {
      const g = N.gerente(F.id); if (!g) return '';
      c.tipo = c.tipo || 'adiantamento';
      const s = g.supervisor || {};
      if (c.tipo === 'semanaPassada' && c.valor === undefined) c.valor = num(N.semanaPassadaDe(g));
      const dica = { adiantamento: 'a empresa mandou dinheiro ao gerente nesta semana (aumenta o que ele paga)', credito: 'o gerente depositou antes ou mandou a mais (diminui o que ele paga). Não lance o mesmo dinheiro de novo em Receber.', avulsa: 'despesa só desta semana', semanaPassada: 'saldo das semanas anteriores: positivo = o gerente deve; negativo (com −) = a favor do gerente. Troca o valor automático.' }[c.tipo];
      return folhaHtml({ titulo: `+ Ajuste · ${g.nome}`, corpo: `
        <div class="ft-chips">${[['adiantamento', 'Adiantamento'], ['credito', 'Crédito'], ['avulsa', 'Despesa avulsa'], ['semanaPassada', 'Semana passada']].map(([v, t]) => `<button type="button" class="ft-chip ${c.tipo === v ? 'on' : ''}" data-ft-a="tipo-ajuste" data-ft-v="${v}">${t}</button>`).join('')}</div>
        <small class="muted">${dica}</small>
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor || '')}" placeholder="0,00">`)}
        ${c.tipo === 'avulsa' ? campo('Descrição', `<input type="text" class="ft-in" data-ft-f="nome" data-ft-k="f-nome" value="${esc(c.nome || '')}" placeholder="ex.: reparo do PC">`)
          + `<label class="ft-check ft-pequeno"><input type="checkbox" data-ft-f="abate" data-ft-k="f-ab" ${s.base === 'liquido' ? 'disabled' : (c.abate ? 'checked' : '')}> desconta da base da comissão${s.base === 'liquido' ? ' (não: este gerente ganha direto no líquido)' : ''}</label>` : ''}
        <div class="ft-frase" data-ft-frase>${fraseAjuste(F.id, c)}</div>`,
        principal: botao(c.tipo === 'semanaPassada' ? 'Salvar' : 'Adicionar', 'ok-ajuste', null, 'primary ft-grande') });
    }
    if (F.tipo === 'pdf') return folhaPdf();
    if (F.tipo === 'imagem') {
      const p = partesImg(F.id);
      return folhaHtml({ titulo: `Imagem · ${nomeDe(p.id)}${p.visao === 'empresa' ? ' (com o % do responsável)' : ''}`, largura: 'media', corpo: `<div class="ft-img-grande"><canvas data-ft-img="${esc(F.id)}"></canvas></div>`,
        principal: botao('Baixar imagem', 'baixar-img', { id: F.id }, 'primary') + ' ' + botao('Copiar imagem', 'copiar-img', { id: F.id }) });
    }
    if (F.tipo === 'avulso') {
      c.tipo = c.tipo || F.visao || 'entrada'; c.conta = c.conta || st.contas[0]; if (c.pago === undefined) c.pago = true;
      const saida = c.tipo === 'saida';
      const contaVisivel = !saida || c.pago;
      return folhaHtml({ titulo: saida ? '+ Pagamento da semana' : '+ Entrada avulsa', corpo: `
        <div class="ft-chips">${[['entrada', 'Entrada'], ['saida', 'Pagamento (saída)']].map(([v, t]) => `<button type="button" class="ft-chip ${c.tipo === v ? 'on' : ''}" data-ft-a="tipo-avulso" data-ft-v="${v}">${t}</button>`).join('')}</div>
        ${campo('Descrição', `<input type="text" class="ft-in" data-ft-f="desc" data-ft-k="f-desc" value="${esc(c.desc || '')}" placeholder="${saida ? 'ex.: JUROS BETPLAY, FINANCEIRO 15/12' : 'ex.: ELIEZIO 19/12'}">`)}
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor || '')}" placeholder="0,00">`)}
        ${saida ? `<div class="ft-chips">${[[true, 'Enviar para aprovação'], [false, 'Fica em aberto']].map(([v, t]) => `<button type="button" class="ft-chip ${c.pago === v ? 'on' : ''}" data-ft-a="pago-avulso" data-ft-v="${v}">${t}</button>`).join('')}</div>` : ''}
        ${contaVisivel ? `<div class="ft-campo"><span>${saida ? 'Sai da conta' : 'Recebido por (conta)'}</span>${chipsContas(c)}</div>` : ''}
        <small class="muted">${!saida ? 'A entrada vai direto para o caixa (Financeiro).' : c.pago ? 'Vai para o Financeiro aprovar. Só entra no caixa e no fechamento depois de aprovado.' : 'Fica em "Pagamentos" como EM ABERTO. Depois use "Enviar para aprovação".'}</small>`,
        principal: botao(saida && c.pago ? 'Enviar para aprovação' : 'Adicionar', 'ok-avulso', null, 'primary ft-grande') });
    }
    if (F.tipo === 'pagarAvulso') {
      const a = st.avulsos.find(x => mesmo(x.id, F.id)); if (!a) return '';
      c.conta = c.conta || a.conta || st.contas[0];
      return folhaHtml({ titulo: `Enviar para aprovação · ${a.descricao}`, corpo: `<div class="ft-lin"><span>Valor</span><b>${brl(a.valor)}</b></div><div class="ft-campo"><span>Sai da conta</span>${chipsContas(c)}</div>
        <small class="muted">Vai para o Financeiro aprovar (Pagamentos pendentes). Só entra no caixa depois de aprovado.</small>`,
        principal: botao('Enviar para aprovação', 'ok-pagar-avulso', null, 'primary ft-grande') });
    }
    if (F.tipo === 'datas') {
      if (c.dia === undefined) c.dia = st.semana.ini;
      return folhaHtml({ titulo: 'Datas da semana', corpo: campo('Um dia qualquer da semana da prestação', `<input type="date" class="ft-in" data-ft-f="dia" data-ft-k="f-dia" value="${esc(c.dia)}">`,
        `A semana vai de segunda a domingo. Agora está: ${esc(N.rotuloSemana())}. Só dá para mudar enquanto não entrou dinheiro.`),
        principal: botao('Usar essa semana', 'ok-datas', null, 'primary ft-grande') });
    }
    if (F.tipo === 'devendo') {
      if (c.valor === undefined) c.valor = num(st.devendoBsx || 0);
      return folhaHtml({ titulo: 'Devendo à BSX hoje', corpo: campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`, 'Aparece no quadro do fechamento e no PDF.'),
        principal: botao('Salvar', 'ok-devendo', null, 'primary ft-grande') });
    }
    if (F.tipo === 'relatorio') {
      const tipos = F.id === 'todos' ? ['recebimentos', 'pagamentos', 'fechamento'] : [F.id];
      const h = F.visao ? String(F.visao) : '', snap = h ? ui.arquivos[h] : null;
      if (!window.FutebolRelatorios) return folhaHtml({ titulo: 'Relatório em PDF', corpo: '<p>O gerador de PDF ainda não carregou. Recarregue a página.</p>' });
      if (h && !snap) return folhaHtml({ titulo: 'Relatório em PDF', corpo: '<p>Abrindo a semana guardada…</p>' });
      if (!h && !st.pdf) return folhaHtml({ titulo: 'Relatório em PDF', corpo: '<p>Ainda não há prestações nesta semana.</p>' });
      return folhaHtml({ titulo: `${F.id === 'todos' ? 'PDF · Recebimentos, Pagamentos e Fechamento' : `PDF · ${TIPOS_REL[F.id]}`}${snap ? ` · ${snap.rotulo}` : ''}`, largura: 'relatorio',
        corpo: `<p class="muted ft-pequeno">É assim que o PDF sai para os diretores.${snap ? ' Semana já encerrada.' : st.fechada ? '' : ' A semana ainda está aberta: o relatório mostra o que já foi lançado até agora (sai marcado como PARCIAL).'}</p>${tipos.map(t => `<div class="ft-rel-prev"><canvas data-ft-rel="${t}" data-ft-hist="${esc(h)}"></canvas></div>`).join('')}`,
        principal: botao('Baixar PDF', 'pdf-baixar', { id: F.id, x: h }, 'primary') + ' ' + botao('Compartilhar', 'pdf-compartilhar', { id: F.id, x: h }) });
    }
    if (F.tipo === 'historico') {
      let corpo;
      if (ui.semanas === null) corpo = '<p class="muted">Buscando as semanas guardadas…</p>';
      else if (ui.semanas && ui.semanas.erro) corpo = `<div class="ft-alerta">${esc(ui.semanas.erro)}</div>${botao('Tentar de novo', 'hist-recarregar', null, 'btn-sm')}`;
      else if (!ui.semanas.length) corpo = '<p class="muted">Nenhuma semana encerrada ainda. Depois de "Começar próxima semana", a semana anterior fica guardada aqui com os relatórios.</p>';
      else corpo = ui.semanas.map(x => `<div class="ft-lin"><span><b>${esc(x.rotulo || x.ini)}</b>${x.saldoReal !== null && x.saldoReal !== undefined ? ` <small class="muted">saldo real ${brl(x.saldoReal)}</small>` : ''}</span>${botao('PDF dos 3 relatórios', 'hist-abrir', { id: x.uid }, 'btn-sm')}</div>`).join('');
      return folhaHtml({ titulo: 'Semanas anteriores', corpo });
    }
    if (F.tipo === 'novos') {
      const i = st.pdfInfo; if (!i) return '';
      const gs = st.gerentes.slice().sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));
      const itens = i.novos.map(b => `<div class="ft-novo">
          <div class="ft-novo-cab"><b>${esc(b.bloco)}</b><span>${b.mov ? `líquido <b>${brl(b.liquido)}</b> · produção ${num(b.producao)}` : 'sem movimento nesta semana'}</span></div>
          <small class="muted">Logins no PDF: ${esc(b.logins.join(', ') || '—')}</small>
          ${b.mov ? '<div class="ft-alerta">Tem movimento: enquanto não decidir, esse valor fica fora das prestações e o PDF não fecha.</div>' : ''}
          <div class="ft-novo-acoes">${botao('Cadastrar como novo gerente', 'cadastrar-bloco', { v: b.bloco }, 'btn-sm primary')}
            <span class="ft-novo-vinc"><select class="ft-in" data-ft-f="vinc|${esc(b.bloco)}" data-ft-k="vinc-${esc(b.bloco)}"><option value="">É de um gerente já cadastrado…</option>${gs.map(g => `<option value="${esc(g.id)}" ${c['vinc|' + b.bloco] === g.id ? 'selected' : ''}>${esc(g.nome)}${g.ativo === false ? ' (inativo)' : ''}</option>`).join('')}</select>${botao('Juntar', 'vincular-bloco', { v: b.bloco }, 'btn-sm')}</span>
            ${botao('Ignorar', 'ignorar-bloco', { v: b.bloco }, 'btn-sm ghost')}</div></div>`).join('');
      const ign = i.semCadastro.filter(b => b.ignorado);
      return folhaHtml({ titulo: 'Vendedores novos no PDF', largura: 'media', corpo: `${i.novos.length ? `<p>O PDF tem ${i.novos.length === 1 ? 'um vendedor que ainda não está' : `${i.novos.length} vendedores que ainda não estão`} no cadastro. Confirme o que fazer:</p>` : '<div class="ft-faixa ok">Tudo resolvido.</div>'}${itens}
          ${ign.length ? `<details class="ft-pequeno"><summary>${ign.length} ignorado(s): não pergunta de novo</summary>${ign.map(b => `<div class="ft-lin menor"><span>${esc(b.bloco)}${b.mov ? ` · ${num(b.liquido)} fora das prestações` : ''}</span><button type="button" class="ft-link" data-ft-a="desfazer-ignorar" data-ft-v="${esc(b.bloco)}">voltar a perguntar</button></div>`).join('')}</details>` : ''}`,
        principal: i.novos.length ? botao('Decidir depois', 'fechar-folha', null, 'ghost') : botao('Pronto', 'fechar-folha', null, 'primary ft-grande') });
    }
    if (F.tipo === 'inativar') {
      const g = N.gerente(F.id); if (!g) return '';
      const mov = N.temMovimento(g.id), r = N.redeDe(g.id);
      const resp = r && r.responsavel === g.id && r.gerencias.some(x => x !== g.id && (N.gerente(x) || {}).ativo !== false);
      const corpo = resp ? `<div class="ft-alerta">${esc(g.nome)} é o responsável da ${esc(r.nome)}. Troque o responsável da rede (Cadastro › Configurações) antes de inativar.</div>`
        : mov ? `<p>${esc(g.nome)} já tem movimento nesta semana (PDF, recebimento, envio ou ajuste).</p><p>Ele <b>continua nesta prestação</b> e sai das prestações e dos relatórios a partir da próxima semana. O saldo que sobrar fica guardado.</p>`
          : `<p>${esc(g.nome)} sai das prestações, dos recebimentos, dos pagamentos e do fechamento.</p><p>Fica guardado o saldo <b>${brl(N.semanaPassadaDe(g))}</b>: se ele voltar, entra como Semana passada.</p>`;
      return folhaHtml({ titulo: `Inativar ${g.nome}`, corpo, principal: resp ? '' : botao(mov ? 'Inativar a partir da próxima semana' : 'Inativar agora', 'ok-inativar', null, 'primary ft-grande') });
    }
    if (F.tipo === 'novoVale') {
      const ativosOrd = st.gerentes.filter(g => g.ativo !== false).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      c.ger = c.ger || (ativosOrd[0] || {}).id || '';
      if (c.cod === undefined) c.cod = String(1000 + st.vales.length + 1);
      if (c.periodo === undefined) c.periodo = st.semana.ini.slice(0, 7);
      return folhaHtml({ titulo: '+ Novo vale', corpo: `
        ${campo('Gerente', `<select class="ft-in" data-ft-f="ger" data-ft-k="f-ger">${ativosOrd.map(g => `<option value="${esc(g.id)}" ${c.ger === g.id ? 'selected' : ''}>${esc(g.nome)}</option>`).join('')}</select>`)}
        <div class="ft-campos">${campo('Código', `<input type="text" class="ft-in" data-ft-f="cod" data-ft-k="f-cod" value="${esc(c.cod)}">`)}${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor || '')}" placeholder="0,00">`)}</div>
        ${campo('Como vai pagar', `<input type="text" class="ft-in" data-ft-f="obs" data-ft-k="f-obs" value="${esc(c.obs || '')}" placeholder="ex.: 100 por semana">`)}
        ${campo('Período', `<input type="text" class="ft-in" data-ft-f="periodo" data-ft-k="f-per" value="${esc(c.periodo)}">`)}`,
        principal: botao('Criar vale', 'ok-vale', null, 'primary ft-grande') });
    }
    if (F.tipo === 'quitar') {
      const v = st.vales.find(x => x.id === F.id); if (!v) return '';
      const ag = N.descontoAgendado(v.id);
      return folhaHtml({ titulo: `Quitar vale ${v.cod}`, corpo: `<p>O saldo de ${brl(v.saldo)} vai a zero e o vale vai para Quitados. Fica no histórico e dá para desfazer pelo ⋯ do vale.</p>
        ${ag.map(a => `<div class="ft-alerta">Há desconto de ${brl(a.valor)} marcado na prestação desta semana de ${esc((N.gerente(a.gid) || {}).nome || a.gid)}; ele será retirado.</div>`).join('')}
        <p class="muted ft-pequeno">Se o gerente pagou o vale em dinheiro, lance também uma entrada avulsa no Fechamento.</p>`, principal: botao('Quitar vale', 'ok-quitar', null, 'primary ft-grande') });
    }
    if (F.tipo === 'corrigirVale') {
      const v = st.vales.find(x => x.id === F.id); if (!v) return '';
      if (c.valor === undefined) { c.valor = num(v.valor); c.obs = v.obs; }
      return folhaHtml({ titulo: `Corrigir vale ${v.cod}`, corpo: `${campo('Valor do vale', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`)}
        ${campo('Como vai pagar', `<input type="text" class="ft-in" data-ft-f="obs" data-ft-k="f-obs" value="${esc(c.obs || '')}">`)}<small class="muted">Só dá para corrigir enquanto o vale não teve nenhum desconto baixado.</small>`,
        principal: botao('Salvar', 'ok-corrigir-vale', null, 'primary ft-grande') });
    }
    if (F.tipo === 'excluirVale') {
      const v = st.vales.find(x => x.id === F.id); if (!v) return '';
      return folhaHtml({ titulo: `Excluir vale ${v.cod}`, corpo: `<p>O vale de ${brl(v.valor)} de ${esc((N.gerente(v.gerenteId) || {}).nome || '')} será apagado. Use só para vale lançado por engano.</p>`, principal: botao('Excluir vale', 'ok-excluir-vale', null, 'primary ft-grande') });
    }
    if (F.tipo === 'novaSemana') {
      if (!st.fechada) return '';
      const p = st.fechada.proxima, saindo = id => N.saiNaProxima(id);
      const sp = Object.entries(p.semanaPassada).filter(([id, v]) => v && !saindo(id)).length;
      const sai = st.gerentes.filter(g => N.saiNaProxima(g));
      const and = N.pagamentosEmAndamento();
      const ini = new Date(st.semana.ini + 'T12:00:00Z'), fmt = d => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const a = new Date(ini); a.setUTCDate(a.getUTCDate() + 7); const b = new Date(ini); b.setUTCDate(b.getUTCDate() + 13);
      // recebimento que não chegou ao caixa (ou estorno que não terminou) some na semana nova: bloqueia
      const falta = pendenciasDeCaixa();
      if (falta.length) {
        return folhaHtml({ titulo: 'Começar próxima semana', corpo: `<div class="ft-alerta">Antes de começar a semana nova, termine de lançar no caixa:
          <ul>${falta.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>
          <p class="muted ft-pequeno">Toque em "Tentar de novo". Quando o caixa confirmar, a semana nova pode começar.${estornosPendentes().length ? ' Recebimento sendo desfeito só sai da prestação com a semana aberta: se o aviso continuar, reabra a semana e tente de novo.' : ''}</p>`,
          principal: podeEditar() ? botao('Tentar de novo no caixa', 'caixa-todos', null, 'primary ft-grande') : '' });
      }
      return folhaHtml({ titulo: 'Começar próxima semana', corpo: `<ul class="ft-lista-conf">
          <li>Nova semana: <b>${fmt(a)} a ${fmt(b)}/${b.getUTCFullYear()}</b>.</li>
          <li>${sp} saldo(s) em aberto entram sozinhos como "Semana passada".</li>
          ${sai.length ? `<li>Saem e ficam inativos: ${sai.map(g => `<b>${esc(g.nome)}</b>${p.semanaPassada[g.id] ? ` (${brl(p.semanaPassada[g.id])} fica guardado)` : ''}`).join(', ')}.</li>` : ''}
          <li>Negativo guardado: ${brl(p.negativoAnterior)}.</li>
          ${and.length ? `<li>${and.length} pagamento(s) no Financeiro (aguardando ou recusados) continuam na semana nova.</li>` : ''}
          <li>A semana ${N.rotuloSemana()} fica guardada no banco e não dá mais para reabrir; os relatórios dela ficam em Fechamento › ⋯ › Semanas anteriores (PDF).</li></ul>`,
        principal: botao('Começar próxima semana', 'ok-nova', null, 'primary ft-grande') });
    }
    if (F.tipo === 'fechar') {
      const f = N.resumoFechamento(calc);
      const txtAb = textoAbertas(calc), semEnvio = calc.cobs.filter(x => naoEnviada(calc, x)).length;
      const vales = Object.keys(calc.res).flatMap(gid => Object.entries(N.lanc(gid).valesAplicados || {}).filter(([, v]) => v));
      const dividas = calc.cobs.filter(x => x.sociedade && x.sociedade.dividaNova);
      const domingoPassou = new Date() > new Date(st.semana.fim + 'T23:59:59');
      const emAberto = st.avulsos.filter(a => a.tipo === 'saida' && a.pago === false);
      const and = N.pagamentosEmAndamento(), ag = and.filter(x => x.status === 'pendente' && !x.aprovadoAguardando), rc = and.filter(x => x.status === 'recusado');
      const semCx = N.recebimentosSemCaixa(), estP = estornosPendentes();
      return folhaHtml({ titulo: `Fechar semana ${N.rotuloSemana()}`, corpo: `<ul class="ft-lista-conf">
          ${!domingoPassou ? '<li class="neg">O domingo desta semana ainda não passou.</li>' : ''}
          ${semEnvio ? `<li class="neg">${semEnvio} ${semEnvio === 1 ? 'prestação não teve' : 'prestações não tiveram'} a imagem enviada</li>` : ''}
          ${semCx.length ? `<li class="neg">${semCx.length} recebimento(s) ainda não confirmado(s) no caixa (${brl(semCx.reduce((t, x) => t + x.valor, 0))}): a semana nova só começa depois que o caixa confirmar</li>` : ''}
          ${estP.length ? `<li class="neg">${estP.length} recebimento(s) desfeito(s) com o estorno ainda não confirmado no caixa (${brl(estP.reduce((t, x) => t + x.valor, 0))}): use "tentar de novo" antes de fechar (com a semana fechada o recebimento não sai da prestação)</li>` : ''}
          ${ag.length ? `<li>${ag.length} pagamento(s) aguardando aprovação no Financeiro (${brl(ag.reduce((t, x) => t + x.valor, 0))}): quando aprovados, entram na semana em que a aprovação chegar</li>` : ''}
          ${rc.length ? `<li class="neg">${rc.length} pagamento(s) recusado(s) no Financeiro: cancele ou envie de novo</li>` : ''}
          ${emAberto.length ? `<li>${emAberto.length} pagamento(s) em aberto (${brl(emAberto.reduce((t, a) => t + a.valor, 0))}) continuam em aberto na próxima semana</li>` : ''}
          <li>${txtAb || 'Nada em aberto'}</li>
          ${st.gerentes.some(g => N.saiNaProxima(g)) ? `<li>Saem a partir da próxima semana: ${st.gerentes.filter(g => N.saiNaProxima(g)).map(g => esc(g.nome)).join(', ')} (o saldo fica guardado)</li>` : ''}
          <li>${vales.length ? `${vales.length} desconto(s) de vale baixado(s) (${brl(vales.reduce((t, [, v]) => t + v, 0))})` : 'Nenhum desconto de vale'}</li>
          ${dividas.map(x => `<li>${esc(x.nome)} guarda ${brl(x.sociedade.dividaNova)} de dívida</li>`).join('')}
          <li>${f.erro ? `<b class="neg">${esc(f.erro)}</b>` : f.saldoReal > 0 ? `Divisão registrada: ${f.divisao.map(d => `${esc(d.nome)} ${num(d.valor)}`).join(' · ')}` : f.saldoReal < 0 ? `Negativo de ${brl(-f.saldoReal)} fica guardado` : 'Saldo real zerado: nada a dividir'}</li></ul>`,
        principal: f.erro ? '' : botao('Confirmar fechamento', 'ok-fechar', null, 'primary ft-grande') });
    }
    if (F.tipo === 'reabrir') return folhaHtml({ titulo: 'Reabrir semana', corpo: '<p>A semana volta a ficar aberta para edição. Os descontos dos vales feitos no fechamento são devolvidos.</p>', principal: botao('Reabrir semana', 'ok-reabrir', null, 'primary ft-grande') });
    if (F.tipo === 'neg') {
      if (c.valor === undefined) c.valor = num(st.negativoAnterior);
      return folhaHtml({ titulo: 'Corrigir negativo guardado', corpo: `<p class="muted">Normalmente é automático (vem do fechamento anterior). Use só na implantação ou para corrigir.</p>${campo('Negativo guardado das semanas anteriores', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`)}`, principal: botao('Salvar', 'ok-neg', null, 'primary ft-grande') });
    }
    return '';
  }
  function fraseBaixa(cob, texto) {
    if (!cob) return '';
    const v = lerValor(texto);
    if (Number.isNaN(v) || v <= 0) return '<span class="neg">Informe um valor maior que zero.</span>';
    const rec = recebe(cob);
    const s = N.situacaoCob(cob.total, (st.baixas[cob.id] || []).concat([{ valor: v, sentido: rec ? 'entrada' : 'saida' }]));
    let t;
    if (s.status === 'pago' && s.carregarProxima) t = s.carregarProxima < 0 ? `${brl(-s.carregarProxima)} a mais: fica a favor do gerente na próxima semana.` : `${brl(s.carregarProxima)} a mais: o gerente devolve na próxima semana.`;
    else if (s.status === 'pago') { const dif = Math.abs(s.resta); t = dif ? `Fica PAGO (diferença de ${brl(dif)} perdoada).` : 'Fica PAGO.'; }
    else t = `Fica PARCIAL: ${brl(Math.abs(s.resta))} vai para a próxima semana.`;
    return rec ? t : `Depois de aprovado: ${t}`;
  }
  // Mostra como fica a cobrança com o ajuste, sem gravar nada
  function simularAjuste(gid, c) {
    const backup = st.lanc[gid] ? JSON.stringify(st.lanc[gid]) : null, seq = st.seq;
    let r;
    try {
      if (c.tipo === 'avulsa') r = N.addDespesaAvulsa(gid, c.nome || 'despesa', c.valor, c.abate);
      else if (c.tipo === 'semanaPassada') r = N.setCampo(gid, 'semanaPassada', c.valor);
      else r = N.somarCampo(gid, c.tipo, c.valor);
      const cob = r && r.ok ? N.cobrancaDe(N.calcular(), gid) : null;
      return r && r.erro ? { erro: r.erro } : { total: cob ? cob.total : null };
    } finally {
      if (backup) st.lanc[gid] = JSON.parse(backup); else delete st.lanc[gid];
      st.seq = seq;
    }
  }
  function fraseAjuste(gid, c) {
    if (!String(c.valor ?? '').trim()) return '<span class="muted">Digite o valor.</span>';
    const antes = (N.cobrancaDe(N.calcular(), gid) || {}).total || 0;
    const r = simularAjuste(gid, c);
    if (r.erro) return `<span class="neg">${esc(r.erro)}</span>`;
    if (r.total === null || r.total === undefined) return '';
    return `Fica: ${valorTexto(r.total)} <small class="muted">(antes: ${antes > 0 ? 'gerente paga' : antes < 0 ? 'empresa paga' : 'zerado'} ${num(Math.abs(antes))})</small>`;
  }
  function folhaPdf() {
    const i = st.pdfInfo, pode = podeEditar();
    if (!i) return folhaHtml({ titulo: 'PDF da semana', corpo: '<p>Nenhum PDF importado.</p>', principal: pode && !st.fechada ? botao('Importar PDF do site', 'importar', null, 'primary') : '' });
    const meta = st.pdfMeta || {};
    const avisos = (meta.avisos || []).map(a => (typeof a === 'string' ? a : (a && (a.msg || a.texto || a.mensagem)) || JSON.stringify(a)));
    const sec = (tit, itens) => itens.length ? `<div class="ft-bloco-tit">${tit}</div>${itens.join('')}` : '';
    const corpo = `<div class="ft-pequeno muted">${esc(meta.nome || 'PDF do site')}${meta.gerado ? ` · gerado ${esc(meta.gerado)}` : ''}${meta.arquivo ? ` · ${esc(meta.arquivo)}` : ''} · ${i.blocos} blocos</div>
      <div class="ft-lin"><span>Soma das prestações</span><b>${num(i.somaAtribuida)}</b></div>
      <div class="ft-lin"><span>Total do site</span><b>${num(i.total)} ${i.confere ? '<span class="pos">✓ confere</span>' : `<span class="neg">✗ diferença ${num(i.diferenca)}</span>`}</b></div>
      ${sec('⚠ Avisos da leitura do PDF', avisos.map(a => `<div class="ft-lin menor"><span>${esc(a)}</span></div>`))}
      ${pode && i.novos.length ? `<button type="button" class="ft-faixa ambar" data-ft-a="folha" data-ft-v="novos">⚠ ${i.novos.length} vendedor(es) novo(s) sem cadastro <span class="ft-link">resolver ›</span></button>`
        : pode && i.semCadastro.some(b => b.ignorado) ? `<button type="button" class="ft-faixa cinza" data-ft-a="folha" data-ft-v="novos">${i.semCadastro.filter(b => b.ignorado).length} vendedor(es) do PDF ignorado(s) <span class="ft-link">ver / voltar a perguntar ›</span></button>` : ''}
      ${sec('⚠ Logins com movimento fora das prestações', i.naoAtribuidos.filter(x => !blocoNovo(i, x.bloco)).map(x => `<div class="ft-lin menor"><span>${esc(x.bloco)}: ${esc(x.login)} · ${num(x.liquido)} <small>${esc(x.motivo)}</small></span>${(x.gerenteIds || []).map(id => botao(`Abrir ${nomeCurto(id)}`, 'abrir-ger', { id }, 'btn-sm')).join(' ')}</div>`))}
      ${sec('⚠ Contado em dois gerentes', i.duplicados.map(x => `<div class="ft-lin menor"><span>${esc(x.bloco)}: ${esc(x.login)} <small>${esc(x.gerentes.join(' e '))}</small></span>${(x.gerenteIds || []).map(id => botao(`Abrir ${nomeCurto(id)}`, 'abrir-ger', { id }, 'btn-sm')).join(' ')}</div>`))}
      ${sec('⚠ Login novo, com movimento', i.loginsNovos.map(x => `<div class="ft-lin menor"><span>${esc(x.gerente)}: ${esc(x.login)} · ${num(x.liquido)}</span>${pode ? botao('Definir %', 'definir-pct', { id: x.gerenteId, v: x.login }, 'btn-sm') : ''}</div>`))}
      <details class="ft-pequeno"><summary>${i.mapeados.length} blocos reconhecidos · ${i.semCadastro.length} sem cadastro</summary>
        ${i.mapeados.map(m => `<div>${esc(m.bloco)} → ${esc(m.gerentes.join(', ') || '—')}${m.inativos.length ? ` <small class="muted">(inativo: ${esc(m.inativos.join(', '))})</small>` : ''}</div>`).join('')}
        ${i.semCadastro.map(b => `<div class="muted">${esc(b.bloco)} → sem cadastro${b.ignorado ? ' (ignorado)' : ''}${b.mov ? ` · ${num(b.liquido)}` : ' (zerado)'}</div>`).join('')}</details>`;
    const principal = (!i.confere && !pdfConferido() && !st.fechada ? botao('Conferi, continuar', 'conferi', null, 'primary') + ' ' : '') + (st.fechada || !pode ? '' : botao('Trocar PDF', 'importar', null, 'ghost'));
    return folhaHtml({ titulo: 'PDF da semana', corpo, principal, largura: 'media' });
  }

  // ================================================================ RELATÓRIOS EM PDF (fut-relatorios.js)
  // snap = semana guardada no banco (fut_semanas): relatórios congelados no dia em que começou a semana seguinte
  function dadosRelatorio(tipo, calc, snap) {
    const R = snap ? (snap.relatorios || {}) : null;
    const dataSnap = s => s.fechada && s.fechada.em ? new Date(s.fechada.em) : new Date((s.fim || s.ini) + 'T12:00:00');
    const base = snap ? { empresa: EMPRESA_REL, semana: snap.rotulo || '', data: dataLonga(dataSnap(snap)), aviso: '' }
      : { empresa: EMPRESA_REL, semana: N.rotuloSemana(), data: dataRel(), aviso: st.fechada ? '' : AVISO_PARCIAL };
    if (tipo === 'recebimentos') {
      const X = R ? R.recebimentos : N.relRecebimentos(calc);
      return Object.assign(base, { linhas: X.linhas.map(l => ({ nome: MAI(l.nome), valor: l.valor, situacao: l.situacao, resta: l.resta, adiantamento: l.adiantamento, pago: l.pago })), total: X.total });
    }
    if (tipo === 'pagamentos') {
      const X = R ? R.pagamentos : N.relPagamentos(calc);
      return Object.assign(base, { linhas: X.linhas.map(l => Object.assign({ nome: MAI(l.nome), valor: l.valor, situacao: l.situacao, pagoPor: MAI(l.pagoPor) }, l.obs ? { obs: l.obs } : {})), total: X.total });
    }
    const F = R ? R.fechamento : N.relFechamento(calc);
    return Object.assign(base, {
      entradas: F.entradas.map(e => ({ nome: MAI(e.nome), valor: e.valor, conta: MAI(e.conta) })), totalEntradas: F.totalEntradas,
      saidas: F.saidas.map(x => ({ conta: MAI(x.conta), nome: MAI(x.nome), valor: x.valor })), totalSaidas: F.totalSaidas,
      saldoTotal: F.saldoTotal, negativoAnterior: F.negativoAnterior, saldoReal: F.saldoReal,
      divisao: F.divisao.map(d => ({ nome: MAI(d.nome), pct: d.pct, valor: d.valor })),
      saldos: F.saldos.map(x => ({ nome: MAI(x.nome), recebimentos: x.recebimentos, pagamentos: x.pagamentos, total: x.total })),
      negativoNovo: F.negativoNovo, devendoBsx: F.devendoBsx,
    });
  }
  function pdfRelatorio(id, hist) {
    const R = window.FutebolRelatorios;
    if (!R) throw new Error('O gerador de PDF não carregou. Recarregue a página.');
    const snap = hist ? ui.arquivos[hist] : null;
    if (hist && !snap) throw new Error('A semana guardada ainda não foi aberta.');
    const calc = N.calcular();
    const rotulo = snap ? snap.rotulo : N.rotuloSemana(), ini = snap ? snap.ini : st.semana.ini;
    const tipos = id === 'todos' ? ['recebimentos', 'pagamentos', 'fechamento'] : [id];
    const titulo = `${id === 'todos' ? 'Relatórios' : TIPOS_REL[id]} · Futebol · ${rotulo}`;
    const blob = R.pdfDeCanvas(tipos.map(t => R[t](dadosRelatorio(t, calc, snap))), { titulo });
    return { blob, nome: `${id === 'todos' ? 'Relatorios' : TIPOS_REL[id]}-Futebol-${ini}.pdf`, titulo };
  }

  // ================================================================ IMAGEM / ÁREA DE TRANSFERÊNCIA
  function canvasDe(key) {
    const p = partesImg(key), info = N.infoImagem(N.calcular(), p.id, p.visao, agora());
    if (!info || typeof window.desenharImagemFutebol !== 'function') return null;
    return window.desenharImagemFutebol(info);
  }
  const semAcento = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
  function nomeArquivo(key) { const p = partesImg(key); return `${semAcento(nomeDe(p.id))}${p.visao === 'empresa' ? '-com-rede' : ''}-${st.semana.ini}.png`; }
  function baixarBlob(blob, nome) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
    a.style && (a.style.display = 'none');
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 4000);
  }
  function baixar(key) { const cv = canvasDe(key); if (!cv) return toast('Imagem não disponível.'); cv.toBlob(b => baixarBlob(b, nomeArquivo(key)), 'image/png'); }
  function copiarImagem(key) {
    const cv = canvasDe(key);
    if (!cv) { toast('Imagem não disponível.'); return Promise.resolve(false); }
    return new Promise(res => cv.toBlob(async b => {
      try { await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': b })]); toast('Imagem copiada. Cole no WhatsApp.'); res(true); }
      catch (e) { baixar(key); toast('Este navegador não deixou copiar a imagem; baixei o PNG.'); res(true); }
    }, 'image/png'));
  }
  async function copiarTexto(t) {
    try { await navigator.clipboard.writeText(t); toast('Mensagem copiada.'); }
    catch (e) { toast('Não deu para copiar aqui. Mensagem: ' + t.replace(/\n/g, ' ')); }
  }
  function proximaAEnviar(apos) {
    const calc = N.calcular(), lst = calc.cobs.filter(c => naoEnviada(calc, c));
    const i = calc.cobs.findIndex(c => c.id === apos);
    return lst.find(c => calc.cobs.indexOf(c) > i) || lst[0] || null;
  }
  // depois de enviar: próxima imagem da mesma cobrança; se acabou, abre a próxima cobrança a enviar
  function avancar(cobId, chaves, antes = []) {
    const calc = N.calcular(), cob = calc.cobs.find(c => c.id === cobId);
    salvar();
    const desfazer = () => {
      chaves.forEach((k, i) => { if (antes[i] === undefined) delete st.enviadas[k]; else st.enviadas[k] = antes[i]; });
      ui.gaveta = { tipo: 'cob', id: cobId, aba: chaves[0] }; salvar(); render();
    };
    if (!cob) { ui.gaveta = null; render(); return; }
    const falta = imagensDe(cob).find(k => envioImg(calc, k) !== 'ok');
    if (falta) { ui.gaveta.aba = falta; toastAcao(`Enviada ✓ · agora: ${semTags(rotuloImg(cob, falta))}`, 'desfazer', desfazer); render(); return; }
    const prox = proximaAEnviar(cobId);
    toastAcao(`${cob.nome} enviada ✓${prox ? '' : ' · todas as prestações enviadas'}`, 'desfazer', desfazer);
    ui.gaveta = prox ? { tipo: 'cob', id: prox.id } : null;
    render();
  }

  // ================================================================ CADASTRO: aplicar rascunho
  function setPath(o, path, v) { const p = path.split('.'); let x = o; for (let i = 0; i < p.length - 1; i++) x = x[p[i]] = x[p[i]] ?? (/^\d+$/.test(p[i + 1]) ? [] : {}); x[p[p.length - 1]] = v; }
  function alterarRascunho(el) {
    const g = ui.rascunho.g, k = el.dataset.ftR, t = el.dataset.ftT;
    let v = el.value;
    const recusar = msg => { toast(msg); agendar(); };      // volta o campo ao valor anterior
    if (t === 'pct') { v = lerPct(v); if (Number.isNaN(v)) return recusar('Percentual inválido: use um número de 0 a 100.'); }
    else if (t === 'money') { v = lerValor(v); if (Number.isNaN(v) || v < 0) return recusar('Valor inválido. Ex.: 1.500,00'); }
    else if (t === 'bool') v = el.checked;
    else if (t === 'dias') {
      if (!/^\s*\d{1,2}(\s*[,;\s]\s*\d{1,2})*\s*$/.test(v)) return recusar('Dias do mês: números de 1 a 31 separados por vírgula (ex.: 15, 30).');
      v = String(v).split(/[,;\s]+/).filter(Boolean).map(Number);
      if (v.some(d => !(d >= 1 && d <= 31))) return recusar('Dias do mês de 1 a 31.');
    }
    if (k === 'plano') {
      if (!N.PLANOS[v]) return recusar('Modelo inválido.');
      g.plano = v; N.PLANOS[v].aplica(g); if (v === 'sociedade') g._divida = g._divida || 0;
      const pc = N.PLANOS[v].pctCorretor;
      if (pc !== null && pc !== undefined) {
        const mud = (g.logins || []).filter(l => l.pct > 0 && l.pct !== pc);
        mud.forEach(l => { l.pct = pc; });
        if (mud.length) toast(`${mud.length} corretor(es) ajustado(s) para ${pc}% pelo modelo.`);
      }
      agendar(); return;
    }
    if (k === 'escalonado') { g.supervisor.escalonado = v; if (v) { g.supervisor.pctComFaixa = g.supervisor.pctComFaixa ?? 5; g.supervisor.pctSemFaixa = g.supervisor.pctSemFaixa ?? 15; } agendar(); return; }
    if (k === '_soAlguns') { if (v) g.loginsPdf = []; else delete g.loginsPdf; agendar(); return; }
    if (t === 'lpdf') { const set = new Set(g.loginsPdf || []); if (el.checked) set.add(el.value); else set.delete(el.value); g.loginsPdf = [...set]; agendar(); return; }
    if (k === 'blocoPdf') { g.blocoPdf = v; delete g.loginsPdf; agendar(); return; }
    if (k === '_redeId') { g._redeId = v; if (!v) g._redePct = 0; agendar(); return; }
    setPath(g, k, v);
    agendar();
  }
  function salvarGerente() {
    const g = clone(ui.rascunho.g), novo = !!ui.rascunho.novo;
    const atual = g.id ? N.gerente(g.id) : null;
    if (atual) { g.ativo = atual.ativo; if (atual.inativarNaProxima) g.inativarNaProxima = true; else delete g.inativarNaProxima; }
    const opts = { redeId: g._redeId, redePct: g._redePct, divida: g._divida };
    delete g._redeId; delete g._redePct; delete g._divida;
    (g.logins || []).forEach(l => { if (l.tabelaAjudaId) delete l.tabelaAjuda; else { delete l.tabelaAjudaId; delete l.tabelaAjuda; } });
    const r = N.salvarGerente(g, opts);
    if (!resultado(r)) return false;
    if (!r.aviso) toast(`${g.nome.trim()} salvo.`);
    audit('fut_gerente_salvo', { gerente: g.nome.trim(), id: g.id || (r.gerente && r.gerente.id) || '', novo, semana: st.semana.ini });
    voltarDaGaveta();
    return true;
  }
  // Gaveta aberta por cima de outra coisa (cobrança, PDF): ao fechar, volta para onde estava
  function voltarDaGaveta() {
    const v = ui.gaveta && ui.gaveta.volta;
    ui.rascunho = null; ui.rascRede = null; ui.rascFaixa = null;
    ui.gaveta = v ? v.gaveta : null; ui.folha = v ? v.folha : null;
  }
  function gavetaSuja() {
    const ativo = document.activeElement;
    if (ativo && ativo.blur && ativo.closest && ativo.closest('.ft-gaveta')) ativo.blur();   // aplica o que estava sendo digitado
    if (!ui.gaveta || !podeEditar()) return false;
    return rascunhoSujo();
  }
  function fecharGaveta() {
    if (!st.fechada && gavetaSuja() && !window.confirm('Sair sem salvar as alterações?')) return false;
    voltarDaGaveta();
    return true;
  }
  function abrirCadastroPorCima(id, secao) {
    const volta = (ui.gaveta && ui.gaveta.tipo !== 'ger') || ui.folha ? { gaveta: ui.gaveta, folha: ui.folha } : null;
    abrirGerente(id, secao);
    ui.gaveta.volta = volta; ui.folha = null;
  }

  // ================================================================ GRAVAÇÃO NO BANCO
  // salvar(): espera 400 ms (junta cliques seguidos) e grava uma de cada vez.
  // app.mudancas conta as mudanças; app.gravadoAte diz até qual delas o banco já tem (para "gravar antes").
  function salvar(motivo) {
    if (!N || app.fase !== 'pronto') return;
    app.sujo = true; app.mudancas++; app.motivo = motivo || 'usuario';
    if (app.timer) clearTimeout(app.timer);
    app.timer = setTimeout(() => { app.timer = null; executarSalvar(); }, SALVAR_MS);
    pintarStatus();
  }
  // Grava já. Devolve (promessa) true quando o banco ficou com o estado da tela, inclusive esta mudança.
  // op.forcar: grava mesmo no meio de uma operação de dinheiro (é a gravação ANTES do caixa).
  function salvarAgora(motivo, op) {
    if (!N || app.fase !== 'pronto') return Promise.resolve(false);
    app.sujo = true; app.mudancas++; app.motivo = motivo || 'usuario';
    if (app.timer) { clearTimeout(app.timer); app.timer = null; }
    const marca = app.mudancas, n0 = N;
    return executarSalvar(op).then(() => N === n0 && app.gravadoAte >= marca, () => false);
  }
  const gravarJa = () => salvarAgora('usuario', { forcar: true });   // usado dentro de comTrava
  // Uma gravação de cada vez: cada pedido entra na fila e grava o estado do momento em que roda
  // (quem espera salvarAgora() só continua depois que o que estava na tela foi gravado).
  let filaSalvar = Promise.resolve();
  function executarSalvar(op) {
    const p = filaSalvar.then(() => gravarUmaVez(op));
    filaSalvar = p.catch(() => {});
    return p;
  }
  // Resultado: 'ok' | 'conflito' | 'erro' | 'empresa' | 'adiado' | 'nada'
  async function gravarUmaVez(op) {
    if (!N || app.fase !== 'pronto' || !app.sujo) return 'nada';
    if (app.empresaMudou) return 'empresa';             // empresa trocada: nunca grava (a prestação é da outra)
    if (app.ocupado && !(op && op.forcar)) { if (!app.timer) app.timer = setTimeout(() => { app.timer = null; executarSalvar(); }, SALVAR_MS); return 'adiado'; }
    const B = window.FutebolBanco, nAntes = N;
    app.salvando = true; app.sujo = false;
    pintarStatus();
    let r, marca = 0;
    try {
      try {
        // a empresa pode ter mudado (seletor do topo / outra aba): nunca gravar a prestação de uma empresa na outra
        if (app.empresaId) {
          const e = await B.empresaId();
          if (e && e.ok && e.empresaId && e.empresaId !== app.empresaId) { app.sujo = true; entrarSoLeitura(e.empresaNome); return 'empresa'; }
        }
        if (N !== nAntes) return 'nada';              // recarregou no meio do caminho
        if (app.empresaMudou) { app.sujo = true; return 'empresa'; }
        marca = app.mudancas;
        r = await B.salvarEstado(N.exportar(), app.versao);
      } catch (e) { r = { erro: (e && e.message) || 'Erro ao salvar.' }; }
      if (r && r.ok) { app.versao = r.versao; app.erroSalvar = null; app.salvouEm = Date.now(); app.gravadoAte = Math.max(app.gravadoAte, marca); return 'ok'; }
      if (r && r.empresaMudou) { app.sujo = true; entrarSoLeitura(); return 'empresa'; }
      if (r && r.conflito) {
        // no meio de uma operação de dinheiro o estado NÃO é trocado: recarrega quando ela terminar (comTrava)
        if (app.ocupado > 0) { app.recarregarPendente = true; app.sujo = true; return 'conflito'; }
        await recarregarPorConflito();
        return 'conflito';
      }
      app.erroSalvar = (r && r.erro) || 'Erro ao salvar.'; app.sujo = true; toast('Não salvou: ' + app.erroSalvar);
      return 'erro';
    } finally {
      app.salvando = false;
      pintarStatus();
      if (app.erroSalvar) agendar();
    }
  }
  // Cadastro aberto com alteração ainda não salva (sem tirar o foco de nada)
  function rascunhoSujo() {
    if (!ui.gaveta) return false;
    if (ui.gaveta.tipo === 'ger' && ui.rascunho) return JSON.stringify(ui.rascunho.g) !== ui.rascunho.orig;
    if (ui.gaveta.tipo === 'rede' && ui.rascRede) return JSON.stringify(ui.rascRede.r) !== ui.rascRede.orig || !!ui.rascRede.dividaMudou;
    if (ui.gaveta.tipo === 'faixa' && ui.rascFaixa) return JSON.stringify(ui.rascFaixa.t) !== ui.rascFaixa.orig;
    return false;
  }
  const editandoCadastro = () => !!ui.gaveta && ['ger', 'rede', 'faixa'].includes(ui.gaveta.tipo) && (rascunhoSujo() || campoEmEdicao());
  // Outra pessoa gravou antes: recarrega do banco (o que estava aqui e não foi gravado se perde)
  async function recarregarPorConflito() {
    if (app.empresaMudou || !N) return;
    const B = window.FutebolBanco;
    const antes = N.exportar(), motivo = app.motivo;
    let r;
    try { r = await B.carregarEstado(); } catch (e) { r = { erro: (e && e.message) || 'erro' }; }
    if (r && r.empresaMudou) { app.sujo = true; entrarSoLeitura(); return; }
    if (!r || !r.ok || !r.estado) { app.erroSalvar = (r && r.erro) || 'Outra pessoa alterou a prestação e não consegui recarregar.'; app.sujo = true; agendar(); return; }
    if (app.empresaId && r.empresaId && r.empresaId !== app.empresaId) { app.sujo = true; entrarSoLeitura(); return; }
    trocarEstado(r.estado, r.versao);
    app.sujo = false; app.erroSalvar = null; app.ultimaCarga = Date.now(); app.recarregarPendente = false;
    // gravação automática (aprovações): não joga fora um cadastro que está sendo editado
    if (motivo === 'auto' && editandoCadastro()) { ui.folha = null; ui.menu = null; ui.spEdit = null; }
    else limparUi();
    avisarPerdidos(dinheiroPerdido(antes, st));
    const reaplicados = reaplicarConfirmados();
    toast(motivo === 'auto' ? 'Outra pessoa alterou a prestação. Recarreguei os dados.' : 'Outra pessoa alterou a prestação. Recarreguei os dados; confira e refaça a última ação.');
    if (motivo === 'auto') renderSeguro(); else render();
    if (reaplicados) salvar('auto');
  }
  function avisarPerdidos(lista) {
    const l = (ui.perdidos || []).concat(lista || []).filter((t, i, a) => t && a.indexOf(t) === i);
    ui.perdidos = l.length ? l : null;
  }
  function avisarFinanceiro(txt) {
    const l = (ui.avisos || []).concat([txt]).filter((t, i, a) => t && a.indexOf(t) === i);
    ui.avisos = l.length ? l : null;
  }
  // Lançamentos que já foram (ou podem ter ido) para o caixa / Financeiro e sumiriam com o recarregamento
  function dinheiroPerdido(antes, depois) {
    const cods = new Set(), ests = new Set();
    const juntar = s => {
      for (const l of Object.values(s.baixas || {})) for (const b of (l || [])) { if (b.codigo) cods.add(b.codigo); if (b.estorno && b.estorno.codigo) ests.add(b.estorno.codigo); }
      for (const l of Object.values(s.pendentes || {})) for (const p of (l || [])) if (p.codigo) cods.add(p.codigo);
      for (const a of (s.avulsos || [])) { if (a.codigo) cods.add(a.codigo); if (a.estorno && a.estorno.codigo) ests.add(a.estorno.codigo); }
    };
    juntar(depois);
    const out = [];
    const nome = (s, id) => { const r = (s.redes || []).find(x => x.id === id); return r ? r.nome : (((s.gerentes || []).find(g => g.id === id) || {}).nome || id); };
    const nunca = c => geradosSemTentar.has(c);        // gerado aqui e nunca mandado ao caixa: não está lá
    const talvez = o => (o.caixa === 'ok' ? '' : ' — pode já estar no caixa');
    const estorno = (o, quem) => {
      const e = o.estorno;
      if (e && e.codigo && !ests.has(e.codigo) && !nunca(e.codigo)) out.push(`Desfazer o recebimento ${quem} ${brl(o.valor)}: o estorno (código ${e.codigo}) pode já estar no caixa`);
    };
    for (const [cobId, l] of Object.entries(antes.baixas || {})) for (const b of (l || [])) {
      if (!b.codigo) continue;
      if (!cods.has(b.codigo) && !nunca(b.codigo)) {
        if (b.sentido === 'saida') out.push(`Pagamento ${nome(antes, cobId)} ${brl(b.valor)} aprovado no Financeiro (código ${b.codigo})`);
        else if (b.tipo === 'pagamento') out.push(`Recebimento ${nome(antes, cobId)} ${brl(b.valor)} (código ${b.codigo})${talvez(b)}`);
      }
      if (ehRecebimento(b)) estorno(b, nome(antes, cobId));
    }
    for (const [cobId, l] of Object.entries(antes.pendentes || {})) for (const p of (l || [])) if (p.codigo && !cods.has(p.codigo)) out.push(`Pagamento ${nome(antes, cobId)} ${brl(p.valor)} enviado ao Financeiro (código ${p.codigo})`);
    for (const a of (antes.avulsos || [])) {
      if (a.codigo && !cods.has(a.codigo) && !nunca(a.codigo)) out.push(`${a.tipo === 'entrada' ? 'Entrada' : 'Pagamento'} avulso ${a.descricao} ${brl(a.valor)} (código ${a.codigo})${a.tipo === 'entrada' ? talvez(a) : ''}`);
      if (a.tipo === 'entrada') estorno(a, a.descricao);
    }
    return out;
  }
  // Depois de recarregar: o que o caixa JÁ confirmou nesta aba vale também no estado recarregado
  function reaplicarConfirmados() {
    if (!N) return 0;
    let n = 0;
    for (const alvo of todosRecebimentos()) {
      const o = alvo.obj;
      if (!o.codigo || o.caixa === 'ok' || o.estorno || !confirmados.caixa.has(o.codigo)) continue;
      const c = confirmados.caixa.get(o.codigo) || {};
      const x = marcarRec(alvo, { codigo: c.codigo || o.codigo, status: 'ok', transactionId: c.tx || undefined });
      if (x && x.ok) n++;
    }
    for (const [rec, est] of confirmados.estornos) {
      const alvo = acharRec({ codigo: rec });
      if (!alvo) continue;
      const x = removerRec(alvo);
      if (x && x.ok) n++;
      else avisarPerdidos([`Recebimento ${nomeAlvo(alvo)} ${brl(alvo.obj.valor)} (código ${rec}): o estorno ${est} já está no caixa, mas não consegui tirar da prestação (${(x && x.erro) || 'erro'})`]);
    }
    return n;
  }
  // Recarrega do banco se outra pessoa gravou (só quando não há nada pendente aqui).
  // Resposta velha (algo foi salvo / mudou enquanto lia) é jogada fora.
  async function recarregarSeMudou(forcar) {
    if (!N || app.fase !== 'pronto' || app.empresaMudou || app.sujo || app.salvando || app.ocupado || app.timer || app.recarregarPendente) return false;
    if (!forcar && Date.now() - app.ultimaCarga < 5000) return false;
    if (!forcar && ui.gaveta && (ui.rascunho || ui.rascRede || ui.rascFaixa)) return false;
    const v0 = app.versao, s0 = app.salvouEm, m0 = app.mudancas, n0 = N;
    let r;
    try { r = await window.FutebolBanco.carregarEstado(); } catch (e) { r = null; }
    app.ultimaCarga = Date.now();
    if (r && r.empresaMudou) { entrarSoLeitura(); return false; }
    if (!r || !r.ok || !r.estado) return false;
    if (app.empresaId && r.empresaId && r.empresaId !== app.empresaId) { entrarSoLeitura(); return false; }
    if (N !== n0 || app.versao !== v0 || app.salvouEm !== s0 || app.mudancas !== m0) return false;   // mudou enquanto lia
    if (app.sujo || app.salvando || app.ocupado || app.timer || app.recarregarPendente || app.empresaMudou) return false;
    if (!(Number(r.versao) >= app.versao)) return false;                                               // leitura mais velha
    if (r.versao === app.versao && !forcar) return false;
    trocarEstado(r.estado, r.versao);
    render();
    return true;
  }
  function soltarEmpresa() { try { const B = window.FutebolBanco; if (B && typeof B.soltarEmpresa === 'function') B.soltarEmpresa(); } catch (_) { /* nada */ } }
  function reiniciarPorEmpresa() {
    if (app.timer) { clearTimeout(app.timer); app.timer = null; }
    soltarEmpresa();
    N = null; st = null;
    Object.assign(app, { fase: 'inicial', versao: 0, empresaId: null, sujo: false, erroSalvar: null, salvouEm: 0, ultimaCarga: 0,
      recarregarPendente: false, empresaMudou: false, empresaNome: '', empresaNova: '', saidaComPendencia: false });
    limparUi(); ui.semanas = null; ui.arquivos = {}; ui.perdidos = null; ui.avisos = null; ui.pdfConferido = false; ui.etapa = {};
    emVoo.clear(); geradosSemTentar.clear(); confirmados.caixa.clear(); confirmados.estornos.clear(); avisadosDesfeitos.clear();
    if (C) C.camada.innerHTML = '';
    // espera o RamoEmpresa trocar o ramo (se a empresa nova não é de futebol, o sistema sai desta página)
    setTimeout(() => { const vis = NOMES_TELA.find(secaoVisivel); if (vis && app.fase === 'inicial') abrir(vis); }, 1500);
  }
  // ---- empresa trocada em outra aba / no seletor: só consulta até recarregar a página
  const empresaViva = () => { try { return MAI(String((typeof window.getCompany === 'function' && window.getCompany()) || '').trim()); } catch (_) { return ''; } };
  function nomeEmpresaCarregada() {
    try {
      const B = window.FutebolBanco, f = B && typeof B.empresaFixada === 'function' ? B.empresaFixada() : null;
      if (f && f.nome) return MAI(String(f.nome).trim());
    } catch (_) { /* sem empresa fixada */ }
    return app.empresaNome || '';
  }
  function entrarSoLeitura(nomeNovo) {
    if (!app.empresaNova && nomeNovo) app.empresaNova = MAI(String(nomeNovo).trim());
    if (app.empresaMudou) return;
    app.empresaMudou = true;
    if (!app.empresaNova) { const v = empresaViva(); if (v && v !== nomeEmpresaCarregada()) app.empresaNova = v; }
    // ainda tinha algo por gravar: o recarregamento da página pergunta antes
    if (app.sujo || app.salvando || app.ocupado || app.timer || app.erroSalvar) app.saidaComPendencia = true;
    ui.menu = null; ui.folha = null;
    toast(MSG_EMPRESA);
    render();
  }
  function conferirEmpresaViva(novoValor) {
    if (!app.empresaId || app.empresaMudou) return false;
    const carregada = nomeEmpresaCarregada();
    if (!carregada) return false;
    const viva = empresaViva() || MAI(String(novoValor || '').trim());
    if (!viva || viva === carregada) return false;
    entrarSoLeitura(viva);
    return true;
  }
  // Operação de dinheiro: trava os botões que mudam a prestação; um conflito no meio dela só
  // recarrega no fim (o estado não muda embaixo da operação).
  async function comTrava(fn) {
    app.ocupado++; pintarStatus();
    try { return await fn(); }
    finally {
      app.ocupado--; pintarStatus();
      if (app.ocupado === 0 && app.recarregarPendente) {
        app.recarregarPendente = false;
        try { await recarregarPorConflito(); } catch (e) { console.error('[Futebol]', e); }
      }
    }
  }
  // Chamada ao FutebolBanco que nunca lança; { empresaMudou } deixa a tela só para consulta
  async function chamar(fn, ...args) {
    const B = window.FutebolBanco;
    let r;
    try { r = (B && typeof B[fn] === 'function') ? await B[fn](...args) : { erro: MSG_ATUALIZAR }; }
    catch (e) { r = { erro: (e && e.message) || 'Erro no banco.' }; }
    if (r && r.empresaMudou) entrarSoLeitura();
    return r || { erro: 'Sem resposta do banco.' };
  }

  // ================================================================ DINHEIRO (caixa e Financeiro)
  const nomeCob = cobId => { const r = st.redes.find(x => x.id === cobId); return r ? r.nome : ((N.gerente(cobId) || {}).nome || String(cobId)); };
  const descricaoLanc = nome => `Prestação futebol ${N.rotuloSemana()} · ${nome}`;
  const temGerador = () => !!(window.FutebolBanco && typeof window.FutebolBanco.novoCodigo === 'function');
  function gerarCodigo(direcao, nome) {
    if (!temGerador()) return null;
    try { const c = window.FutebolBanco.novoCodigo(direcao, nome, hoje()); return c ? String(c) : null; } catch (_) { return null; }
  }
  // ---- recebimentos (entradas): baixa de cobrança ou entrada avulsa. alvo = { tipo, cobId?, id, obj }
  function todosRecebimentos() {
    const out = [];
    if (!st) return out;
    for (const [cobId, l] of Object.entries(st.baixas || {})) for (const b of (l || [])) if (ehRecebimento(b)) out.push({ tipo: 'baixa', cobId, id: b.id, obj: b });
    for (const a of (st.avulsos || [])) if (a && a.tipo === 'entrada') out.push({ tipo: 'avulso', id: a.id, obj: a });
    return out;
  }
  // No estado ATUAL (pode ter sido recarregado): pelo código quando já tem, senão pelo id
  function acharRec(ref) {
    if (!N || !st || !ref) return null;
    if (ref.codigo) return todosRecebimentos().find(x => x.obj.codigo === ref.codigo) || null;
    return todosRecebimentos().find(x => x.tipo === ref.tipo && mesmo(x.id, ref.id) && (x.tipo === 'avulso' || x.cobId === ref.cobId)) || null;
  }
  const nomeAlvo = alvo => (alvo.tipo === 'baixa' ? nomeCob(alvo.cobId) : alvo.obj.descricao);
  const marcarRec = (alvo, d) => (alvo.tipo === 'baixa' ? N.marcarCaixa(alvo.cobId, alvo.id, d) : N.marcarCaixaAvulso(alvo.id, d));
  function marcarEst(alvo, d) {
    if (alvo.tipo === 'baixa') return typeof N.marcarEstorno === 'function' ? N.marcarEstorno(alvo.cobId, alvo.id, d) : { erro: MSG_ATUALIZAR };
    return typeof N.marcarEstornoAvulso === 'function' ? N.marcarEstornoAvulso(alvo.id, d) : { erro: MSG_ATUALIZAR };
  }
  const removerRec = alvo => (alvo.tipo === 'baixa' ? N.removerBaixa(alvo.cobId, alvo.id) : N.rmAvulso(alvo.id));
  function estornosPendentes() {
    if (!N) return [];
    if (typeof N.estornosPendentes === 'function') return N.estornosPendentes() || [];
    return todosRecebimentos().filter(x => x.obj.estorno).map(x => ({ tipo: x.tipo, cobId: x.cobId, id: x.id, nome: nomeAlvo(x), valor: x.obj.valor, conta: x.obj.conta, codigo: x.obj.codigo || null, estorno: clone(x.obj.estorno) }));
  }
  // "Tentar de novo": sem confirmação do caixa, sem estorno guardado e que não está indo agora
  function recebimentosParaTentar() {
    if (!N) return [];
    return N.recebimentosSemCaixa().filter(x => { const al = acharRec({ tipo: x.tipo, cobId: x.cobId, id: x.id }); return !!al && !al.obj.estorno && !(al.obj.codigo && emVoo.has(al.obj.codigo)); });
  }
  const estornosParaTentar = () => estornosPendentes().filter(e => !(e.estorno && e.estorno.codigo && emVoo.has(e.estorno.codigo)));
  // O que impede começar a semana nova: recebimento sem confirmação do caixa / estorno sem confirmação
  function pendenciasDeCaixa() {
    if (!N) return [];
    const rec = N.recebimentosSemCaixa().filter(x => { const al = acharRec({ tipo: x.tipo, cobId: x.cobId, id: x.id }); return !al || !al.obj.estorno; })
      .map(x => `Recebimento ${x.nome} ${brl(x.valor)}${x.codigo ? ` (código ${x.codigo})` : ''}`);
    const est = estornosPendentes().map(e => `Desfazer o recebimento ${e.nome} ${brl(e.valor)}${e.estorno && e.estorno.codigo ? ` (estorno ${e.estorno.codigo})` : ''}`);
    return rec.concat(est);
  }
  // Recebimento → caixa, GRAVANDO ANTES: o código é gerado e salvo no estado; só depois vai ao caixa,
  // sempre com esse código (nova tentativa = "já existia", nunca lança duas vezes).
  // Devolve { ok:true } ou { ok:false, motivo:'salvar'|'caixa'|'perdido'|'codigo'|'estornando'|'empresa'|'nada', erro }
  async function lancarRecebimentoCaixa(ref) {
    return comTrava(async () => {
      let alvo = acharRec(ref);
      if (!alvo) return { ok: false, motivo: 'nada' };
      if (alvo.obj.caixa === 'ok') return { ok: true, jaEstava: true };
      if (alvo.obj.estorno) return { ok: false, motivo: 'estornando' };
      if (app.empresaMudou) return { ok: false, motivo: 'empresa' };
      const nome = nomeAlvo(alvo);
      if (!alvo.obj.codigo) {                                   // recebimento novo (ou antigo sem código)
        const novo = gerarCodigo('REC', nome);
        if (!novo) return { ok: false, motivo: 'codigo', erro: MSG_ATUALIZAR };
        const m = marcarRec(alvo, { codigo: novo, status: 'pendente' });
        if (!m || m.erro) return { ok: false, motivo: 'caixa', erro: (m && m.erro) || 'Não consegui guardar o código.' };
        geradosSemTentar.add(novo);
      }
      const codigo = alvo.obj.codigo, valor = alvo.obj.valor, conta = alvo.obj.conta;
      const ref0 = { tipo: alvo.tipo, cobId: alvo.cobId, id: alvo.id, codigo };
      // 1) o código fica no banco ANTES do caixa
      if (!(await gravarJa())) return { ok: false, motivo: app.empresaMudou ? 'empresa' : 'salvar' };
      if (app.empresaMudou) return { ok: false, motivo: 'empresa' };   // trocou de empresa durante a gravação
      alvo = acharRec(ref0);
      if (!alvo) return { ok: false, motivo: 'nada' };
      // 2) caixa
      const descricao = alvo.tipo === 'baixa' ? descricaoLanc(nome) : `Entrada avulsa futebol ${N.rotuloSemana()} · ${nome}`;
      geradosSemTentar.delete(codigo); emVoo.add(codigo);
      let r;
      try { r = await chamar('lancarRecebimento', { gerenteNome: nome, valorCent: valor, conta, data: hoje(), descricao, codigo }); }
      finally { emVoo.delete(codigo); }
      const final = (r && r.ok && r.codigo) || codigo;
      // (o banco pode ter trocado o código se ele já era de outro lançamento: guarda pelo pedido e pelo final)
      if (r && r.ok) { const c = { codigo: final, tx: r.transactionId || null }; confirmados.caixa.set(codigo, c); confirmados.caixa.set(final, c); }
      // 3) resultado no estado ATUAL
      const atual = acharRec(ref0);
      if (!atual) {
        avisarPerdidos([`Recebimento ${nome} ${brl(valor)} (código ${final})${r && r.ok ? ' já está no caixa' : ' pode já estar no caixa'}, mas não está mais na prestação`]);
        render();
        return { ok: false, motivo: 'perdido' };
      }
      if (r && r.ok) {
        marcarRec(atual, { codigo: final, status: 'ok', transactionId: r.transactionId });
        audit('fut_recebimento_lancado', Object.assign(atual.tipo === 'baixa' ? { gerente: nome } : { descricao: nome, avulso: true }, { valor: valor / 100, conta, codigo: final, semana: st.semana.ini }));
        await gravarJa();
        return { ok: true };
      }
      const erro = (r && r.erro) || 'Não foi para o caixa.';
      marcarRec(atual, { codigo, status: 'erro', erro });
      await gravarJa();
      return { ok: false, motivo: r && r.empresaMudou ? 'empresa' : 'caixa', erro };
    });
  }
  // Desfazer um recebimento que tem código: guarda o estorno (com código fixo) ANTES, estorna no caixa
  // e só então tira da prestação. Sem código (nunca foi ao caixa) só tira daqui.
  // Devolve { ok:true } ou { ok:false, motivo:'salvar'|'caixa'|'remover'|'codigo'|'empresa', erro }
  async function desfazerRecebimentoCaixa(ref) {
    return comTrava(async () => {
      const alvo = acharRec(ref);
      if (!alvo) return { ok: true, nada: true };
      if (app.empresaMudou) return { ok: false, motivo: 'empresa' };
      const o = alvo.obj, nome = nomeAlvo(alvo), valor = o.valor, conta = o.conta, original = o.codigo;
      if (!original) {
        const x = removerRec(alvo);
        if (!x || x.erro) return { ok: false, motivo: 'remover', erro: (x && x.erro) || 'Não consegui remover.' };
        await gravarJa();
        return { ok: true, local: true };
      }
      let est = o.estorno && o.estorno.codigo;
      if (!est) {
        est = gerarCodigo('PAG', nome);
        if (!est) return { ok: false, motivo: 'codigo', erro: MSG_ATUALIZAR };
        geradosSemTentar.add(est);
      }
      const m = marcarEst(alvo, { codigo: est, status: 'pendente' });
      if (!m || m.erro) return { ok: false, motivo: 'remover', erro: (m && m.erro) || 'Não consegui guardar o estorno.' };
      const ref0 = { tipo: alvo.tipo, cobId: alvo.cobId, id: alvo.id, codigo: original };
      // 1) o estorno (com o código) fica no banco ANTES do caixa
      if (!(await gravarJa())) return { ok: false, motivo: app.empresaMudou ? 'empresa' : 'salvar' };
      if (app.empresaMudou) return { ok: false, motivo: 'empresa' };   // trocou de empresa durante a gravação
      // 2) caixa (mesmo código em toda tentativa)
      geradosSemTentar.delete(est); emVoo.add(est);
      let r;
      try { r = await chamar('estornarRecebimento', { codigoOriginal: original, codigo: est, gerenteNome: nome, valorCent: valor, conta, data: hoje() }); }
      finally { emVoo.delete(est); }
      // 3) resultado no estado ATUAL
      const atual = acharRec(ref0);
      if (r && r.ok) {
        confirmados.estornos.set(original, r.codigo || est);
        audit('fut_recebimento_estornado', { gerente: nome, valor: valor / 100, conta, codigo: original, estorno: r.codigo || est, naoEstavaNoCaixa: !!r.naoEstavaNoCaixa, semana: st ? st.semana.ini : null });
        if (!atual) return { ok: true };
        const x = removerRec(atual);
        if (!x || x.erro) {
          // ex.: a semana foi fechada com o estorno pendente → reabrir e tentar de novo (o caixa responde "já existia")
          const erro = st.fechada ? 'O estorno já está no caixa, mas a semana está fechada: reabra a semana e toque em "tentar de novo" para tirar o recebimento.'
            : `O estorno já está no caixa, mas não consegui tirar o recebimento da prestação: ${(x && x.erro) || 'erro'}. Toque em "tentar de novo".`;
          marcarEst(atual, { codigo: est, status: 'erro', erro });
          await gravarJa();
          return { ok: false, motivo: 'remover', erro };
        }
        await gravarJa();
        return { ok: true, naoEstavaNoCaixa: !!r.naoEstavaNoCaixa };
      }
      const erro = (r && r.erro) || 'O estorno no caixa falhou.';
      if (atual) marcarEst(atual, { codigo: est, status: 'erro', erro });
      await gravarJa();
      return { ok: false, motivo: r && r.empresaMudou ? 'empresa' : 'caixa', erro };
    });
  }
  function avisoRecebimento(x, okMsg, falhaMsg) {
    if (!x) return;
    if (x.ok) { toast(okMsg); return; }
    switch (x.motivo) {
      case 'caixa': toast(falhaMsg); return;
      case 'codigo': toast(x.erro || MSG_ATUALIZAR); return;
      case 'estornando': toast('Esse recebimento está sendo desfeito: use o "tentar de novo" do estorno.'); return;
      case 'salvar': if (app.erroSalvar) toast('A prestação não salvou, então o recebimento ainda não foi para o caixa. Use "tentar de novo" quando a internet voltar.'); return;
      case 'perdido': toast('Atenção: veja o aviso no topo da tela.'); return;
      default: return;              // empresa mudou / nada: o aviso já apareceu
    }
  }
  function avisoEstorno(x, okMsg) {
    if (!x) return;
    if (x.ok) { toast(okMsg); return; }
    switch (x.motivo) {
      case 'caixa': toast('Não desfiz: ' + (x.erro || 'o estorno no caixa falhou.') + ' Use "tentar de novo".'); return;
      case 'remover': case 'codigo': toast(x.erro || MSG_ATUALIZAR); return;
      case 'salvar': if (app.erroSalvar) toast('A prestação não salvou, então nada foi estornado no caixa. Tente de novo quando a internet voltar.'); return;
      default: return;
    }
  }
  // ---- pagamentos (empresa → gerente / avulsos): fila de aprovação do Financeiro
  function acharPend(cobId, pid, codigo) {
    const l = (st && st.pendentes && st.pendentes[cobId]) || [];
    return (codigo && l.find(x => x.codigo === codigo)) || l.find(x => mesmo(x.id, pid)) || null;
  }
  // O Financeiro já aprovou este código: aplica aqui com o valor do caixa (sem valor → pergunta ao banco)
  async function aplicarAprovado(codigo, valorCent) {
    if (!codigo || !N) return false;
    let v = valorCent === null || valorCent === undefined || valorCent === '' ? NaN : Number(valorCent), info = {};
    if (!Number.isFinite(v)) {
      const s = await chamar('statusPagamentos', [codigo]);
      const x = s && s.ok && s.status ? s.status[codigo] : null;
      if (!x || x.status !== 'aprovado') return false;
      v = x.valorCent; info = { em: x.em, por: x.por };
    }
    if (!N) return false;
    const r = N.aprovarPagamento(codigo, v, info);
    return !!(r && (r.mudou || r.aplicado));
  }
  // Valor informado e <= 0 (aprovado com R$ 0,00): nada saiu do caixa. Sem valor NÃO conta como zero.
  const valorZerado = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) <= 0;
  // Antes de reenviar um recusado: o Financeiro pode ter aprovado depois (a aprovação vale mais que a recusa)
  async function conferirAntesDeReenviar(codigo) {
    const s = await chamar('statusPagamentos', [codigo]);
    if (!s || !s.ok) { if (!s || !s.empresaMudou) toast('Não consegui conferir no Financeiro: ' + ((s && s.erro) || 'erro') + ' Tente de novo.'); return 'erro'; }
    const x = s.status && s.status[codigo];
    if (x && x.status === 'aprovado' && Number(x.valorCent) > 0) {
      N.aprovarPagamento(codigo, x.valorCent, { em: x.em, por: x.por });
      toast('Esse pagamento já tinha sido aprovado no Financeiro. Atualizei a prestação.');
      return 'sim';
    }
    return 'nao';
  }
  // Pagamento da empresa (cobrança): manda para a fila do Financeiro e guarda o código
  async function enviarPendente(cobId, pid) {
    return comTrava(async () => {
      const it = acharPend(cobId, pid);
      if (!it || app.empresaMudou) return false;
      const calc = N.calcular(), cob = calc.cobs.find(c => c.id === cobId);
      const nome = cob ? cob.nome : nomeCob(cobId);
      const gerenteId = cob ? (cob.tipo === 'rede' ? cob.responsavel : cob.id) : cobId;
      const codAntes = it.codigo || null, valor = it.valor, conta = it.conta;
      const r = await chamar('enviarPagamento', { gerenteId, gerenteNome: nome, valorCent: valor, conta, data: hoje(), descricao: descricaoLanc(nome), codigo: codAntes || undefined });
      const atual = N ? acharPend(cobId, pid, codAntes) : null;
      let ok = false;
      if (r && r.ok) {
        if (!atual) { avisarPerdidos([`Pagamento ${nome} ${brl(valor)} enviado ao Financeiro (código ${r.codigo})`]); render(); return false; }
        N.definirCodigoPendente(cobId, atual.id, r.codigo); ok = true;
        audit('fut_pagamento_enviado', { gerente: nome, valor: valor / 100, conta, codigo: r.codigo, semana: st.semana.ini });
        toast('Pagamento enviado para aprovação no Financeiro.');
      } else if (r && r.aprovado) {
        toast('Esse pagamento já foi aprovado no Financeiro. Atualizei a prestação.');
        if (codAntes) await aplicarAprovado(codAntes, r.valorCent);
      } else if (!r || !r.empresaMudou) {
        if (atual) N.marcarErroPendente(cobId, atual.id, (r && r.erro) || 'Não foi para o Financeiro.');
        toast('Não foi para o Financeiro: ' + ((r && r.erro) || 'erro') + ' Use "tentar de novo".');
      }
      await gravarJa();
      return ok;
    });
  }
  async function enviarAvulso(id) {
    return comTrava(async () => {
      const a = st.avulsos.find(x => mesmo(x.id, id));
      if (!a || a.tipo !== 'saida' || a.pago !== 'pendente' || app.empresaMudou) return false;
      const codAntes = a.codigo || null, valor = a.valor, conta = a.conta, desc = a.descricao;
      const r = await chamar('enviarPagamento', { gerenteId: null, gerenteNome: desc, valorCent: valor, conta, data: hoje(), descricao: `Pagamento futebol ${N.rotuloSemana()} · ${desc}`, codigo: codAntes || undefined });
      const atual = N ? st.avulsos.find(x => mesmo(x.id, id) && x.tipo === 'saida') : null;
      let ok = false;
      if (r && r.ok) {
        if (!atual) { avisarPerdidos([`Pagamento avulso ${desc} ${brl(valor)} enviado ao Financeiro (código ${r.codigo})`]); render(); return false; }
        N.definirCodigoAvulso(atual.id, r.codigo); ok = true;
        audit('fut_pagamento_enviado', { descricao: desc, valor: valor / 100, conta, codigo: r.codigo, avulso: true, semana: st.semana.ini });
        toast('Pagamento enviado para aprovação no Financeiro.');
      } else if (r && r.aprovado) {
        toast('Esse pagamento já foi aprovado no Financeiro. Atualizei a prestação.');
        if (codAntes) await aplicarAprovado(codAntes, r.valorCent);
      } else if (!r || !r.empresaMudou) {
        if (atual) N.marcarErroAvulso(atual.id, (r && r.erro) || 'Não foi para o Financeiro.');
        toast('Não foi para o Financeiro: ' + ((r && r.erro) || 'erro') + ' Use "Tentar de novo".');
      }
      await gravarJa();
      return ok;
    });
  }
  // Tira da fila do Financeiro (a trava gravada pelo banco impede aprovar depois).
  // 'ok' = cancelado (ou não tinha código) · 'aprovado' = já tinha sido aprovado (aplicado aqui) · 'erro'
  async function cancelarNoFinanceiro(codigo, desc) {
    if (!codigo) return 'ok';
    if (app.empresaMudou) return 'erro';               // o aviso da troca de empresa já apareceu
    const r = await chamar('cancelarPagamento', codigo);
    if (r && r.ok) { audit('fut_pagamento_cancelado', Object.assign({ codigo, semana: st.semana.ini }, desc || {})); return 'ok'; }
    // aprovado com R$ 0,00 (mesma regra do aprovarPagamento): nada saiu do caixa → pode tirar daqui
    if (r && r.aprovado && valorZerado(r.valorCent)) {
      audit('fut_pagamento_cancelado', Object.assign({ codigo, semana: st.semana.ini, aprovadoComZero: true }, desc || {}));
      return 'ok';
    }
    if (r && r.aprovado) {
      toast('Esse pagamento já foi aprovado no Financeiro; não dá mais para cancelar.');
      await aplicarAprovado(codigo, r.valorCent);
      await gravarJa();
      return 'aprovado';
    }
    if (!r || !r.empresaMudou) toast('Não consegui cancelar no Financeiro: ' + ((r && r.erro) || 'erro'));
    return 'erro';
  }
  // Nome e valor de um pagamento aprovado (para o aviso quando o Financeiro desfaz)
  function infoAprovado(codigo) {
    for (const [cobId, l] of Object.entries(st.baixas || {})) for (const b of (l || [])) if (b.codigo === codigo && b.sentido === 'saida') return { nome: nomeCob(cobId), valor: b.valor };
    const a = (st.avulsos || []).find(x => x.tipo === 'saida' && x.codigo === codigo);
    return a ? { nome: a.descricao, valor: a.valor } : { nome: '', valor: 0 };
  }
  // Aprovações / recusas do Financeiro e conferência do caixa → prestação.
  // Devolve { ok (as consultas deram certo), mudou, pulou?, erro? }. Uma de cada vez (quem chama
  // durante uma conferência em andamento recebe o resultado dela).
  function sincronizar(manual) {
    if (app.sincPromessa) return app.sincPromessa;
    if (!N || app.fase !== 'pronto' || app.ocupado || !podeEditar()) return Promise.resolve({ ok: false, pulou: true, mudou: false });
    const p = sincronizarAgora(manual).catch(e => { console.error('[Futebol]', e); app.sincronizando = false; pintarStatus(); return { ok: false, mudou: false, erro: (e && e.message) || String(e) }; });
    app.sincPromessa = p;
    p.then(() => { if (app.sincPromessa === p) app.sincPromessa = null; });
    return p;
  }
  async function sincronizarAgora(manual) {
    // o que já estava por gravar é do usuário: um conflito nessa gravação pede para refazer
    const motivo = (app.sujo || app.timer || app.erroSalvar) ? 'usuario' : 'auto';
    const avisaErro = manual && manual !== 'fechar';
    const pag = N.codigosPagamento().filter(x => (x.status === 'pendente' || x.status === 'recusado') && !x.aprovadoAguardando).map(x => x.codigo);
    const aprov = typeof N.codigosAprovadosDaSemana === 'function' ? (N.codigosAprovadosDaSemana() || []).filter(Boolean) : [];
    const temRec = !!(window.FutebolBanco && typeof window.FutebolBanco.statusRecebimentos === 'function');
    const recs = temRec ? todosRecebimentos().filter(x => x.obj.codigo && (x.obj.estorno || x.obj.caixa === 'pendente' || x.obj.caixa === 'erro')) : [];
    const rec = recs.map(x => x.obj.codigo);
    // recebimento esperando o caixa: o banco só diz "está no caixa" se a linha com o código é ESTE
    // recebimento (mesma regra do lancarRecebimento: gerente ou valor). Estorno pendente: só o código
    // (vale a linha do Futebol com esse código, que é a que o estorno desfaria).
    const detRec = {};
    for (const x of recs) if (!x.obj.estorno) detRec[x.obj.codigo] = { gerenteNome: nomeAlvo(x), valorCent: x.obj.valor };
    const codsPag = [...new Set(pag.concat(aprov))], codsRec = [...new Set(rec)];
    if (!codsPag.length && !codsRec.length) {
      if (manual === 'botao') toast('Nenhum pagamento aguardando aprovação.');
      return { ok: true, mudou: false };
    }
    app.sincronizando = true; pintarStatus();
    let rp = null, rr = null;
    try {
      if (codsPag.length) rp = await chamar('statusPagamentos', codsPag);
      if (codsRec.length) rr = await chamar('statusRecebimentos', codsRec, detRec);
    } finally { app.sincronizando = false; pintarStatus(); }
    const okPag = !codsPag.length || !!(rp && rp.ok), okRec = !codsRec.length || !!(rr && rr.ok);
    const erro = (!okPag && ((rp && rp.erro) || 'erro')) || (!okRec && ((rr && rr.erro) || 'erro')) || '';
    if (!N || app.fase !== 'pronto' || app.empresaMudou) return { ok: false, mudou: false, erro: erro || MSG_EMPRESA };
    const antes = JSON.stringify(N.exportar());
    let ap = 0, gu = 0, rc = 0, zero = 0, desf = 0, cx = 0, est = 0;
    if (okPag && rp && rp.status) {
      for (const cod of pag) {
        const s = rp.status[cod];
        if (!s) continue;
        if (s.status === 'aprovado') {
          const x = N.aprovarPagamento(cod, s.valorCent, { em: s.em, por: s.por });
          if (x && x.mudou !== false) { if (x.aplicado) ap++; else if (x.recusado) zero++; else if (x.guardado || x.mudou) gu++; }
        } else if (s.status === 'recusado' || s.status === 'sumiu') {
          const x = N.recusarPagamento(cod);
          if (x && x.mudou) rc++;
        }
      }
      // pagamento já aprovado que o Financeiro desfez (lançamento apagado no caixa)
      for (const cod of aprov) {
        const s = rp.status[cod];
        if (!s || (s.status !== 'recusado' && s.status !== 'sumiu') || typeof N.reverterAprovacao !== 'function') continue;
        const info = infoAprovado(cod);
        const x = N.reverterAprovacao(cod, 'pagamento desfeito no Financeiro');
        const nome = (x && x.nome) || info.nome, valor = x && Number.isFinite(Number(x.valor)) && x.valor ? x.valor : info.valor;
        if (x && x.revertido) {
          desf++;
          // pagamento de quem já saiu das prestações: o valor volta para o saldo guardado dele
          const onde = x.removido ? (x.saldoDevolvido ? ' O valor voltou para o saldo guardado dele.' : ' Ele saiu da prestação.') : ' Ele voltou a ficar em aberto aqui.';
          avisarFinanceiro(`Pagamento de ${brl(valor)} para ${nome} foi desfeito no Financeiro.${onde}`);
          audit('fut_pagamento_desfeito', { codigo: cod, gerente: nome, valor: valor / 100, semana: st.semana.ini });
        } else if (x && x.fechada && !avisadosDesfeitos.has(cod)) {
          avisadosDesfeitos.add(cod);
          avisarFinanceiro(`Pagamento de ${brl(valor)} para ${nome} foi desfeito no Financeiro, mas a semana já está fechada: confira o fechamento (reabra a semana para corrigir).`);
        }
      }
    }
    if (okRec && rr && rr.status) {
      for (const cod of codsRec) {
        const s = rr.status[cod], alvo = s ? acharRec({ codigo: cod }) : null;
        if (!alvo || emVoo.has(cod) || (alvo.obj.estorno && emVoo.has(alvo.obj.estorno.codigo))) continue;
        const o = alvo.obj;
        if (o.estorno || s.estornado) {
          // desfazer que não terminou: o estorno está no caixa (ou o recebimento nem chegou lá) → tira daqui
          if (!(s.estornado || !s.noCaixa)) continue;
          const nome = nomeAlvo(alvo), valor = o.valor, tinha = !!o.estorno;
          const x = removerRec(alvo);
          if (x && x.ok) {
            est++;
            if (s.estornado) confirmados.estornos.set(cod, s.estornoCodigo || (o.estorno && o.estorno.codigo) || '');
            if (!tinha) avisarFinanceiro(`O recebimento de ${brl(valor)} de ${nome} foi estornado no caixa; tirei da prestação.`);
          } else if (!avisadosDesfeitos.has('est:' + cod)) {
            avisadosDesfeitos.add('est:' + cod);
            avisarFinanceiro(`O recebimento de ${brl(valor)} de ${nome} foi estornado no caixa, mas não consegui tirar da prestação: ${(x && x.erro) || 'erro'}`);
          }
        } else if (s.noCaixa && o.caixa !== 'ok') {
          const x = marcarRec(alvo, { codigo: cod, status: 'ok' });
          if (x && x.ok) { cx++; confirmados.caixa.set(cod, { codigo: cod, tx: o.transactionId || null }); }
        }
      }
    }
    const mudou = JSON.stringify(N.exportar()) !== antes;
    const falhou = !okPag || !okRec;
    if (falhou && avisaErro) toast('Não consegui ver as aprovações do Financeiro: ' + erro);
    if (mudou) {
      const partes = [];
      if (ap) partes.push(`${ap} pagamento(s) aprovado(s) no Financeiro`);
      if (gu) partes.push(`${gu} aprovado(s) depois de fechar: entram na próxima semana`);
      if (zero) partes.push(`${zero} aprovado(s) com R$ 0,00: ficou como recusado`);
      if (rc) partes.push(`${rc} recusado(s) no Financeiro`);
      if (desf) partes.push(`${desf} pagamento(s) desfeito(s) no Financeiro`);
      if (cx) partes.push(`${cx} recebimento(s) confirmado(s) no caixa`);
      if (est) partes.push(`${est} recebimento(s) desfeito(s) no caixa`);
      if (partes.length && !(falhou && avisaErro)) toast(partes.join(' · ') + '.');
      renderSeguro();
      await salvarAgora(motivo);
    } else if (manual === 'botao' && okPag && okRec) toast('Nada novo no Financeiro.');
    return { ok: okPag && okRec, mudou, erro };
  }

  // ================================================================ PDF DO SITE
  function escolherPdf() {
    if (!podeEditar() || st.fechada) return;
    if (st.pdf && !window.confirm('Trocar o PDF desta semana? A leitura atual é substituída (os recebimentos e ajustes continuam).')) return;
    garantirCamadas();
    try { C.arquivo.value = ''; } catch (_) { /* nada */ }
    C.arquivo.click();
  }
  async function importarArquivo(file, jaConfirmou) {
    if (!file || !N || !podeEditar() || st.fechada) return;
    if (st.pdf && !jaConfirmou && !window.confirm('Trocar o PDF desta semana? A leitura atual é substituída (os recebimentos e ajustes continuam).')) return;
    const P = window.FutebolPdf;
    if (!P || typeof P.lerArquivo !== 'function') return toast('O leitor de PDF não carregou. Recarregue a página.');
    ui.lendoPdf = true; render(); toast('Lendo o PDF…');
    let r;
    try { r = await P.lerArquivo(file); } catch (e) { r = { erro: 'Não consegui ler o PDF. Tente de novo.' }; }
    ui.lendoPdf = false;
    if (!r || !r.ok) { toast((r && r.erro) || 'Não consegui ler o PDF.'); render(); return; }
    const avisos = (r.avisos || []).slice();
    const meta = Object.assign({}, r.meta || {}, { arquivo: String(file.name || ''), avisos });
    if (!N || !podeEditar() || st.fechada) { render(); return; }      // recarregou / empresa mudou enquanto lia
    const x = N.importarPdf(r.pdf, r.totalBanca, meta);
    if (!x || x.erro) { toast((x && x.erro) || 'Não consegui usar o PDF.'); render(); return; }
    ui.pdfConferido = null;
    // saiu das telas do Futebol enquanto lia: nada de folha por cima da outra página
    if (!algumaVisivel()) { toast('PDF lido. Abra a Prestação da semana para conferir.'); salvar(); render(); return; }
    ui.gaveta = null;
    ui.folha = x.novos.length ? { tipo: 'novos', campos: {} } : (avisos.length || !x.confere ? { tipo: 'pdf', campos: {} } : null);
    toast(x.novos.length ? `PDF lido. ${x.novos.length === 1 ? 'Tem 1 vendedor novo' : `Tem ${x.novos.length} vendedores novos`} sem cadastro: confirme.`
      : x.confere ? (avisos.length ? 'PDF lido e confere, mas a leitura tem avisos. Confira.' : 'PDF lido: tudo confere com o total do site.') : 'PDF lido, mas não fecha com o total do site. Confira.');
    salvar();
    render();
  }

  // ================================================================ SEMANAS ANTERIORES (banco)
  async function carregarListaSemanas() {
    ui.semanas = null; render();
    const r = await window.FutebolBanco.listarSemanas();
    ui.semanas = r && r.ok !== false && !r.erro ? Array.from(r.semanas || r) : { erro: (r && r.erro) || 'Não consegui buscar as semanas.' };
    render();
  }
  async function abrirSemanaGuardada(uid) {
    if (!ui.arquivos[uid]) {
      toast('Abrindo a semana…');
      const r = await window.FutebolBanco.carregarSemana(uid);
      if (!r || !r.ok || !r.arquivo) return toast((r && r.erro) || 'Não consegui abrir a semana.');
      if (!r.arquivo.relatorios) return toast('Essa semana não tem relatórios guardados.');
      ui.arquivos[uid] = r.arquivo;
      if (!algumaVisivel()) return toast('Semana carregada. Abra Fechamento › Semanas anteriores para ver os relatórios.');
    }
    ui.folha = { tipo: 'relatorio', id: 'todos', visao: uid, campos: {} };
    render();
  }

  // ================================================================ EVENTOS
  function abrirFolha(tipo, id, extra) {
    ui.folha = Object.assign({ tipo, id, campos: {} }, extra || {}); ui.menu = null;
    if (tipo === 'historico') { carregarListaSemanas(); return; }
    render();
    setTimeout(() => {
      if (mobile() || !C || !C.camada.querySelector) return;
      const el = C.camada.querySelector('.ft-folha [data-ft-f="valor"], .ft-folha input, .ft-folha select');
      if (el && el.focus) el.focus();
    }, 0);
  }
  function resultado(r, okMsg) { if (r && r.erro) { toast(r.erro); return false; } if (r && r.aviso) toast(r.aviso); else if (okMsg) toast(okMsg); return true; }
  function irPara(tela) {
    if (!TELAS[tela]) return;
    if (typeof window.showPage === 'function') window.showPage(TELAS[tela].rota);
    else abrir(tela);
  }

  async function aoClicar(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-ft-a]') : null;
    if (!el) { if (ui.menu && !(e.target && e.target.closest && e.target.closest('.ft-menu'))) { ui.menu = null; render(); } return; }
    if (el.disabled) return;
    const a = el.dataset.ftA, id = el.dataset.ftId, v = el.dataset.ftV;
    if (a !== 'menu' && ui.menu) ui.menu = null;
    // começo (antes de ter a prestação)
    if (a === 'recarregar-pagina') { recarregarPagina(); return; }
    if (app.fase !== 'pronto' || !N) {
      if (!INICIO_OK.has(a)) return;
      if (a === 'tentar-de-novo' || a === 'recarregar') { if (app.empresaMudou) return toast(MSG_EMPRESA); app.fase = 'inicial'; return abrir(ui.tela); }
      return comecar(a === 'comecar-semente');
    }
    const livre = LIVRE.has(a) || (a === 'folha' && FOLHA_LIVRE.has(v));
    if (!livre && !podeEditar()) { toast(app.empresaMudou ? MSG_EMPRESA : 'Você só tem permissão para ver a Prestação Futebol.'); render(); return; }
    if (!livre && app.ocupado) { toast('Aguarde: terminando de lançar no Financeiro…'); return; }
    switch (a) {
      case 'ir': if (ui.gaveta && !fecharGaveta()) return; ui.gaveta = null; ui.folha = null; if (v === ui.tela) break; return irPara(v);
      case 'ir-pagamentos': ui.fechAba = 'pagamentos'; ui.gaveta = null; ui.folha = null; if (ui.tela === 'fechamento') break; return irPara('fechamento');
      case 'importar': ui.folha = null; render(); return escolherPdf();
      case 'recarregar': return PrestacaoFutebol.recarregar();
      case 'sincronizar': return sincronizar('botao');
      case 'salvar-de-novo': app.erroSalvar = null; await salvarAgora(); render(); return;
      case 'perdidos-ok': ui.perdidos = null; break;
      case 'avisos-ok': ui.avisos = null; break;
      case 'fech-aba': ui.fechAba = v; break;
      case 'pago-avulso': ui.folha.campos.pago = v === 'true'; break;
      case 'ok-pagar-avulso': {
        const aid = ui.folha.id;
        if (!resultado(N.pagarAvulso(aid, ui.folha.campos.conta))) return;
        ui.folha = null; render(); await enviarAvulso(aid); break;
      }
      case 'reenviar-avulso': {
        const av = st.avulsos.find(x => mesmo(x.id, id)); if (!av) break;
        await comTrava(async () => {
          // recusado: o Financeiro pode ter aprovado depois → aplica em vez de mandar de novo
          if (av.pago === 'recusado' && av.codigo) {
            const ja = await conferirAntesDeReenviar(av.codigo);
            if (ja === 'erro' || app.empresaMudou) return;
            if (ja === 'sim') { await gravarJa(); return; }
          }
          const atual = st.avulsos.find(x => mesmo(x.id, av.id) && x.tipo === 'saida'); if (!atual) return;
          if (atual.pago === 'recusado') { if (!resultado(N.pagarAvulso(atual.id, atual.conta))) return; }
          await enviarAvulso(atual.id);
        });
        break;
      }
      case 'desfazer-pag-avulso': {
        const av = st.avulsos.find(x => mesmo(x.id, id)); if (!av) break;
        await comTrava(async () => {
          if ((await cancelarNoFinanceiro(av.codigo, { descricao: av.descricao, valor: av.valor / 100 })) !== 'ok') return;
          const atual = st.avulsos.find(x => mesmo(x.id, av.id) && x.tipo === 'saida');
          if (atual) resultado(N.desfazerPagamentoAvulso(atual.id), 'Voltou para em aberto.');
          await gravarJa();
        });
        break;
      }
      case 'rm-avulso': {
        const av = st.avulsos.find(x => mesmo(x.id, id)); if (!av) break;
        if (av.tipo === 'saida' && (av.pago === true || av.aprovadoAguardando)) { toast('Esse pagamento já foi aprovado no Financeiro; não dá para remover aqui.'); break; }
        if (av.tipo === 'entrada' && (av.codigo || av.estorno)) {
          // recebimento com código: estorna no caixa (gravando antes) e só então tira daqui
          if (!av.estorno && !window.confirm(`Remover a entrada "${av.descricao}" de ${brl(av.valor)}? ${av.caixa === 'ok' ? 'O valor sai do caixa (estorno).' : 'Se ela chegou ao caixa, o valor sai de lá (estorno).'}`)) return;
          avisoEstorno(await desfazerRecebimentoCaixa({ tipo: 'avulso', id: av.id, codigo: av.codigo || undefined }), 'Entrada removida.');
          break;
        }
        if (av.tipo === 'saida' && (av.pago === 'pendente' || av.pago === 'recusado') && av.codigo) {
          await comTrava(async () => {
            if ((await cancelarNoFinanceiro(av.codigo, { descricao: av.descricao, valor: av.valor / 100 })) !== 'ok') return;
            const atual = st.avulsos.find(x => mesmo(x.id, av.id));
            if (atual) resultado(N.rmAvulso(atual.id));
            await gravarJa();
          });
          break;
        }
        resultado(N.rmAvulso(av.id)); await salvarAgora(); break;
      }
      case 'caixa-avulso-de-novo': avisoRecebimento(await lancarRecebimentoCaixa({ tipo: 'avulso', id }), 'Entrada lançada no caixa.', 'Ainda não foi para o caixa. Tente de novo daqui a pouco.'); break;
      case 'caixa-de-novo': avisoRecebimento(await lancarRecebimentoCaixa({ tipo: 'baixa', cobId: id, id: v }), 'Recebimento lançado no caixa.', 'Ainda não foi para o caixa. Tente de novo daqui a pouco.'); break;
      case 'estorno-de-novo': avisoEstorno(await desfazerRecebimentoCaixa({ tipo: 'baixa', cobId: id, id: v }), 'Recebimento desfeito.'); break;
      case 'estorno-avulso-de-novo': avisoEstorno(await desfazerRecebimentoCaixa({ tipo: 'avulso', id }), 'Entrada removida.'); break;
      case 'caixa-todos': {
        // recebimentos que não chegaram ao caixa e estornos que não terminaram (sempre com o mesmo código)
        let ok = 0, falta = 0, parar = false;
        for (const x of recebimentosParaTentar()) {
          const r = await lancarRecebimentoCaixa({ tipo: x.tipo, cobId: x.cobId, id: x.id });
          if (r.ok) ok++; else { falta++; if (['salvar', 'empresa', 'codigo', 'perdido'].includes(r.motivo)) { parar = true; break; } }
        }
        if (!parar) {
          for (const x of estornosParaTentar()) {
            const r = await desfazerRecebimentoCaixa({ tipo: x.tipo, cobId: x.cobId, id: x.id });
            if (r.ok) ok++; else { falta++; if (['salvar', 'empresa', 'codigo'].includes(r.motivo)) break; }
          }
        }
        if (!app.empresaMudou && !app.recarregarPendente) toast(falta ? `${ok ? `${ok} lançado(s) no caixa. ` : ''}Ainda falta(m) ${pendenciasDeCaixa().length}: tente de novo daqui a pouco.` : (ok ? `Pronto: ${ok} lançamento(s) confirmado(s) no caixa.` : 'Nada para lançar no caixa.'));
        break;
      }
      case 'cancelar-pend': {
        const it = acharPend(id, v); if (!it) break;
        if (!window.confirm(`Cancelar o pagamento de ${brl(it.valor)} para ${nomeCob(id)}? Ele sai da fila do Financeiro.`)) return;
        await comTrava(async () => {
          const cod = it.codigo || null;
          if ((await cancelarNoFinanceiro(cod, { gerente: nomeCob(id), valor: it.valor / 100 })) !== 'ok') return;
          const atual = acharPend(id, it.id, cod);
          if (atual) resultado(N.removerPendente(id, atual.id), 'Pagamento cancelado.');
          await gravarJa();
        });
        break;
      }
      case 'reenviar-pend': {
        const it = acharPend(id, v); if (!it) break;
        await comTrava(async () => {
          // recusado: o Financeiro pode ter aprovado depois → aplica em vez de mandar de novo
          if (it.status === 'recusado' && it.codigo) {
            const ja = await conferirAntesDeReenviar(it.codigo);
            if (ja === 'erro' || app.empresaMudou) return;
            if (ja === 'sim') { await gravarJa(); return; }
          }
          const atual = acharPend(id, it.id); if (!atual) return;
          if (atual.status === 'recusado') { if (!resultado(N.reenviarPendente(id, atual.id))) return; }
          await enviarPendente(id, atual.id);
        });
        break;
      }
      case 'ok-devendo': if (!resultado(N.setDevendoBsx(ui.folha.campos.valor))) return; ui.folha = null; salvar(); break;
      case 'ok-datas': { const antes = st.semana.ini; if (!resultado(N.trocarSemana(ui.folha.campos.dia))) return; ui.folha = null; if (st.semana.ini !== antes) { audit('fut_semana_datas', { de: antes, para: st.semana.ini }); toast(`Semana: ${N.rotuloSemana()}`); } salvar(); break; }
      case 'pdf-baixar': try { const r = pdfRelatorio(id, el.dataset.ftX); baixarBlob(r.blob, r.nome); toast('PDF baixado.'); } catch (err) { toast(err.message || 'Não consegui gerar o PDF.'); } return;
      case 'pdf-compartilhar': {
        let r;
        try { r = pdfRelatorio(id, el.dataset.ftX); } catch (err) { toast(err.message || 'Não consegui gerar o PDF.'); return; }
        const arq = new window.File([r.blob], r.nome, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [arq] })) {
          try { await navigator.share({ files: [arq], title: r.titulo }); } catch (err) { if (!err || err.name !== 'AbortError') { baixarBlob(r.blob, r.nome); toast('Não deu para compartilhar daqui; baixei o PDF.'); } }
        } else { baixarBlob(r.blob, r.nome); toast('Este navegador não compartilha arquivo; baixei o PDF para você mandar.'); }
        return;
      }
      case 'hist-abrir': return abrirSemanaGuardada(id);
      case 'hist-recarregar': return carregarListaSemanas();
      case 'ignorar-bloco': resultado(N.ignorarBloco(v), `${v} ignorado. Não pergunta de novo.`); break;
      case 'desfazer-ignorar': resultado(N.desfazerIgnorar(v)); break;
      case 'vincular-bloco': { const gid = (ui.folha && ui.folha.campos['vinc|' + v]) || ''; if (!gid) return toast('Escolha o gerente na lista.'); resultado(N.vincularBloco(v, gid)); break; }
      case 'ok-inativar': {
        const gid = ui.folha.id, g0 = N.gerente(gid), r = N.inativarGerente(gid);
        if (!resultado(r)) return;
        audit('fut_gerente_inativado', { gerente: g0 ? g0.nome : gid, id: gid, agendado: !!(N.gerente(gid) || {}).inativarNaProxima, semana: st.semana.ini });
        ui.folha = null; if (ui.gaveta && ui.gaveta.tipo === 'ger') { const volta = ui.gaveta.volta, sec = ui.gaveta.secao; abrirGerente(gid, sec); ui.gaveta.volta = volta; }
        break;
      }
      case 'reativar': case 'cancelar-inativacao': {
        if (ui.rascunho && JSON.stringify(ui.rascunho.g) !== ui.rascunho.orig) return toast(`Salve ou desfaça as alterações do cadastro antes de ${a === 'reativar' ? 'reativar' : 'cancelar a saída'}.`);
        if (!resultado(a === 'reativar' ? N.reativarGerente(id) : N.cancelarInativacao(id), a === 'reativar' ? '' : 'Inativação cancelada.')) return;
        if (ui.gaveta && ui.gaveta.tipo === 'ger') { const volta = ui.gaveta.volta, sec = ui.gaveta.secao; abrirGerente(id, sec); ui.gaveta.volta = volta; }
        if (a === 'reativar') ui.cadFiltro = 'ativos';
        break;
      }
      case 'menu': ui.menu = ui.menu === v ? null : v; break;
      case 'filtro': ui.filtro = v; break;
      case 'enviar-proxima': { const p = proximaAEnviar(null); if (p) ui.gaveta = { tipo: 'cob', id: p.id }; break; }
      case 'abrir-cob': ui.gaveta = { tipo: 'cob', id }; ui.spEdit = null; break;
      case 'fechar-gaveta': if (!fecharGaveta()) return; break;
      case 'fechar-folha': ui.folha = null; break;
      case 'nav': { if (!ui.gaveta) break; const lst = listaNav(N.calcular()); const i = lst.findIndex(c => c.id === ui.gaveta.id) + Number(v); ui.gaveta = lst[i] ? { tipo: 'cob', id: lst[i].id } : null; ui.spEdit = null; break; }
      case 'aba': if (ui.gaveta) ui.gaveta.aba = v; break;
      case 'ver-conta': ui.verConta = !ui.verConta; break;
      case 'folha':
        if (v === 'inativar' && ui.rascunho && JSON.stringify(ui.rascunho.g) !== ui.rascunho.orig) return toast('Salve ou desfaça as alterações do cadastro antes de inativar.');
        return abrirFolha(v, id, el.dataset.ftX ? { visao: el.dataset.ftX } : null);
      case 'conta': if (ui.folha) ui.folha.campos.conta = v; break;
      case 'tipo-ajuste': case 'tipo-avulso': ui.folha.campos.tipo = v; if (a === 'tipo-ajuste') delete ui.folha.campos.valor; break;
      case 'copiar-img-passo': { const sig = assinatura(N.calcular(), id); await copiarImagem(id); ui.etapa[id] = sig; break; }
      case 'img-colada': case 'copiar-msg-avancar': {
        const sig = assinatura(N.calcular(), id);
        if (ui.etapa[id] !== sig) { delete ui.etapa[id]; toast('A prestação mudou depois que a imagem foi copiada. Copie a imagem de novo.'); break; }
        if (a === 'copiar-msg-avancar') await copiarTexto(N.mensagemWhatsApp());
        const antes = [st.enviadas[id]];
        delete ui.etapa[id]; st.enviadas[id] = sig; return avancar(ui.gaveta.id, [id], antes);
      }
      case 'enviar-mobile': {
        // id = cobrança, v = gerente que recebe: manda de uma vez todas as imagens dele que faltam
        const calc = N.calcular(), cob = calc.cobs.find(c => c.id === id); if (!cob) break;
        const chaves = imagensDe(cob).filter(k => destinoImg(cob, k) === v && envioImg(calc, k) !== 'ok');
        const sigs = chaves.map(k => assinatura(calc, k));
        const arqs = await Promise.all(chaves.map(k => new Promise(res => { const cv = canvasDe(k); if (!cv) return res(null); cv.toBlob(b => res(new window.File([b], nomeArquivo(k), { type: 'image/png' })), 'image/png'); })));
        const validos = arqs.filter(Boolean);
        const podeCompartilhar = validos.length && navigator.canShare && navigator.canShare({ files: validos });
        const plano = async msg => { chaves.forEach(k => baixar(k)); await copiarTexto(N.mensagemWhatsApp()); chaves.forEach((k, i) => { ui.etapa[k] = sigs[i]; }); toast(msg); };
        try {
          if (podeCompartilhar) await navigator.share({ files: validos, text: N.mensagemWhatsApp() });
          else { await plano(`Baixei ${chaves.length > 1 ? 'as imagens' : 'a imagem'} e copiei a mensagem. Depois de mandar no WhatsApp, toque em "Já mandei".`); break; }
        } catch (err) {
          if (!err || err.name !== 'AbortError') await plano(`Não deu para abrir o compartilhamento. Baixei ${chaves.length > 1 ? 'as imagens' : 'a imagem'} e copiei a mensagem; depois de mandar, toque em "Já mandei".`);
          break;
        }
        const antes = chaves.map(k => st.enviadas[k]);
        chaves.forEach((k, i) => { st.enviadas[k] = sigs[i]; delete ui.etapa[k]; }); return avancar(id, chaves, antes);
      }
      case 'ja-mandei': {
        const calc = N.calcular(), cob = calc.cobs.find(c => c.id === id); if (!cob) break;
        const chaves = imagensDe(cob).filter(k => destinoImg(cob, k) === v && envioImg(calc, k) !== 'ok');
        if (!chaves.length) break;
        const antes = chaves.map(k => st.enviadas[k]);
        chaves.forEach(k => { st.enviadas[k] = assinatura(calc, k); delete ui.etapa[k]; });
        ui.gaveta = { tipo: 'cob', id, aba: chaves[0] }; return avancar(id, chaves, antes);
      }
      case 'sim-enviada': st.enviadas[id] = assinatura(N.calcular(), id); delete ui.etapa[id]; toast('Marcada como enviada.'); break;
      case 'copiar-img': await copiarImagem(id); return;
      case 'copiar-msg': await copiarTexto(N.mensagemWhatsApp()); return;
      case 'baixar-img': baixar(id); return;
      case 'nao-enviada': delete st.enviadas[id]; delete ui.etapa[id]; break;
      case 'desfazer-toast': { const fn = toastAcao.fn; fecharToast(); if (fn) fn(); return; }
      case 'conferi': ui.pdfConferido = assinaturaPdf(); ui.folha = null; break;
      case 'rm-baixa': {
        const b = (st.baixas[id] || []).find(x => mesmo(x.id, v)); if (!b) break;
        if (b.sentido === 'saida' && b.tipo === 'pagamento' && b.aprovadoEm) { toast('Esse pagamento já foi aprovado no Financeiro. Para desfazer, fale com quem aprova no Financeiro.'); break; }
        if (ehRecebimento(b) && (b.codigo || b.estorno)) {
          // recebimento com código (qualquer situação do caixa): estorna gravando antes; só então tira daqui
          if (!b.estorno && !window.confirm(`Desfazer o recebimento de ${brl(b.valor)} de ${nomeCob(id)}? ${b.caixa === 'ok' ? 'O valor sai do caixa (estorno).' : 'Se ele chegou ao caixa, o valor sai de lá (estorno).'}`)) return;
          const x = await desfazerRecebimentoCaixa({ tipo: 'baixa', cobId: id, id: b.id, codigo: b.codigo || undefined });
          avisoEstorno(x, 'Recebimento desfeito.');
          if (x.ok && ui.folha && ui.folha.tipo === 'baixa') delete ui.folha.campos.valor;
          break;
        }
        if (resultado(N.removerBaixa(id, b.id), 'Recebimento desfeito.') && ui.folha && ui.folha.tipo === 'baixa') delete ui.folha.campos.valor;
        await salvarAgora();
        break;
      }
      case 'rm-campo': resultado(N.zerarCampo(id, v)); break;
      case 'rm-avulsa': resultado(N.rmDespesaAvulsa(id, Number(v))); break;
      case 'sp-editar': ui.spEdit = id; render(); setTimeout(() => { const x = C && C.camada.querySelector ? C.camada.querySelector(`[data-ft-k="${cssEsc('sp-' + id)}"]`) : null; if (x && x.focus) { x.focus(); if (x.select) x.select(); } }, 0); return;
      case 'sp-auto': resultado(N.voltarAutomatico(id)); ui.spEdit = null; break;
      case 'ok-baixa': {
        const F = ui.folha, c = F.campos;
        const cob0 = N.calcular().cobs.find(x => x.id === F.id);
        if (c.tipo !== 'adiantamento' && cob0 && recebe(cob0) && !temGerador()) return toast(MSG_ATUALIZAR);
        const r = N.registrarBaixa(F.id, c.valor, c.tipo === 'adiantamento' ? '' : c.conta, c.tipo);
        if (!resultado(r)) return;
        ui.ultimaConta[F.id] = c.conta; ui.folha = null;
        render();
        if (r.sentido === 'saida' && r.pendente) await enviarPendente(F.id, r.pendente.id);
        else if (r.baixa && r.baixa.tipo === 'pagamento') {
          // gera o código, SALVA, e só então lança no caixa (com esse código)
          avisoRecebimento(await lancarRecebimentoCaixa({ tipo: 'baixa', cobId: F.id, id: r.baixa.id }), 'Recebido e lançado no caixa.', 'Recebimento guardado, mas não foi para o caixa. Use "tentar de novo".');
        } else { toast('Lançado.'); salvar(); }
        break;
      }
      case 'ok-ajuste': {
        const F = ui.folha, c = F.campos;
        const r = c.tipo === 'avulsa' ? N.addDespesaAvulsa(F.id, c.nome, c.valor, c.abate)
          : c.tipo === 'semanaPassada' ? N.setCampo(F.id, 'semanaPassada', c.valor) : N.somarCampo(F.id, c.tipo, c.valor);
        if (!resultado(r)) return; ui.folha = null; break;
      }
      case 'ok-avulso': {
        const c = ui.folha.campos, saida = c.tipo === 'saida';
        if (!saida && !temGerador()) return toast(MSG_ATUALIZAR);
        const r = N.addAvulso(c.tipo, c.desc, c.valor, c.conta, saida ? c.pago === true : undefined);
        if (!resultado(r)) return;
        ui.folha = null; ui.fechAba = saida ? 'pagamentos' : 'fechamento'; render();
        if (saida && r.avulso.pago === 'pendente') await enviarAvulso(r.avulso.id);
        else if (!saida) avisoRecebimento(await lancarRecebimentoCaixa({ tipo: 'avulso', id: r.avulso.id }), 'Entrada lançada no caixa.', 'Entrada guardada, mas não foi para o caixa. Use "tentar de novo".');
        else { toast('Pagamento em aberto adicionado.'); await salvarAgora(); }
        break;
      }
      case 'ok-vale': { const c = ui.folha.campos; if (!resultado(N.criarVale(c.ger, c.cod, c.valor, c.obs, c.periodo), 'Vale criado.')) return; ui.folha = null; ui.valeFiltro = 'abertos'; break; }
      case 'ok-quitar': if (!resultado(N.quitarVale(ui.folha.id), 'Vale quitado.')) return; ui.folha = null; break;
      case 'desfazer-quitacao': resultado(N.desfazerQuitacao(id), 'Quitação desfeita.'); break;
      case 'ok-corrigir-vale': { const c = ui.folha.campos; if (!resultado(N.corrigirVale(ui.folha.id, c.valor, c.obs), 'Vale corrigido.')) return; ui.folha = null; break; }
      case 'ok-excluir-vale': if (!resultado(N.excluirVale(ui.folha.id), 'Vale excluído.')) return; ui.folha = null; ui.gaveta = null; break;
      case 'ok-fechar': {
        // antes de fechar, confere o Financeiro: aprovação que chegou entra nesta semana
        const s = await sincronizar('fechar');
        if (!N || app.fase !== 'pronto') return;
        if (s && s.ok === false && !s.pulou) { toast('Não consegui conferir as aprovações do Financeiro (' + (s.erro || 'erro') + '). A semana não foi fechada; tente de novo.'); render(); return; }
        if (!ui.folha || ui.folha.tipo !== 'fechar' || st.fechada) { render(); return; }
        if (s && s.mudou) { toast('Chegaram novidades do Financeiro e a prestação mudou. Confira os números e toque em "Confirmar fechamento" de novo.'); render(); return; }
        const r = N.fecharSemana(); if (!resultado(r, 'Semana fechada.')) return;
        audit('fut_semana_fechada', { semana: st.semana.ini, rotulo: N.rotuloSemana(), saldoReal: r.f ? r.f.saldoReal / 100 : null, pendentes: (r.pendentes || []).length });
        ui.folha = null; break;
      }
      case 'ok-reabrir': {
        const r = N.reabrirSemana(); if (!resultado(r, 'Semana reaberta.')) return;
        audit('fut_semana_reaberta', { semana: st.semana.ini, rotulo: N.rotuloSemana(), aplicados: r.aplicados || 0 });
        ui.folha = null; break;
      }
      case 'ok-nova': return comecarSemanaNova();
      case 'ok-neg': if (!resultado(N.setNegativoAnterior(ui.folha.campos.valor))) return; ui.folha = null; break;
      case 'vf': ui.valeFiltro = v; break;
      case 'abrir-vale': ui.gaveta = { tipo: 'vale', id }; break;
      case 'cad-aba': ui.cadAba = v; break;
      case 'cad-filtro': ui.cadFiltro = v; break;
      case 'abrir-ger': abrirCadastroPorCima(id); break;
      case 'novo-ger': abrirGerente(null); break;
      case 'cadastrar-bloco': abrirCadastroPorCima(null); ui.rascunho.g.blocoPdf = v; ui.rascunho.g.nome = v; break;
      case 'definir-pct': {
        abrirCadastroPorCima(id, 'logins');
        const g = ui.rascunho.g, pad = (N.PLANOS[g.plano] || {}).pctCorretor ?? 0;
        const novos = v ? [v] : (st.pdfInfo ? st.pdfInfo.loginsNovos.filter(x => x.gerenteId === id).map(x => x.login) : []);
        g.logins = g.logins || [];
        for (const l of novos) if (!g.logins.some(x => String(x.login).toUpperCase() === String(l).toUpperCase())) g.logins.push({ login: l, pct: pad });
        break;
      }
      case 'secao': ui.gaveta.secao = ui.gaveta.secao === v ? '' : v; ui.gaveta.maisLogin = null; break;
      case 'mais-login': ui.gaveta.maisLogin = ui.gaveta.maisLogin === Number(v) ? null : Number(v); break;
      case 'add-login': { const g = ui.rascunho.g; g.logins = g.logins || []; g.logins.push({ login: '', pct: (N.PLANOS[g.plano] || {}).pctCorretor ?? 0 }); break; }
      case 'rm-login': ui.rascunho.g.logins.splice(Number(v), 1); break;
      case 'add-desp': { const g = ui.rascunho.g; g.despesas = g.despesas || []; g.despesas.push({ nome: '', valor: 0, freq: 'mensal', dias: [], abateBase: (g.supervisor || {}).base !== 'liquido', ativa: true }); break; }
      case 'rm-desp': ui.rascunho.g.despesas.splice(Number(v), 1); break;
      case 'salvar-ger': if (!salvarGerente()) return; break;
      case 'cancelar-ger': ui.rascunho.g = JSON.parse(ui.rascunho.orig); break;
      case 'abrir-rede': case 'nova-rede': {
        const base = a === 'nova-rede' ? { id: 'rede-' + (++st.seq), nome: 'NOVA REDE', responsavel: '', gerencias: [], sociedade: null } : st.redes.find(x => x.id === id);
        if (!base) break;
        const r = clone(base);
        ui.rascRede = { r, orig: JSON.stringify(r), novo: a === 'nova-rede', divida: st.dividas[r.id] || 0, dividaMudou: false };
        const volta = ui.gaveta && ui.gaveta.tipo === 'cob' ? { gaveta: ui.gaveta, folha: ui.folha } : null;
        ui.gaveta = { tipo: 'rede', id: r.id, volta }; break;
      }
      case 'salvar-rede': { const R = ui.rascRede; if (!resultado(N.salvarRede(R.r, R.divida), 'Rede salva.')) return; voltarDaGaveta(); break; }
      case 'abrir-faixa': { const t0 = st.tabelas.find(x => x.id === id); if (!t0) break; const t = clone(t0); ui.rascFaixa = { t, orig: JSON.stringify(t) }; ui.gaveta = { tipo: 'faixa', id }; break; }
      case 'add-faixa': { const f = ui.rascFaixa.t.faixas; f.push({ min: f.length ? f[f.length - 1].min + 100000 : 0, valor: 0 }); break; }
      case 'rm-faixa': ui.rascFaixa.t.faixas.splice(Number(v), 1); break;
      case 'salvar-faixa': if (!resultado(N.salvarTabela(ui.rascFaixa.t), 'Tabela salva.')) return; voltarDaGaveta(); break;
      case 'add-conta': {
        const r = raizAtual(), x = r && r.querySelector ? r.querySelector('[data-ft-k="novaConta"]') : null;
        const nome = String((x && x.value) || '').trim();
        if (!nome) return toast('Digite o nome da conta.');
        if (st.contas.includes(nome)) return toast('Essa conta já existe.');
        st.contas.push(nome); break;
      }
      case 'rm-conta': st.contas.splice(Number(v), 1); break;
      default: return;
    }
    if (GRAVA.has(a)) salvar();
    render();
  }

  function aoMudar(e) {
    if (ui.renderDepois) { ui.renderDepois = false; agendar(); }   // conferência chegou enquanto digitava
    const el = e.target;
    if (!el || !el.dataset) return;
    if (el.hasAttribute && el.hasAttribute('data-ft-arquivo')) { const f = el.files && el.files[0]; if (f) importarArquivo(f, true); return; }
    if (!N || app.fase !== 'pronto') return;
    const pode = podeEditar();
    if (el.dataset.ftR !== undefined && ui.rascunho) { if (!pode) return agendar(); return alterarRascunho(el); }
    if (el.dataset.ftRr !== undefined && ui.rascRede) {
      if (!pode) return agendar();
      const R = ui.rascRede, r = R.r, k = el.dataset.ftRr;
      if (k === '_soc') r.sociedade = el.checked ? { pct: 50, dividaSobre: 'enviado' } : null;
      else if (k === '_socPct') { const p = lerPct(el.value); if (Number.isNaN(p)) { toast('Percentual inválido (0 a 100).'); return agendar(); } r.sociedade.pct = p; }
      else if (k === '_divida') { const d = lerValor(el.value); if (Number.isNaN(d) || d < 0) { toast('Dívida: valor positivo.'); return agendar(); } R.divida = d; R.dividaMudou = true; }
      else r[k] = el.value;
      return agendar();
    }
    if (el.dataset.ftFf !== undefined && ui.rascFaixa) {
      if (!pode) return agendar();
      const [i, k] = el.dataset.ftFf.split('.'), val = lerValor(el.value);
      if (Number.isNaN(val) || val < 0) { toast('Valor inválido.'); return agendar(); }
      ui.rascFaixa.t.faixas[Number(i)][k] = val; return agendar();
    }
    const c = el.dataset.ftC; if (!c) return;
    if (c === 'valeGer') { ui.valeGer = el.value; return agendar(); }
    if (['sp', 'vale', 'desp', 'socio', 'msg'].includes(c)) {
      if (!pode) { toast('Você só tem permissão para ver a Prestação Futebol.'); return agendar(); }
      if (app.ocupado) { toast('Aguarde: terminando de lançar no Financeiro…'); return agendar(); }
    }
    let ok = true;
    if (c === 'sp') { ok = resultado(N.setCampo(el.dataset.ftId, 'semanaPassada', el.value)); if (ok) ui.spEdit = null; }
    else if (c === 'vale') ok = resultado(N.aplicarVale(el.dataset.ftId, el.dataset.ftV, el.value));
    else if (c === 'desp') ok = resultado(N.alternarDespesa(el.dataset.ftId, el.dataset.ftV));
    else if (c === 'socio') ok = resultado(N.setSocioPct(Number(el.dataset.ftV), el.value));
    else if (c === 'msg') st.mensagemModelo = el.value;
    else return;
    if (ok) salvar();
    agendar();
  }
  function aoDigitar(e) {
    const el = e.target;
    if (!el || !el.dataset || !N || app.fase !== 'pronto') return;
    if (el.dataset.ftF !== undefined && ui.folha) {
      const k = el.dataset.ftF;
      if (k === 'adiant') ui.folha.campos.tipo = el.checked ? 'adiantamento' : 'pagamento';
      else if (k === 'abate') ui.folha.campos.abate = el.checked;
      else ui.folha.campos[k] = el.value;
      if (k === 'adiant') return agendar();
      const fr = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-frase]') : null;
      if (fr) fr.innerHTML = ui.folha.tipo === 'baixa' ? fraseBaixa(N.calcular().cobs.find(x => x.id === ui.folha.id), ui.folha.campos.valor) : ui.folha.tipo === 'ajuste' ? fraseAjuste(ui.folha.id, ui.folha.campos) : '';
      return;
    }
    const c = el.dataset.ftC;
    if (c === 'busca') { ui.busca = el.value; agendar(); }
    else if (c === 'cadBusca') { ui.cadBusca = el.value; agendar(); }
    else if (c === 'valeBusca') { ui.valeBusca = el.value; agendar(); }
  }
  function aoTeclar(e) {
    if (e.key !== 'Enter' || !e.target || !e.target.matches || !e.target.matches('input.ft-in')) return;
    const t = e.target;
    if (t.dataset.ftK === 'novaConta') { e.preventDefault(); aoClicar({ target: { closest: () => ({ dataset: { ftA: 'add-conta' } }) } }).catch(err => console.error('[Futebol]', err)); }
    else if (ui.folha && t.closest && t.closest('.ft-folha')) {
      e.preventDefault();
      if (t.dataset.ftF !== undefined) aoDigitar({ target: t });
      const b = C && C.camada.querySelector ? C.camada.querySelector('.ft-folha-rod .primary') : null;
      if (b && b.click) b.click();
    } else if (t.dataset.ftC || t.dataset.ftR !== undefined || t.dataset.ftRr !== undefined || t.dataset.ftFf !== undefined) t.blur();
  }
  // Arrastar o PDF para a tela da semana
  const temArquivo = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
  function aoArrastar(e) {
    if (!temArquivo(e) || ui.tela !== 'semana' || !N || !podeEditar() || st.fechada) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }
  function aoSoltar(e) {
    if (!temArquivo(e) || ui.tela !== 'semana' || !N || !podeEditar() || st.fechada) return;
    e.preventDefault();
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) importarArquivo(f, false);
  }
  function ligarEventos(el, ehCamada) {
    el.addEventListener('click', e => { aoClicar(e).catch(err => { console.error('[Futebol]', err); toast('Algo deu errado: ' + ((err && err.message) || err)); }); });
    el.addEventListener('change', aoMudar);
    el.addEventListener('input', aoDigitar);
    el.addEventListener('keydown', aoTeclar);
    // a conferência do Financeiro não redesenha enquanto alguém digita: redesenha quando sai do campo
    el.addEventListener('focusout', () => { if (ui.renderDepois) setTimeout(() => { if (ui.renderDepois && !campoEmEdicao()) render(); }, 0); });
    if (!ehCamada) { el.addEventListener('dragover', aoArrastar); el.addEventListener('drop', aoSoltar); }
  }
  // Esc fecha menu / folha / gaveta — só quando uma delas está aberta
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !(ui.menu || ui.folha || ui.gaveta) || !N) return;
    if (ui.menu) { ui.menu = null; render(); }
    else if (ui.folha) { ui.folha = null; render(); }
    else if (ui.gaveta) { if (fecharGaveta()) render(); }
  });

  // ================================================================ COMEÇO / SEMANA NOVA
  async function comecar(comSemente) {
    if (app.criando || !podeEditar()) return;
    if (ramoAtual() !== 'FUTEBOL') { app.fase = 'inicial'; return abrir(ui.tela); }
    app.criando = true;
    try {
      const S = window.FutebolSemente;
      const novo = window.FutebolNucleo.criar(null, window.FutebolMotor, Object.assign({ hoje: diaDaSemanaPassada() }, comSemente && S ? { semente: S } : {}));
      const r = await window.FutebolBanco.salvarEstado(novo.exportar(), app.versao || 0);
      if (r && r.ok) {
        N = novo; st = N.st; app.versao = r.versao; app.fase = 'pronto'; app.salvouEm = Date.now(); app.ultimaCarga = Date.now();
        audit('fut_estado_criado', { comCadastro: !!(comSemente && S), gerentes: st.gerentes.length, semana: st.semana.ini });
        toast(comSemente ? 'Prestação começada com o cadastro da planilha.' : 'Prestação começada.');
      } else if (r && r.conflito) {
        toast('Outra pessoa já começou a prestação. Carregando…');
        app.fase = 'inicial'; app.criando = false; return abrir(ui.tela);
      } else toast('Não consegui começar: ' + ((r && r.erro) || 'erro'));
    } finally { app.criando = false; }
    render();
  }
  const TXT_TERMINE_CAIXA = 'Antes de começar a semana nova, termine de lançar no caixa: ';
  async function comecarSemanaNova() {
    if (!st.fechada) return toast('Feche a semana atual primeiro.');
    // recebimento / estorno sem confirmação do caixa: arquivar agora deixaria o dinheiro sem rastro
    let pend = pendenciasDeCaixa();
    if (pend.length) { toast(TXT_TERMINE_CAIXA + pend.join('; ') + '.'); render(); return; }
    // nada pendente de gravar (nem gravação em andamento) antes de arquivar
    if (app.sujo || app.timer || app.salvando) await salvarAgora();
    await filaSalvar;
    if (!N || app.fase !== 'pronto' || app.empresaMudou) return;
    if (!st.fechada) { render(); return toast('A semana foi reaberta por outra pessoa. Confira antes de começar a semana nova.'); }
    if (app.erroSalvar || app.sujo) return toast('Antes de começar a semana nova, a prestação precisa estar salva. Use "tentar de novo".');
    pend = pendenciasDeCaixa();
    if (pend.length) { toast(TXT_TERMINE_CAIXA + pend.join('; ') + '.'); render(); return; }
    const antes = N.exportar(), rotuloAntes = N.rotuloSemana();
    const r = N.novaSemana();
    if (!resultado(r)) return;
    const a = await comTrava(() => chamar('arquivarSemana', r.arquivo));
    if (!a || !a.ok) {
      trocarEstado(antes);                      // volta o estado; a versão é a do banco (não a de antes)
      if (!a || !a.empresaMudou) toast('Não consegui guardar a semana fechada: ' + ((a && a.erro) || 'erro') + ' Nada mudou; tente de novo.');
      render();
      return;
    }
    audit('fut_semana_nova', { semanaFechada: r.arquivo.ini, rotuloFechada: rotuloAntes, semanaNova: st.semana.ini, aplicados: r.aplicados || 0 });
    ui.folha = null; ui.gaveta = null; ui.filtro = 'todas'; ui.pdfConferido = null; ui.etapa = {}; ui.fechAba = 'recebimentos'; ui.semanas = null;
    toast(`Semana ${N.rotuloSemana()} começou.`);
    await salvarAgora();
    if (algumaVisivel()) irPara('semana'); else ui.tela = 'semana';
    render();
  }

  // ================================================================ ABRIR (gancho do roteador)
  async function iniciar() {
    app.fase = 'carregando'; render();
    let ramo = ramoAtual();
    const t0 = Date.now();
    while (ramo == null && Date.now() - t0 < ESPERA_RAMO_MS) { await espera(250); ramo = ramoAtual(); }
    app.ramo = ramo;
    if (ramo == null) { app.fase = 'semRamo'; render(); return; }
    if (ramo !== 'FUTEBOL') { app.fase = 'outroRamo'; render(); return; }
    if (!window.FutebolNucleo || !window.FutebolMotor || !window.FutebolBanco) { app.fase = 'faltaArquivo'; render(); return; }
    const r = await window.FutebolBanco.carregarEstado();
    if (ramoAtual() !== 'FUTEBOL') { app.ramo = ramoAtual(); app.fase = app.ramo == null ? 'semRamo' : 'outroRamo'; render(); return; }
    if (r && r.faltaTabela) { app.fase = 'faltaTabela'; render(); return; }
    if (!r || !r.ok) { app.fase = 'erro'; app.erroCarga = (r && r.erro) || 'Erro ao carregar.'; render(); return; }
    app.empresaId = r.empresaId || null;
    app.empresaNome = nomeEmpresaCarregada() || empresaViva();
    app.ultimaCarga = Date.now();
    if (!r.estado) { app.versao = r.versao || 0; app.fase = 'primeiro'; render(); return; }
    try { trocarEstado(r.estado, r.versao); }
    catch (e) { app.fase = 'erro'; app.erroCarga = 'Os dados salvos da prestação estão com problema: ' + ((e && e.message) || e); render(); return; }
    app.fase = 'pronto';
    render();
    await sincronizar(false);
  }
  async function abrir(tela) {
    const t = TELAS[tela] ? tela : 'semana';
    if (ui.tela !== t) { ui.gaveta = null; ui.folha = null; ui.menu = null; ui.rascunho = null; ui.rascRede = null; ui.rascFaixa = null; }
    ui.tela = t;
    garantirCamadas();
    prepararRaiz(t);
    if (app.fase === 'pronto' && N) {
      render();
      await recarregarSeMudou(false);
      await sincronizar(false);
      return;
    }
    if (app.iniciando) { render(); return app.iniciando; }
    app.iniciando = iniciar().catch(e => { console.error('[Futebol]', e); app.fase = 'erro'; app.erroCarga = (e && e.message) || String(e); render(); })
      .finally(() => { app.iniciando = null; });
    return app.iniciando;
  }
  function recarregarPagina() {
    try { if (window.location && typeof window.location.reload === 'function') window.location.reload(); } catch (_) { /* sem recarregar */ }
  }
  async function recarregar() {
    if (app.empresaMudou) return toast(MSG_EMPRESA);
    if (app.fase !== 'pronto' || !N) { app.fase = 'inicial'; return abrir(ui.tela); }
    if (app.ocupado) return toast('Aguarde: terminando de lançar no Financeiro…');
    if (app.sujo || app.timer || app.salvando) await salvarAgora();
    const ok = await recarregarSeMudou(true);
    toast(ok ? 'Dados recarregados.' : 'Não consegui recarregar agora.');
    await sincronizar(false);
  }

  // ================================================================ AVISO RÁPIDO
  let tmr = null;
  function toast(msg) {
    if (!garantirCamadas()) return;
    const t = C.toast; t.innerHTML = esc(msg); t.classList.add('on'); t.classList.remove('acao'); toastAcao.fn = null;
    clearTimeout(tmr); tmr = setTimeout(fecharToast, 3600);
  }
  function toastAcao(msg, rot, fn) {
    if (!garantirCamadas()) return;
    const t = C.toast; toastAcao.fn = fn;
    t.innerHTML = `${esc(msg)} <button type="button" class="ft-link claro" data-ft-a="desfazer-toast">${esc(rot)}</button>`;
    t.classList.add('on'); t.classList.add('acao'); clearTimeout(tmr); tmr = setTimeout(fecharToast, 5000);
  }
  function fecharToast() { if (!C) return; C.toast.classList.remove('on'); C.toast.classList.remove('acao'); toastAcao.fn = null; }

  // ================================================================ API + ganchos
  const PrestacaoFutebol = {
    abrir,
    recarregar,
    // só para diagnóstico e testes (não muda nada)
    _interno: () => ({ N, st, ui, app, render, salvarAgora, sincronizar }),
  };
  window.PrestacaoFutebol = PrestacaoFutebol;
  for (const t of NOMES_TELA) window['onShow_' + TELAS[t].secao] = () => { abrir(t); };

  // Saiu das telas do Futebol (menu do sistema): fecha gavetas / folhas / menus
  try {
    if (typeof window.MutationObserver === 'function') {
      const obs = new window.MutationObserver(() => {
        if (algumaVisivel()) return;
        if (ui.gaveta || ui.folha || ui.menu) { limparUi(); if (C) C.camada.innerHTML = ''; }
      });
      for (const t of NOMES_TELA) { const el = document.getElementById(TELAS[t].secao); if (el) obs.observe(el, { attributes: true, attributeFilter: ['class', 'style'] }); }
    }
  } catch (_) { /* sem observador */ }
  // Aprovações do Financeiro a cada 60 s enquanto uma tela do Futebol está aberta
  const naTela = () => typeof document.visibilityState !== 'string' || document.visibilityState === 'visible';
  const sincronizarQuieto = () => { sincronizar(false).catch(e => console.error('[Futebol]', e)); };
  setInterval(() => {
    if (app.fase === 'pronto' && algumaVisivel() && naTela()) sincronizarQuieto();
  }, SINCRONIZAR_MS);
  // Voltou para esta aba: confere o Financeiro na hora
  document.addEventListener('visibilitychange', () => {
    if (naTela() && app.fase === 'pronto' && N && algumaVisivel()) sincronizarQuieto();
  });
  // Troca de empresa sem recarregar a página: nunca misturar prestações de empresas diferentes.
  // Com algo ainda por gravar a tela fica só para consulta (e o recarregamento da página pergunta antes).
  // A empresa fixada NÃO é solta aqui (como na troca em outra aba): o resto de uma operação de dinheiro
  // que ainda está no meio do caminho é recusado pelo banco, em vez de gravar na empresa nova.
  // Ela só é solta no reinício (reiniciarPorEmpresa) ou quando a página recarrega.
  const temPendencia = () => !!(app.sujo || app.salvando || app.ocupado || app.timer || app.erroSalvar);
  document.addEventListener('empresa:change', () => {
    if (app.fase === 'inicial') { soltarEmpresa(); return; }
    if (app.fase === 'pronto' && temPendencia()) { app.saidaComPendencia = true; entrarSoLeitura(empresaViva()); return; }
    reiniciarPorEmpresa();
  });
  // Empresa trocada em OUTRA aba (mesmo navegador): esta aba passa a ser só consulta
  window.addEventListener('storage', e => {
    if (!e || (e.key !== 'CURRENT_COMPANY' && e.key !== null)) return;
    conferirEmpresaViva(e.key === 'CURRENT_COMPANY' ? e.newValue : '');
  });
  // Fechar a aba com alteração ainda não gravada
  window.addEventListener('beforeunload', e => {
    if ((app.fase === 'pronto' && temPendencia()) || app.saidaComPendencia) { e.preventDefault(); e.returnValue = ''; return ''; }
  });
  // Link direto (#fut-semana) aberto antes deste arquivo carregar
  const jaVisivel = NOMES_TELA.find(secaoVisivel);
  if (jaVisivel) abrir(jaVisivel);
})();
