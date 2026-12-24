/* =====================================================================
   PRESTAÇÃO FUTEBOL — TELAS (js/futebol/fut-app.js)
   Global: window.PrestacaoFutebol = { abrir(tela, intencao?), recarregar() }
           tela = 'semana' | 'fechamento' | 'vales' | 'cadastro'
           intencao (Início): { filtro, gaveta: id da cobrança, fechAba } → vai para a tela pelo roteador
           e aplica quando a prestação estiver pronta (só navegação: nunca lança nada)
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
    'tentar-de-novo', 'recarregar', 'perdidos-ok', 'avisos-ok', 'recarregar-pagina', 'conferi', 'compartilhar-img', 'lembrar',
    'fundo-folha', 'fech-ir', 'ir-financeiro', 'rel-tipo', 'ver-logins', 'ver-zerados']);
  const FOLHA_LIVRE = new Set(['imagem', 'relatorio', 'historico', 'pdf']);
  // Ações que mudam a prestação (salvam no banco). Dinheiro e PDF salvam por conta própria.
  const GRAVA = new Set(['ignorar-bloco', 'desfazer-ignorar', 'vincular-bloco', 'ok-inativar', 'reativar', 'cancelar-inativacao', 'sim-enviada',
    'nao-enviada', 'img-colada', 'copiar-msg-avancar', 'enviar-mobile', 'ja-mandei', 'rm-campo', 'rm-avulsa', 'sp-auto', 'sp-sinal', 'ok-ajuste',
    'ok-devendo', 'ok-datas', 'ok-vale', 'ok-quitar', 'desfazer-quitacao', 'ok-corrigir-vale', 'ok-corrigir-valor-vale', 'ok-excluir-vale', 'ok-fechar', 'ok-reabrir', 'ok-neg',
    'salvar-ger', 'salvar-rede', 'salvar-faixa', 'add-conta', 'rm-conta', 'ok-desp-planilha', 'ok-editar-desp', 'dv-cadastro',
    'ok-corrigir-login', 'voltar-lido']);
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
  const podeCompartilharImg = () => mobile() && !!window.navigator && typeof window.navigator.share === 'function';
  const agora = () => new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // A prestação de segunda é da semana que terminou no domingo: a primeira semana começa nela
  function diaDaSemanaPassada() { const d = new Date(); d.setDate(d.getDate() - 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function hoje() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  const temPermissao = () => { try { return !!(window.UserAuth && typeof window.UserAuth.can === 'function' && window.UserAuth.can('fut_edit') === true); } catch (_) { return false; } };
  // atalho para o Financeiro (aprovar pagamentos): só para quem vê o Financeiro
  const podeFinanceiro = () => { try { return !!(window.UserAuth && typeof window.UserAuth.can === 'function' && window.UserAuth.can('financeiro_view') === true && typeof window.showPage === 'function'); } catch (_) { return false; } };
  // empresa trocada em outra aba → só consulta até recarregar a página
  const podeEditar = () => !app.empresaMudou && temPermissao();
  const ramoAtual = () => { try { return window.RamoEmpresa && typeof window.RamoEmpresa.atual === 'function' ? window.RamoEmpresa.atual() : null; } catch (_) { return null; } };
  function audit(acao, dados) { try { const p = window.AuditLog?.log?.(acao, dados || {}); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (_) { /* sem auditoria */ } }
  // login do PDF corrigido à mão (ou de volta ao lido): bloco, login, antes e depois (em reais, como os outros eventos)
  const reaisVL = x => ({ venda: x.producao / 100, liquido: x.liquido / 100 });
  function auditarCorrecaoPdf(r) {
    audit('fut_pdf_login_corrigido', { bloco: r.bloco, login: r.login, antes: reaisVL(r.antes), depois: reaisVL(r.depois), lido: reaisVL(r.lido),
      voltouAoLido: !!r.voltou, semana: st.semana.ini });
  }
  const semTags = t => String(t || '').replace(/<[^>]+>/g, '');
  const MAI = t => String(t || '').toUpperCase();
  // "2026-12-22T14:05:00.000Z" → "22/12" (dia daqui); inválido → ''
  const dataCurta = iso => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : ''; };
  // Data do recebimento ('AAAA-MM-DD', dia daqui): "2026-12-19" → "19/12"; dia em que foi lançado (criadoEm) no horário daqui
  const ehDia = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const diaBR = s => (ehDia(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
  const diaLocal = iso => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''; };
  // a data escolhida, só quando é outro dia que não o do lançamento (recebimento antigo / mesmo dia: '')
  const dataRecDiferente = o => { const l = o && ehDia(o.data) ? diaLocal(o.criadoEm) : ''; return l && o.data !== l ? diaBR(o.data) : ''; };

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
    pdfConferido: false, etapa: {}, ultimaConta: {}, verConta: false, verLogins: false, verZerados: false, spEdit: null, ajEdit: null, dvEdit: null, fechAba: 'recebimentos',
    cadAba: 'gerentes', cadFiltro: 'ativos', cadBusca: '', valeFiltro: 'abertos', valeGer: '', valeBusca: '',
    rascunho: null, rascRede: null, rascFaixa: null,
    semanas: null, arquivos: {}, lendoPdf: false, perdidos: null, avisos: null, renderDepois: false,
  };
  // Memória desta aba sobre o caixa (não vai para o banco)
  const emVoo = new Set();             // códigos que estão indo para o caixa agora
  const geradosSemTentar = new Set();  // códigos gerados aqui que ainda não foram mandados ao caixa
  const confirmados = { caixa: new Map(), estornos: new Map() };   // REC → { codigo, tx } · REC → estorno (o caixa confirmou)
  const avisadosDesfeitos = new Set(); // pagamentos desfeitos no Financeiro já avisados (semana fechada)
  // PNG das imagens da gaveta aberta, feito antes do toque: "id|visao" → { sig, blob, url } (ver prepararPng)
  const pngs = new Map();

  function trocarEstado(estado, versao) {
    N = window.FutebolNucleo.criar(estado, window.FutebolMotor);
    st = N.st; ui.enviada = null;
    if (versao !== undefined) app.versao = versao;
  }
  function limparUi() {
    ui.gaveta = null; ui.folha = null; ui.menu = null; ui.rascunho = null; ui.rascRede = null; ui.rascFaixa = null; ui.spEdit = null;
    ui.ajEdit = null; ui.dvEdit = null;
    ui.enviada = null;
    for (const k of [...pngs.keys()]) soltarPng(k);
  }
  // Conta de costume (S5): a última usada com a cobrança (ou nos avulsos: cobId null), só se ainda existir
  const lembrada = (cobId, sentido) => (N && typeof N.contaLembrada === 'function' ? N.contaLembrada(cobId, sentido) : null);
  const lembrar = (cobId, sentido, conta) => { if (N && typeof N.lembrarConta === 'function') N.lembrarConta(cobId, sentido, conta); };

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
  // PDF repetido ou gerado antes do fim da semana (marcado ao importar): pede "Conferi, continuar" antes de enviar
  const conferirPdf = () => (st.pdfMeta && Array.isArray(st.pdfMeta.conferir) ? st.pdfMeta.conferir : []);
  const assinaturaPdf = () => st.pdfInfo ? `${st.pdfInfo.diferenca}|${st.pdfInfo.naoAtribuidos.length}|${st.pdfInfo.duplicados.length}${conferirPdf().length ? '|' + conferirPdf().map(x => x.tipo).join(',') : ''}` : '';
  const pdfConferido = () => !!ui.pdfConferido && ui.pdfConferido === assinaturaPdf();
  const podeEnviar = () => st.pdf && st.pdfInfo && ((st.pdfInfo.confere && !conferirPdf().length) || pdfConferido());
  // Compara o PDF novo com o da semana passada (marca guardada ao começar a semana) e com a data da semana.
  // Semana passada sem a marca (de antes desta versão) não compara.
  function conferirDoPdf(totalBanca, meta) {
    const out = [], gerado = String((meta && meta.gerado) || ''), ant = st.pdfAnterior;
    if (ant && ant.totalBanca && totalBanca && ant.ini < st.semana.ini && ant.totalBanca.liquido === totalBanca.liquido
      && ant.totalBanca.producao === totalBanca.producao && String(ant.gerado || '') === gerado) {
      out.push({ tipo: 'repetido', texto: `Este PDF é igual ao da semana passada (${ant.rotulo || ant.ini}).` });
    }
    // gerado até o domingo da semana: o PDF não pode ter a semana inteira (gerado bem depois não avisa)
    const d = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}:\d{2}))?/.exec(gerado);
    if (d && `${d[3]}-${d[2]}-${d[1]}` <= st.semana.fim) out.push({ tipo: 'cedo', texto: `Gerado em ${d[1]}/${d[2]}${d[4] ? ' ' + d[4] : ''}, antes do fim da semana: é a semana certa?` });
    return out;
  }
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
    const planilha = document.createElement('input');
    planilha.type = 'file';
    planilha.accept = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';
    planilha.hidden = true;
    planilha.setAttribute('data-ft-planilha', '');
    planilha.setAttribute('aria-hidden', 'true');
    el.appendChild(camada); el.appendChild(toastEl); el.appendChild(arquivo); el.appendChild(planilha);
    ligarEventos(el, true);
    C = { raiz: el, camada, toast: toastEl, arquivo, planilha };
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
    agendarVoltar();
    garantirCamadas();
    const raiz = prepararRaiz(ui.tela);
    if (!raiz) return;
    const ativo = document.activeElement, chave = ativo && ativo.dataset ? ativo.dataset.ftK : null;
    const sel = chave && ativo && 'selectionStart' in ativo ? [ativo.selectionStart, ativo.selectionEnd] : null;
    const corpoGav = C.camada.querySelector ? C.camada.querySelector('.ft-gaveta-corpo') : null;
    const rolagem = corpoGav ? corpoGav.scrollTop : 0;
    const corpoFol = C.camada.querySelector ? C.camada.querySelector('.ft-folha-corpo') : null;
    const rolFolha = corpoFol && ui.folha && ui.folha === C.folhaDesenhada ? corpoFol.scrollTop : 0;
    for (const t of NOMES_TELA) { const r = raizDe(t); if (r && r !== raiz && r.innerHTML) r.innerHTML = ''; }
    zerarCanvas(C.camada);                 // as imagens da camada antiga soltam a memória antes de serem trocadas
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
    const novoFol = C.camada.querySelector ? C.camada.querySelector('.ft-folha-corpo') : null;
    if (rolFolha && novoFol) novoFol.scrollTop = rolFolha;
    C.folhaDesenhada = novoFol ? ui.folha : null;
    agendarPngs();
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
        zerar(img);                        // o canvas temporário não fica preso na memória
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

  // ---------------------------------------------------------------- "voltar" do celular
  // No celular o voltar do Android (ou o gesto de voltar do iPhone) fecha a camada de cima
  // (menu → folha → gaveta) em vez de sair do sistema. Fica UMA entrada a mais no histórico
  // (sentinela), sem mudar a URL nem o hash: o roteador (js/nav.js, replaceState + hashchange) não muda.
  // Fechou pelo ✕ / Esc / salvar: a sentinela é consumida com history.back() e o popstate que vem
  // dele é ignorado. Tudo depois de um setTimeout 0, porque o roteador troca a entrada atual
  // (replaceState) só no fim do showPage. No computador o histórico não é tocado.
  const VOLTA_ID = 'ft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  const volta = { noTopo: false, voltando: false, timer: null, desiste: null, ligado: false };
  function historico() {
    try { const h = window.history; return h && typeof h.pushState === 'function' && typeof h.back === 'function' ? h : null; } catch (_) { return null; }
  }
  const sentinelaNoTopo = () => { try { const s = window.history.state; return !!(s && s.ftCamada === VOLTA_ID); } catch (_) { return false; } };
  const camadaAberta = () => !!(N && app.fase === 'pronto' && (ui.menu || ui.folha || ui.gaveta) && algumaVisivel());
  function agendarVoltar() {
    if (volta.timer || (!volta.noTopo && !mobile()) || !historico()) return;
    volta.timer = setTimeout(acertarVoltar, 0);
  }
  function acertarVoltar() {
    volta.timer = null;
    const h = historico();
    if (!h || volta.voltando) return;               // o back() anterior ainda não voltou: acerta quando voltar
    const nosso = sentinelaNoTopo();
    if (mobile() && camadaAberta()) {
      if (!nosso) { try { h.pushState({ ftCamada: VOLTA_ID }, ''); } catch (_) { return; } ligarVoltar(); }
      volta.noTopo = true;
      return;
    }
    if (nosso && volta.noTopo) {                    // fechou tudo sem o voltar: tira a sentinela
      volta.noTopo = false; volta.voltando = true;
      clearTimeout(volta.desiste); volta.desiste = setTimeout(() => { volta.voltando = false; }, 1500);
      try { h.back(); } catch (_) { volta.voltando = false; }
      return;
    }
    volta.noTopo = false;                           // o roteador trocou a entrada (outra tela): nada a tirar
  }
  function ligarVoltar() {
    if (volta.ligado) return;
    volta.ligado = true;
    window.addEventListener('popstate', aoVoltar);
  }
  function aoVoltar() {
    if (volta.voltando) { volta.voltando = false; clearTimeout(volta.desiste); agendarVoltar(); return; }
    if (!volta.noTopo) return;                      // não era a sentinela (outra página / o roteador)
    volta.noTopo = false;
    if (camadaAberta()) {
      // a ficha com alteração pergunta "Sair sem salvar?" e a folha com algo digitado "Descartar?":
      // se a pessoa desistir, a camada fica e a sentinela volta (render → agendarVoltar)
      if (ui.menu) ui.menu = null;
      else if (ui.folha) fecharFolha();
      else if (ui.gaveta) fecharGaveta();
      render();
    }
    agendarVoltar();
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
  // Data do recebimento (entrada que vai ao caixa): abre com hoje; só do início da semana da prestação até hoje
  // (o núcleo confere de novo). c.data vazio = hoje.
  function campoData(c, rot = 'Data') {
    if (c.data === undefined) c.data = hoje();
    return campo(rot, `<input type="date" class="ft-in ft-data" data-ft-f="data" data-ft-k="f-data" value="${ehDia(c.data) ? esc(c.data) : ''}" min="${esc(st.semana.ini)}" max="${esc(hoje())}">`, `de ${diaBR(st.semana.ini)} até hoje`);
  }
  const temDataRec = () => !!N && typeof N.dataRecebimento === 'function';   // núcleo antigo no cache: não lança sem a data
  // núcleo antigo no cache (ou só o fut-app.js subiu): sem as funções novas, a tela fica como antes e não quebra
  const temCorrPdf = () => !!N && ['loginPdf', 'correcoesPdf', 'corrigirLoginPdf', 'voltarLoginLido', 'simularCorrecaoPdf'].every(f => typeof N[f] === 'function');
  const temCorrVale = () => !!N && typeof N.contaCorrecaoVale === 'function' && typeof N.corrigirValorVale === 'function';
  // Data pela metade no computador (ex.: apagou só o dia): o navegador dá value '' com validity.badInput.
  // Isso não é "campo vazio = hoje": fica uma marca que o núcleo recusa ("Data do recebimento inválida").
  const valorData = el => (el && el.validity && el.validity.badInput ? 'incompleta' : String((el && el.value) || ''));
  // Na hora de lançar vale o que está no campo agora (apagar o resto da data não manda outro 'input')
  function lerDataFolha(c) {
    const el = C && C.camada && C.camada.querySelector ? C.camada.querySelector('[data-ft-k="f-data"]') : null;
    if (el && el.dataset && el.dataset.ftF === 'data') c.data = valorData(el);
  }
  const inVal = (k, valor, extra = '') => `<input type="text" inputmode="decimal" class="ft-in num" data-ft-k="${esc(k)}" value="${valor === '' || valor === undefined ? '' : num(valor)}" ${extra}>`;
  // Sinal da Semana passada: o teclado de números do iPhone não tem o "−". O sinal fica no próprio texto
  // ("-150,00") e vai pelo mesmo N.setCampo de sempre; os chips / o ± só trocam o sinal do texto.
  const temMenos = t => /^\s*[-−]/.test(String(t ?? ''));
  const comSinal = (t, neg) => { const s = String(t ?? '').trim().replace(/^[-−+]\s*/, ''); return neg ? '-' + s : s; };
  const chipsSinal = t => [['+', 'Gerente deve'], ['-', 'A favor do gerente']].map(([v, r]) => `<button type="button" class="ft-chip ${(v === '-') === temMenos(t) ? 'on' : ''}" data-ft-a="sinal-ajuste" data-ft-v="${v}">${r}</button>`).join('');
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
  // o fundo escuro tem ação própria: no celular tocar nele (para baixar o teclado) não fecha a folha
  function folhaHtml({ titulo, corpo, principal, largura }) {
    return `<div class="ft-fundo ft-fundo-folha" data-ft-a="fundo-folha"></div>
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
    const nRv = pode && !st.fechada && st.pdf ? paraReceberVarios(calc).length : 0;
    return `<div class="ft-topo">
      <div class="ft-semana"><b>${N.rotuloSemana()}</b>
        <span class="ft-selo ${st.fechada ? 's-fechada' : 's-aberta'}">${st.fechada ? 'FECHADA' : 'ABERTA'}</span></div>
      <div class="ft-topo-acoes">${bt ? botao(bt[0], bt[1], bt[2], 'primary ft-principal') : ''}${menuPontos('semana', [
        st.pdf && !st.fechada && pode && ['Trocar PDF', 'importar'],
        pode && !st.fechada && !N.semanaTemDinheiro() && ['Mudar as datas da semana', 'folha', { v: 'datas' }],
        pode && !st.fechada && ['Importar despesas (planilha)', 'folha', { v: 'despesas-planilha' }],
        nRv && ['Receber vários', 'folha', { v: 'receberVarios' }],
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
  // Lista da tela (a busca atualiza só ela: o campo de busca não é recriado a cada letra)
  const listaSemana = calc => lista(['Gerente', 'Resultado', 'Situação', ''], cobsFiltradas(calc).map(c => linhaCob(calc, c)).join(''));
  function telaSemana(calc) {
    const pode = podeEditar(), bt = botaoTopo(calc);
    if (!st.pdf) {
      if (!pode) return cabSemana(calc) + '<div class="card ft-vazio"><p>O PDF desta semana ainda não foi importado.</p></div>';
      return cabSemana(calc) + faixasDinheiro() + `<div class="card ft-vazio">
        <button type="button" class="ft-drop" data-ft-a="importar" ${ui.lendoPdf ? 'disabled' : ''}><span class="ft-drop-ico">⬆</span>
          ${ui.lendoPdf ? '<b>Lendo o PDF…</b><span class="muted">Isso leva alguns segundos.</span>'
          : `<b>${mobile() ? 'Toque para escolher o PDF do site' : 'Arraste aqui o PDF do site'}</b><span class="muted">"Fechamento de Caixa" da semana, baixado do site. O sistema lê cada gerente e monta as prestações.</span>
          <span class="btn primary ft-falso">Importar PDF do site</span>`}</button></div>`;
    }
    const rec = calc.cobs.filter(c => c.total > 0), pag = calc.cobs.filter(c => c.total < 0);
    const soma = (arr, f) => arr.reduce((t, c) => t + f(c), 0);
    const recTot = soma(rec, c => c.total), recFalta = soma(rec, c => c.baixa.status === 'pago' ? 0 : Math.max(0, c.baixa.resta));
    const pagTot = soma(pag, c => -c.total), pagFalta = soma(pag, c => c.baixa.status === 'pago' ? 0 : Math.max(0, -c.baixa.resta));
    const i = st.pdfInfo, nConf = qtdConferir(), confPdf = conferirPdf();
    const conta = f => calc.cobs.filter(c => PASSA[f](situacao(calc, c), calc, c)).length;
    const nAviso = calc.cobs.filter(c => temAviso(calc, c)).length;
    const acertadas = calc.cobs.every(c => ['pago', 'zerado'].includes(situacao(calc, c)));
    const semEnvio = calc.cobs.filter(c => naoEnviada(calc, c)).length, comValor = calc.cobs.filter(c => c.total !== 0).length;
    return cabSemana(calc) + (ui.gaveta ? '' : faixaEnviada()) + `
      <div class="ft-resumo">
        <span>A receber <b>${num(recTot)}</b> · falta <b class="${recFalta ? 'pos' : ''}">${num(recFalta)}</b></span>
        <span>A pagar <b>${num(pagTot)}</b> · falta <b class="${pagFalta ? 'neg' : ''}">${num(pagFalta)}</b></span>
      </div>
      <button type="button" class="ft-faixa ${i.confere && (!confPdf.length || pdfConferido()) ? 'ok' : (pdfConferido() || i.confere ? 'ambar' : 'erro')}" data-ft-a="folha" data-ft-v="pdf">
        ${i.confere ? `✓ PDF confere: ${brl(i.somaAtribuida)} = total do site` : `✗ PDF não fecha com as prestações: diferença de ${brl(i.diferenca)}${pdfConferido() ? ' (conferido)' : ''}`}${confPdf.length ? (pdfConferido() ? (i.confere ? ' (conferido)' : '') : ` · ⚠ ${confPdf.map(x => x.tipo === 'repetido' ? 'igual ao da semana passada' : 'gerado antes do fim da semana').join(' e ')}`) : ''}
        <span class="ft-link">ver leitura</span></button>
      ${!temCorrPdf() && st.pdfCorrecoes && Object.keys(st.pdfCorrecoes).length ? `<div class="ft-alerta">⚠ Esta página não mostra a correção feita à mão no PDF (os valores podem estar diferentes). ${MSG_ATUALIZAR}</div>` : ''}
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
        <div data-ft-lista>${listaSemana(calc)}</div>
      </div>
      <div class="ft-barra">${bt ? botao(bt[0], bt[1], bt[2], 'primary') : ''}</div>`;
  }

  // ---------------------------------------------------------------- gaveta da cobrança
  const faixaEnviada = () => (ui.enviada ? `<div class="ft-faixa ok ft-enviada" role="status"><span>${esc(ui.enviada.msg)}</span><button type="button" class="ft-link" data-ft-a="desfazer-envio">desfazer</button></div>` : '');
  // a faixa sai da tela já no toque seguinte (mesmo quando a ação não redesenha): um "desfazer" velho não fica à mostra
  function tirarFaixaEnviada() { try { document.querySelectorAll('.ft-enviada').forEach(n => { if (n.parentNode) n.parentNode.removeChild(n); }); } catch (_) { /* sem DOM */ } }
  const lin = (t, v, cls = '') => `<div class="ft-lin ${cls}"><span>${t}</span><b>${v}</b></div>`;
  // ---- login lido do PDF: ✎ abre a folha "Corrigir login"; corrigido mostra o valor lido e "voltar ao lido"
  const vendaLiq = (p, q) => `venda ${num(p)} · líquido ${num(q)}`;
  const MARCA_CORRIGIDO = '<span class="ft-marca m-ambar">corrigido à mão</span>';
  const lapisLogin = x => `<button type="button" class="ft-link ft-lapis" data-ft-a="folha" data-ft-v="corrigirLogin" ${at({ id: x.bloco, x: x.login })} aria-label="corrigir o login ${esc(x.login || '(sem nome)')}">✎</button>`;
  const lidoLogin = (x, edita) => `<div class="ft-lin menor ft-lido"><small>lido do PDF: ${vendaLiq(x.lido.producao, x.lido.liquido)}</small>${edita ? `<button type="button" class="ft-link ft-volta-lido" data-ft-a="voltar-lido" ${at({ id: x.bloco, v: x.login })}>voltar ao lido</button>` : ''}</div>`;
  // logins do gerente na "ver conta detalhada": os com movimento (e os corrigidos); quem edita vê também os zerados
  function loginsConta(g, bloq) {
    const edita = !bloq;
    const linha = l => {
      const x = temCorrPdf() ? N.loginPdf(l.bloco, l.login) : null, cor = !!(x && x.corrigido);
      const lapis = edita && x && !x.repetido ? lapisLogin(x) : '';
      const valor = `<b><small>${num(l.liquido)}</small></b>`;
      return `<div class="ft-lin menor"><span><small>login ${esc(l.login)}${cor ? ` · venda ${num(l.producao)}` : ''}</small>${cor ? ' ' + MARCA_CORRIGIDO : ''}</span>${lapis ? `<span class="ft-lin-acoes">${valor}${lapis}</span>` : valor}</div>${cor ? lidoLogin(x, edita) : ''}`;
    };
    const ls = N.loginsDoGerente(g);
    const mostra = ls.filter(l => l.liquido || l.producao || (temCorrPdf() && (N.loginPdf(l.bloco, l.login) || {}).corrigido));
    const zerados = edita ? ls.filter(l => !mostra.includes(l)) : [];
    return mostra.map(linha).join('') + (zerados.length ? `<button type="button" class="ft-link ft-ver-zerados" data-ft-a="ver-zerados">${ui.verZerados ? '▾' : '▸'} ${zerados.length === 1 ? '1 login' : zerados.length + ' logins'} com 0,00 no PDF</button>${ui.verZerados ? zerados.map(linha).join('') : ''}` : '');
  }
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
    const topo = `${faixaEnviada()}<div class="ft-gaveta-total">${valorTexto(cob.total, true)}${selo(sit)}</div>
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
        ${loginsConta(g, bloq)}</div>` : ''}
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
        <small class="muted">${mobile() ? 'Toque para ampliar.' : 'Clique para ampliar.'}</small>
        ${(st.baixas[cob.id] || []).length ? `<div class="ft-bloco-tit" style="margin-top:12px">Recebido / pago</div>${listaBaixas(cob)}` : ''}
      </div></div>`;
  }
  // Pagamentos da empresa enviados ao Financeiro (aguardando / recusados) desta cobrança
  function blocoFinanceiro(cob) {
    const itens = st.pendentes[cob.id] || [];
    if (!itens.length) return '';
    const aguardando = itens.some(p => p.status === 'pendente' && p.codigo && !p.erro && !p.aprovadoAguardando);
    return `<div class="ft-bloco"><div class="ft-bloco-tit">Pagamentos no Financeiro</div>${itens.map(p => linhaPendente(cob.id, p)).join('')}
      <small class="muted">Só conta como pago depois que o Financeiro aprovar.</small>${aguardando ? botaoFinanceiro('ft-ir-fin') : ''}</div>`;
  }
  // Motivo do erro embaixo do selo (no celular não há o "passar o mouse" do title; no computador fica só o title)
  const motivoErro = t => (t ? `<small class="ft-motivo">${esc(t)}</small>` : '');
  // pagamentos avulsos pagos na semana passada que ainda não foram lançados nesta (mesma descrição e valor)
  function avulsosParaRepetir() {
    return (st.avulsosAnteriores || []).map((a, i) => ({ a, i }))
      .filter(({ a }) => a && a.descricao && a.valor > 0 && !st.avulsos.some(x => x.tipo === 'saida' && x.descricao === a.descricao && x.valor === a.valor));
  }
  // "Aprovar no Financeiro ›": abre a página do Financeiro (as Pendências são a primeira coisa dela).
  // Ao voltar, a Prestação confere as aprovações sozinha (abrir → sincronizar).
  const botaoFinanceiro = (cls = '') => (podeFinanceiro() ? botao('Aprovar no Financeiro ›', 'ir-financeiro', null, `btn-sm ${cls}`) : '');
  function chipPagamento(item, pago) {
    // pago: 'pendente' | 'recusado' (cobrança: item.status; avulso: a.pago)
    if (item.aprovadoAguardando) return '<span class="ft-chip-din ok">Aprovado · entra na próxima semana</span>';
    if (pago === 'recusado') return '<span class="ft-chip-din recusado">Recusado no Financeiro</span>';
    if (!item.codigo || item.erro) return `<span class="ft-chip-din erro" title="${esc(item.erro || '')}">Não foi para o Financeiro</span>${motivoErro(item.erro)}`;
    return '<span class="ft-chip-din aguarda">Aguardando aprovação</span>';
  }
  // Cancelar / Reenviar / tentar de novo de um pagamento de cobrança que está no Financeiro
  function acoesPendente(cobId, p) {
    if (!podeEditar() || p.aprovadoAguardando) return '';
    const bt = (a, t) => `<button type="button" class="ft-link" data-ft-a="${a}" data-ft-id="${esc(cobId)}" data-ft-v="${esc(p.id)}">${t}</button>`;
    let acoes = '';
    if (p.status === 'recusado') acoes = bt('reenviar-pend', 'reenviar');
    else if (!p.codigo || p.erro) acoes = bt('reenviar-pend', 'tentar de novo');
    // corrigir = o mesmo "cancelar" e, se der certo, a folha Pagar já preenchida (semana aberta)
    if (!st.fechada) acoes += bt('corrigir-pend', 'corrigir');
    return acoes + bt('cancelar-pend', 'cancelar');
  }
  function linhaPendente(cobId, p) {
    return `<div class="ft-dinheiro"><span>pagar ao gerente · ${esc(p.conta || '—')}</span><b>${num(p.valor)}</b>${chipPagamento(p, p.status)}${acoesPendente(cobId, p)}</div>`;
  }
  function chipCaixa(obj) {
    if (obj.estorno) return chipEstorno(obj);
    if (obj.codigo && emVoo.has(obj.codigo)) return '<span class="ft-chip-din cinza">lançando no caixa…</span>';
    if (obj.caixa === 'ok') return '<span class="ft-chip-din ok">no caixa</span>';
    if (obj.caixa === 'erro') return `<span class="ft-chip-din erro" title="${esc(obj.caixaErro || '')}">não foi para o caixa</span>${motivoErro(obj.caixaErro)}`;
    if (obj.caixa === 'pendente') return '<span class="ft-chip-din cinza">caixa não confirmado</span>';
    return '';
  }
  // Recebimento sendo desfeito: o estorno foi guardado, mas o caixa ainda não confirmou
  function chipEstorno(obj) {
    const e = obj.estorno || {};
    if (e.codigo && emVoo.has(e.codigo)) return '<span class="ft-chip-din cinza">desfazendo no caixa…</span>';
    return `<span class="ft-chip-din erro" title="${esc(e.erro || '')}">estorno não terminou</span>${motivoErro(e.erro)}`;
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
      // recebido em outro dia (data escolhida na folha): mostra só essa data ("recebido 19/12 · PIX Laerte")
      const quando = dataCurta(b.criadoEm), rec = b.sentido === 'entrada' && b.tipo === 'pagamento' ? dataRecDiferente(b) : '';
      return `<div class="ft-dinheiro"><span>${b.sentido === 'saida' ? 'pago ao gerente' : 'recebido'}${rec ? ` ${rec}` : quando ? ` · lançado ${quando}` : ''} · ${b.tipo === 'adiantamento' ? 'já contado no caixa antes' : esc(b.conta || '—')}</span><b>${num(b.valor)}</b>${extra}</div>`;
    }).join('');
  }
  function menuGaveta(calc, cob, key, g) {
    const fech = !!st.fechada, pode = podeEditar(), edita = pode && !fech;
    const dest = destinoImg(cob, key), faltam = imagensDe(cob).filter(k => destinoImg(cob, k) === dest && envioImg(calc, k) !== 'ok');
    const ac = acerto(cob);
    const sit = situacao(calc, cob);
    return menuPontos('gav', [
      edita && faltam.length > 1 && [`Marcar as ${faltam.length} imagens do ${nomeCurto(dest)} como enviadas`, 'ja-mandei', { id: cob.id, v: dest }],
      !fech && recebe(cob) && cob.baixa.resta > 0 && (sit === 'aberto' || sit === 'parcial') && ['Lembrar no WhatsApp', 'lembrar', { id: cob.id }],
      podeCompartilharImg() && ['Compartilhar imagem', 'compartilhar-img', { id: key }],
      ['Baixar imagem', 'baixar-img', { id: key }],
      ['Copiar mensagem', 'copiar-msg', { v: dest }],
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
      return ultimaDoDest ? botao(`2. Copiar mensagem${nome}`, 'copiar-msg-avancar', { id: key, v: dest }, 'primary ft-grande')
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
      const mob = mobile();   // ± só no celular (o teclado de números do iPhone não tem o "−")
      linhas.push(`<div class="ft-aj"><span>Semana passada${mob ? ' <small>negativo = a favor do gerente</small>' : ''}</span><span class="ft-aj-acao">${inVal('sp-' + g.id, sp, `data-ft-c="sp" data-ft-id="${esc(g.id)}"`)}${mob ? `<button type="button" class="ft-chip ft-sinal-bt" data-ft-a="sp-sinal" data-ft-id="${esc(g.id)}" aria-label="trocar o sinal: gerente deve / a favor do gerente">±</button>` : ''}<button type="button" class="ft-link" data-ft-a="sp-auto" data-ft-id="${esc(g.id)}">voltar ao automático (${num(auto)})</button></span></div>`);
    } else if (sp || editado) {
      linhas.push(`<div class="ft-aj"><span>Semana passada · ${editado ? '<b>editado</b>' : 'automático'}</span><span class="ft-aj-acao"><b class="${sp < 0 ? 'neg' : ''}">${num(sp)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="sp-editar" data-ft-id="${esc(g.id)}" aria-label="editar">✎</button>`}</span></div>`);
    }
    // adiantamento / crédito: ✎ abre um campo com o total (como a Semana passada); 0 = remover
    const rmCampo = campo => `<button type="button" class="ft-link" data-ft-a="rm-campo" data-ft-id="${esc(g.id)}" data-ft-v="${campo}">remover</button>`;
    const editaCampo = campo => !bloq && ui.ajEdit && ui.ajEdit.gid === g.id && ui.ajEdit.campo === campo;
    const lapis = (a, v, rot) => `<button type="button" class="ft-link" data-ft-a="${a}" data-ft-id="${esc(g.id)}" data-ft-v="${esc(v)}" aria-label="${rot}">✎</button>`;
    for (const [campo, rot, neg] of [['adiantamento', 'Adiantamento <small>(a empresa mandou)</small>', false], ['credito', 'Crédito <small>(o gerente depositou antes)</small>', true]]) {
      if (editaCampo(campo)) linhas.push(`<div class="ft-aj"><span>${rot}</span><span class="ft-aj-acao">${inVal(`aj-${campo}-${g.id}`, l[campo] || 0, `data-ft-c="ajcampo" data-ft-id="${esc(g.id)}" data-ft-v="${campo}"`)}${rmCampo(campo)}</span></div>`);
      else if (l[campo]) linhas.push(`<div class="ft-aj"><span>${rot}</span><span class="ft-aj-acao"><b${neg ? ' class="neg"' : ''}>${neg ? '−' : ''}${num(l[campo])}</b>${bloq ? '' : lapis('aj-editar', campo, 'corrigir o valor') + rmCampo(campo)}</span></div>`);
    }
    const off = l.despesasOff || {}, dv = l.despesasValor || {};
    for (const d of window.FutebolMotor.despesasDaSemana(g, st.semana).filter(d => d.valor)) {
      const fora = !!off[d.nome], semana = dv[d.nome] > 0 ? dv[d.nome] : d.valor, editadoD = semana !== d.valor;
      // valor só desta semana (a semana nova volta ao do cadastro)
      if (!bloq && !fora && ui.dvEdit && ui.dvEdit.gid === g.id && ui.dvEdit.nome === d.nome) {
        linhas.push(`<div class="ft-aj"><span>${esc(d.nome)} <small>valor desta semana</small></span><span class="ft-aj-acao">${inVal(`dv-${g.id}-${d.nome}`, semana, `data-ft-c="despvalor" data-ft-id="${esc(g.id)}" data-ft-v="${esc(d.nome)}"`)}<button type="button" class="ft-link" data-ft-a="dv-cadastro" data-ft-id="${esc(g.id)}" data-ft-v="${esc(d.nome)}">voltar ao do cadastro (${num(d.valor)})</button></span></div>`);
        continue;
      }
      const valorD = !bloq && !fora ? `<span class="ft-aj-acao"><b>${num(semana)}</b>${lapis('dv-editar', d.nome, 'valor desta semana')}</span>` : `<b>${num(semana)}</b>`;
      linhas.push(`<label class="ft-aj ${fora ? 'riscado' : ''}"><span><input type="checkbox" ${fora ? '' : 'checked'} ${bloq ? 'disabled' : ''} data-ft-c="desp" data-ft-id="${esc(g.id)}" data-ft-v="${esc(d.nome)}" data-ft-k="desp-${esc(g.id)}-${esc(d.nome)}"> ${esc(d.nome)} <small>${fora ? 'não cobrar nesta semana' : editadoD ? `fixa · <b>editado</b> (cadastro ${num(d.valor)})` : 'fixa'}</small></span>${valorD}</label>`);
    }
    for (const a of (l.avulsas || [])) linhas.push(`<div class="ft-aj"><span>${esc(a.nome)} <small>avulsa${a.abateBase ? ' · desconta da base' : ''}</small></span><span class="ft-aj-acao"><b>${num(a.valor)}</b>${bloq ? '' : `<button type="button" class="ft-link" data-ft-a="folha" data-ft-v="editarDesp" data-ft-id="${esc(g.id)}" data-ft-x="${esc(a.id)}" aria-label="corrigir a despesa">✎</button><button type="button" class="ft-link" data-ft-a="rm-avulsa" data-ft-id="${esc(g.id)}" data-ft-v="${esc(a.id)}">remover</button>`}</span></div>`);
    for (const x of N.valesDaSemana(g.id)) {
      // parcela do vale: "usar" só PREENCHE o campo; o desconto só entra no "descontar" (ou digitando)
      const parc = !bloq && x.vale.parcela > 0 ? Math.min(x.vale.parcela, x.saldoAntes) : 0;
      const at2 = `data-ft-id="${esc(g.id)}" data-ft-v="${esc(x.vale.id)}"`;
      const pre = !bloq && ui.gaveta && ui.gaveta.valePre ? ui.gaveta.valePre[g.id + '|' + x.vale.id] : undefined;
      const sug = pre !== undefined
        ? `<span class="ft-vale-pre"><button type="button" class="btn primary btn-sm" data-ft-a="vale-aplicar" ${at2}>descontar ${num(pre)}</button><small>ainda não descontado</small><button type="button" class="ft-link" data-ft-a="vale-usar-cancelar" ${at2}>cancelar</button></span>`
        : parc > 0 && parc !== x.aplicado ? `<button type="button" class="ft-chip" data-ft-a="vale-usar" ${at2}>usar ${num(parc)}</button>` : '';
      linhas.push(`<div class="ft-aj vale"><span>Vale ${esc(x.vale.cod)} · falta ${num(x.saldoAntes)}${x.vale.obs ? ` · <small>${esc(x.vale.obs)}</small>` : ''}</span>
        <span class="ft-aj-acao"><small>descontar nesta semana</small>${inVal('vale-' + x.vale.id, pre !== undefined ? pre : (x.aplicado || ''), `placeholder="0,00" data-ft-c="vale" ${at2} ${bloq ? 'disabled' : ''}`)}${sug}</span></div>`);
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
        <span class="c-val neg${l.adiantamento ? '' : ' c-zero'}">${rs(l.adiantamento)}</span><span class="c-val pos${l.pago ? '' : ' c-zero'}">${rs(l.pago)}</span><span class="c-acao">${acao}</span></div>`;
    }).join('') || '<div class="ft-nada">Nenhuma prestação a receber nesta semana.</div>';
    const nRv = edita ? paraReceberVarios(N.calcular()).length : 0;
    return `${nRv ? `<div class="ft-mov-cab"><span class="muted ft-pequeno">Vários gerentes pagaram? Marque quem pagou e lance tudo de uma vez.</span>${botao('Receber vários', 'folha', { v: 'receberVarios' }, 'btn-sm')}</div>` : ''}<div class="ft-pl rec">${cabPlanilha('RECEBIMENTOS', dataRel())}
      <div class="ft-pl-cab"><span>SUPERVISOR</span><span>VALOR</span><span>SITUAÇÃO</span><span>RESTA PAGAR</span><span>ADIANTAMENTO</span><span>PAGO</span><span></span></div>
      ${linhas}
      <div class="ft-pl-tot"><span>TOTAL:</span><span class="c-val">${rs(R.total.valor)}</span><span>TOTAL:</span><span class="c-val">${rs(R.total.resta)}</span><span class="c-val neg">${rs(R.total.adiantamento)}</span><span class="c-val pos">${rs(R.total.pago)}</span><span></span></div></div>
      <p class="muted ft-pequeno">Diferença de até R$ 1,00 conta como PAGO. ADIANTAMENTO = dinheiro que o gerente já tinha mandado antes (não soma de novo no caixa). Cada recebimento lançado vai direto para o caixa. Clique numa linha para abrir a prestação.</p>`;
  }
  function acoesAvulso(a) {
    const pode = podeEditar(), fech = !!st.fechada;
    if (!pode || a.aprovadoAguardando || a.pago === true) return '';
    const m = 'av' + a.id;
    if (a.pago === false) return fech ? '' : botao('Enviar para aprovação', 'folha', { v: 'pagarAvulso', id: a.id }, 'btn-sm') + menuPontos(m, [['Editar', 'folha', { v: 'editarAvulso', id: a.id }], ['Remover', 'rm-avulso', { id: a.id }]]);
    // corrigir (semana aberta) = cancelar o envio e, se der certo, abrir a edição
    if (a.pago === 'recusado') return botao('Reenviar', 'reenviar-avulso', { id: a.id }, 'btn-sm') + menuPontos(m, [!fech && ['Corrigir', 'corrigir-avulso', { id: a.id }], ['Voltar para em aberto', 'desfazer-pag-avulso', { id: a.id }], !fech && ['Remover', 'rm-avulso', { id: a.id }]]);
    // 'pendente'
    const falhou = !a.codigo || a.erro;
    return (falhou ? botao('Tentar de novo', 'reenviar-avulso', { id: a.id }, 'btn-sm') : '')
      + menuPontos(m, [!fech && ['Corrigir', 'corrigir-avulso', { id: a.id }], ['Cancelar o envio', 'desfazer-pag-avulso', { id: a.id }], !fech && ['Remover', 'rm-avulso', { id: a.id }]]);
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
    return `${and.length ? `<div class="ft-faixa ambar ft-faixa-acoes">${and.length === 1 ? '1 pagamento aguardando' : `${and.length} pagamentos aguardando`} aprovação no Financeiro (${brl(and.reduce((t, x) => t + x.valor, 0))}). ${pode ? botao('Atualizar aprovações', 'sincronizar', null, 'btn-sm') : ''}${botaoFinanceiro()}</div>` : ''}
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
    // entrada recebida em outro dia (data escolhida na folha): mostra a data ("recebido 19/12")
    const diaAv = a => { const d = dataRecDiferente(a); return d ? ` <small class="muted">recebido ${d}</small>` : ''; };
    const linhaAv = a => a.estorno
      ? `<span>${esc(a.descricao)} ${num(a.valor)}${diaAv(a)} ${chipEstorno(a)}${pode ? ` <button type="button" class="ft-link" data-ft-a="estorno-avulso-de-novo" data-ft-id="${esc(a.id)}">tentar de novo</button>` : ''}</span>`
      : `<span>${esc(a.descricao)} ${num(a.valor)}${diaAv(a)} ${chipCaixa(a)}${pode && a.caixa && a.caixa !== 'ok' ? ` <button type="button" class="ft-link" data-ft-a="caixa-avulso-de-novo" data-ft-id="${esc(a.id)}">tentar de novo</button>` : ''}${edita && a.caixa ? ` <button type="button" class="ft-link" data-ft-a="corrigir-entrada" data-ft-id="${esc(a.id)}">corrigir</button>` : ''}${edita ? ` <button type="button" class="ft-link" data-ft-a="rm-avulso" data-ft-id="${esc(a.id)}">remover</button>` : ''}</span>`;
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
  // Lista dos vales (a busca atualiza só ela)
  function listaVales(calc) {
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
    return lista(['Gerente · vale', 'Falta', 'Pago', 'Como vai pagar'], linhas, ui.valeFiltro === 'abertos' ? 'Nenhum vale em aberto.' : 'Nenhum vale quitado.');
  }
  function telaVales(calc) {
    const pode = podeEditar();
    const abertos = st.vales.filter(v => !v.quitado), falta = abertos.reduce((t, v) => t + v.saldo, 0);
    return `<div class="ft-topo"><div class="ft-semana"><b>${abertos.length} vale(s) em aberto · faltam ${brl(falta)}</b></div>
        <div class="ft-topo-acoes">${pode ? botao('+ Novo vale', 'folha', { v: 'novoVale' }, 'primary ft-principal') : ''}</div></div>
      <div class="card ft-card-lista"><div class="ft-filtros">${chips([['abertos', `Em aberto ${abertos.length}`], ['quitados', `Quitados ${st.vales.length - abertos.length}`]], ui.valeFiltro, 'vf')}
        <select class="ft-in" data-ft-c="valeGer" data-ft-k="valeGer"><option value="">Todos os gerentes</option>${[...new Set(st.vales.map(v => v.gerenteId))].map(id => `<option value="${esc(id)}" ${ui.valeGer === id ? 'selected' : ''}>${esc((N.gerente(id) || {}).nome || id)}</option>`).join('')}</select>
        <input type="search" class="ft-in ft-busca" placeholder="buscar código / obs" data-ft-c="valeBusca" data-ft-k="valeBusca" value="${esc(ui.valeBusca)}"></div>
      <div data-ft-lista>${listaVales(calc)}</div>
      <p class="muted ft-pequeno" style="padding:0 14px 12px">O desconto de cada semana se escolhe na prestação do gerente e só baixa do vale quando a semana é fechada.</p></div>
      <div class="ft-barra">${pode ? botao('+ Novo vale', 'folha', { v: 'novoVale' }, 'primary') : ''}</div>`;
  }
  function gavetaVale() {
    const v = st.vales.find(x => x.id === ui.gaveta.id);
    if (!v) { ui.gaveta = null; return ''; }
    const pct = v.valor ? Math.round((1 - v.saldo / v.valor) * 100) : 100;
    const corpo = `<div class="ft-bloco"><div class="ft-lin"><span>Falta</span><b>${brl(v.saldo)}</b></div><div class="ft-lin"><span>Valor do vale</span><b>${brl(v.valor)}</b></div>
        <span class="ft-barra-prog grande ${corProg(pct)}"><i style="width:${pct}%"></i></span><small>${pct}% pago</small>
        <div class="ft-lin"><span>Como vai pagar</span><b>${esc(v.obs || '—')}</b></div>${v.parcela ? `<div class="ft-lin"><span>Parcela por semana</span><b>${brl(v.parcela)}</b></div>` : ''}<div class="ft-lin"><span>Período</span><b>${esc(v.periodo || '—')}</b></div></div>
      <div class="ft-bloco"><div class="ft-bloco-tit">Histórico</div><ul class="ft-hist">${(v.log || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
    const fech = !!st.fechada, pode = podeEditar(), semDesconto = !N.valeTeveDesconto(v);
    const menu = fech || !pode ? '' : menuPontos('vale', [
      ['Editar dados', 'folha', { v: 'editarVale', id: v.id }],
      semDesconto && ['Corrigir valor', 'folha', { v: 'corrigirVale', id: v.id }],
      !semDesconto && !v.quitado && temCorrVale() && ['Corrigir valor do vale', 'folha', { v: 'corrigirValorVale', id: v.id }],
      semDesconto && ['Excluir vale', 'folha', { v: 'excluirVale', id: v.id }],
      v.quitadoManual && ['Desfazer quitação', 'desfazer-quitacao', { id: v.id }],
    ]);
    return gavetaHtml({ titulo: `${(N.gerente(v.gerenteId) || {}).nome || ''} · vale ${v.cod}`, sub: v.quitado ? 'QUITADO' : 'em aberto', corpo, menu,
      principal: !pode ? '<span class="muted ft-pequeno">Só consulta.</span>' : fech ? '<span class="muted ft-pequeno">Semana fechada: mudanças no vale só na próxima semana.</span>' : v.quitado ? '' : botao('Quitar vale', 'folha', { v: 'quitar', id: v.id }, 'primary ft-grande') });
  }

  // ================================================================ TELA: CADASTRO
  // Lista dos gerentes do cadastro (a busca atualiza só ela)
  function listaCadastro(calc) {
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
    return lista(['Gerente', 'Como ganha', 'Situação', ''], linhas);
  }
  function telaCadastro(calc) {
    const pode = podeEditar();
    const abas = `<div class="ft-topo"><div>${chips([['gerentes', 'Gerentes'], ['config', 'Configurações']], ui.cadAba, 'cad-aba')}</div>
      <div class="ft-topo-acoes">${ui.cadAba === 'gerentes' && pode ? botao('+ Novo gerente', 'novo-ger', null, 'primary ft-principal') : ''}</div></div>`;
    if (ui.cadAba === 'config') return abas + telaConfig();
    const ativos = st.gerentes.filter(g => g.ativo !== false), inativos = st.gerentes.filter(g => g.ativo === false);
    return abas + `<div class="card ft-card-lista"><div class="ft-filtros">${chips([['ativos', `Ativos ${ativos.length}`], ['inativos', `Inativos ${inativos.length}`]], ui.cadFiltro, 'cad-filtro')}
      <input type="search" class="ft-in ft-busca" placeholder="buscar" data-ft-c="cadBusca" data-ft-k="cadBusca" value="${esc(ui.cadBusca)}"></div>
      <div data-ft-lista>${listaCadastro(calc)}</div></div>
      <div class="ft-barra">${pode ? botao('+ Novo gerente', 'novo-ger', null, 'primary') : ''}</div>`;
  }
  function blocosPdf() { return Object.keys(st.pdf || {}); }
  const mesmoNome = (a, b) => MAI(String(a ?? '').trim()) === MAI(String(b ?? '').trim());
  // Nome no PDF: sugestões = blocos do PDF desta semana + os que já estão no cadastro (sem PDF também)
  function sugestoesBloco() {
    const out = [];
    for (const b of blocosPdf().concat(...st.gerentes.map(x => [x.blocoPdf].concat((x.extrasPdf || []).map(e => e.bloco))))) if (b && !out.some(s => mesmoNome(s, b))) out.push(b);
    return out.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }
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
    const chaveBloco = g.blocoPdf ? blocosPdf().find(b => mesmoNome(b, g.blocoPdf)) : null;
    const loginsBloco = ((st.pdf || {})[chaveBloco] || []).map(l => l.login);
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
    // logins do bloco: os do PDF + os já escolhidos (mesmo sem PDF importado); "+ login" para digitar
    const o = JSON.parse(R.orig), lps = [];
    for (const l of loginsBloco.concat(mesmoNome(o.blocoPdf, g.blocoPdf) ? (o.loginsPdf || []) : [], g.loginsPdf || [])) if (l && !lps.some(x => mesmoNome(x, l))) lps.push(l);
    const lpMarcado = l => (g.loginsPdf || []).some(x => mesmoNome(x, l));
    const lpFora = l => !!st.pdf && !loginsBloco.some(x => mesmoNome(x, l));
    const tiraBloco = pode && !st.fechada && !R.novo;
    const topo = `<div class="ft-gaveta-topo">
      ${linhaSituacaoGer(R)}
      ${avisoAtivoRede(R)}
      <div class="ft-campos">${campo('Nome', rIn('nome', g.nome))}
        ${campo('Nome no PDF', `<input type="text" class="ft-in" list="ftBlocosPdf" data-ft-r="blocoPdf" data-ft-t="text" data-ft-k="r-bloco" value="${esc(g.blocoPdf || '')}" placeholder="nenhum" autocomplete="off"${dis}><datalist id="ftBlocosPdf">${sugestoesBloco().map(b => `<option value="${esc(b)}"></option>`).join('')}</datalist>`,
          st.pdf && g.blocoPdf && !chaveBloco ? '<span class="ft-ambar">Esse nome não veio no PDF desta semana. Confira se está escrito igual ao PDF.</span>' : '')}</div>
      ${g.blocoPdf ? `<label class="ft-check"><input type="checkbox" data-ft-r="_soAlguns" data-ft-t="bool" data-ft-k="r-so" ${g.loginsPdf ? 'checked' : ''}${dis}> usar só alguns logins deste bloco</label>
        ${g.loginsPdf ? `<div class="ft-logins-pdf">${lps.map(l => `<label class="ft-check"><input type="checkbox" data-ft-r="_lpdf" data-ft-t="lpdf" value="${esc(l)}" data-ft-k="r-lp-${esc(l)}" ${lpMarcado(l) ? 'checked' : ''}${dis}> ${esc(l)}${lpFora(l) ? ' <small class="muted">não veio neste PDF</small>' : ''}</label>`).join('')
          || `<span class="muted ft-pequeno">${st.pdf ? 'Esse nome não veio neste PDF.' : 'PDF desta semana ainda não importado.'} Digite os logins abaixo.</span>`}
          ${pode && !st.fechada ? `<span class="ft-add ft-lp-novo"><input type="text" class="ft-in" data-ft-r="_novoLpdf" data-ft-t="novoLpdf" data-ft-k="r-lp-novo" placeholder="login no PDF" autocomplete="off" autocapitalize="off">${botao('+ login', 'add-login-pdf', null, 'btn-sm')}</span>` : ''}</div>` : ''}` : ''}
      ${(g.extrasPdf || []).map(x => `<div class="ft-nota">Também usa do bloco <b>${esc(x.bloco)}</b>: ${esc(x.logins && x.logins.length ? x.logins.join(', ') : 'todos os logins')}${tiraBloco ? ` <button type="button" class="ft-link" data-ft-a="tirar-bloco" data-ft-id="${esc(g.id)}" data-ft-v="${esc(x.bloco)}">tirar este bloco</button>` : ''}</div>`).join('')}
      ${previa ? `<div class="ft-previa">${previa}</div>` : ''}</div>`;
    const corpo = secao('ganha', 'Como ele ganha', esc(resumoAcordo(g)), ganha)
      + secao('logins', 'Logins e corretores', `${nLog} login(s) · ${nCor} com %`, logins)
      + secao('despesas', 'Despesas fixas', nDesp ? `${nDesp} despesa(s)` : 'nenhuma', desp)
      + secao('rede', 'Rede', esc(resumoRede), rede);
    const aviso = !pode ? '<div class="ft-alerta dentro">Só consulta: você não tem permissão para mudar o cadastro.</div>'
      : st.fechada ? '<div class="ft-alerta dentro">Semana fechada: o cadastro só muda depois de "Começar próxima semana" (ou reabrindo esta).</div>' : '';
    // no celular o topo (situação, nome, PDF, prévia) rola junto com as seções: ficam parados só o
    // cabeçalho e o Salvar. O que rola continua sendo .ft-gaveta-corpo (o render guarda a rolagem dele).
    const celular = mobile();
    return gavetaHtml({ titulo: R.novo ? 'Novo gerente' : g.nome, topo: celular ? '' : aviso + topo, corpo: celular ? aviso + topo + corpo : corpo, largura: 'larga',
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
      nota = `Fora das prestações e dos relatórios.${g.saldoInicial || edita ? ` Saldo guardado: <b>${brl(g.saldoInicial || 0)}</b>${g.saldoAConfirmar ? ' (a conferir)' : ''}${edita ? ` <button type="button" class="ft-link" data-ft-a="folha" data-ft-v="saldoGuardado" data-ft-id="${esc(g.id)}" aria-label="corrigir saldo guardado">✎ corrigir</button>` : ''}; se voltar, entra como Semana passada.` : ''}`;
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
      <div class="card ft-card-lista"><div class="ft-card-cab"><h3>Tabelas de faixas</h3>${pode ? botao('+ Nova tabela', 'nova-tabela', null, 'btn-sm') : ''}</div>
        ${lista(['Tabela', 'Faixas', 'Usada por', ''], st.tabelas.map(t => { const n = t.id === 'escalonado' ? 0 : N.quemUsaTabela(t.id).length; return `<div class="ft-item" data-ft-a="abrir-faixa" data-ft-id="${esc(t.id)}"><div class="ft-c1"><b>${esc(t.nome)}</b></div><div class="ft-c2 ft-texto">${t.faixas.length} faixas</div><div class="ft-c3">${t.id === 'escalonado' ? '<small class="muted">supervisor escalonado</small>' : `<small class="muted">${n ? `${n} login(s)` : 'nenhum login'}</small>`}</div><div class="ft-c4"></div></div>`; }).join(''))}</div>
      <div class="card"><div class="ft-card-cab"><h3>Sócios</h3><span class="ft-selo ${okPct ? 's-pago' : 's-erro'}">${somaPct}% ${okPct ? '✓' : '— precisa dar 100%'}</span></div>
        ${st.socios.map((s, i) => `<div class="ft-lin ft-socio"><input type="text" class="ft-in ft-socio-nome" data-ft-c="socioNome" data-ft-v="${i}" data-ft-k="socioNome-${i}" value="${esc(s.nome)}" aria-label="nome do sócio"${dis}><span class="ft-lin-acoes"><span class="ft-pct"><input type="text" inputmode="decimal" class="ft-in num" data-ft-c="socio" data-ft-v="${i}" data-ft-k="socio-${i}" value="${esc(s.pct)}"${dis}>%</span>${pode && !st.fechada ? `<button type="button" class="ft-link" data-ft-a="rm-socio" data-ft-v="${i}">remover</button>` : ''}</span></div>`).join('') || '<div class="muted ft-pequeno">Nenhum sócio.</div>'}
        ${pode && !st.fechada ? botao('+ Sócio', 'folha', { v: 'socio' }, 'btn-sm') : ''}
        <small class="muted">Só divide quando o saldo real da semana é positivo. A soma precisa dar 100% para fechar a semana.</small></div>
      <div class="card"><div class="ft-card-cab"><h3>Contas</h3></div>
        ${st.contas.map((c, i) => `<div class="ft-lin"><span>${esc(c)}</span>${pode ? `<span class="ft-lin-acoes">${st.fechada ? '' : `<button type="button" class="ft-link" data-ft-a="editar-conta" data-ft-v="${esc(c)}" aria-label="renomear ${esc(c)}">✎ renomear</button>`}<button type="button" class="ft-link" data-ft-a="rm-conta" data-ft-v="${i}">remover</button></span>` : ''}</div>`).join('') || '<div class="muted ft-pequeno">Nenhuma conta.</div>'}
        ${pode ? `<div class="ft-add"><input type="text" class="ft-in" placeholder="nova conta" data-ft-k="novaConta">${botao('+ Conta', 'add-conta', null, 'btn-sm')}</div>` : ''}</div>
      <div class="card"><div class="ft-card-cab"><h3>Mensagem do WhatsApp</h3></div>
        <textarea class="ft-in ft-msg" data-ft-c="msg" data-ft-k="msg" rows="4"${pode ? '' : ' disabled'}>${esc(st.mensagemModelo)}</textarea><small class="muted">O @ fica para você marcar a pessoa no grupo. Pode usar {nome} (nome de quem recebe a imagem) e {semana} (ex.: ${esc(N.rotuloSemana())}).</small></div>
      <div class="card"><div class="ft-card-cab"><h3>Lembrete de cobrança (WhatsApp)</h3></div>
        <textarea class="ft-in ft-msg" data-ft-c="lembrete" data-ft-k="lembrete" rows="4"${pode ? '' : ' disabled'}>${esc(N.lembreteWhatsApp())}</textarea><small class="muted">Vai pelo "Lembrar no WhatsApp" (⋯ da gaveta) de quem está em aberto. Pode usar {falta} (o que falta pagar agora), {semana} e {nome}.</small></div>
    </div>`;
  }
  function gavetaRede() {
    const R = ui.rascRede; if (!R) { ui.gaveta = null; return ''; }
    const r = R.r, mudou = JSON.stringify(r) !== R.orig, pode = podeEditar(), dis = pode ? '' : ' disabled';
    const corpo = `${campo('Nome', `<input type="text" class="ft-in" data-ft-rr="nome" data-ft-k="rr-nome" value="${esc(r.nome)}"${dis}>`)}
      ${campo('Responsável (a cobrança sai no nome dele)', `<select class="ft-in" data-ft-rr="responsavel" data-ft-k="rr-resp"${dis}><option value="" ${r.responsavel ? '' : 'selected'}>escolha…</option>${st.gerentes.filter(g => g.ativo !== false).map(g => `<option value="${esc(g.id)}" ${r.responsavel === g.id ? 'selected' : ''}>${esc(g.nome)}</option>`).join('')}</select>`)}
      <label class="ft-check"><input type="checkbox" data-ft-rr="_soc" data-ft-k="rr-soc" ${r.sociedade ? 'checked' : ''}${dis}> Sociedade (divide o resultado da rede)</label>
      ${r.sociedade ? `<div class="ft-campos">${campo('% do sócio', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-rr="_socPct" data-ft-k="rr-pct" value="${esc(r.sociedade.pct)}"${dis}>`)}${campo('Dívida guardada hoje', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-rr="_divida" data-ft-k="rr-div" value="${num(R.divida)}"${dis}>`)}</div>` : ''}
      <div class="ft-bloco"><div class="ft-bloco-tit">Membros</div>${r.gerencias.map(id => `<div class="ft-lin"><span>${N.gerente(id) && !R.novo ? `<button type="button" class="ft-link" data-ft-a="abrir-ger" data-ft-id="${esc(id)}">${esc(N.gerente(id).nome)}</button>` : esc(id)}${id === r.responsavel ? ' <small>(responsável)</small>' : ''}</span></div>`).join('') || '<div class="muted">Nenhum. O responsável entra como primeiro membro ao salvar.</div>'}<small class="muted">Para incluir ou tirar alguém, use a ficha do gerente (seção Rede): toque no nome.</small></div>`;
    const menu = st.fechada || !pode || R.novo ? '' : menuPontos('rede-g', [['Excluir rede', 'excluir-rede', { id: r.id }]]);
    return gavetaHtml({ titulo: R.novo ? 'Nova rede' : r.nome, corpo, menu, topo: st.fechada ? '<div class="ft-alerta dentro">Semana fechada: mudanças só na próxima semana.</div>' : '',
      principal: st.fechada || !pode ? '' : (mudou || R.novo || R.dividaMudou) ? botao('Salvar', 'salvar-rede', null, 'primary ft-grande') : '<span class="muted ft-pequeno ft-rod-texto">Sem alterações.</span>' });
  }
  function gavetaFaixa() {
    const R = ui.rascFaixa; if (!R) { ui.gaveta = null; return ''; }
    const mudou = JSON.stringify(R.t) !== R.orig, pode = podeEditar(), dis = pode ? '' : ' disabled';
    const uso = R.novo || R.t.id === 'escalonado' ? [] : N.quemUsaTabela(R.t.id);
    const corpo = `${campo('Nome da tabela', `<input type="text" class="ft-in" data-ft-ff="nome" data-ft-k="ff-nome" value="${esc(R.t.nome)}" placeholder="ex.: Ajuda cambistas Rael"${dis}>`)}
      ${uso.length ? `<div class="ft-nota">Usada por: ${uso.map(u => esc(`${u.gerente} (${u.login})`)).join(', ')}</div>` : ''}
      <div class="ft-faixas-cab"><span>A partir de (produção)</span><span>Ajuda</span><span></span></div>
      ${R.t.faixas.map((f, i) => `<div class="ft-faixas-lin"><input type="text" inputmode="decimal" class="ft-in num" data-ft-ff="${i}.min" data-ft-k="ff-${i}-min" value="${num(f.min)}"${dis}><input type="text" inputmode="decimal" class="ft-in num" data-ft-ff="${i}.valor" data-ft-k="ff-${i}-v" value="${num(f.valor)}"${dis}>${pode ? `<button type="button" class="ft-link" data-ft-a="rm-faixa" data-ft-v="${i}">remover</button>` : '<span></span>'}</div>`).join('')}
      ${pode ? botao('+ Faixa', 'add-faixa', null, 'btn-sm') : ''}
      ${R.t.id === 'escalonado' ? '<p class="muted ft-pequeno">Produção a partir de R$ 5.000,00 entra na faixa; abaixo disso a comissão é de 15%.</p>' : ''}`;
    const menu = st.fechada || !pode || R.novo || R.t.id === 'escalonado' ? '' : menuPontos('faixa-g', [['Excluir tabela', 'excluir-tabela', { id: R.t.id }]]);
    return gavetaHtml({ titulo: R.novo ? 'Nova tabela' : JSON.parse(R.orig).nome, corpo, menu, topo: st.fechada ? '<div class="ft-alerta dentro">Semana fechada: mudanças só na próxima semana.</div>' : '',
      principal: st.fechada || !pode ? '' : mudou || R.novo ? botao('Salvar', 'salvar-faixa', null, 'primary ft-grande') : '<span class="muted ft-pequeno ft-rod-texto">Sem alterações.</span>' });
  }

  // ================================================================ GAVETAS / FOLHAS
  function camadaGaveta(calc) {
    if (!ui.gaveta) return '';
    const f = ({ cob: gavetaCob, vale: gavetaVale, ger: gavetaGer, rede: gavetaRede, faixa: gavetaFaixa })[ui.gaveta.tipo];
    return f ? f(calc) : '';
  }
  const chipsContas = c => `<div class="ft-chips">${st.contas.map(x => `<button type="button" class="ft-chip ${c.conta === x ? 'on' : ''}" data-ft-a="conta" data-ft-v="${esc(x)}">${esc(x)}</button>`).join('') || '<span class="muted ft-pequeno">Cadastre as contas em Cadastro Futebol › Configurações.</span>'}</div>`;
  const avisoContaLembrada = c => (c.contaLembrada && c.conta === c.contaLembrada ? '<small class="muted ft-conta-lembrada">mesma conta da última vez</small>' : '');
  function camadaFolha(calc) {
    if (!ui.folha) return '';
    const F = ui.folha, c = F.campos;
    if (F.tipo === 'baixa') {
      const cob = calc.cobs.find(x => x.id === F.id); if (!cob) return '';
      const rec = recebe(cob), falta = rec ? Math.abs(cob.baixa.resta) : livrePagar(cob);
      if (c.valor === undefined) c.valor = num(Math.max(0, falta));
      // conta: a usada da última vez com esta cobrança (gravada no banco), só se ainda existir
      if (!c.conta) { const aba = ui.ultimaConta[cob.id]; c.contaLembrada = lembrada(cob.id, rec ? 'entrada' : 'saida') || (st.contas.includes(aba) ? aba : null); c.conta = c.contaLembrada || st.contas[0]; }
      const ja = st.baixas[cob.id] || [], pend = cob.pendente || 0;
      return folhaHtml({ titulo: `${rec ? 'Receber de' : 'Pagar para'} ${cob.nome}`, corpo: `
        <div class="ft-lin"><span>${valorTexto(cob.total)}${ja.length ? ` · já lançado ${num(ja.reduce((t, b) => t + b.valor, 0))}` : ''}${pend ? ` · aguardando ${num(pend)}` : ''}</span><b>falta ${num(falta)}</b></div>
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`)}
        ${rec && c.tipo !== 'adiantamento' ? campoData(c) : ''}
        ${c.tipo !== 'adiantamento' ? `<div class="ft-campo"><span>${rec ? 'Entrou na conta' : 'Sai da conta'}</span>${chipsContas(c)}${avisoContaLembrada(c)}</div>` : ''}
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
      const dica = { adiantamento: 'a empresa mandou dinheiro ao gerente nesta semana (aumenta o que ele paga)', credito: 'o gerente depositou antes ou mandou a mais (diminui o que ele paga). Não lance o mesmo dinheiro de novo em Receber.', avulsa: 'despesas só desta semana: uma por linha', semanaPassada: mobile() ? 'saldo das semanas anteriores: "Gerente deve" = positivo; "A favor do gerente" = negativo (com −). Troca o valor automático.' : 'saldo das semanas anteriores: positivo = o gerente deve; negativo (com −) = a favor do gerente. Troca o valor automático.' }[c.tipo];
      if (c.tipo === 'avulsa' && !Array.isArray(c.linhas)) c.linhas = [linhaDespVazia()];
      return folhaHtml({ titulo: `+ Ajuste · ${g.nome}`, largura: c.tipo === 'avulsa' ? 'media' : '', corpo: `
        <div class="ft-chips">${[['adiantamento', 'Adiantamento'], ['credito', 'Crédito'], ['avulsa', 'Despesa avulsa'], ['semanaPassada', 'Semana passada']].map(([v, t]) => `<button type="button" class="ft-chip ${c.tipo === v ? 'on' : ''}" data-ft-a="tipo-ajuste" data-ft-v="${v}">${t}</button>`).join('')}</div>
        <small class="muted">${dica}</small>
        ${c.tipo === 'avulsa' ? linhasDespHtml(c, s)
          : campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor || '')}" placeholder="0,00">`)}
        ${c.tipo === 'semanaPassada' && mobile() ? `<div class="ft-chips ft-sinal" data-ft-sinal>${chipsSinal(c.valor)}</div>` : ''}
        <div class="ft-frase" data-ft-frase>${fraseAjuste(F.id, c)}</div>`,
        principal: botao(c.tipo === 'semanaPassada' ? 'Salvar' : 'Adicionar', 'ok-ajuste', null, 'primary ft-grande') });
    }
    if (F.tipo === 'pdf') return folhaPdf();
    if (F.tipo === 'corrigirLogin') return folhaCorrigirLogin(F, c);
    if (F.tipo === 'despesas-planilha') return folhaDespPlanilha(c);
    if (F.tipo === 'imagem') {
      const p = partesImg(F.id), titulo = `Imagem · ${nomeDe(p.id)}${p.visao === 'empresa' ? ' (com o % do responsável)' : ''}`;
      // PNG pronto: <img> (o toque longo oferece Salvar / Copiar). Ainda não: canvas, como antes.
      const e = pngPronto(calc, F.id);
      if (e && !e.url) try { e.url = URL.createObjectURL(e.blob); } catch (_) { /* sem URL de arquivo */ }
      const img = e && e.url ? `<img src="${esc(e.url)}" alt="${esc(titulo)}">` : `<canvas data-ft-img="${esc(F.id)}"></canvas>`;
      const comp = podeCompartilharImg() ? botao('Compartilhar imagem', 'compartilhar-img', { id: F.id }, 'primary') + ' ' : '';
      return folhaHtml({ titulo, largura: 'media', corpo: `<div class="ft-img-grande">${img}</div>${e && e.url && mobile() ? '<small class="muted">Toque e segure a imagem para salvar ou copiar.</small>' : ''}`,
        principal: comp + botao('Baixar imagem', 'baixar-img', { id: F.id }, comp ? '' : 'primary') + ' ' + botao('Copiar imagem', 'copiar-img', { id: F.id }) });
    }
    if (F.tipo === 'avulso') {
      c.tipo = c.tipo || F.visao || 'entrada'; if (c.pago === undefined) c.pago = true;
      // conta: a última usada neste tipo de avulso (segue o tipo enquanto a pessoa não escolher outra)
      if (!c.conta) { c.contaLembrada = lembrada(null, c.tipo === 'saida' ? 'saida' : 'entrada'); c.conta = c.contaLembrada || st.contas[0]; c.contaAuto = true; }
      const saida = c.tipo === 'saida';
      const contaVisivel = !saida || c.pago;
      // pagos na semana passada (o que ainda não foi lançado nesta): o chip só preenche e deixa em aberto
      const repetir = saida ? avulsosParaRepetir() : [];
      return folhaHtml({ titulo: saida ? '+ Pagamento da semana' : '+ Entrada avulsa', corpo: `
        <div class="ft-chips">${[['entrada', 'Entrada'], ['saida', 'Pagamento (saída)']].map(([v, t]) => `<button type="button" class="ft-chip ${c.tipo === v ? 'on' : ''}" data-ft-a="tipo-avulso" data-ft-v="${v}">${t}</button>`).join('')}</div>
        ${repetir.length ? `<div class="ft-campo"><span>Pagos na semana passada (toque para repetir)</span><div class="ft-chips">${repetir.map(({ a, i }) => `<button type="button" class="ft-chip ${c.desc === a.descricao && lerValor(c.valor) === a.valor ? 'on' : ''}" data-ft-a="avulso-anterior" data-ft-v="${i}">${esc(a.descricao)} ${num(a.valor)}</button>`).join('')}</div></div>` : ''}
        ${campo('Descrição', `<input type="text" class="ft-in" data-ft-f="desc" data-ft-k="f-desc" value="${esc(c.desc || '')}" placeholder="${saida ? 'ex.: JUROS BETPLAY, FINANCEIRO 15/12' : 'ex.: ELIEZIO 19/12'}">`)}
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor || '')}" placeholder="0,00">`)}
        ${saida ? '' : campoData(c)}
        ${saida ? `<div class="ft-chips">${[[true, 'Enviar para aprovação'], [false, 'Fica em aberto']].map(([v, t]) => `<button type="button" class="ft-chip ${c.pago === v ? 'on' : ''}" data-ft-a="pago-avulso" data-ft-v="${v}">${t}</button>`).join('')}</div>` : ''}
        ${contaVisivel ? `<div class="ft-campo"><span>${saida ? 'Sai da conta' : 'Recebido por (conta)'}</span>${chipsContas(c)}${avisoContaLembrada(c)}</div>` : ''}
        <small class="muted">${!saida ? 'A entrada vai direto para o caixa (Financeiro).' : c.pago ? 'Vai para o Financeiro aprovar. Só entra no caixa e no fechamento depois de aprovado.' : 'Fica em "Pagamentos" como EM ABERTO. Depois use "Enviar para aprovação".'}</small>`,
        principal: botao(saida && c.pago ? 'Enviar para aprovação' : 'Adicionar', 'ok-avulso', null, 'primary ft-grande') });
    }
    if (F.tipo === 'pagarAvulso') {
      const a = st.avulsos.find(x => mesmo(x.id, F.id)); if (!a) return '';
      if (!c.conta) { c.contaLembrada = a.conta ? null : lembrada(null, 'saida'); c.conta = a.conta || c.contaLembrada || st.contas[0]; }
      return folhaHtml({ titulo: `Enviar para aprovação · ${a.descricao}`, corpo: `<div class="ft-lin"><span>Valor</span><b>${brl(a.valor)}</b></div><div class="ft-campo"><span>Sai da conta</span>${chipsContas(c)}${avisoContaLembrada(c)}</div>
        <small class="muted">Vai para o Financeiro aprovar (Pagamentos pendentes). Só entra no caixa depois de aprovado.</small>`,
        principal: botao('Enviar para aprovação', 'ok-pagar-avulso', null, 'primary ft-grande') });
    }
    if (F.tipo === 'editarAvulso') {
      // pagamento avulso EM ABERTO: só descrição e valor (ainda não foi ao Financeiro)
      const a = st.avulsos.find(x => mesmo(x.id, F.id) && x.tipo === 'saida'); if (!a) return '';
      if (c.desc === undefined) { c.desc = a.descricao; c.valor = num(a.valor); }
      const aberto = a.pago === false && !a.codigo;
      return folhaHtml({ titulo: `Editar pagamento · ${a.descricao}`, corpo: `
        ${campo('Descrição', `<input type="text" class="ft-in" data-ft-f="desc" data-ft-k="f-desc" value="${esc(c.desc)}">`)}
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}" placeholder="0,00">`)}
        <small class="muted">${aberto ? 'Ainda não foi para o Financeiro: muda só aqui na prestação. Para pagar, use depois "Enviar para aprovação".' : 'Esse pagamento já foi enviado ao Financeiro. Cancele o envio antes de editar.'}</small>`,
        principal: aberto ? botao('Salvar', 'ok-editar-avulso', null, 'primary ft-grande') : '' });
    }
    if (F.tipo === 'editarDesp') {
      // despesa avulsa já lançada na prestação do gerente (F.id = gerente, F.visao = id da despesa)
      const g = N.gerente(F.id), a = g ? (N.lanc(g.id).avulsas || []).find(x => mesmo(x.id, F.visao)) : null;
      if (!g || !a) return '';
      if (c.desc === undefined) { c.desc = a.nome; c.valor = num(a.valor); c.abate = !!a.abateBase; }
      const semBase = (g.supervisor || {}).base === 'liquido';
      return folhaHtml({ titulo: `Despesa avulsa · ${g.nome}`, corpo: `
        ${campo('Descrição', `<input type="text" class="ft-in" data-ft-f="desc" data-ft-k="f-desc" value="${esc(c.desc)}">`)}
        ${campo('Valor', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}" placeholder="0,00">`)}
        ${semBase ? '<small class="muted">Este gerente ganha direto no líquido: a despesa não desconta da base.</small>'
          : `<label class="ft-check ft-pequeno"><input type="checkbox" data-ft-f="abate" data-ft-k="f-abate" ${c.abate ? 'checked' : ''}> desconta da base</label>`}
        <div class="ft-frase" data-ft-frase>${fraseDaFolha()}</div>`,
        principal: botao('Salvar', 'ok-editar-desp', null, 'primary ft-grande') + ' ' + botao('Remover', 'rm-avulsa', { id: g.id, v: a.id }) });
    }
    if (F.tipo === 'receberVarios') return folhaReceberVarios(calc, c);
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
      // no celular (quando dá para compartilhar o arquivo): Compartilhar é o principal, e dá para escolher
      // só este relatório ou os 3. Compartilhar só com o toque da pessoa (o navegador exige).
      const cel = mobile() && compartilhaPdf(), so = TIPOS_REL[F.id] ? F.id : (TIPOS_REL[ui.fechAba] ? ui.fechAba : 'fechamento');
      const escolha = cel && !h ? chips([[so, `Só ${TIPOS_REL[so]}`], ['todos', 'Os 3 relatórios']], F.id, 'rel-tipo') : '';
      return folhaHtml({ titulo: `${F.id === 'todos' ? 'PDF · Recebimentos, Pagamentos e Fechamento' : `PDF · ${TIPOS_REL[F.id]}`}${snap ? ` · ${snap.rotulo}` : ''}`, largura: 'relatorio',
        corpo: `${escolha}<p class="muted ft-pequeno">É assim que o PDF sai para os diretores.${snap ? ' Semana já encerrada.' : st.fechada ? '' : ' A semana ainda está aberta: o relatório mostra o que já foi lançado até agora (sai marcado como PARCIAL).'}</p>${tipos.map(t => `<div class="ft-rel-prev"><canvas data-ft-rel="${t}" data-ft-hist="${esc(h)}"></canvas></div>`).join('')}`,
        principal: cel ? botao('Compartilhar', 'pdf-compartilhar', { id: F.id, x: h }, 'primary ft-grande') + ' ' + botao('Baixar PDF', 'pdf-baixar', { id: F.id, x: h })
          : botao('Baixar PDF', 'pdf-baixar', { id: F.id, x: h }, 'primary') + ' ' + botao('Compartilhar', 'pdf-compartilhar', { id: F.id, x: h }) });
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
    if (F.tipo === 'saldoGuardado') {
      const g = N.gerente(F.id); if (!g || g.ativo !== false) return '';
      if (c.valor === undefined) { c.valor = num(g.saldoInicial || 0); c.conferido = !g.saldoAConfirmar; }
      return folhaHtml({ titulo: `Saldo guardado · ${g.nome}`, corpo: `${campo('Saldo guardado', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`,
        'positivo = o gerente deve; negativo (com −) = a favor do gerente. Se ele voltar, entra como Semana passada.')}
        <button type="button" class="ft-link" data-ft-a="saldo-sinal">± trocar o sinal</button>
        ${chips([['n', 'A conferir'], ['s', 'Conferido']], c.conferido ? 's' : 'n', 'saldo-conf')}`,
        principal: botao('Salvar', 'ok-saldo-guardado', null, 'primary ft-grande') });
    }
    if (F.tipo === 'socio') {
      return folhaHtml({ titulo: '+ Sócio', corpo: `<div class="ft-campos">${campo('Nome', `<input type="text" class="ft-in" data-ft-f="nome" data-ft-k="f-socio-nome" value="${esc(c.nome || '')}">`)}
        ${campo('%', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="pct" data-ft-k="f-socio-pct" value="${esc(c.pct || '')}" placeholder="0">`)}</div>
        <small class="muted">Ajuste o % dos outros sócios depois: a soma precisa dar 100% para fechar a semana.</small>`,
        principal: botao('Incluir sócio', 'ok-socio', null, 'primary ft-grande') });
    }
    if (F.tipo === 'conta') {
      if (!st.contas.includes(F.id)) return '';
      if (c.nome === undefined) c.nome = F.id;
      return folhaHtml({ titulo: `Renomear conta · ${F.id}`, corpo: campo('Nome da conta', `<input type="text" class="ft-in" data-ft-f="nome" data-ft-k="f-conta-nome" value="${esc(c.nome)}">`,
        'Os lançamentos das semanas anteriores (e o que já está no Financeiro) continuam com o nome antigo.'),
        principal: botao('Salvar', 'ok-conta', null, 'primary ft-grande') });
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
        <div class="ft-campos">${campo('Parcela por semana', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="parcela" data-ft-k="f-parcela" value="${esc(c.parcela || '')}" placeholder="opcional">`, 'na prestação aparece "usar" para preencher o desconto')}
        ${campo('Período', `<input type="text" class="ft-in" data-ft-f="periodo" data-ft-k="f-per" value="${esc(c.periodo)}">`)}</div>`,
        principal: botao('Criar vale', 'ok-vale', null, 'primary ft-grande') });
    }
    if (F.tipo === 'editarVale') {
      const v = st.vales.find(x => x.id === F.id); if (!v) return '';
      if (c.cod === undefined) { c.cod = v.cod; c.obs = v.obs || ''; c.periodo = v.periodo || ''; c.parcela = v.parcela ? num(v.parcela) : ''; }
      return folhaHtml({ titulo: `Editar dados · vale ${v.cod}`, corpo: `<div class="ft-lin"><span>Gerente</span><b>${esc((N.gerente(v.gerenteId) || {}).nome || v.gerenteId)}</b></div>
        <div class="ft-campos">${campo('Código', `<input type="text" class="ft-in" data-ft-f="cod" data-ft-k="f-cod" value="${esc(c.cod)}">`)}${campo('Período', `<input type="text" class="ft-in" data-ft-f="periodo" data-ft-k="f-per" value="${esc(c.periodo)}">`)}</div>
        ${campo('Como vai pagar', `<input type="text" class="ft-in" data-ft-f="obs" data-ft-k="f-obs" value="${esc(c.obs)}" placeholder="ex.: 100 por semana">`)}
        ${campo('Parcela por semana', `<input type="text" inputmode="decimal" class="ft-in num" data-ft-f="parcela" data-ft-k="f-parcela" value="${esc(c.parcela)}" placeholder="opcional">`, 'só sugere o desconto na prestação ("usar"); nada é descontado sozinho')}
        <small class="muted">O valor do vale e o gerente não mudam aqui. Cada mudança fica no histórico do vale.</small>`,
        principal: botao('Salvar', 'ok-editar-vale', null, 'primary ft-grande') });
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
    if (F.tipo === 'corrigirValorVale') {
      if (!temCorrVale()) return folhaHtml({ titulo: 'Corrigir valor do vale', corpo: `<p>${MSG_ATUALIZAR}</p>` });
      // vale que já teve desconto: o que foi pago fica; só o valor total (e o saldo junto) muda
      const v = st.vales.find(x => x.id === F.id); if (!v) return '';
      if (c.valor === undefined) { c.valor = num(v.valor); c.motivo = ''; }
      const ag = N.descontoAgendado(v.id);
      return folhaHtml({ titulo: `Corrigir valor · vale ${v.cod}`, corpo: `<div class="ft-bloco"><div class="ft-lin"><span>Valor do vale hoje</span><b>${brl(v.valor)}</b></div>
          <div class="ft-lin"><span>Já pago</span><b>${brl(v.valor - v.saldo)}</b></div><div class="ft-lin"><span>Falta</span><b>${brl(v.saldo)}</b></div></div>
        ${ag.map(a => `<div class="ft-alerta">Há desconto de ${brl(a.valor)} marcado na prestação desta semana de ${esc((N.gerente(a.gid) || {}).nome || a.gid)}: ele continua e baixa do saldo novo ao fechar a semana.</div>`).join('')}
        ${campo('Valor total novo', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="valor" data-ft-k="f-valor" value="${esc(c.valor)}">`)}
        ${campo('Motivo', `<input type="text" class="ft-in" data-ft-f="motivo" data-ft-k="f-motivo" value="${esc(c.motivo || '')}" placeholder="ex.: digitado 1.000 em vez de 10.000">`, 'obrigatório · fica no histórico do vale')}
        <div class="ft-frase" data-ft-frase>${fraseCorrecaoVale(v.id, c)}</div>
        <small class="muted">O que já foi pago continua pago. Nada é descontado agora: o desconto de cada semana continua sendo escolhido na prestação do gerente.</small>`,
        principal: botao('Salvar correção', 'ok-corrigir-valor-vale', null, 'primary ft-grande') });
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
      // cada item leva aonde se resolve (fecha a folha antes); nenhum link lança dinheiro novo
      const ir = (txt, a, v) => ` <button type="button" class="ft-link ft-ir" data-ft-a="${a}"${v ? ` data-ft-v="${v}"` : ''}>${txt}</button>`;
      const caixa = podeEditar() ? ir('tentar de novo ›', 'fech-ir', 'caixa') : '';
      return folhaHtml({ titulo: `Fechar semana ${N.rotuloSemana()}`, corpo: `<ul class="ft-lista-conf">
          ${!domingoPassou ? '<li class="neg">O domingo desta semana ainda não passou.</li>' : ''}
          ${semEnvio ? `<li class="neg">${semEnvio} ${semEnvio === 1 ? 'prestação não teve' : 'prestações não tiveram'} a imagem enviada${ir('enviar ›', 'fech-ir', 'enviar')}</li>` : ''}
          ${semCx.length ? `<li class="neg">${semCx.length} recebimento(s) ainda não confirmado(s) no caixa (${brl(semCx.reduce((t, x) => t + x.valor, 0))}): a semana nova só começa depois que o caixa confirmar${caixa}</li>` : ''}
          ${estP.length ? `<li class="neg">${estP.length} recebimento(s) desfeito(s) com o estorno ainda não confirmado no caixa (${brl(estP.reduce((t, x) => t + x.valor, 0))}): use "tentar de novo" antes de fechar (com a semana fechada o recebimento não sai da prestação)${caixa}</li>` : ''}
          ${ag.length ? `<li>${ag.length} pagamento(s) aguardando aprovação no Financeiro (${brl(ag.reduce((t, x) => t + x.valor, 0))}): quando aprovados, entram na semana em que a aprovação chegar${ir('ver ›', 'ir-pagamentos')}</li>` : ''}
          ${rc.length ? `<li class="neg">${rc.length} pagamento(s) recusado(s) no Financeiro: cancele ou envie de novo${ir('ver ›', 'ir-pagamentos')}</li>` : ''}
          ${emAberto.length ? `<li>${emAberto.length} pagamento(s) em aberto (${brl(emAberto.reduce((t, a) => t + a.valor, 0))}) continuam em aberto na próxima semana${ir('ver ›', 'ir-pagamentos')}</li>` : ''}
          <li>${txtAb ? txtAb + ir('ver em aberto ›', 'fech-ir', 'aberto') : 'Nada em aberto'}</li>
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
      if (c.tipo === 'avulsa') r = N.addDespesasAvulsas(itensDasLinhas(gid, c));
      else if (c.tipo === 'semanaPassada') r = N.setCampo(gid, 'semanaPassada', c.valor);
      else r = N.somarCampo(gid, c.tipo, c.valor);
      const cob = r && r.ok ? N.cobrancaDe(N.calcular(), gid) : null;
      return r && r.erro ? { erro: r.erro } : { total: cob ? cob.total : null, n: r && r.n, soma: r && r.total };
    } finally {
      if (backup) st.lanc[gid] = JSON.parse(backup); else delete st.lanc[gid];
      st.seq = seq;
    }
  }
  function fraseAjuste(gid, c) {
    const av = c.tipo === 'avulsa';
    if (av ? !linhasPreenchidas(c).length : !comSinal(c.valor, false)) return `<span class="muted">${av ? 'Digite a descrição e o valor.' : 'Digite o valor.'}</span>`;
    const antes = (N.cobrancaDe(N.calcular(), gid) || {}).total || 0;
    const r = simularAjuste(gid, c);
    if (r.erro) return `<span class="neg">${esc(r.erro)}</span>`;
    if (r.total === null || r.total === undefined) return '';
    const qtd = av && r.n > 1 ? `<b>${r.n} despesas · ${brl(r.soma)}</b><br>` : '';
    const ja = av ? linhasPreenchidas(c).filter(l => N.despesaJaLancada(gid, l.nome, lerValor(l.valor))).length : 0;
    const marcadas = k => (av ? (c.linhas || []).map((l, i) => (l && l[k] && linhaDespPreenchida(l) ? i + 1 : 0)).filter(Boolean) : []);
    const qual = ns => (ns.length === 1 ? 'da linha ' + ns[0] : 'das linhas ' + ns.join(', '));
    const conf = marcadas('confira'), fora = marcadas('fora');
    const aviso = (ja ? `<br><span class="ft-ambar">${ja === 1 ? '1 despesa igual já está' : ja + ' despesas iguais já estão'} nesta semana (mesma descrição e valor): confira para não lançar duas vezes.</span>` : '')
      + (conf.length ? `<br><span class="ft-ambar">Confira o valor ${qual(conf)}: a linha colada tinha outros números.</span>` : '')
      + (fora.length ? `<br><span class="ft-ambar">A data ${qual(fora)} na planilha está fora desta semana: confira.</span>` : '');
    return `${qtd}Fica: ${valorTexto(r.total)} <small class="muted">(antes: ${antes > 0 ? 'gerente paga' : antes < 0 ? 'empresa paga' : 'zerado'} ${num(Math.abs(antes))})</small>${aviso}`;
  }
  // "Fica:" da folha de corrigir despesa avulsa (simula no estado e desfaz, sem gravar nada)
  function fraseEditarDesp(gid, idDesp, c) {
    if (!String(c.valor ?? '').trim()) return '<span class="muted">Digite o valor.</span>';
    const antes = (N.cobrancaDe(N.calcular(), gid) || {}).total || 0;
    const backup = st.lanc[gid] ? JSON.stringify(st.lanc[gid]) : null;
    let r, total = null;
    try {
      r = N.editarDespesaAvulsa(gid, idDesp, { nome: c.desc, valor: c.valor, abate: c.abate });
      if (r && r.ok) total = (N.cobrancaDe(N.calcular(), gid) || {}).total;
    } finally { if (backup) st.lanc[gid] = JSON.parse(backup); else delete st.lanc[gid]; }
    if (r && r.erro) return `<span class="neg">${esc(r.erro)}</span>`;
    if (total === null || total === undefined) return '';
    return `Fica: ${valorTexto(total)} <small class="muted">(antes: ${antes > 0 ? 'gerente paga' : antes < 0 ? 'empresa paga' : 'zerado'} ${num(Math.abs(antes))})</small>`;
  }
  function fraseDaFolha() {
    const F = ui.folha; if (!F) return '';
    if (F.tipo === 'baixa') return fraseBaixa(N.calcular().cobs.find(x => x.id === F.id), F.campos.valor);
    if (F.tipo === 'ajuste') return fraseAjuste(F.id, F.campos);
    if (F.tipo === 'editarDesp') return fraseEditarDesp(F.id, F.visao, F.campos);
    if (F.tipo === 'corrigirLogin') return fraseCorrigirLogin(F);
    if (F.tipo === 'corrigirValorVale') return fraseCorrecaoVale(F.id, F.campos);
    return '';
  }
  // "Já pago: X · saldo passa de Y para Z" da folha de corrigir o valor do vale (só calcula, não grava)
  function fraseCorrecaoVale(id, c) {
    if (!temCorrVale()) return '';
    if (!String(c.valor ?? '').trim()) return '<span class="muted">Digite o valor total novo.</span>';
    const r = N.contaCorrecaoVale(id, c.valor);
    if (r.erro) return `<span class="neg">${esc(r.erro)}</span>`;
    return `Já pago: ${brl(r.pago)} · saldo passa de ${brl(r.saldoAntes)} para ${brl(r.saldoNovo)}`
      + (r.valorNovo === r.valorAntes ? ' <small class="muted">(valor igual ao atual)</small>' : '')
      + (!r.saldoNovo ? '<br><span class="ft-ambar">O saldo vai a zero: o vale fica quitado.</span>' : '');
  }
  // ---- "Receber vários": marcar quem pagou e lançar cada recebimento pelo mesmo caminho do "Receber"
  const paraReceberVarios = calc => calc.cobs.filter(c => c.baixa.status !== 'pago' && c.baixa.resta > 0);
  function rvSelecionados(c) {
    const ids = (c.ordem || []).filter(id => c.rv[id] && c.rv[id].on && !c.feito[id]);
    const total = ids.reduce((t, id) => { const v = lerValor(c.rv[id].valor); return t + (Number.isNaN(v) || v <= 0 ? 0 : v); }, 0);
    return { ids, total };
  }
  const rotuloRv = c => { const s = rvSelecionados(c); return s.ids.length ? `Lançar ${s.ids.length === 1 ? '1 recebimento' : s.ids.length + ' recebimentos'} · ${brl(s.total)}` : 'Marque quem pagou'; };
  function folhaReceberVarios(calc, c) {
    if (!c.rv) {                                   // a lista é montada uma vez, ao abrir (nada marcado)
      c.rv = {}; c.ordem = []; c.feito = {};
      for (const cob of paraReceberVarios(calc)) {
        c.ordem.push(cob.id);
        c.rv[cob.id] = { on: false, valor: num(cob.baixa.resta), conta: lembrada(cob.id, 'entrada') || st.contas[0] || '' };
      }
    }
    const opcoes = atual => st.contas.map(x => `<option value="${esc(x)}" ${x === atual ? 'selected' : ''}>${esc(x)}</option>`).join('');
    const linhas = c.ordem.map(id => {
      const cob = calc.cobs.find(x => x.id === id), it = c.rv[id], f = c.feito[id], nome = esc(MAI(cob ? cob.nome : nomeCob(id)));
      if (f) {                                     // já lançado aqui: mostra como ficou no caixa
        const b = (st.baixas[id] || []).find(x => mesmo(x.id, f.baixaId));
        const res = !b ? '<span class="muted">desfeito</span>'
          : `${chipCaixa(b)}${b.caixa && b.caixa !== 'ok' && !b.estorno ? ` <button type="button" class="ft-link" data-ft-a="caixa-de-novo" data-ft-id="${esc(id)}" data-ft-v="${esc(b.id)}">tentar de novo</button>` : ''}`;
        return `<div class="ft-rv-lin feito"><span class="ft-rv-nome">✓ ${nome}</span><span class="ft-rv-res"><b>${b ? num(b.valor) : ''}</b> ${b ? esc(b.conta || '') : ''} ${res}</span></div>`;
      }
      if (!cob || !paraReceberVarios(calc).some(x => x.id === id)) return `<div class="ft-rv-lin feito"><span class="ft-rv-nome">${nome}</span><span class="ft-rv-res muted">já está pago</span></div>`;
      return `<div class="ft-rv-lin ${it.on ? 'on' : ''}">
        <label class="ft-rv-nome"><input type="checkbox" data-ft-f="rv.on.${esc(id)}" data-ft-k="rv-on-${esc(id)}" ${it.on ? 'checked' : ''}> <span>${nome} <small class="muted">falta ${num(cob.baixa.resta)}</small></span></label>
        <input type="text" inputmode="decimal" class="ft-in num" data-ft-f="rv.valor.${esc(id)}" data-ft-k="rv-v-${esc(id)}" value="${esc(it.valor)}" aria-label="valor recebido de ${nome}">
        <select class="ft-in" data-ft-f="rv.conta.${esc(id)}" data-ft-k="rv-c-${esc(id)}" aria-label="conta">${opcoes(it.conta)}</select></div>`;
    }).join('') || '<div class="ft-nada">Ninguém para receber nesta semana.</div>';
    const algumFeito = Object.keys(c.feito).length;
    return folhaHtml({ titulo: 'Receber vários', largura: 'media', corpo: `
      <small class="muted">Marque quem pagou, confira o valor e a conta. Cada recebimento entra direto no caixa (Financeiro), um de cada vez, como no "Receber".</small>
      ${st.contas.length ? '' : '<span class="neg ft-pequeno">Cadastre as contas em Cadastro Futebol › Configurações.</span>'}
      ${c.ordem.length ? campoData(c, 'Data (a mesma para todos os marcados)') : ''}
      <div class="ft-rv">${linhas}</div>`,
      principal: (algumFeito ? botao('Fechar', 'fechar-folha') + ' ' : '') + `<button type="button" class="btn primary ft-grande" data-ft-a="ok-receber-varios" data-ft-k="rv-botao">${esc(rotuloRv(c))}</button>` });
  }
  // ---- despesas avulsas: várias linhas no "+ Ajuste" do gerente
  const linhaDespVazia = () => ({ nome: '', valor: '', abate: false });
  const linhaDespPreenchida = l => !!(l && (String(l.nome ?? '').trim() || String(l.valor ?? '').trim()));
  const linhasPreenchidas = c => (c.linhas || []).filter(linhaDespPreenchida);
  function itensDasLinhas(gid, c) {
    const cheias = (c.linhas || []).map((l, i) => ({ l, i })).filter(x => linhaDespPreenchida(x.l));
    return cheias.map(({ l, i }) => ({ gid, nome: l.nome, valor: l.valor, abate: !!l.abate, linha: cheias.length > 1 ? i + 1 : undefined }));
  }
  function linhasDespHtml(c, s) {
    const semBase = (s || {}).base === 'liquido';
    const lin = c.linhas.map((l, i) => `<div class="ft-desp ft-desp-lin"><span class="ft-desp-n">${i + 1}</span>
        <input type="text" class="ft-in" data-ft-f="l.${i}.nome" data-ft-k="f-ln${i}" value="${esc(l.nome)}" placeholder="descrição (ex.: aluguel)" aria-label="descrição da despesa ${i + 1}">
        <input type="text" inputmode="decimal" class="ft-in num" data-ft-f="l.${i}.valor" data-ft-k="f-lv${i}" value="${esc(l.valor)}" placeholder="0,00" aria-label="valor da despesa ${i + 1}">
        ${semBase ? '' : `<label class="ft-check ft-pequeno"><input type="checkbox" data-ft-f="l.${i}.abate" data-ft-k="f-la${i}" ${l.abate ? 'checked' : ''}> desconta da base</label>`}
        ${c.linhas.length > 1 ? `<button type="button" class="ft-link ft-desp-x" data-ft-a="desp-lin-rm" data-ft-v="${i}" aria-label="tirar a linha ${i + 1}">✕</button>` : ''}</div>`).join('');
    return `<div class="ft-desp-lista">${lin}</div>
      <div class="ft-desp-mais">${botao('+ outra despesa', 'desp-lin-add', null, 'btn-sm')}
        <button type="button" class="ft-link" data-ft-a="folha" data-ft-v="despesas-planilha">Importar planilha (vários gerentes)</button></div>
      <small class="muted">Dica: copie as linhas na planilha (descrição e valor) e cole na caixa de descrição: cada linha vira uma despesa.${semBase ? ' Este gerente ganha direto no líquido: as despesas não descontam da base.' : ''}</small>`;
  }
  // Colou várias linhas do Excel numa caixa da despesa: cada linha vira uma despesa
  function colarLinhasDesp(i, texto) {
    const c = ui.folha.campos, gid = ui.folha.id;
    const r = N.lerPlanilhaDespesas(N.util.linhasDeTexto(texto, { vazias: true }), { gerenteFixo: gid });
    const outros = r.linhas.filter(l => l.outroGerente);
    // "Total ..." com o nome do gerente (a importação mostra desmarcada): no bloco fica de fora, junto com as de total
    const totais = r.ignoradas + r.linhas.filter(l => !l.outroGerente && l.pareceTotal).length;
    const doBloco = r.linhas.filter(l => !l.outroGerente && !l.pareceTotal);
    const novas = doBloco.map(l => ({ nome: l.nome || '', valor: l.valorCent !== null ? num(l.valorCent) : (l.valorTexto || ''), abate: !!l.abate, confira: !!l.confiraValor, fora: !!l.foraSemana }));
    if (!novas.length) { toast(outros.length ? 'Essas linhas são de outros gerentes: use "Importar planilha (vários gerentes)".' : 'Não achei despesas no que foi colado.'); return; }
    const atual = c.linhas || [];
    const antes = atual.slice(0, i), depois = atual.slice(i + 1).filter(linhaDespPreenchida);
    const manter = linhaDespPreenchida(atual[i]) ? [atual[i]] : [];
    c.linhas = antes.concat(manter, novas, depois);
    const ja = doBloco.filter(l => l.jaExiste).length;
    const conf = doBloco.filter(l => l.confiraValor).length;
    const fora = doBloco.filter(l => l.foraSemana).length;
    toast(`${novas.length === 1 ? '1 despesa colada' : novas.length + ' despesas coladas'}${conf ? ` · ${conf === 1 ? '1 linha tem' : conf + ' linhas têm'} outros números: confira o valor` : ''}${fora ? ` · ${fora === 1 ? '1 tem data' : fora + ' têm data'} fora desta semana: confira` : ''}${outros.length ? ` · ${outros.length} de outros gerentes ficaram de fora` : ''}${totais ? ` · ${totais === 1 ? '1 linha de total ficou' : totais + ' linhas de total ficaram'} de fora` : ''}${ja ? ` · ${ja === 1 ? '1 já está' : ja + ' já estão'} nesta semana: confira` : ''}.`);
    render();
  }

  // ---- importar despesas de uma planilha (Excel / CSV / colado): vários gerentes de uma vez
  const gidPlan = l => l.gidEscolhido !== undefined ? l.gidEscolhido : l.gid;
  const dupPlan = l => !!(gidPlan(l) && !l.erro && N.despesaJaLancada(gidPlan(l), l.nome, l.valorCent));
  const entraPlan = l => !l.erro && !!gidPlan(l) && !!N.gerente(gidPlan(l)) && (l.incluir !== undefined ? l.incluir : !dupPlan(l) && !l.foraSemana && !l.pareceTotal);
  const abatePlan = l => !!l.abate && ((N.gerente(gidPlan(l)) || {}).supervisor || {}).base !== 'liquido';
  function notaPlan(l) {
    if (l.erro) return `<span class="neg">${esc(l.erro)}</span>`;
    const g = gidPlan(l);
    if (!g) return `<span class="ft-ambar">${l.ambiguo ? 'mais de um gerente com esse nome: escolha' : l.gerenteTexto ? 'gerente não encontrado: escolha' : 'sem gerente: escolha'}</span>`;
    const partes = [];
    if (l.confiraValor) partes.push('<span class="ft-ambar">confira o valor: a linha tem outros números</span>');
    if (l.pareceTotal) partes.push('<span class="ft-ambar">parece linha de total: marque se for despesa</span>');
    if (l.foraSemana) { const a = Number(st.semana.ini.slice(0, 4)), dt = s => Math.abs(new Date(s) - new Date(st.semana.ini)), perto = [a - 1, a, a + 1].map(x => x + l.data.slice(4)).sort((x, y) => dt(x) - dt(y))[0];
      partes.push(`<span class="ft-ambar">data ${esc(l.data.slice(8, 10) + '/' + l.data.slice(5, 7) + (perto === l.data ? '' : '/' + l.data.slice(0, 4)))}: fora desta semana</span>`); }
    if (dupPlan(l)) partes.push(`<span class="ft-ambar">${N.qualJaLancada(g, l.nome, l.valorCent) === 'fixa' ? 'já está nas despesas fixas do cadastro' : 'já lançada nesta semana'}</span>`);
    if (l.gidEscolhido === undefined && l.como === 'parecido') partes.push('<span class="ft-ambar">confira o gerente</span>');
    if (l.gidEscolhido === undefined && l.como === 'login') partes.push('pelo login');
    if (l.gidEscolhido === undefined && l.como === 'cima') partes.push('gerente da linha de cima');
    return partes.join(' · ');
  }
  function folhaDespPlanilha(c) {
    const P = c.plan;
    if (!P) {
      return folhaHtml({ titulo: 'Importar despesas da semana', largura: 'media', corpo: `
        <p>Escolha a planilha do Excel (<b>.xlsx</b> ou <b>.csv</b>) ou cole as linhas copiadas da planilha. Antes de adicionar, aparece a lista para conferir.</p>
        <div class="ft-imp-colunas">Colunas: <b>GERENTE</b> · <b>DESCRIÇÃO</b> · <b>VALOR</b> · <span class="muted">DESCONTA DA BASE (opcional: SIM ou NÃO)</span></div>
        <div class="ft-desp-mais">${botao('📥 Escolher planilha', 'plan-escolher', null, 'primary')}${botao('Baixar modelo', 'plan-modelo', null, 'ghost')}</div>
        ${campo('ou cole aqui as linhas copiadas do Excel', `<textarea class="ft-in ft-colar" rows="5" data-ft-f="colar" data-ft-k="f-colar" placeholder="RONALDO GE&#9;Aluguel&#9;535,00">${esc(c.colar || '')}</textarea>`)}`,
        principal: botao('Conferir as linhas coladas', 'plan-ler-colado', null, 'primary ft-grande') });
    }
    const gs = N.ativos().slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const entram = P.linhas.filter(entraPlan), total = entram.reduce((t, l) => t + l.valorCent, 0);
    const semGer = P.linhas.filter(l => !l.erro && !gidPlan(l)).length, comErro = P.linhas.filter(l => l.erro).length;
    const linhas = P.linhas.map((l, i) => {
      const g = gidPlan(l), dentro = entraPlan(l), semBase = ((N.gerente(g) || {}).supervisor || {}).base === 'liquido';
      const opc = (l.ambiguo && !g ? gs.filter(x => l.ambiguo.includes(x.id)).concat(gs.filter(x => !l.ambiguo.includes(x.id))) : gs);
      return `<div class="ft-imp ${l.erro ? 'erro' : dentro ? '' : 'fora'}">
        <label class="ft-imp-inc" title="adicionar esta linha"><input type="checkbox" data-ft-f="pi.${i}" data-ft-k="pi${i}" ${dentro ? 'checked' : ''} ${l.erro || !g ? 'disabled' : ''} aria-label="adicionar a linha ${l.n}"></label>
        <span class="ft-imp-n">${l.n}</span>
        <div class="ft-imp-ger"><select class="ft-in" data-ft-f="pg.${i}" data-ft-k="pg${i}" ${l.erro ? 'disabled' : ''} aria-label="gerente da linha ${l.n}"><option value="">${l.gerenteTexto ? esc(l.gerenteTexto) + ' → escolha…' : 'Escolha o gerente…'}</option>${opc.map(x => `<option value="${esc(x.id)}" ${g === x.id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></div>
        <div class="ft-imp-desc">${esc(l.nome || '—')}</div>
        <div class="ft-imp-val">${l.valorCent !== null ? num(l.valorCent) : esc(l.valorTexto || '—')}</div>
        ${semBase ? '<span class="ft-imp-ab ft-pequeno muted" title="ganha direto no líquido: despesa não desconta da base">não desconta</span>' : `<label class="ft-check ft-pequeno ft-imp-ab"><input type="checkbox" data-ft-f="pa.${i}" data-ft-k="pa${i}" ${abatePlan(l) ? 'checked' : ''} ${l.erro ? 'disabled' : ''}> desconta</label>`}
        <div class="ft-imp-nota">${notaPlan(l)}</div></div>`;
    }).join('');
    const avisos = [
      semGer && `<div class="ft-faixa ambar">${semGer === 1 ? '1 linha sem gerente' : semGer + ' linhas sem gerente'}: escolha na lista.</div>`,
      comErro && `<div class="ft-faixa erro">${comErro === 1 ? '1 linha com problema fica' : comErro + ' linhas com problema ficam'} de fora. Corrija na planilha e importe de novo, ou lance no "+ Ajuste" do gerente.</div>`,
      P.cortadas && `<div class="ft-faixa ambar">A planilha passa de 500 linhas: só as 500 primeiras foram lidas.</div>`,
    ].filter(Boolean).join('');
    const abas = c.abas || [];
    const seletorAba = abas.length > 1 ? `<div class="ft-imp-aba">${campo(`Esta planilha tem ${abas.length} abas. Aba lida:`, `<select class="ft-in" data-ft-f="paba" data-ft-k="paba" aria-label="aba da planilha">${abas.map((x, i) => `<option value="${i}" ${x.nome === P.aba ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select>`)}</div>` : '';
    return folhaHtml({ titulo: 'Importar despesas da semana', largura: 'relatorio', corpo: `
      ${seletorAba}<div class="ft-pequeno muted">${esc(P.origem)}${P.aba ? ` · aba ${esc(P.aba)}` : ''} · ${P.linhas.length === 1 ? '1 linha' : P.linhas.length + ' linhas'}${P.ignoradas ? ` · ${P.ignoradas} de total ignorada(s)` : ''}${P.ocultas ? ` · ${P.ocultas === 1 ? '1 linha oculta no Excel ficou' : P.ocultas + ' linhas ocultas no Excel ficaram'} de fora` : ''}</div>
      <div class="ft-faixa ${entram.length ? 'ok' : 'ambar'}"><b>${entram.length === 1 ? '1 despesa' : entram.length + ' despesas'} para adicionar · ${brl(total)}</b></div>${avisos}
      <div class="ft-imp-lista"><div class="ft-imp ft-imp-cab"><span></span><span>#</span><span>GERENTE</span><span>DESCRIÇÃO</span><span>VALOR</span><span>BASE</span><span></span></div>${linhas}</div>`,
      principal: botao('Trocar planilha', 'plan-trocar', null, 'ghost') + botao(entram.length ? `Adicionar ${entram.length === 1 ? '1 despesa' : entram.length + ' despesas'}` : 'Nada marcado', 'ok-desp-planilha', null, 'primary ft-grande') });
  }
  function montarPlanoDesp(linhas, origem, aba, primeiraLinha, ocultas, colunasOcultas) {
    if (!ui.folha || ui.folha.tipo !== 'despesas-planilha') return;
    const r = N.lerPlanilhaDespesas(linhas, { primeiraLinha, ocultas, colunasOcultas });
    if (!r.linhas.length) {
      toast(ocultas && ocultas.size ? `As despesas ${aba ? `da aba "${aba}"` : 'dessa planilha'} estão ocultas no Excel (filtro). Mostre as linhas e importe de novo.`
        : `Não achei despesas ${aba ? `na aba "${aba}"` : 'nessa planilha'}. Confira as colunas: GERENTE, DESCRIÇÃO e VALOR.`);
      if (!(aba && ui.folha.campos.abas)) return;      // várias abas: fica na prévia (vazia) para escolher outra
    }
    ui.folha.campos.plan = Object.assign(r, { origem, aba, ocultas: ocultas ? ocultas.size : 0 });
    render();
  }
  // Ordem para abrir uma pasta com várias abas: aba de despesas com uma data desta semana no nome
  // ("DESPESAS 14-12") → aba de despesas → aba com data desta semana → as outras, na ordem da pasta
  function ordemAbas(abas) {
    const dias = new Set();
    for (let i = 0, d = new Date(st.semana.ini + 'T12:00:00Z'); i < 7; i++, d.setUTCDate(d.getUTCDate() + 1)) dias.add(d.getUTCDate() + '/' + (d.getUTCMonth() + 1));
    const datas = n => [...String(n).matchAll(/(^|\D)(\d{1,2})(?=\D{1,3}(\d{1,2})(?!\d))/g)].map(m => Number(m[2]) + '/' + Number(m[3]));
    const temDia = n => datas(n).some(d => dias.has(d));
    const desp = n => /DESP/i.test(n);
    const nivel = a => (desp(a.nome) ? (temDia(a.nome) ? 0 : 1) : temDia(a.nome) ? 2 : 3);
    const o = abas.map((a, i) => i).sort((x, y) => nivel(abas[x]) - nivel(abas[y]) || x - y);
    // há aba com data desta semana: as abas com data de OUTRA semana não abrem sozinhas
    o.outra = new Set(o.some(i => temDia(abas[i].nome)) ? o.filter(i => datas(abas[i].nome).length && !temDia(abas[i].nome)) : []);
    return o;
  }
  function escolherPlanilha() {
    garantirCamadas();
    try { C.planilha.value = ''; } catch (_) { /* nada */ }
    C.planilha.click();
  }
  // texto do CSV: UTF-8; se não for (Excel salva em ANSI), Windows-1252
  async function textoDoArquivo(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { return new TextDecoder('windows-1252').decode(buf); }
  }
  async function lerPlanilhaArquivo(file) {
    if (!file || !N || !podeEditar() || st.fechada || !ui.folha || ui.folha.tipo !== 'despesas-planilha') return;
    // leitura que termina depois de fechar / reabrir a folha, de outro arquivo ou de linhas coladas: não vale mais
    const folha = ui.folha, vez = folha.leitura = (folha.leitura || 0) + 1;
    const mudou = () => ui.folha !== folha || folha.leitura !== vez;
    const nome = String(file.name || 'planilha');
    if (file.size > 5 * 1024 * 1024) return toast('Planilha muito grande (máximo 5 MB).');
    let linhas = null, aba = '', primeira = 1;
    try {
      if (/\.(csv|txt)$/i.test(nome)) linhas = N.util.linhasDeTexto(await textoDoArquivo(file), { vazias: true });      // CSV: lê aqui (vírgula decimal)
      else {
        const X = window.XLSX;
        if (!X || typeof X.read !== 'function' || !X.utils) return toast('O leitor de Excel não carregou. Recarregue a página ou cole as linhas copiadas da planilha.');
        const wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: true, cellStyles: true });
        const nomes = wb.SheetNames || [];
        const info = ((wb.Workbook || {}).Sheets) || [];
        const lidas = [];
        nomes.forEach((n, idx) => {
          const ws = wb.Sheets[n];
          const rows = ws ? X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true }) : [];
          if (!rows.some(r => (r || []).some(c => String(c ?? '').trim() !== ''))) return;
          let ini = 1, c0 = 0;
          try { const rg = X.utils.decode_range(ws['!ref']); ini = rg.s.r + 1; c0 = rg.s.c; } catch (_) { ini = 1; }
          // colunas ocultas no Excel: o núcleo prefere a coluna visível do mesmo tipo
          const colunasOcultas = new Set();
          (ws['!cols'] || []).forEach((c, k) => { if (c && c.hidden && k >= c0) colunasOcultas.add(k - c0); });
          // linhas ocultas / filtradas no Excel: o núcleo deixa de fora (e usa o gerente delas para as linhas de baixo)
          const props = ws['!rows'] || [];
          const ocultas = new Set();
          rows.forEach((r, i) => { const pr = props[ini - 1 + i]; if (pr && pr.hidden && (r || []).some(c => String(c ?? '').trim() !== '')) ocultas.add(i); });
          lidas.push({ nome: n, linhas: rows, primeira: ini, ocultas, colunasOcultas, escondida: !!(info[idx] && info[idx].Hidden) });
        });
        const abas = lidas.some(a => !a.escondida) ? lidas.filter(a => !a.escondida) : lidas;   // abas escondidas só se não houver outra
        if (mudou()) return;                                                                         // fechou / mudou enquanto lia
        if (abas.length) {
          // a primeira aba (na ordem acima) que tem alguma despesa; nenhuma tem → a primeira, com a escolha de aba
          const ordem = ordemAbas(abas);
          const a = abas[ordem.find(i => !ordem.outra.has(i) && N.lerPlanilhaDespesas(abas[i].linhas, { primeiraLinha: abas[i].primeira, ocultas: abas[i].ocultas, colunasOcultas: abas[i].colunasOcultas }).linhas.length) ?? ordem.find(i => !ordem.outra.has(i)) ?? ordem[0]];
          ui.folha.campos.abas = abas.length > 1 ? abas : null;
          return montarPlanoDesp(a.linhas, nome, nomes.length > 1 ? a.nome : '', a.primeira, a.ocultas, a.colunasOcultas);
        }
      }
    } catch (e) { console.error('[Futebol] planilha', e); return toast('Não consegui ler essa planilha. Use .xlsx ou .csv.'); }
    if (mudou()) return;
    if (!linhas || !linhas.length) return toast('A planilha está vazia.');
    ui.folha.campos.abas = null;
    montarPlanoDesp(linhas, nome, aba, primeira);
  }
  function baixarModeloDespesas() {
    const ex = 'NOME DO GERENTE';
    const linhas = [['GERENTE', 'DESCRIÇÃO', 'VALOR', 'DESCONTA DA BASE'], [ex, 'Aluguel', 535, 'NÃO'], [ex, 'Ajuda de custo', 100, 'SIM']];
    const X = window.XLSX;
    try {
      if (X && X.utils && typeof X.writeFile === 'function') {
        const ws = X.utils.aoa_to_sheet(linhas);
        ws['!cols'] = [{ wch: 30 }, { wch: 30 }, { wch: 12 }, { wch: 18 }];
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, ws, 'DESPESAS');
        X.writeFile(wb, 'modelo-despesas-futebol.xlsx');
        return;
      }
    } catch (e) { console.error('[Futebol] modelo', e); }
    const cel = v => { const t = typeof v === 'number' ? num(v * 100) : String(v); return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    baixarBlob(new Blob(['\ufeff' + linhas.map(l => l.map(cel).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'modelo-despesas-futebol.csv');
  }
  // ---- "Corrigir login" (✎ de um login lido do PDF): venda e líquido por cima do que foi lido
  function folhaCorrigirLogin(F, c) {
    if (!temCorrPdf()) return folhaHtml({ titulo: 'Corrigir login', corpo: `<p>${MSG_ATUALIZAR}</p>` });
    const x = N.loginPdf(F.id, F.visao || '');
    if (!x) return folhaHtml({ titulo: 'Corrigir login', corpo: '<p>Esse login não está no PDF desta semana. Só dá para corrigir um login que veio no PDF.</p>' });
    if (c.prod === undefined) { c.prod = num(x.atual.producao); c.liq = num(x.atual.liquido); }
    const edita = podeEditar() && !st.fechada && !x.repetido, mob = mobile();
    const dis = edita ? '' : ' disabled';
    const inLiq = `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="liq" data-ft-k="f-liq" value="${esc(c.liq)}" placeholder="0,00"${dis}>`;
    const corpo = `<div class="ft-lin"><span>Bloco <b>${esc(x.bloco)}</b> · login <b>${esc(x.login || '(sem nome)')}</b></span>${x.corrigido ? MARCA_CORRIGIDO : ''}</div>
      <div class="ft-lin menor"><span>Lido do PDF</span><b>${vendaLiq(x.lido.producao, x.lido.liquido)}</b></div>
      ${st.fechada ? '<div class="ft-alerta">Semana fechada: reabra a semana para corrigir.</div>' : ''}
      ${x.repetido ? '<div class="ft-alerta">Esse login aparece mais de uma vez neste bloco do PDF: não dá para corrigir só um deles.</div>' : ''}
      <div class="ft-campos ft-campos-login">
        ${campo('Venda (produção / Entradas)', `<input type="text" inputmode="decimal" class="ft-in num grande" data-ft-f="prod" data-ft-k="f-prod" value="${esc(c.prod)}" placeholder="0,00"${dis}>`, 'Não pode ser negativa.')}
        ${campo('Líquido (Saldo Colaborador)', mob && edita
          ? `<span class="ft-in-sinal">${inLiq}<button type="button" class="ft-chip ft-sinal-bt" data-ft-a="sinal-liq" aria-label="trocar o sinal do líquido">±</button></span>` : inLiq,
          mob && edita ? 'Pode ser negativo: toque em ± para trocar o sinal.' : 'Pode ser negativo (com −).')}
      </div>
      <small class="muted">O total do site (TOTAL BANCA) não muda: ele continua sendo a conferência. Trocar o PDF apaga as correções.</small>
      <div class="ft-frase" data-ft-frase>${fraseCorrigirLogin(F)}</div>`;
    const principal = edita ? botao('Salvar', 'ok-corrigir-login', null, 'primary ft-grande') + (x.corrigido ? ' ' + botao('Voltar ao lido', 'voltar-lido', { id: x.bloco, v: x.login }) : '') : '';
    return folhaHtml({ titulo: 'Corrigir login', corpo, principal });
  }
  // "lido do PDF: X → fica: Y" e o que muda nas prestações e na conferência (simula no núcleo, sem gravar nada)
  function fraseCorrigirLogin(F) {
    if (!temCorrPdf()) return '';
    const c = F.campos || {}, x = N.loginPdf(F.id, F.visao || '');
    if (!x) return '';
    const r = N.simularCorrecaoPdf(x.bloco, x.login, c.prod, c.liq);
    if (r.erro) return `<span class="neg">${esc(r.erro)}</span>`;
    const igual = r.depois.producao === r.atual.producao && r.depois.liquido === r.atual.liquido;
    const lido = r.depois.producao === r.lido.producao && r.depois.liquido === r.lido.liquido;
    let t = `Lido do PDF: ${vendaLiq(r.lido.producao, r.lido.liquido)} → fica: <b>${vendaLiq(r.depois.producao, r.depois.liquido)}</b>${lido && x.corrigido ? ' <small class="muted">(volta ao lido)</small>' : ''}`;
    if (igual) return t + '<br><span class="muted">Sem mudança.</span>';
    for (const cb of r.cobs) t += `<br>${esc(cb.nome)}: ${valorTexto(cb.antes)} → ${valorTexto(cb.depois)}`;
    if (r.semDono) t += '<br><span class="ft-ambar">Esse login não está em nenhuma prestação: muda só a conferência do PDF.</span>';
    if (r.info) t += `<br>PDF: ${r.info.confere ? '<span class="pos">✓ confere com o total do site</span>' : `<span class="neg">✗ diferença de ${brl(r.info.diferenca)} com o total do site</span>`}`;
    return t;
  }
  function folhaPdf() {
    const i = st.pdfInfo, pode = podeEditar();
    if (!i) return folhaHtml({ titulo: 'PDF da semana', corpo: '<p>Nenhum PDF importado.</p>', principal: pode && !st.fechada ? botao('Importar PDF do site', 'importar', null, 'primary') : '' });
    const meta = st.pdfMeta || {};
    const avisos = (meta.avisos || []).map(a => (typeof a === 'string' ? a : (a && (a.msg || a.texto || a.mensagem)) || JSON.stringify(a)));
    const sec = (tit, itens) => itens.length ? `<div class="ft-bloco-tit">${tit}</div>${itens.join('')}` : '';
    const conf = conferirPdf();
    const corr = temCorrPdf(), edita = pode && !st.fechada && corr;
    // aviso da leitura que fala de um login ("Não consegui ler ... de "X" no bloco "Y"") → ✎ desse login
    const loginDoAviso = a => {
      const m = /de "([^"]*)" no bloco "([^"]*)"/.exec(a) || /O login "([^"]*)" aparece depois do TOTAL GERENTE no bloco "([^"]*)"/.exec(a);
      const s = m ? null : /^Uma linha no bloco "([^"]*)" está sem nome de login/.exec(a);
      return !corr ? null : m ? N.loginPdf(m[2], m[1]) : s ? N.loginPdf(s[1], '') : null;
    };
    const acaoAviso = x => (!x || x.repetido ? '' : `<span class="ft-lin-acoes">${x.corrigido ? MARCA_CORRIGIDO : ''}${edita ? lapisLogin(x) : ''}</span>`);
    const cors = corr ? N.correcoesPdf() : [];
    const linhaCorrigida = x => `<div class="ft-lin menor"><span>${esc(x.bloco)}: ${esc(x.login || '(sem nome)')} · fica <b>${vendaLiq(x.atual.producao, x.atual.liquido)}</b></span>${edita ? `<span class="ft-lin-acoes">${lapisLogin(x)}</span>` : ''}</div>${lidoLogin(x, edita)}`;
    const nLogins = Object.values(st.pdf || {}).reduce((t, ls) => t + (ls || []).length, 0);
    const listaLogins = () => Object.entries(st.pdf || {}).filter(([, ls]) => (ls || []).length).map(([b, ls]) => `<div class="ft-bloco-tit">${esc(b)}</div>${ls.map(l => {
      const x = (corr && N.loginPdf(b, l.login)) || { bloco: b, login: l.login, atual: { producao: l.producao || 0, liquido: l.liquido }, corrigido: false, repetido: false };
      return `<div class="ft-lin menor"><span>${esc(x.login || '(sem nome)')} <small>venda ${num(x.atual.producao)}</small>${x.corrigido ? ' ' + MARCA_CORRIGIDO : ''}${x.repetido ? ' <small>(repetido no bloco)</small>' : ''}</span><span class="ft-lin-acoes"><b>${num(x.atual.liquido)}</b>${edita && !x.repetido ? lapisLogin(x) : ''}</span></div>`;
    }).join('')}`).join('');
    const corpo = `<div class="ft-pequeno muted">${esc(meta.nome || 'PDF do site')}${meta.gerado ? ` · gerado ${esc(meta.gerado)}` : ''}${meta.arquivo ? ` · ${esc(meta.arquivo)}` : ''} · ${i.blocos} blocos</div>
      ${conf.length ? `<div class="ft-alerta">${conf.map(x => '⚠ ' + esc(x.texto)).join('<br>')}${pdfConferido() ? ' <b>(conferido)</b>' : '<br><small>Confira se é o PDF desta semana. Se estiver certo, toque em "Conferi, continuar".</small>'}</div>` : ''}
      <div class="ft-lin"><span>Soma das prestações</span><b>${num(i.somaAtribuida)}</b></div>
      <div class="ft-lin"><span>Total do site</span><b>${num(i.total)} ${i.confere ? '<span class="pos">✓ confere</span>' : `<span class="neg">✗ diferença ${num(i.diferenca)}</span>`}</b></div>
      ${sec(`✎ Corrigidos à mão (${cors.length})`, cors.map(linhaCorrigida))}${cors.length ? '<small class="muted">O total do site não muda: ele continua sendo a conferência.</small>' : ''}
      ${sec('⚠ Avisos da leitura do PDF', avisos.map(a => `<div class="ft-lin menor"><span>${esc(a)}</span>${acaoAviso(loginDoAviso(a))}</div>`))}
      ${pode && i.novos.length ? `<button type="button" class="ft-faixa ambar" data-ft-a="folha" data-ft-v="novos">⚠ ${i.novos.length} vendedor(es) novo(s) sem cadastro <span class="ft-link">resolver ›</span></button>`
        : pode && i.semCadastro.some(b => b.ignorado) ? `<button type="button" class="ft-faixa cinza" data-ft-a="folha" data-ft-v="novos">${i.semCadastro.filter(b => b.ignorado).length} vendedor(es) do PDF ignorado(s) <span class="ft-link">ver / voltar a perguntar ›</span></button>` : ''}
      ${sec('⚠ Logins com movimento fora das prestações', i.naoAtribuidos.filter(x => !blocoNovo(i, x.bloco)).map(x => `<div class="ft-lin menor"><span>${esc(x.bloco)}: ${esc(x.login)} · ${num(x.liquido)} <small>${esc(x.motivo)}</small></span>${(x.gerenteIds || []).map(id => botao(`Abrir ${nomeCurto(id)}`, 'abrir-ger', { id }, 'btn-sm')).join(' ')}</div>`))}
      ${sec('⚠ Contado em dois gerentes', i.duplicados.map(x => `<div class="ft-lin menor"><span>${esc(x.bloco)}: ${esc(x.login)} <small>${esc(x.gerentes.join(' e '))}</small></span>${(x.gerenteIds || []).map(id => botao(`Abrir ${nomeCurto(id)}`, 'abrir-ger', { id }, 'btn-sm')).join(' ')}</div>`))}
      ${sec('⚠ Login novo, com movimento', i.loginsNovos.map(x => `<div class="ft-lin menor"><span>${esc(x.gerente)}: ${esc(x.login)} · ${num(x.liquido)}</span>${pode ? botao('Definir %', 'definir-pct', { id: x.gerenteId, v: x.login }, 'btn-sm') : ''}</div>`))}
      <details class="ft-pequeno"><summary>${i.mapeados.length} blocos reconhecidos · ${i.semCadastro.length} sem cadastro</summary>
        ${i.mapeados.map(m => `<div>${esc(m.bloco)} → ${esc(m.gerentes.join(', ') || '—')}${m.inativos.length ? ` <small class="muted">(inativo: ${esc(m.inativos.join(', '))})</small>` : ''}</div>`).join('')}
        ${i.semCadastro.map(b => `<div class="muted">${esc(b.bloco)} → sem cadastro${b.ignorado ? ' (ignorado)' : ''}${b.mov ? ` · ${num(b.liquido)}` : ' (zerado)'}</div>`).join('')}</details>
      ${nLogins ? `<div class="ft-pdf-lidos"><button type="button" class="ft-link" data-ft-a="ver-logins">${ui.verLogins ? '▾' : '▸'} valores lidos de cada login (${nLogins})${edita ? ' · ✎ para corrigir' : ''}</button>${ui.verLogins ? listaLogins() : ''}</div>` : ''}`;
    const principal = ((!i.confere || conf.length) && !pdfConferido() && !st.fechada ? botao('Conferi, continuar', 'conferi', null, 'primary') + ' ' : '') + (st.fechada || !pode ? '' : botao('Trocar PDF', 'importar', null, 'ghost'));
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
  // o navegador deste aparelho compartilha um arquivo PDF? (só pergunta; não compartilha nada)
  function compartilhaPdf() {
    try { return !!(navigator.canShare && window.File && navigator.canShare({ files: [new window.File([''], 'relatorio.pdf', { type: 'application/pdf' })] })); } catch (_) { return false; }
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
  // ---- PNG pronto antes do toque (cache por chave + assinatura da imagem)
  // Com a gaveta aberta, as imagens da cobrança viram PNG (toBlob, uma de cada vez, sem travar a tela).
  // No toque em "Enviar no WhatsApp" o compartilhar abre na hora com esses arquivos (o Safari do iPhone só
  // aceita dentro do toque). Sem PNG pronto, ou se a prestação mudou, segue o caminho de antes.
  const zerar = cv => { try { if (cv) { cv.width = 0; cv.height = 0; } } catch (_) { /* canvas já solto */ } };
  function zerarCanvas(el) { if (el && el.querySelectorAll) try { el.querySelectorAll('canvas[data-ft-img]').forEach(zerar); } catch (_) { /* sem canvas */ } }
  function soltarPng(key) {
    const e = pngs.get(key); pngs.delete(key);
    if (e && e.url) try { URL.revokeObjectURL(e.url); } catch (_) { /* já solta */ }
  }
  const pngPronto = (calc, key) => { const e = pngs.get(key); return e && e.blob && e.sig === assinatura(calc, key) ? e : null; };
  // imagens que interessam agora: a ampliada e as da cobrança aberta (primeiro as que vão para o destino da aba)
  function chavesAbertas(calc) {
    const out = [];
    if (ui.folha && ui.folha.tipo === 'imagem' && ui.folha.id) out.push(String(ui.folha.id));
    const cob = ui.gaveta && ui.gaveta.tipo === 'cob' ? calc.cobs.find(c => c.id === ui.gaveta.id) : null;
    if (cob) {
      const imgs = imagensDe(cob), aba = imgs.includes(ui.gaveta.aba) ? ui.gaveta.aba : imgs[0], dest = destinoImg(cob, aba);
      for (const k of imgs.filter(x => destinoImg(cob, x) === dest).concat(imgs)) if (!out.includes(k)) out.push(k);
    }
    return out;
  }
  let pngTimer = null;
  function agendarPngs(ms = 250) {
    if (pngTimer || !N || app.fase !== 'pronto') return;
    if (!pngs.size && !(ui.gaveta && ui.gaveta.tipo === 'cob') && !(ui.folha && ui.folha.tipo === 'imagem')) return;
    pngTimer = setTimeout(() => { pngTimer = null; prepararPng(); }, ms);
  }
  // faz UMA imagem por vez; quando ela fica pronta, agenda a próxima
  function prepararPng() {
    if (!N || app.fase !== 'pronto') return;
    const aberta = (ui.gaveta && ui.gaveta.tipo === 'cob') || (ui.folha && ui.folha.tipo === 'imagem');
    if (!aberta || !algumaVisivel()) { for (const k of [...pngs.keys()]) soltarPng(k); return; }
    if (typeof window.desenharImagemFutebol !== 'function') return;
    const calc = N.calcular(), quero = chavesAbertas(calc);
    for (const k of [...pngs.keys()]) if (!quero.includes(k)) soltarPng(k);
    for (const k of quero) {
      const sig = assinatura(calc, k), e = pngs.get(k);
      if (e && e.sig === sig) continue;                // pronto ou sendo feito
      if (e) soltarPng(k);
      const p = partesImg(k), info = N.infoImagem(calc, p.id, p.visao, agora());
      if (!info) continue;
      const novo = { sig, blob: null, url: null };
      let cv = null;
      pngs.set(k, novo);
      try {
        cv = window.desenharImagemFutebol(info);
        cv.toBlob(b => {
          zerar(cv);
          if (pngs.get(k) !== novo) return;            // a prestação mudou enquanto o PNG era feito
          if (!b) { pngs.delete(k); return; }
          novo.blob = b;
          if (ui.folha && ui.folha.tipo === 'imagem' && ui.folha.id === k) agendar();   // a imagem ampliada vira <img>
          agendarPngs(60);
        }, 'image/png');
      } catch (err) { zerar(cv); pngs.delete(k); console.error('[Futebol] imagem', err); }
      return;
    }
  }
  const arquivoPng = (key, blob) => new window.File([blob], nomeArquivo(key), { type: 'image/png' });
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
  function baixar(key) {
    const e = pngPronto(N.calcular(), key);
    if (e) return baixarBlob(e.blob, nomeArquivo(key));
    const cv = canvasDe(key); if (!cv) return toast('Imagem não disponível.');
    cv.toBlob(b => { zerar(cv); baixarBlob(b, nomeArquivo(key)); }, 'image/png');
  }
  // PNG da imagem: o pronto (cache) ou feito agora (promessa)
  function promessaPng(key) {
    const e = pngPronto(N.calcular(), key);
    if (e) return Promise.resolve(e.blob);
    const cv = canvasDe(key);
    if (!cv) return null;
    return new Promise((res, rej) => {
      try { cv.toBlob(b => { zerar(cv); if (b) res(b); else rej(new Error('Imagem não disponível.')); }, 'image/png'); } catch (err) { zerar(cv); rej(err); }
    });
  }
  // A cópia é pedida JÁ no toque, com a promessa do PNG (é o jeito que o Safari aceita).
  // Navegador que não aceita a promessa: tenta de novo com o PNG pronto. Não deu: baixa o PNG (como antes).
  function copiarImagem(key) {
    const e = pngPronto(N.calcular(), key), promessa = e ? Promise.resolve(e.blob) : promessaPng(key);
    if (!promessa) { toast('Imagem não disponível.'); return Promise.resolve(false); }
    const escrever = png => navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png })]);
    const copiou = () => { toast('Imagem copiada. Cole no WhatsApp.'); return true; };
    let w;
    try { w = escrever(e ? e.blob : promessa); } catch (err) { w = Promise.reject(err); }
    return Promise.resolve(w).then(copiou, async () => {
      try { await escrever(await promessa); return copiou(); }
      catch (err) { baixar(key); toast('Este navegador não deixou copiar a imagem; baixei o PNG.'); return true; }
    });
  }
  async function copiarTexto(t, okMsg) {
    try { await navigator.clipboard.writeText(t); toast(okMsg || 'Mensagem copiada.'); }
    catch (e) { toast('Não deu para copiar aqui. Mensagem: ' + t.replace(/\n/g, ' ')); }
  }
  // mensagem do envio com {nome} de quem recebe e {semana}; lembrete com {falta} (calculado agora) e {semana}
  const mensagemPara = dest => N.mensagemWhatsApp({ nome: dest ? nomeDe(dest) : undefined, semana: N.rotuloSemana() });
  const destinoCob = cob => (cob.tipo === 'rede' ? cob.responsavel : cob.id);
  const lembretePara = cob => N.lembreteWhatsApp({ nome: nomeDe(destinoCob(cob)), falta: brl(Math.abs(cob.baixa.resta)), semana: N.rotuloSemana() });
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
    // celular: faixa fixa "X enviada · desfazer" até a próxima ação (a pessoa ainda está no WhatsApp);
    // computador: o aviso com desfazer de sempre
    const aviso = msg => { if (mobile()) { fecharToast(); ui.enviada = { msg, fn: desfazer }; } else toastAcao(msg, 'desfazer', desfazer); };
    const falta = imagensDe(cob).find(k => envioImg(calc, k) !== 'ok');
    if (falta) { ui.gaveta.aba = falta; aviso(`Enviada ✓ · agora: ${semTags(rotuloImg(cob, falta))}`); render(); return; }
    const prox = proximaAEnviar(cobId);
    aviso(`${cob.nome} enviada ✓${prox ? '' : ' · todas as prestações enviadas'}`);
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
    if (t === 'lpdf') { const outros = (g.loginsPdf || []).filter(x => !mesmoNome(x, el.value)); g.loginsPdf = el.checked ? outros.concat([el.value]) : outros; agendar(); return; }
    if (t === 'novoLpdf') { if (addLoginPdfRascunho(v)) el.value = ''; agendar(); return; }   // limpa: o "+ login" logo depois não lê de novo
    if (k === 'blocoPdf') {
      // digitado: usa a grafia do PDF quando bate (sem diferença de maiúsculas); só zera os logins escolhidos se trocou de bloco
      const nv = String(v || '').trim(), doPdf = blocosPdf().find(b => mesmoNome(b, nv)), novo = doPdf || nv;
      if (!mesmoNome(novo, g.blocoPdf)) delete g.loginsPdf;
      g.blocoPdf = novo; agendar(); return;
    }
    if (k === '_redeId') { g._redeId = v; if (!v) g._redePct = 0; agendar(); return; }
    setPath(g, k, v);
    agendar();
  }
  // "+ login" da lista "usar só alguns logins": só entra em loginsPdf do rascunho (vale ao Salvar)
  function addLoginPdfRascunho(texto) {
    const g = ui.rascunho && ui.rascunho.g, n = String(texto || '').trim();
    if (!g || !n) return false;
    g.loginsPdf = g.loginsPdf || [];
    if (g.loginsPdf.some(x => mesmoNome(x, n))) { toast(`${n} já está na lista.`); return false; }
    g.loginsPdf.push(n);
    return true;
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
    // voltou para a gaveta da rede (abriu a ficha de um membro): mostra a rede como está gravada agora
    if (ui.gaveta && ui.gaveta.tipo === 'rede') {
      const r0 = st.redes.find(x => x.id === ui.gaveta.id);
      if (r0) { const r = clone(r0); ui.rascRede = { r, orig: JSON.stringify(r), novo: false, divida: st.dividas[r.id] || 0, dividaMudou: false }; } else ui.gaveta = null;
    }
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
  // Folha com algo digitado: o ✕, o Esc, o fundo (no computador) e o voltar do celular perguntam antes.
  // Só conta o que foi digitado ou colado (escolher numa lista ou marcar uma caixa não conta).
  function marcarFolhaSuja(e) {
    const el = e && e.target;
    if (!ui.folha || !el || !el.dataset || el.dataset.ftF === undefined) return;
    const tag = String(el.tagName || '').toUpperCase(), tipo = String(el.type || '').toLowerCase();
    if (tag === 'SELECT' || tipo === 'checkbox' || tipo === 'radio') return;
    ui.folha.sujo = true;
  }
  function fecharFolha() {
    if (!ui.folha) return true;
    if (ui.folha.sujo && !window.confirm('Descartar o que foi digitado?')) return false;
    ui.folha = ui.folha.volta || null;        // aberta por cima de outra folha ("Corrigir login" da folha do PDF): volta para ela
    return true;
  }
  function abrirCadastroPorCima(id, secao) {
    const volta = (ui.gaveta && ui.gaveta.tipo !== 'ger') || ui.folha ? { gaveta: ui.gaveta, folha: ui.folha } : null;
    abrirGerente(id, secao);
    ui.gaveta.volta = volta; ui.folha = null;
  }
  // ficha aberta (deste gerente) com alteração ainda não salva?
  const fichaSuja = gid => !!(ui.rascunho && ui.gaveta && ui.gaveta.tipo === 'ger' && (!gid || ui.rascunho.g.id === gid) && JSON.stringify(ui.rascunho.g) !== ui.rascunho.orig);
  // mudou o gerente direto no núcleo: a ficha aberta dele volta a mostrar o que está gravado
  function refazerFicha(gid) {
    if (!ui.gaveta || ui.gaveta.tipo !== 'ger' || !ui.rascunho || ui.rascunho.g.id !== gid) return;
    const volta = ui.gaveta.volta, sec = ui.gaveta.secao; abrirGerente(gid, sec); ui.gaveta.volta = volta;
  }
  // "desfazer" do aviso: o botão do aviso não passa pelas checagens do aoClicar
  function podeMexerAgora() {
    if (!N || app.fase !== 'pronto') return false;
    if (!podeEditar()) { toast(app.empresaMudou ? MSG_EMPRESA : 'Você só tem permissão para ver a Prestação Futebol.'); return false; }
    if (app.ocupado) { toast('Aguarde: terminando de lançar no Financeiro…'); return false; }
    return true;
  }
  // o gerente já tem recebimento (ou pagamento aguardando) ou imagem enviada nesta semana?
  function recebeuOuEnviou(gid) {
    const r = N.redeDe(gid), cobId = r ? r.id : gid;
    return {
      rec: (st.baixas[cobId] || []).length > 0 || (st.pendentes[cobId] || []).some(p => p.status === 'pendente'),
      env: Object.keys(st.enviadas).some(k => st.enviadas[k] && (k.split('|')[0] === gid || (r && k === r.id + '|rede'))),
    };
  }

  // ================================================================ GRAVAÇÃO NO BANCO
  // salvar(): espera 400 ms (junta cliques seguidos) e grava uma de cada vez.
  // app.mudancas conta as mudanças; app.gravadoAte diz até qual delas o banco já tem (para "gravar antes").
  // Com a aba no fundo (o celular foi para o WhatsApp) grava na hora: o celular pode fechar a aba antes dos 400 ms.
  const abaNoFundo = () => typeof document.visibilityState === 'string' && document.visibilityState === 'hidden';
  function salvar(motivo) {
    if (!N || app.fase !== 'pronto') return;
    app.sujo = true; app.mudancas++; app.motivo = motivo || 'usuario';
    if (app.timer) clearTimeout(app.timer);
    app.timer = null;
    if (abaNoFundo()) executarSalvar().catch(() => {});
    else app.timer = setTimeout(() => { app.timer = null; executarSalvar(); }, SALVAR_MS);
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
      // data do recebimento escolhida na folha (a mesma em toda tentativa); recebimento antigo, sem data: hoje
      const data = ehDia(alvo.obj.data) ? alvo.obj.data : hoje();
      geradosSemTentar.delete(codigo); emVoo.add(codigo);
      let r;
      try { r = await chamar('lancarRecebimento', { gerenteNome: nome, valorCent: valor, conta, data, descricao, codigo }); }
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
        audit('fut_recebimento_lancado', Object.assign(atual.tipo === 'baixa' ? { gerente: nome } : { descricao: nome, avulso: true }, { valor: valor / 100, conta, codigo: final, data, semana: st.semana.ini }));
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
  // Cancela no Financeiro e tira da fila daqui ("cancelar" e "corrigir"). true = saiu da fila.
  async function cancelarPendente(cobId, it, okMsg) {
    let saiu = false;
    await comTrava(async () => {
      const cod = it.codigo || null;
      if ((await cancelarNoFinanceiro(cod, { gerente: nomeCob(cobId), valor: it.valor / 100 })) !== 'ok') return;
      const atual = acharPend(cobId, it.id, cod);
      if (atual) saiu = resultado(N.removerPendente(cobId, atual.id), okMsg);
      await gravarJa();
    });
    return saiu;
  }
  // "Receber vários": um de cada vez, pelo caminho do "Receber" (registrarBaixa + lancarRecebimentoCaixa:
  // código gravado antes do caixa, o mesmo código no "tentar de novo"). Se um não for para o caixa, para ali.
  async function receberVarios() {
    const F = ui.folha; if (!F || F.tipo !== 'receberVarios' || !F.campos.rv) return;
    const c = F.campos, { ids, total } = rvSelecionados(c);
    if (!ids.length) return toast('Marque quem pagou.');
    if (st.fechada) return toast('A semana está fechada.');
    if (!temGerador() || !temDataRec()) return toast(MSG_ATUALIZAR);
    lerDataFolha(c);
    const dr = N.dataRecebimento(c.data);            // uma data para todos: fora do limite, nada é lançado
    if (!dr || dr.erro) return toast((dr && dr.erro) || 'Data do recebimento inválida.');
    const calc = N.calcular(), abertos = new Set(paraReceberVarios(calc).map(x => x.id));
    for (const id of ids) {                        // confere tudo antes de lançar o primeiro
      const it = c.rv[id], v = lerValor(it.valor), nome = nomeCob(id);
      if (!abertos.has(id)) return toast(`${nome} já está pago. Desmarque para continuar.`);
      if (Number.isNaN(v) || v <= 0) return toast(`${nome}: informe um valor maior que zero.`);
      if (!st.contas.includes(it.conta)) return toast(`${nome}: escolha a conta.`);
    }
    const resumo = ids.map(id => `• ${nomeCob(id)}: ${brl(lerValor(c.rv[id].valor))} em ${c.rv[id].conta}`).join('\n');
    const quando = `Data do recebimento: ${diaBR(dr.data)}/${dr.data.slice(0, 4)}${dr.data === hoje() ? ' (hoje)' : ''}`;
    if (!window.confirm(`Lançar ${ids.length === 1 ? '1 recebimento' : ids.length + ' recebimentos'} (${brl(total)})?\n\n${quando}\n${resumo}\n\nCada um entra direto no caixa (Financeiro).`)) return;
    let ok = 0, parou = null;
    await comTrava(async () => {
      for (const id of ids) {
        if (app.empresaMudou) { parou = { id, motivo: 'empresa' }; break; }
        const it = c.rv[id];
        // a prestação pode ter mudado durante o laço (aprovação do Financeiro, outra aba): só recebe quem ainda deve
        if (st.fechada || !paraReceberVarios(N.calcular()).some(x => x.id === id)) { parou = { id, motivo: 'mudou' }; break; }
        const r = N.registrarBaixa(id, it.valor, it.conta, 'pagamento', dr.data);
        if (!r || r.erro || !r.baixa) { if (r && r.erro) toast(`${nomeCob(id)}: ${r.erro}`); parou = { id, motivo: 'registrar' }; break; }
        lembrar(id, 'entrada', it.conta); ui.ultimaConta[id] = it.conta;
        c.feito[id] = { baixaId: r.baixa.id };
        render();
        const x = await lancarRecebimentoCaixa({ tipo: 'baixa', cobId: id, id: r.baixa.id });
        if (x && x.ok) { ok++; render(); continue; }
        parou = { id, motivo: (x && x.motivo) || 'caixa' }; break;
      }
    });
    render();
    if (app.empresaMudou) return;
    if (!parou) { F.sujo = false; return toast(`Pronto: ${ok === 1 ? '1 recebimento lançado' : ok + ' recebimentos lançados'} no caixa.`); }   // tudo lançado: o Fechar não pergunta "Descartar?"
    const faltam = ids.filter(id => !c.feito[id]).length, nome = nomeCob(parou.id);
    const oQue = parou.motivo === 'registrar' ? `${nome} não foi lançado`
      : parou.motivo === 'mudou' ? `a prestação de ${nome} mudou e ele não está mais em aberto. Confira`
        : parou.motivo === 'salvar' ? `a prestação não salvou, então ${nome} ainda não foi para o caixa`
          : parou.motivo === 'perdido' ? 'veja o aviso no topo da tela'
            : parou.motivo === 'codigo' ? MSG_ATUALIZAR.replace(/\.$/, '')
              : `${nome} ficou guardado, mas não foi para o caixa (use "tentar de novo")`;
    toast(`${ok ? `${ok} no caixa. ` : ''}Parei: ${oQue}.${faltam ? ` ${faltam === 1 ? '1 marcado não foi lançado' : faltam + ' marcados não foram lançados'}.` : ''}`);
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
  // Abre o seletor de arquivo no próprio toque (o celular só abre o seletor logo depois de um toque).
  // "Trocar o PDF desta semana?" é perguntado depois de escolher o arquivo (importarArquivo).
  function escolherPdf() {
    if (!podeEditar() || st.fechada) return;
    garantirCamadas();
    try { C.arquivo.value = ''; } catch (_) { /* nada */ }
    C.arquivo.click();
  }
  async function importarArquivo(file, jaConfirmou) {
    if (!file || !N || !podeEditar() || st.fechada) return;
    const nCor = st.pdf && temCorrPdf() ? N.correcoesPdf().length : 0;
    const avisoCor = nCor === 1 ? ' A correção feita à mão será apagada.' : nCor > 1 ? ` As ${nCor} correções feitas à mão serão apagadas.` : '';
    if (st.pdf && !jaConfirmou && !window.confirm('Trocar o PDF desta semana? A leitura atual é substituída (os recebimentos e ajustes continuam).' + avisoCor)) return;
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
    const conferir = conferirDoPdf(r.totalBanca, meta);
    if (conferir.length) meta.conferir = conferir;
    const x = N.importarPdf(r.pdf, r.totalBanca, meta);
    if (!x || x.erro) { toast((x && x.erro) || 'Não consegui usar o PDF.'); render(); return; }
    ui.pdfConferido = null;
    // saiu das telas do Futebol enquanto lia: nada de folha por cima da outra página
    if (!algumaVisivel()) { toast('PDF lido. Abra a Prestação da semana para conferir.'); salvar(); render(); return; }
    ui.gaveta = null;
    ui.folha = x.novos.length ? { tipo: 'novos', campos: {} } : (avisos.length || conferir.length || !x.confere ? { tipo: 'pdf', campos: {} } : null);
    toast(x.novos.length ? `PDF lido. ${x.novos.length === 1 ? 'Tem 1 vendedor novo' : `Tem ${x.novos.length} vendedores novos`} sem cadastro: confirme.`
      : conferir.length ? `PDF lido. ⚠ ${conferir[0].texto} Confira antes de enviar.`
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
      const el = C.camada.querySelector('.ft-folha [data-ft-f="valor"], .ft-folha input:not(.ft-data), .ft-folha select');   // a data do recebimento não ganha o foco (no "Receber vários" fica na 1ª caixinha)
      if (el && el.focus) el.focus();
    }, 0);
  }
  // foca um campo da folha depois do próximo desenho (no celular não: o teclado pula)
  // campo que apareceu no lugar do valor (✎): foca também no celular, como na Semana passada
  function focarCampo(k) {
    setTimeout(() => { const x = C && C.camada.querySelector ? C.camada.querySelector(`[data-ft-k="${cssEsc(k)}"]`) : null; if (x && x.focus) { x.focus(); if (x.select) x.select(); } }, 0);
  }
  function focarDepois(sel) {
    setTimeout(() => {
      if (mobile() || !C || !C.camada.querySelector) return;
      const el = C.camada.querySelector(sel);
      if (el && el.focus) el.focus();
    }, 0);
  }
  function resultado(r, okMsg) { if (r && r.erro) { toast(r.erro); return false; } if (r && r.aviso) toast(r.aviso); else if (okMsg) toast(okMsg); return true; }
  function irPara(tela) {
    if (!TELAS[tela]) return;
    if (typeof window.showPage === 'function') window.showPage(TELAS[tela].rota);
    else abrir(tela);
  }
  // ---- abrir já no lugar certo (Início e links da folha "Fechar semana"): só navegação
  // A intenção ({ filtro, gaveta: id da cobrança, fechAba, enviarProxima }) fica guardada e só vale quando a
  // prestação está pronta e na tela pedida (a tela pode estar carregando). Não passa por cima de um
  // cadastro com alteração não salva. Nunca lança nada (o "Tentar de novo" do caixa fica para o toque da pessoa).
  const INTENCAO_MS = 30000;
  let intencao = null;
  function irCom(tela, it) {
    const t = TELAS[tela] ? tela : 'semana';
    intencao = Object.assign({}, it || {}, { tela: t, em: Date.now() });
    if (ui.tela === t && secaoVisivel(t) && app.fase === 'pronto' && N) { aplicarIntencao(); render(); return; }
    irPara(t);
  }
  function aplicarIntencao() {
    const it = intencao;
    if (!it || app.fase !== 'pronto' || !N) return;          // ainda carregando: fica guardada
    intencao = null;
    if (it.tela !== ui.tela || Date.now() - it.em > INTENCAO_MS || rascunhoSujo()) return;
    const proprio = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);   // só chaves de verdade ('__proto__' não)
    if (proprio(TIPOS_REL, it.fechAba)) ui.fechAba = it.fechAba;
    if (proprio(PASSA, it.filtro) || it.filtro === 'conferir') { ui.filtro = it.filtro; ui.busca = ''; }
    let id = it.gaveta ? String(it.gaveta) : '';
    if (it.enviarProxima) { const p = proximaAEnviar(null); id = p ? p.id : ''; }
    if (id && N.calcular().cobs.some(c => c.id === id)) { ui.gaveta = { tipo: 'cob', id }; ui.folha = null; ui.menu = null; ui.spEdit = null; ui.ajEdit = null; ui.dvEdit = null; }
  }

  async function aoClicar(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-ft-a]') : null;
    if (!el) { if (ui.menu && !(e.target && e.target.closest && e.target.closest('.ft-menu'))) { ui.menu = null; render(); } return; }
    if (el.disabled) return;
    const a = el.dataset.ftA, id = el.dataset.ftId, v = el.dataset.ftV;
    if (a !== 'menu' && ui.menu) ui.menu = null;
    if (ui.enviada && a !== 'desfazer-envio') { ui.enviada = null; tirarFaixaEnviada(); }     // a faixa "enviada · desfazer" fica até a próxima ação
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
      // links da folha "Fechar semana": fecha a folha e leva aonde se resolve. O caixa usa o "Tentar de novo"
      // de sempre (caixa-todos: mesmas permissões, mesmos códigos); enviar / em aberto vão para a Semana com o filtro.
      case 'fech-ir': {
        ui.folha = null;
        if (v === 'caixa') { render(); return aoClicar({ target: { closest: () => ({ dataset: { ftA: 'caixa-todos' } }) } }); }
        if (v !== 'enviar' && v !== 'aberto') break;
        return irCom('semana', v === 'enviar' ? { filtro: 'enviar', enviarProxima: true } : { filtro: 'aberto' });
      }
      case 'ir-financeiro':
        if (!podeFinanceiro()) return toast('Seu usuário não tem acesso ao Financeiro.');
        if (ui.gaveta && !fecharGaveta()) return;
        ui.gaveta = null; ui.folha = null; ui.menu = null; render();
        window.showPage('fin'); return;
      case 'rel-tipo': if (ui.folha && ui.folha.tipo === 'relatorio' && (v === 'todos' || TIPOS_REL[v])) ui.folha.id = v; break;
      case 'importar': ui.folha = null; render(); return escolherPdf();
      case 'recarregar': return PrestacaoFutebol.recarregar();
      case 'sincronizar': return sincronizar('botao');
      case 'salvar-de-novo': app.erroSalvar = null; await salvarAgora(); render(); return;
      case 'perdidos-ok': ui.perdidos = null; break;
      case 'avisos-ok': ui.avisos = null; break;
      case 'fech-aba': ui.fechAba = v; break;
      case 'pago-avulso': ui.folha.campos.pago = v === 'true'; break;
      case 'avulso-anterior': {
        // só preenche: descrição, valor e conta de um pagamento da semana passada, em "Fica em aberto"
        const x = (st.avulsosAnteriores || [])[Number(v)], c = ui.folha && ui.folha.campos; if (!x || !c) break;
        c.tipo = 'saida'; c.desc = x.descricao; c.valor = num(x.valor); c.pago = false;
        if (x.conta && st.contas.includes(x.conta)) c.conta = x.conta;
        break;
      }
      case 'ok-pagar-avulso': {
        const aid = ui.folha.id;
        if (!resultado(N.pagarAvulso(aid, ui.folha.campos.conta))) return;
        lembrar(null, 'saida', ui.folha.campos.conta);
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
        await cancelarPendente(id, it, 'Pagamento cancelado.');
        break;
      }
      case 'corrigir-pend': {
        // corrigir = o mesmo "cancelar" e, só se der certo, a folha Pagar com o valor e a conta de antes
        const it = acharPend(id, v); if (!it) break;
        if (!window.confirm(`Corrigir o pagamento de ${brl(it.valor)} para ${nomeCob(id)}? Ele é cancelado no Financeiro e a folha abre para você enviar de novo com o valor certo.`)) return;
        if (!(await cancelarPendente(id, it, 'Pagamento cancelado. Corrija e envie de novo.'))) break;
        const cobAgora = st.fechada ? null : N.calcular().cobs.find(x => x.id === id);
        if (!cobAgora) break;
        // a prestação mudou e agora é o gerente que paga: não abre "Receber" com o valor do pagamento
        if (recebe(cobAgora)) { toast('Pagamento cancelado. Agora é o gerente que paga: confira a prestação.'); break; }
        // o pagamento já saiu do Financeiro: fechar a folha sem reenviar pergunta antes ("Descartar?")
        abrirFolha('baixa', id, { campos: { valor: num(it.valor), conta: st.contas.includes(it.conta) ? it.conta : undefined }, sujo: true });
        return;
      }
      case 'corrigir-avulso': {
        // pagamento avulso enviado/recusado: cancela o envio (mesmo caminho do "Cancelar o envio") e abre a edição
        const av = st.avulsos.find(x => mesmo(x.id, id) && x.tipo === 'saida'); if (!av) break;
        if (av.pago === true || av.aprovadoAguardando) { toast('Esse pagamento já foi aprovado no Financeiro; não dá para corrigir aqui.'); break; }
        if (!window.confirm(`Corrigir "${av.descricao}" de ${brl(av.valor)}? O envio é cancelado no Financeiro e o pagamento volta para em aberto para você editar.`)) return;
        let voltou = false;
        await comTrava(async () => {
          if ((await cancelarNoFinanceiro(av.codigo, { descricao: av.descricao, valor: av.valor / 100 })) !== 'ok') return;
          const atual = st.avulsos.find(x => mesmo(x.id, av.id) && x.tipo === 'saida');
          if (atual) voltou = resultado(N.desfazerPagamentoAvulso(atual.id), 'Voltou para em aberto. Corrija e envie de novo.');
          await gravarJa();
        });
        const atual = voltou && !st.fechada ? st.avulsos.find(x => mesmo(x.id, av.id) && x.tipo === 'saida' && x.pago === false) : null;
        if (atual) { abrirFolha('editarAvulso', atual.id); return; }
        break;
      }
      case 'ok-editar-avulso': {
        const c = ui.folha.campos;
        if (!resultado(N.editarAvulso(ui.folha.id, c.desc, c.valor), 'Pagamento corrigido.')) return;
        ui.folha = null; render(); await salvarAgora(); break;
      }
      case 'corrigir-entrada': {
        // entrada avulsa: o mesmo "remover" (com estorno no caixa) e, só se der certo, "+ Entrada" já preenchida
        // (entrada antiga, de antes do caixa automático, não tem "caixa": relançar mandaria ao caixa de novo)
        const av = st.avulsos.find(x => mesmo(x.id, id) && x.tipo === 'entrada'); if (!av || av.estorno || !av.caixa) break;
        const antes = { tipo: 'entrada', desc: av.descricao, valor: num(av.valor), conta: st.contas.includes(av.conta) ? av.conta : undefined, data: ehDia(av.data) ? av.data : undefined };
        if (!window.confirm(`Corrigir a entrada "${av.descricao}" de ${brl(av.valor)}? Ela sai daqui${av.codigo ? ' e do caixa (estorno)' : ''} e a folha "+ Entrada" abre preenchida para você lançar de novo.`)) return;
        if (av.codigo) avisoEstorno(await desfazerRecebimentoCaixa({ tipo: 'avulso', id: av.id, codigo: av.codigo }), 'Entrada removida. Corrija e toque em "Adicionar".');
        else { if (!resultado(N.rmAvulso(av.id), 'Entrada removida. Corrija e toque em "Adicionar".')) break; await salvarAgora(); }
        if (st.avulsos.some(x => mesmo(x.id, av.id)) || st.fechada) break;      // não saiu (estorno falhou): não abre
        abrirFolha('avulso', null, { visao: 'entrada', campos: antes, sujo: true });   // a entrada já saiu: fechar sem relançar pergunta antes
        return;
      }
      case 'ok-receber-varios': return receberVarios();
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
      case 'ok-datas': {
        const antes = st.semana.ini; if (!resultado(N.trocarSemana(ui.folha.campos.dia))) return; ui.folha = null;
        if (st.semana.ini !== antes) {
          audit('fut_semana_datas', { de: antes, para: st.semana.ini }); toast(`Semana: ${N.rotuloSemana()}`);
          // o aviso de PDF repetido / gerado antes do fim da semana passa a valer para as datas novas
          if (st.pdf && st.pdfMeta) { const c = conferirDoPdf(st.totalBanca, st.pdfMeta); if (c.length) st.pdfMeta.conferir = c; else delete st.pdfMeta.conferir; }
        }
        salvar(); break;
      }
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
      case 'vincular-bloco': {
        const gid = (ui.folha && ui.folha.campos['vinc|' + v]) || ''; if (!gid) return toast('Escolha o gerente na lista.');
        const r = N.vincularBloco(v, gid); if (r.erro) return toast(r.erro);
        // juntou ao gerente errado? "desfazer" tira o bloco de novo (volta para Vendedores novos)
        toastAcao(r.aviso, 'desfazer', () => {
          if (!podeMexerAgora()) return;
          if (fichaSuja(gid)) return toast('Salve ou desfaça as alterações do cadastro antes de desfazer.');
          if (!resultado(N.desvincularBloco(gid, v))) return;
          refazerFicha(gid); salvar(); render();
        });
        break;
      }
      case 'tirar-bloco': {
        const g0 = N.gerente(id); if (!g0) break;
        if (fichaSuja(id)) return toast('Salve ou desfaça as alterações do cadastro antes de tirar o bloco.');
        const mv = recebeuOuEnviou(id);
        if ((mv.rec || mv.env) && !window.confirm(`Tirar o bloco ${v} de ${g0.nome}? ${mv.rec ? 'Ele já tem recebimento lançado nesta semana. ' : ''}${mv.env ? 'A imagem dele já foi enviada e vai ficar como "mudou depois de enviar". ' : ''}O total da prestação muda.`)) return;
        const r = N.desvincularBloco(id, v); if (r.erro) return toast(r.erro);
        refazerFicha(id); salvar();
        const volta = r.desfazer;
        toastAcao(r.aviso, 'desfazer', () => {
          if (!podeMexerAgora()) return;
          if (fichaSuja(id)) return toast('Salve ou desfaça as alterações do cadastro antes de desfazer.');
          if (!resultado(N.religarBloco(id, volta))) return;
          refazerFicha(id); salvar(); render();
        });
        break;
      }
      case 'add-login-pdf': {
        // o campo já entra sozinho ao sair dele (change); aqui só pega o que ainda estiver digitado
        const x = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-k="r-lp-novo"]') : null;
        if (!x || !String(x.value || '').trim()) { if (x && x.focus) x.focus(); return; }
        if (!addLoginPdfRascunho(x.value)) return;
        break;
      }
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
      case 'enviar-proxima': { const p = proximaAEnviar(null); if (p) { ui.gaveta = { tipo: 'cob', id: p.id }; ui.spEdit = null; ui.ajEdit = null; ui.dvEdit = null; } break; }
      case 'abrir-cob': ui.gaveta = { tipo: 'cob', id }; ui.spEdit = null; ui.ajEdit = null; ui.dvEdit = null; break;
      case 'fechar-gaveta': if (!fecharGaveta()) return; break;
      case 'fechar-folha': if (!fecharFolha()) return; break;
      // no celular tocar no fundo (para baixar o teclado) não fecha: a folha fecha pelo ✕
      case 'fundo-folha': if (mobile() || !fecharFolha()) return; break;
      case 'nav': { if (!ui.gaveta) break; const lst = listaNav(N.calcular()); const i = lst.findIndex(c => c.id === ui.gaveta.id) + Number(v); ui.gaveta = lst[i] ? { tipo: 'cob', id: lst[i].id } : null; ui.spEdit = null; ui.ajEdit = null; ui.dvEdit = null; break; }
      case 'aba': if (ui.gaveta) ui.gaveta.aba = v; break;
      case 'ver-conta': ui.verConta = !ui.verConta; break;
      case 'ver-logins': ui.verLogins = !ui.verLogins; break;
      case 'ver-zerados': ui.verZerados = !ui.verZerados; break;
      case 'ok-corrigir-login': {
        const F = ui.folha; if (!F || F.tipo !== 'corrigirLogin') return;
        if (!temCorrPdf()) return toast(MSG_ATUALIZAR);
        const r = N.corrigirLoginPdf(F.id, F.visao || '', F.campos.prod, F.campos.liq);
        if (!resultado(r, r && r.igual ? 'Nada mudou.' : r && r.voltou ? 'Voltou ao valor lido do PDF.' : 'Login corrigido. A prestação foi refeita com o valor novo.')) return;
        if (!r.igual) auditarCorrecaoPdf(r);
        ui.folha = F.volta || null; break;
      }
      case 'voltar-lido': {
        if (!temCorrPdf()) return toast(MSG_ATUALIZAR);
        const r = N.voltarLoginLido(id, v || '');
        if (!resultado(r, 'Voltou ao valor lido do PDF.')) return;
        if (!r.igual) auditarCorrecaoPdf(r);
        if (ui.folha && ui.folha.tipo === 'corrigirLogin') ui.folha = ui.folha.volta || null;
        break;
      }
      case 'sinal-liq': {
        // ± do líquido (o teclado de números do iPhone não tem o "−"): troca o sinal do que está no campo
        const c = ui.folha && ui.folha.tipo === 'corrigirLogin' ? ui.folha.campos : null; if (!c) break;
        if (!comSinal(c.liq, false)) return toast('Digite o valor e depois toque em ± para trocar o sinal.');
        c.liq = comSinal(c.liq, !temMenos(c.liq)); ui.folha.sujo = true;
        render();
        const x = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-k="f-liq"]') : null;
        if (x && document.activeElement === x && x.setSelectionRange) try { const n = String(x.value).length; x.setSelectionRange(n, n); } catch (_) { /* sem cursor */ }
        return;
      }
      case 'folha':
        if (v === 'despesas-planilha' && ui.folha && ui.folha.tipo === 'ajuste' && ui.folha.campos.tipo === 'avulsa' && linhasPreenchidas(ui.folha.campos).length
          && !window.confirm('Sair deste bloco? As despesas digitadas aqui ainda não foram adicionadas.')) return;
        if (v === 'inativar' && ui.rascunho && JSON.stringify(ui.rascunho.g) !== ui.rascunho.orig) return toast('Salve ou desfaça as alterações do cadastro antes de inativar.');
        if (v === 'saldoGuardado' && fichaSuja()) return toast('Salve ou desfaça as alterações do cadastro antes de corrigir o saldo.');
        // ✎ de um login do PDF: na folha do PDF, o ✕ / Salvar voltam para ela
        if ((v === 'corrigirLogin' && !temCorrPdf()) || (v === 'corrigirValorVale' && !temCorrVale())) return toast(MSG_ATUALIZAR);
        if (v === 'corrigirLogin') return abrirFolha(v, id, { visao: el.dataset.ftX || '', volta: ui.folha && ui.folha.tipo === 'pdf' ? ui.folha : null });
        return abrirFolha(v, id, el.dataset.ftX ? { visao: el.dataset.ftX } : null);
      case 'conta': if (ui.folha) { ui.folha.campos.conta = v; ui.folha.campos.contaAuto = false; } break;
      case 'tipo-ajuste': case 'tipo-avulso': ui.folha.campos.tipo = v; if (a === 'tipo-ajuste') delete ui.folha.campos.valor;
        if (a === 'tipo-avulso' && ui.folha.campos.contaAuto) delete ui.folha.campos.conta;   // conta de costume do outro tipo
        break;
      case 'copiar-img-passo': { const sig = assinatura(N.calcular(), id); await copiarImagem(id); ui.etapa[id] = sig; break; }
      case 'img-colada': case 'copiar-msg-avancar': {
        const sig = assinatura(N.calcular(), id);
        if (ui.etapa[id] !== sig) { delete ui.etapa[id]; toast('A prestação mudou depois que a imagem foi copiada. Copie a imagem de novo.'); break; }
        if (a === 'copiar-msg-avancar') await copiarTexto(mensagemPara(v || partesImg(id).id));
        const antes = [st.enviadas[id]];
        delete ui.etapa[id]; st.enviadas[id] = sig; return avancar(ui.gaveta.id, [id], antes);
      }
      case 'enviar-mobile': {
        // id = cobrança, v = gerente que recebe: manda de uma vez todas as imagens dele que faltam
        const calc = N.calcular(), cob = calc.cobs.find(c => c.id === id); if (!cob) break;
        const chaves = imagensDe(cob).filter(k => destinoImg(cob, k) === v && envioImg(calc, k) !== 'ok');
        const sigs = chaves.map(k => assinatura(calc, k));
        const msg = mensagemPara(v);
        const plano = async aviso => { chaves.forEach(k => baixar(k)); await copiarTexto(msg); chaves.forEach((k, i) => { ui.etapa[k] = sigs[i]; }); toast(aviso); };
        // PNG já pronto (feito quando a gaveta abriu): o compartilhar abre AINDA no toque, sem esperar nada antes
        const prontos = chaves.length && chaves.every((k, i) => { const e = pngs.get(k); return !!(e && e.blob && e.sig === sigs[i]); })
          ? chaves.map(k => arquivoPng(k, pngs.get(k).blob)) : null;
        let compartilhar = null, copiou = false;
        if (prontos && navigator.canShare && navigator.canShare({ files: prontos })) {
          // a mensagem também fica copiada (no iPhone o WhatsApp às vezes fica só com a imagem)
          try { const w = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(msg) : null; if (w && w.then) w.then(() => { copiou = true; }, () => {}); } catch (_) { /* sem área de transferência */ }
          try { compartilhar = navigator.share({ files: prontos, text: msg }); } catch (err) { compartilhar = Promise.reject(err); }
        }
        try {
          if (compartilhar) await compartilhar;
          else {
            const arqs = await Promise.all(chaves.map(k => new Promise(res => { const cv = canvasDe(k); if (!cv) return res(null); cv.toBlob(b => { zerar(cv); res(new window.File([b], nomeArquivo(k), { type: 'image/png' })); }, 'image/png'); })));
            const validos = arqs.filter(Boolean);
            const podeCompartilhar = validos.length && navigator.canShare && navigator.canShare({ files: validos });
            if (podeCompartilhar) await navigator.share({ files: validos, text: msg });
            else { await plano(`Baixei ${chaves.length > 1 ? 'as imagens' : 'a imagem'} e copiei a mensagem. Depois de mandar no WhatsApp, toque em "Já mandei".`); break; }
          }
        } catch (err) {
          if (!err || err.name !== 'AbortError') await plano(`Não deu para abrir o compartilhamento. Baixei ${chaves.length > 1 ? 'as imagens' : 'a imagem'} e copiei a mensagem; depois de mandar, toque em "Já mandei".`);
          break;
        }
        const antes = chaves.map(k => st.enviadas[k]);
        chaves.forEach((k, i) => { st.enviadas[k] = sigs[i]; delete ui.etapa[k]; });
        avancar(id, chaves, antes);
        if (copiou) toast('A mensagem também ficou copiada: se ela não for junto, é só colar no WhatsApp.');
        return;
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
      case 'copiar-msg': await copiarTexto(v ? mensagemPara(v) : N.mensagemWhatsApp()); return;
      case 'compartilhar-img': {
        // celular: compartilha só a imagem (não marca como enviada)
        const e = pngPronto(N.calcular(), id);
        try {
          let arq = e ? [arquivoPng(id, e.blob)] : null;
          if (!arq) { const pr = promessaPng(id); if (!pr) return toast('Imagem não disponível.'); arq = [arquivoPng(id, await pr)]; }
          if (!(navigator.canShare && navigator.canShare({ files: arq }))) { baixar(id); toast('Este navegador não compartilha imagem; baixei o PNG.'); return; }
          await navigator.share({ files: arq });
        } catch (err) { if (!err || err.name !== 'AbortError') { baixar(id); toast('Não deu para compartilhar daqui; baixei o PNG.'); } }
        return;
      }
      case 'lembrar': {
        // lembrete de cobrança com o que falta AGORA: compartilha no celular (com a imagem da cobrança, se pronta), copia no computador
        const calc = N.calcular(), cob = calc.cobs.find(c => c.id === id); if (!cob) return;
        const txt = lembretePara(cob);
        if (!podeCompartilharImg()) { await copiarTexto(txt, 'Lembrete copiado. Cole no WhatsApp.'); return; }
        const key = cob.tipo === 'rede' ? cob.id + '|rede' : cob.id + '|gerente', e = pngPronto(calc, key);
        const arq = e ? [arquivoPng(key, e.blob)] : null;
        const dados = arq && navigator.canShare && navigator.canShare({ files: arq }) ? { files: arq, text: txt } : { text: txt };
        let p; try { p = navigator.share(dados); } catch (err) { p = Promise.reject(err); }
        try { await p; } catch (err) { if (!err || err.name !== 'AbortError') await copiarTexto(txt, 'Não deu para compartilhar daqui; copiei o lembrete. Cole no WhatsApp.'); }
        return;
      }
      case 'desfazer-envio': { const x = ui.enviada; ui.enviada = null; if (x && x.fn) x.fn(); else render(); return; }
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
      case 'rm-avulsa': if (resultado(N.rmDespesaAvulsa(id, Number(v)), ui.folha && ui.folha.tipo === 'editarDesp' ? 'Despesa removida.' : null) && ui.folha && ui.folha.tipo === 'editarDesp') ui.folha = null; break;
      case 'aj-editar': ui.ajEdit = { gid: id, campo: v }; render(); focarCampo('aj-' + v + '-' + id); return;
      case 'dv-editar': ui.dvEdit = { gid: id, nome: v }; render(); focarCampo('dv-' + id + '-' + v); return;
      case 'dv-cadastro': resultado(N.voltarDespesaCadastro(id, v), 'Voltou ao valor do cadastro.'); ui.dvEdit = null; break;
      case 'ok-editar-desp': {
        const F = ui.folha, c = F.campos;
        if (!resultado(N.editarDespesaAvulsa(F.id, F.visao, { nome: c.desc, valor: c.valor, abate: c.abate }), 'Despesa corrigida.')) return;
        ui.folha = null; break;
      }
      case 'sp-editar': ui.spEdit = id; render(); setTimeout(() => { const x = C && C.camada.querySelector ? C.camada.querySelector(`[data-ft-k="${cssEsc('sp-' + id)}"]`) : null; if (x && x.focus) { x.focus(); if (x.select) x.select(); } }, 0); return;
      case 'sp-auto': resultado(N.voltarAutomatico(id)); ui.spEdit = null; break;
      case 'sp-sinal': {
        // ± do ✎ da Semana passada: troca o sinal do que está no campo (ou do valor atual) e grava pelo setCampo de sempre
        const g = N.gerente(id); if (!g) break;
        const x = C && C.camada.querySelector ? C.camada.querySelector(`[data-ft-k="${cssEsc('sp-' + id)}"]`) : null;
        const texto = x && typeof x.value === 'string' ? x.value : num(N.semanaPassadaDe(g));
        if (!comSinal(texto, false)) return toast('Digite o valor e depois toque em ± para trocar o sinal.');
        // o campo sai do foco agora: o "change" dele (texto digitado) roda antes, e não depois, quando a gaveta for redesenhada
        if (x && x.blur && document.activeElement === x) x.blur();
        if (!resultado(N.setCampo(id, 'semanaPassada', comSinal(texto, !temMenos(texto))))) return;
        ui.spEdit = id; break;
      }
      case 'sinal-ajuste': {
        const c = ui.folha && ui.folha.campos; if (!c) break;
        c.valor = comSinal(c.valor, v === '-');
        render();
        // o cursor vai para o fim do valor: com o "−" na frente, o próximo dígito cairia antes do último ("-150,050")
        const x = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-k="f-valor"]') : null;
        if (x && document.activeElement === x && x.setSelectionRange) try { const n = String(x.value).length; x.setSelectionRange(n, n); } catch (_) { /* sem cursor */ }
        return;
      }
      case 'ok-baixa': {
        const F = ui.folha, c = F.campos;
        const cob0 = N.calcular().cobs.find(x => x.id === F.id);
        if (c.tipo !== 'adiantamento' && cob0 && recebe(cob0) && (!temGerador() || !temDataRec())) return toast(MSG_ATUALIZAR);
        // data: só vale no recebimento que vai ao caixa (o núcleo confere o limite; vazio = hoje)
        lerDataFolha(c);
        const r = N.registrarBaixa(F.id, c.valor, c.tipo === 'adiantamento' ? '' : c.conta, c.tipo, c.data === undefined ? '' : c.data);
        if (!resultado(r)) return;
        ui.ultimaConta[F.id] = c.conta; ui.folha = null;
        if (c.tipo !== 'adiantamento') lembrar(F.id, r.sentido, c.conta);   // a folha da próxima vez já abre nesta conta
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
        if (c.tipo === 'avulsa') {
          const itens = itensDasLinhas(F.id, c);
          if (!itens.length) return toast('Digite a descrição e o valor da despesa.');
          const r = N.addDespesasAvulsas(itens);
          if (!resultado(r, r && r.ok && r.n > 1 ? `${r.n} despesas adicionadas (${brl(r.total)}).` : null)) return;
          ui.folha = null; break;
        }
        const r = c.tipo === 'semanaPassada' ? N.setCampo(F.id, 'semanaPassada', c.valor) : N.somarCampo(F.id, c.tipo, c.valor);
        if (!resultado(r)) return; ui.folha = null; break;
      }
      case 'desp-lin-add': { const c = ui.folha && ui.folha.campos; if (!c) break; (c.linhas = c.linhas || []).push(linhaDespVazia()); focarDepois(`[data-ft-k="f-ln${c.linhas.length - 1}"]`); break; }
      case 'desp-lin-rm': { const c = ui.folha && ui.folha.campos; if (!c || !c.linhas) break; c.linhas.splice(Number(v), 1); if (!c.linhas.length) c.linhas.push(linhaDespVazia()); break; }
      case 'plan-escolher': return escolherPlanilha();
      case 'plan-modelo': baixarModeloDespesas(); return;
      case 'plan-trocar': if (ui.folha) { ui.folha.campos.plan = null; ui.folha.campos.abas = null; } break;
      case 'plan-ler-colado': {
        const txt = String((ui.folha && ui.folha.campos.colar) || '').replace(/^\s*\n/, '').trimEnd();
        if (!txt.trim()) return toast('Cole as linhas copiadas do Excel na caixa.');
        ui.folha.leitura = (ui.folha.leitura || 0) + 1;          // um arquivo ainda sendo lido não troca estas linhas
        ui.folha.campos.abas = null;
        montarPlanoDesp(N.util.linhasDeTexto(txt, { vazias: true }), 'linhas coladas', '', 1); return;
      }
      case 'ok-desp-planilha': {
        const P = ui.folha && ui.folha.campos.plan; if (!P) return;
        const itens = P.linhas.filter(entraPlan).map(l => ({ gid: gidPlan(l), nome: l.nome, valorCent: l.valorCent, abate: abatePlan(l), linha: l.n }));
        if (!itens.length) return toast('Nenhuma despesa marcada para adicionar.');
        const r = N.addDespesasAvulsas(itens);
        if (!resultado(r, r && r.ok ? `${r.n === 1 ? '1 despesa adicionada' : r.n + ' despesas adicionadas'} · ${brl(r.total)} · ${r.gerentes.length === 1 ? '1 gerente' : r.gerentes.length + ' gerentes'}.` : null)) return;
        ui.folha = null; break;
      }
      case 'ok-avulso': {
        const c = ui.folha.campos, saida = c.tipo === 'saida';
        if (!saida && (!temGerador() || !temDataRec())) return toast(MSG_ATUALIZAR);
        // entrada: a data do recebimento (o núcleo confere o limite; vazio = hoje). Pagamento não tem data aqui.
        if (!saida) lerDataFolha(c);
        const r = N.addAvulso(c.tipo, c.desc, c.valor, c.conta, saida ? c.pago === true : undefined, saida ? undefined : (c.data === undefined ? '' : c.data));
        if (!resultado(r)) return;
        if (r.avulso.conta) lembrar(null, saida ? 'saida' : 'entrada', r.avulso.conta);
        ui.folha = null; ui.fechAba = saida ? 'pagamentos' : 'fechamento'; render();
        if (saida && r.avulso.pago === 'pendente') await enviarAvulso(r.avulso.id);
        else if (!saida) avisoRecebimento(await lancarRecebimentoCaixa({ tipo: 'avulso', id: r.avulso.id }), 'Entrada lançada no caixa.', 'Entrada guardada, mas não foi para o caixa. Use "tentar de novo".');
        else { toast('Pagamento em aberto adicionado.'); await salvarAgora(); }
        break;
      }
      case 'ok-vale': { const c = ui.folha.campos; if (!resultado(N.criarVale(c.ger, c.cod, c.valor, c.obs, c.periodo, c.parcela), 'Vale criado.')) return; ui.folha = null; ui.valeFiltro = 'abertos'; break; }
      case 'vale-usar': {           // só preenche o campo (não desconta, não grava)
        const x = N.valesDaSemana(id).find(y => mesmo(y.vale.id, v)), p = x ? Math.min(x.vale.parcela || 0, x.saldoAntes) : 0;
        if (!ui.gaveta || !(p > 0)) break;
        ui.gaveta.valePre = Object.assign({}, ui.gaveta.valePre, { [id + '|' + v]: p }); break;
      }
      case 'vale-usar-cancelar': if (ui.gaveta && ui.gaveta.valePre) delete ui.gaveta.valePre[id + '|' + v]; break;
      case 'vale-aplicar': {        // o toque que desconta
        const pre = ui.gaveta && ui.gaveta.valePre ? ui.gaveta.valePre[id + '|' + v] : undefined;
        if (pre === undefined) break;            // já entrou pelo campo, ou cancelou
        if (!resultado(N.aplicarVale(id, v, num(pre)))) return;
        delete ui.gaveta.valePre[id + '|' + v]; salvar(); break;
      }
      case 'ok-editar-vale': {
        const c = ui.folha.campos, r = N.editarDadosVale(ui.folha.id, { cod: c.cod, obs: c.obs, periodo: c.periodo, parcela: c.parcela });
        if (!resultado(r, r && r.ok ? (r.mudou ? 'Dados do vale salvos.' : 'Nada mudou.') : null)) return;
        ui.folha = null; if (r.mudou) salvar(); break;
      }
      case 'ok-quitar': if (!resultado(N.quitarVale(ui.folha.id), 'Vale quitado.')) return; ui.folha = null; break;
      case 'desfazer-quitacao': resultado(N.desfazerQuitacao(id), 'Quitação desfeita.'); break;
      case 'ok-corrigir-vale': { const c = ui.folha.campos; if (!resultado(N.corrigirVale(ui.folha.id, c.valor, c.obs), 'Vale corrigido.')) return; ui.folha = null; break; }
      case 'ok-corrigir-valor-vale': {
        // vale que já teve desconto: o saldo novo = valor novo − o que já foi pago (o núcleo confere tudo)
        if (!temCorrVale()) return toast(MSG_ATUALIZAR);
        const F = ui.folha, c = F.campos, pre = N.contaCorrecaoVale(F.id, c.valor);
        if (!N.travada() && pre.ok && !pre.saldoNovo && pre.valorNovo !== pre.valorAntes && String(c.motivo || '').trim()
          && !window.confirm(`Com ${brl(pre.valorNovo)} o saldo vai a zero e o vale fica quitado. Confirmar?`)) return;
        const r = N.corrigirValorVale(F.id, c.valor, c.motivo);
        if (!resultado(r, r && r.ok ? (!r.mudou ? 'Nada mudou.' : r.quitou ? 'Valor corrigido. O saldo zerou: vale quitado.' : 'Valor do vale corrigido.') : null)) return;
        if (r.mudou) {
          const v0 = st.vales.find(x => x.id === F.id) || {};
          audit('fut_vale_valor_corrigido', { vale: v0.cod, gerente: (N.gerente(v0.gerenteId) || {}).nome || v0.gerenteId, de: r.valorAntes / 100, para: r.valorNovo / 100, saldoDe: r.saldoAntes / 100, saldoPara: r.saldoNovo / 100, motivo: r.motivo, semana: st.semana.ini });
        }
        ui.folha = null; break;
      }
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
        // fechou: já abre o PDF dos 3 relatórios para mandar aos diretores (compartilhar só com o toque)
        ui.folha = algumaVisivel() ? { tipo: 'relatorio', id: 'todos', campos: {} } : null; break;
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
      case 'abrir-ger': {
        // da gaveta da rede (membros): abre a ficha na seção Rede e volta para a rede ao fechar
        const daRede = ui.gaveta && ui.gaveta.tipo === 'rede' && ui.rascRede;
        if (daRede && podeEditar() && (JSON.stringify(ui.rascRede.r) !== ui.rascRede.orig || ui.rascRede.dividaMudou)) return toast('Salve a rede (ou feche sem salvar) antes de abrir a ficha do gerente.');
        abrirCadastroPorCima(id, daRede ? 'rede' : undefined); break;
      }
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
      case 'nova-tabela': { const t = { id: 'tab-' + (++st.seq), nome: '', faixas: [{ min: 0, valor: 0 }] }; ui.rascFaixa = { t, orig: JSON.stringify(t), novo: true }; ui.gaveta = { tipo: 'faixa', id: t.id }; break; }
      case 'excluir-tabela': {
        const t0 = st.tabelas.find(x => x.id === id); if (!t0) break;
        const uso = id === 'escalonado' ? [] : N.quemUsaTabela(id);
        if (id !== 'escalonado' && !uso.length && !window.confirm(`Excluir a tabela ${t0.nome}? Nenhum login usa essa tabela.`)) return;
        if (!resultado(N.excluirTabela(id))) return;      // em uso: diz quem usa
        voltarDaGaveta(); salvar(); break;
      }
      case 'excluir-rede': {
        const r0 = st.redes.find(x => x.id === id); if (!r0) break;
        const motivo = N.motivoNaoExcluirRede(id); if (motivo) return toast(motivo);
        const resp = r0.gerencias.includes(r0.responsavel) ? N.gerente(r0.responsavel) : null;
        if (!window.confirm(`Excluir a rede ${r0.nome}?${resp ? ` ${resp.nome} volta a ter prestação individual.` : ''}`)) return;
        if (!resultado(N.excluirRede(id))) return;
        audit('fut_rede_excluida', { rede: r0.nome, id, semana: st.semana.ini });
        voltarDaGaveta(); salvar(); break;
      }
      case 'ok-socio': {
        const c = ui.folha.campos, r = N.addSocio(c.nome, c.pct); if (!resultado(r)) return;
        const soma = st.socios.reduce((t, x) => t + Number(x.pct), 0);
        toast(Math.abs(soma - 100) < 1e-9 ? 'Sócio incluído.' : `Sócio incluído. Os sócios somam ${soma}%: ajuste para dar 100%.`);
        ui.folha = null; salvar(); break;
      }
      case 'rm-socio': {
        const i = Number(v), so = st.socios[i]; if (!so) break;
        if (!window.confirm(`Remover o sócio ${so.nome} (${so.pct}%)? A soma dos sócios precisa voltar a dar 100% para fechar a semana. As semanas já encerradas não mudam.`)) return;
        if (!resultado(N.removerSocio(i), 'Sócio removido.')) return;
        salvar(); break;
      }
      case 'add-conta': {
        const r = raizAtual(), x = r && r.querySelector ? r.querySelector('[data-ft-k="novaConta"]') : null;
        const nome = String((x && x.value) || '').trim();
        if (!nome) return toast('Digite o nome da conta.');
        if (st.contas.includes(nome)) return toast('Essa conta já existe.');
        st.contas.push(nome); break;
      }
      case 'rm-conta': {
        const nome = st.contas[Number(v)]; if (nome === undefined) break;
        const n = N.usoConta(nome);
        if (n && !window.confirm(`Remover a conta ${nome}? Ela tem ${n} lançamento(s) nesta semana: continua aparecendo nos saldos do fechamento.`)) return;
        st.contas.splice(Number(v), 1); break;
      }
      case 'saldo-sinal': { const c = ui.folha && ui.folha.campos; if (!c) break; const t = String(c.valor ?? '').trim(); c.valor = /^[-−]/.test(t) ? t.replace(/^[-−]\s*/, '') : '-' + t; break; }
      case 'saldo-conf': if (ui.folha) ui.folha.campos.conferido = v === 's'; break;
      case 'ok-saldo-guardado': {
        const gid = ui.folha.id, g0 = N.gerente(gid), c = ui.folha.campos; if (!g0) break;
        if (fichaSuja(gid)) return toast('Salve ou desfaça as alterações do cadastro antes de corrigir o saldo.');
        const r = N.setSaldoGuardado(gid, c.valor, !!c.conferido);
        if (!resultado(r, r && r.ok ? (r.mudou ? `Saldo guardado de ${g0.nome}: ${brl(r.para)}${r.conferido ? ' (conferido)' : ' (a conferir)'}.` : 'Nada mudou.') : null)) return;
        if (r.mudou) { audit('fut_saldo_guardado', { gerente: g0.nome, id: gid, de: r.de / 100, para: r.para / 100, conferido: r.conferido, semana: st.semana.ini }); salvar(); }
        ui.folha = null; refazerFicha(gid); break;
      }
      case 'editar-conta': {
        const n = N.usoConta(v);
        if (n) return toast(`A conta ${v} tem ${n} lançamento(s) nesta semana: renomeie depois de começar a próxima semana.`);
        return abrirFolha('conta', v);
      }
      case 'ok-conta': {
        const antigo = ui.folha.id, r = N.renomearConta(antigo, ui.folha.campos.nome);
        if (!resultado(r, r && r.igual ? 'Nada mudou.' : null)) return;
        if (!r.igual) { for (const k of Object.keys(ui.ultimaConta)) if (ui.ultimaConta[k] === antigo) ui.ultimaConta[k] = r.nome; salvar(); }
        ui.folha = null; break;
      }
      default: return;
    }
    if (GRAVA.has(a)) salvar();
    render();
  }

  function aoMudar(e) {
    if (ui.renderDepois) { ui.renderDepois = false; agendar(); }   // conferência chegou enquanto digitava
    const el = e.target;
    if (!el || !el.dataset) return;
    if (el.hasAttribute && el.hasAttribute('data-ft-arquivo')) { const f = el.files && el.files[0]; if (f) importarArquivo(f, false); return; }
    if (el.hasAttribute && el.hasAttribute('data-ft-planilha')) { const f = el.files && el.files[0]; if (f) lerPlanilhaArquivo(f).catch(err => { console.error('[Futebol]', err); toast('Não consegui ler essa planilha.'); }); return; }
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
      if (el.dataset.ftFf === 'nome') { ui.rascFaixa.t.nome = el.value; return agendar(); }
      const [i, k] = el.dataset.ftFf.split('.'), val = lerValor(el.value);
      if (Number.isNaN(val) || val < 0) { toast('Valor inválido.'); return agendar(); }
      ui.rascFaixa.t.faixas[Number(i)][k] = val; return agendar();
    }
    // "Receber vários": a mesma leitura do 'input' (alguns celulares só mandam o 'change')
    if (ui.folha && ui.folha.tipo === 'receberVarios' && /^rv\./.test(el.dataset.ftF || '')) return aoDigitar(e);
    // data do recebimento: o campo de data de alguns celulares só manda o 'change'
    if (ui.folha && el.dataset.ftF === 'data') { marcarFolhaSuja(e); return aoDigitar(e); }   // escolher a data conta como digitar (o voltar / ✕ pergunta antes)
    const c = el.dataset.ftC; if (!c) return;
    if (c === 'valeGer') { ui.valeGer = el.value; return agendar(); }
    if (['sp', 'vale', 'desp', 'socio', 'socioNome', 'msg', 'ajcampo', 'despvalor', 'lembrete'].includes(c)) {
      if (!pode) { toast('Você só tem permissão para ver a Prestação Futebol.'); return agendar(); }
      if (app.ocupado) { toast('Aguarde: terminando de lançar no Financeiro…'); return agendar(); }
    }
    let ok = true;
    if (c === 'sp') { ok = resultado(N.setCampo(el.dataset.ftId, 'semanaPassada', el.value)); if (ok) ui.spEdit = null; }
    else if (c === 'ajcampo') {
      // adiantamento / crédito: o campo tem o TOTAL; 0 ou vazio = remover
      const gid = el.dataset.ftId, campo = el.dataset.ftV, v = lerValor(el.value);
      if (!String(el.value || '').trim() || v === 0) {
        ok = resultado(N.zerarCampo(gid, campo), campo === 'credito' ? 'Crédito removido.' : 'Adiantamento removido.');
      } else ok = resultado(N.setCampo(gid, campo, el.value));
      if (ok) ui.ajEdit = null;
    }
    else if (c === 'despvalor') {
      const r = N.setDespesaValor(el.dataset.ftId, el.dataset.ftV, el.value);
      ok = resultado(r, r && r.voltou ? 'Voltou ao valor do cadastro.' : 'Valor só desta semana. Na semana nova volta ao do cadastro.');
      if (ok) ui.dvEdit = null;
    }
    else if (c === 'vale') {
      if (ui.gaveta && ui.gaveta.valePre) delete ui.gaveta.valePre[el.dataset.ftId + '|' + el.dataset.ftV];   // digitou: vale o que digitou
      ok = resultado(N.aplicarVale(el.dataset.ftId, el.dataset.ftV, el.value));
    }
    else if (c === 'desp') ok = resultado(N.alternarDespesa(el.dataset.ftId, el.dataset.ftV));
    else if (c === 'socio') ok = resultado(N.setSocioPct(Number(el.dataset.ftV), el.value));
    else if (c === 'socioNome') ok = resultado(N.renomearSocio(Number(el.dataset.ftV), el.value));
    else if (c === 'msg') st.mensagemModelo = el.value;
    else if (c === 'lembrete') st.lembreteModelo = el.value;
    else return;
    if (ok) salvar();
    agendar();
  }
  function aoDigitar(e) {
    const el = e.target;
    if (!el || !el.dataset || !N || app.fase !== 'pronto') return;
    if (el.dataset.ftF !== undefined && ui.folha) {
      const k = el.dataset.ftF;
      const mR = ui.folha.tipo === 'receberVarios' ? /^rv\.(on|valor|conta)\.(.+)$/.exec(k) : null;
      if (mR) {                                     // "Receber vários": marcar / valor / conta de uma linha
        const it = ui.folha.campos.rv && ui.folha.campos.rv[mR[2]]; if (!it) return;
        if (mR[1] === 'on') { it.on = !!el.checked; return agendar(); }
        if (mR[1] === 'conta') { it.conta = el.value; return; }
        it.valor = el.value;
        const bt = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-k="rv-botao"]') : null;
        if (bt) bt.textContent = rotuloRv(ui.folha.campos); else agendar();
        return;
      }
      const mL = /^l\.(\d+)\.(nome|valor|abate)$/.exec(k), mP = /^p([gia])\.(\d+)$/.exec(k);
      if (k === 'paba') {                           // prévia da planilha: outra aba
        const a = (ui.folha.campos.abas || [])[Number(el.value)], P = ui.folha.campos.plan;
        if (a && P && a.nome !== P.aba) {
          const atual = ui.folha.campos.abas.find(x => x.nome === P.aba);
          if (atual) atual.plan = P;                  // guarda o que foi marcado / escolhido nesta aba
          if (a.plan) { ui.folha.campos.plan = a.plan; render(); } else montarPlanoDesp(a.linhas, P.origem, a.nome, a.primeira, a.ocultas, a.colunasOcultas);
        }
        return;
      }
      if (mP) {                                     // prévia da planilha: gerente / incluir / desconta
        const P = ui.folha.campos.plan, l = P && P.linhas[Number(mP[2])];
        if (!l) return;
        if (mP[1] === 'g') { l.gidEscolhido = el.value || null; if (l.incluir !== true || dupPlan(l)) delete l.incluir; }
        else if (mP[1] === 'i') l.incluir = !!el.checked;
        else l.abate = !!el.checked;
        return agendar();
      }
      if (mL) {
        const l = (ui.folha.campos.linhas || [])[Number(mL[1])];
        if (l) {
          if (mL[2] === 'valor' && String(l.valor ?? '') !== el.value) delete l.confira;   // mudou o valor: conferido
          l[mL[2]] = mL[2] === 'abate' ? !!el.checked : el.value;
          if (!linhaDespPreenchida(l)) { delete l.confira; delete l.fora; }                  // linha apagada: os avisos da colagem não valem mais
        }
      } else if (k === 'adiant') ui.folha.campos.tipo = el.checked ? 'adiantamento' : 'pagamento';
      else if (k === 'abate') ui.folha.campos.abate = el.checked;
      else if (k === 'data') ui.folha.campos.data = valorData(el);
      else ui.folha.campos[k] = el.value;
      if (k === 'adiant') return agendar();
      const fr = C && C.camada.querySelector ? C.camada.querySelector('[data-ft-frase]') : null;
      if (fr) fr.innerHTML = fraseDaFolha();
      const sn = k === 'valor' && C && C.camada.querySelector ? C.camada.querySelector('[data-ft-sinal]') : null;
      if (sn) sn.innerHTML = chipsSinal(ui.folha.campos.valor);      // "Gerente deve" / "A favor do gerente" seguem o texto
      return;
    }
    const c = el.dataset.ftC;
    if (c === 'busca') { ui.busca = el.value; atualizarLista('semana', listaSemana); }
    else if (c === 'cadBusca') { ui.cadBusca = el.value; atualizarLista('cadastro', listaCadastro); }
    else if (c === 'valeBusca') { ui.valeBusca = el.value; atualizarLista('vales', listaVales); }
  }
  // Busca: troca só a lista ([data-ft-lista]); o campo que está com o foco (e o teclado do celular) fica como está.
  // Sem a lista na tela (outra tela, outra aba do cadastro), redesenha tudo como antes.
  function atualizarLista(tela, fn) {
    const r = ui.tela === tela ? raizAtual() : null;
    const el = r && r.querySelector ? r.querySelector('[data-ft-lista]') : null;
    if (!el || !N) return agendar();
    el.innerHTML = fn(N.calcular());
  }
  // Colar do Excel (várias linhas / colunas) numa caixa de despesa do "+ Ajuste": vira várias despesas
  function aoColar(e) {
    const el = e.target;
    if (!el || !el.dataset || !N || app.fase !== 'pronto' || !ui.folha || ui.folha.tipo !== 'ajuste' || ui.folha.campos.tipo !== 'avulsa') return;
    const m = /^l\.(\d+)\.(nome|valor)$/.exec(el.dataset.ftF || '');
    if (!m) return;
    let txt = '';
    try { txt = (e.clipboardData && e.clipboardData.getData('text/plain')) || ''; } catch (_) { txt = ''; }
    if (!/[\t\n]/.test(txt.trimEnd())) return;     // um texto só: cola normal
    e.preventDefault();
    if (!podeEditar()) return toast('Você só tem permissão para ver a Prestação Futebol.');
    colarLinhasDesp(Number(m[1]), txt);
  }
  function aoTeclar(e) {
    if (e.key !== 'Enter' || !e.target || !e.target.matches || !e.target.matches('input.ft-in')) return;
    const t = e.target;
    if (t.dataset.ftK === 'novaConta') { e.preventDefault(); aoClicar({ target: { closest: () => ({ dataset: { ftA: 'add-conta' } }) } }).catch(err => console.error('[Futebol]', err)); }
    else if (ui.folha && t.closest && t.closest('.ft-folha')) {
      e.preventDefault();
      if (t.dataset.ftF !== undefined) aoDigitar({ target: t });
      // "Receber vários" lança dinheiro de vários gerentes: o Enter só termina o campo, nunca lança
      if (ui.folha.tipo === 'receberVarios') { if (t.blur) t.blur(); return; }
      const mL = /^l\.(\d+)\.(nome|valor)$/.exec(t.dataset.ftF || '');
      const prox = mL && C.camada.querySelector ? C.camada.querySelector(mL[2] === 'nome' ? `[data-ft-k="f-lv${mL[1]}"]` : `[data-ft-k="f-ln${Number(mL[1]) + 1}"]`) : null;
      if (prox && prox.focus) { prox.focus(); return; }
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
  // Teclado do celular: com um campo da folha / gaveta em foco, a folha / gaveta sobe acima do teclado
  // (window.visualViewport), para o botão de confirmar não ficar escondido. Só no celular; ao sair do campo volta ao normal.
  const teclado = { caixa: null, ouvindo: false, baixo: 0 };
  function limparTeclado(cx) { if (cx && cx.style) { cx.style.bottom = ''; cx.style.top = ''; cx.style.maxHeight = ''; } }
  function soltarTeclado() {
    const vv = window.visualViewport;
    limparTeclado(teclado.caixa);
    teclado.caixa = null; teclado.baixo = 0;
    if (teclado.ouvindo && vv && vv.removeEventListener) { vv.removeEventListener('resize', ajustarTeclado); vv.removeEventListener('scroll', ajustarTeclado); }
    teclado.ouvindo = false;
  }
  // o campo com o foco continua visível dentro da área que rola (sem rolar a página)
  function mostrarCampo(el) {
    try {
      const box = el.closest('.ft-folha-corpo, .ft-gaveta-corpo');
      if (!box || !el.getBoundingClientRect) return;
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
      else if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
    } catch (_) { /* sem medida */ }
  }
  // altura do que não rola na gaveta (cabeçalho, topo, rodapé)
  function parteParada(cx) {
    let h = 0;
    for (const f of Array.from(cx.children || [])) if (!(f.classList && f.classList.contains('ft-gaveta-corpo'))) h += Number(f.offsetHeight) || 0;
    return h;
  }
  function ajustarTeclado() {
    const vv = window.visualViewport, ativo = document.activeElement;
    let caixa = null;
    const campo = !!ativo && /^(INPUT|TEXTAREA|SELECT)$/.test(String(ativo.tagName || '').toUpperCase());
    try { caixa = vv && campo && mobile() && ativo.closest ? ativo.closest('.ft-folha, .ft-gaveta') : null; } catch (_) { caixa = null; }
    if (!caixa) { soltarTeclado(); return; }
    if (teclado.caixa !== caixa) { limparTeclado(teclado.caixa); teclado.caixa = caixa; teclado.baixo = 0; }
    if (!teclado.ouvindo && vv.addEventListener) { vv.addEventListener('resize', ajustarTeclado); vv.addEventListener('scroll', ajustarTeclado); teclado.ouvindo = true; }
    const alto = Number(window.innerHeight) || 0, vh = Number(vv.height) || alto, topo = Math.max(0, Number(vv.offsetTop) || 0);
    const folha = !!(caixa.classList && caixa.classList.contains('ft-folha'));
    // com a tela ampliada (pinça) a diferença não é o teclado: não mexe.
    // Gaveta com a parte que não rola alta demais (ficha do gerente: o topo fica parado): encolhida, o campo
    // ficaria atrás do teclado; fica como antes (o próprio celular rola a tela até o campo).
    const baixo = Number(vv.scale) > 1.05 || (!folha && parteParada(caixa) + 60 > vh) ? 0 : Math.max(0, Math.round(alto - vh - topo));
    caixa.style.bottom = baixo ? baixo + 'px' : '';
    if (folha) caixa.style.maxHeight = baixo ? Math.max(160, Math.round(vh - 8)) + 'px' : '';
    else caixa.style.top = baixo && topo ? Math.round(topo) + 'px' : '';
    if (baixo && baixo !== teclado.baixo) mostrarCampo(ativo);
    teclado.baixo = baixo;
  }
  function ligarEventos(el, ehCamada) {
    el.addEventListener('click', e => { aoClicar(e).catch(err => { console.error('[Futebol]', err); toast('Algo deu errado: ' + ((err && err.message) || err)); }); });
    el.addEventListener('change', aoMudar);
    el.addEventListener('input', aoDigitar);
    el.addEventListener('keydown', aoTeclar);
    el.addEventListener('paste', aoColar);
    el.addEventListener('input', marcarFolhaSuja);
    el.addEventListener('paste', marcarFolhaSuja);
    // a conferência do Financeiro não redesenha enquanto alguém digita: redesenha quando sai do campo
    el.addEventListener('focusout', () => { if (ui.renderDepois) setTimeout(() => { if (ui.renderDepois && !campoEmEdicao()) render(); }, 0); });
    if (!ehCamada) { el.addEventListener('dragover', aoArrastar); el.addEventListener('drop', aoSoltar); }
    else {
      // folhas e gavetas: teclado do celular
      el.addEventListener('focusin', ajustarTeclado);
      el.addEventListener('focusout', () => { if (teclado.caixa) setTimeout(ajustarTeclado, 0); });
      // ± e "Gerente deve / A favor do gerente": o campo do valor não perde o foco no toque (o "change" do campo
      // fecharia o ✎ e redesenharia a gaveta antes do toque chegar no botão)
      el.addEventListener('mousedown', e => { if (e.target && e.target.closest && e.target.closest('[data-ft-a="sp-sinal"], [data-ft-a="sinal-ajuste"], [data-ft-a="sinal-liq"]')) e.preventDefault(); });
    }
  }
  // Esc fecha menu / folha / gaveta — só quando uma delas está aberta
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !(ui.menu || ui.folha || ui.gaveta) || !N) return;
    if (ui.menu) { ui.menu = null; render(); }
    else if (ui.folha) { if (fecharFolha()) render(); }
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
    aplicarIntencao();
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
      aplicarIntencao();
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
    // abrir(tela): gancho do roteador · abrir(tela, intencao): vai para a tela (roteador) e aplica a intenção
    abrir: (tela, it) => (it && typeof it === 'object' ? irCom(tela, it) : abrir(tela)),
    recarregar,
    // Resumo do Início (js/futebol/fut-inicio.js), só leitura: cópia do estado da tela enquanto
    // há algo ainda não gravado no banco (ou uma operação de dinheiro em andamento); senão null.
    estadoNaoGravado: () => ((N && app.fase === 'pronto' && !app.empresaMudou && (app.sujo || app.timer || app.salvando || app.ocupado > 0))
      ? { estado: N.exportar(), empresaId: app.empresaId || null, ocupado: app.ocupado > 0 || app.salvando } : null),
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
        if (volta.noTopo) agendarVoltar();       // o roteador já trocou a entrada da sentinela: só esquece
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
  // Foi para o fundo (WhatsApp, outra aba) ou a página vai sair: grava já o que falta, sem conferir o Financeiro.
  // O celular pode descarregar a aba enquanto está no WhatsApp; os 400 ms do salvar() seriam tarde.
  function gravarAoSair() {
    if (app.fase === 'pronto' && N && (app.timer || app.sujo)) salvarAgora(app.motivo || 'usuario');
  }
  // Voltou para esta aba: confere o Financeiro na hora. Foi para o fundo: grava já.
  document.addEventListener('visibilitychange', () => {
    if (!naTela()) { gravarAoSair(); return; }
    if (app.fase === 'pronto' && N && algumaVisivel()) sincronizarQuieto();
  });
  window.addEventListener('pagehide', gravarAoSair);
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
