// ============================================
// PRESTAÇÃO FUTEBOL — BANCO DE DADOS  →  window.FutebolBanco
// - Estado da prestação: fut_estado (um registro por empresa, com versão p/ não sobrescrever)
// - Semanas fechadas: fut_semanas
// - Recebimentos (gerente → empresa): direto no caixa (lancamentos), sem aprovação
// - Pagamentos (empresa → gerente / avulsos): fila de aprovação do Financeiro (pendencias)
// Dentro do módulo o dinheiro é em CENTAVOS; lancamentos/pendencias guardam REAIS.
// Antes de subir este arquivo rode db/futebol-prestacao.sql no Supabase.
// Toda função devolve { ok:true, ... } ou { erro:'mensagem' } e nunca lança erro para a tela,
// menos prestacaoParaFinanceiro (usada pelo Financeiro: erro = "tente novamente").
//
// Empresa fixada: carregarEstado() (ou a 1ª gravação) fixa a empresa da prestação aberta.
// Toda GRAVAÇÃO confere antes se a empresa selecionada (getCompany, que é a mesma em todas as
// abas) ainda é essa; se mudou, devolve { erro, empresaMudou:true } sem gravar nada.
// soltarEmpresa() solta (troca de empresa nesta aba / reinício).
// Gravação antecipada: o app gera o código (novoCodigo) e salva no estado ANTES de mexer no
// caixa/fila; toda tentativa repetida usa o mesmo código (idempotente).
// ============================================
(function () {
  'use strict';
  if (window.__FUT_DADOS_LOADED__) return;
  window.__FUT_DADOS_LOADED__ = true;

  const MODALIDADE = 'FUTEBOL';
  const PREFIXO_PREST = 'FUT:';
  const MSG_SQL = 'Rode o arquivo db/futebol-prestacao.sql no Supabase';
  const MSG_SEM_CONEXAO = 'Sem conexão com o banco. Confira a internet e tente de novo.';
  const MSG_JA_APROVADO = 'Esse pagamento já foi aprovado no Financeiro.';
  const MSG_CONFLITO = 'Outra pessoa alterou a prestação. Recarregue os dados.';
  const MSG_EMPRESA_MUDOU = 'A empresa selecionada mudou (outra aba). Recarregue a página antes de continuar.';
  const TRAVA_CANCELADO = 'CANCELADO:FUT';
  // Mesmo formato de js/financeiro.js (__gerarCodigoOrigem / __gerarCodigoCaixa / __ehCodigoOrigem)
  const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const RE_CODIGO = /^(REC|PAG|MAN)-([A-Z0-9]+)-(\d{3,})-(\d{2})(\d{2})(\d{2})-([A-Z0-9]{4})$/;
  const LOTE = 50;
  const MAX_TOKENS = 20;

  const cacheEmpresa = { nome: null, id: null };
  let fixada = null;            // { id, nome } da empresa cuja prestação está aberta
  const meusTokens = [];        // marcas (__gravacao) das últimas gravações feitas por esta aba

  // ---------- utilidades ----------
  const client = () => window.SupabaseAPI?.client || null;
  const texto = s => String(s ?? '').trim();
  const lista = v => (Array.isArray(v) ? v : []);
  const empresaNome = () => texto(window.getCompany?.()).toUpperCase();
  const centavos = v => Math.round(Number(v) || 0);
  const reais = c => Math.round(Number(c) || 0) / 100;
  const paraCentavos = r => Math.round((Number(r) || 0) * 100);
  const agoraISO = () => new Date().toISOString();
  function hojeISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const ehDataISO = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const dataOuHoje = s => (ehDataISO(String(s || '').slice(0, 10)) ? String(s).slice(0, 10) : hojeISO());
  function usuario() {
    try { return window.__currentUsername?.() || window.UserAuth?.currentUser?.()?.username || 'Sistema'; }
    catch (_) { return 'Sistema'; }
  }
  function dispositivo() { try { return window.__detectDevice?.() || 'desktop'; } catch (_) { return 'desktop'; } }
  function navegador() { try { return window.__uaShort?.() || ''; } catch (_) { return ''; } }
  function novoUid() {
    try { if (typeof window.uid === 'function') return String(window.uid()); } catch (_) {}
    return 'fut_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  }
  function* lotes(itens) { for (let i = 0; i < itens.length; i += LOTE) yield itens.slice(i, i + LOTE); }

  // ---------- erros ----------
  // Tabela que ainda não foi criada (SQL não rodado): PostgREST PGRST205 ou Postgres 42P01
  function ehFaltaTabela(e) {
    if (!e) return false;
    const code = String(e.code || '');
    const msg = [e.message, e.details, e.hint].map(x => String(x || '')).join(' ');
    return code === '42P01' || code === 'PGRST205' ||
      /relation\s+"?[\w.]+"?\s+does not exist/i.test(msg) ||
      /could not find the table/i.test(msg);
  }
  const ehDuplicado = e => !!e && (String(e.code || '') === '23505' || /duplicate key/i.test(String(e.message || '')));
  const ehRede = e => /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(String(e?.message || e || ''));

  function amigavel(msg, extra) {
    const e = new Error(msg);
    e.amigavel = true;
    if (extra) e.extra = extra;
    return e;
  }
  function erroBanco(e, tabela) {
    const x = new Error(texto(e?.message) || 'erro no banco');
    x.code = e?.code; x.details = e?.details; x.hint = e?.hint; x.tabela = tabela;
    return x;
  }
  // Executa a consulta e devolve { data, error } (nunca lança)
  async function tentar(tabela, consulta) {
    try {
      const r = await consulta;
      return { data: r?.data ?? null, error: r?.error ? erroBanco(r.error, tabela) : null };
    } catch (e) {
      return { data: null, error: erroBanco(e, tabela) };
    }
  }
  // Executa a consulta e lança o erro (vira { erro } no seguro())
  async function rodar(tabela, consulta) {
    const r = await tentar(tabela, consulta);
    if (r.error) throw r.error;
    return r;
  }
  function falha(e, oque) {
    if (e?.amigavel) return Object.assign({ erro: e.message }, e.extra || {});
    if (/^fut_/.test(String(e?.tabela || '')) && ehFaltaTabela(e)) return { erro: MSG_SQL, faltaTabela: true };
    if (ehRede(e)) return { erro: MSG_SEM_CONEXAO };
    try { console.error('[FutebolBanco] Erro ao ' + oque + ':', e); } catch (_) {}
    const det = texto(e?.message || e);
    return { erro: 'Não foi possível ' + oque + '.' + (det ? ' (' + det + ')' : '') };
  }
  // Envolve a função pública: qualquer erro vira { erro: 'mensagem' }
  function seguro(oque, fn) {
    return async function () {
      try { return await fn.apply(null, arguments); }
      catch (e) { return falha(e, oque); }
    };
  }

  // ---------- empresa ----------
  // Empresa selecionada agora (getCompany), resolvida para empresas.id (com cache)
  async function empresa() {
    const c = client();
    if (!c) throw amigavel(MSG_SEM_CONEXAO);
    const nome = empresaNome();
    if (!nome) throw amigavel('Escolha a empresa antes de abrir a Prestação Futebol.');
    if (cacheEmpresa.id && cacheEmpresa.nome === nome) return { id: cacheEmpresa.id, nome };
    const { data } = await rodar('empresas', c.from('empresas').select('id, nome'));
    const e = lista(data).find(x => texto(x?.nome).toUpperCase() === nome);
    if (!e || !e.id) throw amigavel('A empresa ' + nome + ' não foi encontrada no cadastro de empresas.');
    cacheEmpresa.nome = nome;
    cacheEmpresa.id = e.id;
    return { id: e.id, nome };
  }
  // Nome usado nos códigos e nas linhas gravadas: o da empresa fixada (se houver)
  const nomeEmpresa = () => (fixada ? fixada.nome : empresaNome());
  function fixar(emp) { if (!fixada && emp && emp.id && emp.nome) fixada = { id: emp.id, nome: emp.nome }; }
  // A empresa selecionada (pode ter sido trocada em outra aba) ainda é a da prestação aberta?
  function conferirEmpresa() {
    if (fixada && empresaNome() !== fixada.nome) throw amigavel(MSG_EMPRESA_MUDOU, { empresaMudou: true });
  }
  // Para GRAVAR: confere a empresa e usa a fixada; sem empresa fixada (1ª vez) resolve a atual
  async function empresaParaGravar() {
    conferirEmpresa();
    if (!fixada) return empresa();
    if (!client()) throw amigavel(MSG_SEM_CONEXAO);
    return { id: fixada.id, nome: fixada.nome };
  }
  // Para LER: a empresa fixada (os dados que estão abertos na tela); sem fixada, a atual
  async function empresaParaLer() {
    if (!fixada) return empresa();
    if (!client()) throw amigavel(MSG_SEM_CONEXAO);
    return { id: fixada.id, nome: fixada.nome };
  }

  // ---------- códigos (mesmos formatos do Financeiro) ----------
  function sufixo() {
    let bytes;
    try {
      bytes = new Uint8Array(4);
      (window.crypto || globalThis.crypto).getRandomValues(bytes);
    } catch (_) {
      bytes = [0, 0, 0, 0].map(() => Math.floor(Math.random() * 256));
    }
    return Array.from(bytes, b => ALFABETO[b % ALFABETO.length]).join('');
  }
  const codEmpresa = emp => String(emp || 'BSX').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'EMP';
  const codData = iso => { const d = dataOuHoje(iso); return d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10); };
  const codRota = nome => { const m = texto(nome).match(/^(\d+)/); return m ? m[1].padStart(3, '0') : '000'; };
  function codigoOrigem(direcao, gerenteNome, data) {
    const emp = nomeEmpresa();
    if (typeof window.__gerarCodigoOrigem === 'function') {
      return window.__gerarCodigoOrigem(direcao, { gerenteNome, data, empresa: emp });
    }
    return [direcao, codEmpresa(emp), codRota(gerenteNome), codData(data), sufixo()].join('-');
  }
  function codigoCaixa() {
    const emp = nomeEmpresa();
    if (typeof window.__gerarCodigoCaixa === 'function') return window.__gerarCodigoCaixa(emp);
    return ['CX', codEmpresa(emp), codData(), sufixo()].join('-');
  }
  function ehCodigo(s) {
    if (typeof window.__ehCodigoOrigem === 'function') return !!window.__ehCodigoOrigem(s);
    return RE_CODIGO.test(String(s || ''));
  }
  const codigoDado = (s, direcao) => (ehCodigo(s) && String(s).startsWith(direcao + '-') ? String(s) : null);

  // Código novo para o app guardar no estado ANTES de lançar (gravação antecipada).
  // Síncrono; mesmo gerador/formato usado aqui dentro. Direção inválida → ''.
  function novoCodigo(direcao, gerenteNome, dataISO) {
    const dir = texto(direcao).toUpperCase();
    if (dir !== 'REC' && dir !== 'PAG') return '';
    const nome = texto(gerenteNome), data = dataOuHoje(dataISO);
    try {
      const cod = codigoOrigem(dir, nome, data);
      if (codigoDado(cod, dir)) return String(cod);
    } catch (_) { /* gerador do Financeiro falhou: usa o formato local */ }
    return [dir, codEmpresa(nomeEmpresa()), codRota(nome), codData(data), sufixo()].join('-');
  }

  async function existe(tabela, coluna, valor) {
    const { data } = await rodar(tabela, client().from(tabela).select(coluna).eq(coluna, valor).limit(1));
    return lista(data).length > 0;
  }
  // Lançamento do caixa com esse código de origem (ou null)
  async function lancamentoDoCodigo(cod) {
    const { data } = await rodar('lancamentos', client().from('lancamentos')
      .select('codigo_origem, codigo_referencia, transaction_id, valor, status, gerente, company, modalidade, created_at, created_by')
      .eq('codigo_origem', cod).limit(1));
    return lista(data)[0] || null;
  }
  const estaNoCaixa = cod => existe('lancamentos', 'codigo_origem', cod);
  const estaNaFila = cod => existe('pendencias', 'uid', cod);
  const temTrava = cod => existe('pendencias_confirmadas', 'uid', cod);

  async function codigoPagamentoLivre(gerenteNome, data) {
    for (let t = 0; t < 5; t++) {
      const cod = codigoOrigem('PAG', gerenteNome, data);
      if (!(await estaNoCaixa(cod)) && !(await estaNaFila(cod)) && !(await temTrava(cod))) return cod;
    }
    throw amigavel('Não consegui gerar um código livre para o pagamento. Tente de novo.');
  }

  // ---------- estado da prestação (fut_estado) ----------
  // Lê a prestação da empresa e FIXA essa empresa (as gravações seguintes só valem para ela).
  // Com empresa fixada e outra selecionada agora (troca em outra aba) → { erro, empresaMudou }.
  async function carregarEstado() {
    conferirEmpresa();
    const emp = fixada ? await empresaParaLer() : await empresa();
    const { data } = await rodar('fut_estado',
      client().from('fut_estado').select('dados, versao').eq('empresa_id', emp.id).limit(1));
    fixar(emp);
    const reg = lista(data)[0];
    if (!reg) return { ok: true, estado: null, versao: 0, empresaId: emp.id };
    let d = reg.dados;
    if (d && typeof d === 'object' && !Array.isArray(d) && '__gravacao' in d) {
      d = Object.assign({}, d);
      delete d.__gravacao;          // marca interna da gravação: não vai para o app
    }
    const vazio = !d || typeof d !== 'object' || Array.isArray(d) || !Object.keys(d).length;
    return { ok: true, estado: vazio ? null : d, versao: Number(reg.versao) || 0, empresaId: emp.id };
  }

  // Só LEITURA (resumo do Início): mesma leitura do carregarEstado, mas NÃO fixa a empresa
  // e não grava nada. Com a prestação já aberta nesta aba, lê a empresa dela.
  async function lerEstado() {
    const emp = await empresaParaLer();
    const { data } = await rodar('fut_estado',
      client().from('fut_estado').select('dados, versao').eq('empresa_id', emp.id).limit(1));
    const reg = lista(data)[0];
    if (!reg) return { ok: true, estado: null, versao: 0, empresaId: emp.id, empresaNome: emp.nome };
    let d = reg.dados;
    if (d && typeof d === 'object' && !Array.isArray(d) && '__gravacao' in d) {
      d = Object.assign({}, d);
      delete d.__gravacao;
    }
    const vazio = !d || typeof d !== 'object' || Array.isArray(d) || !Object.keys(d).length;
    return { ok: true, estado: vazio ? null : d, versao: Number(reg.versao) || 0, empresaId: emp.id, empresaNome: emp.nome };
  }

  // Marca aleatória gravada junto com os dados: reconhece uma gravação nossa cuja resposta se perdeu
  function novoToken() {
    let t = '';
    try { t = (window.crypto || globalThis.crypto).randomUUID(); } catch (_) { /* sem randomUUID */ }
    if (!t) t = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
    meusTokens.push(t);
    if (meusTokens.length > MAX_TOKENS) meusTokens.splice(0, meusTokens.length - MAX_TOKENS);
    return t;
  }
  const comToken = estado => Object.assign({}, estado, { __gravacao: novoToken() });

  // update ... where versao = v (otimista). 0 linhas → conflito
  async function atualizarEstado(emp, estado, v) {
    const { data } = await rodar('fut_estado', client().from('fut_estado')
      .update({ dados: comToken(estado), versao: v + 1, updated_by: usuario() })
      .eq('empresa_id', emp.id).eq('versao', v)
      .select('versao'));
    const reg = lista(data)[0];
    if (!reg) return { conflito: true, erro: MSG_CONFLITO };
    return { ok: true, versao: Number(reg.versao) || v + 1 };
  }

  // Gravação otimista: só grava se ninguém salvou outra versão depois que esta foi carregada.
  // Conflito que é a NOSSA gravação anterior (a resposta se perdeu, mas ela entrou: versão v+1 com
  // uma marca nossa) → grava de novo por cima dela (o estado daqui é mais novo), uma vez só.
  async function salvarEstado(estado, versao) {
    conferirEmpresa();
    if (!estado || typeof estado !== 'object' || Array.isArray(estado)) return { erro: 'Nada para salvar (prestação inválida).' };
    const emp = await empresaParaGravar();
    const v = Number(versao) || 0;
    let r;
    if (v > 0) r = await atualizarEstado(emp, estado, v);
    else {
      // Primeira gravação da empresa
      const ins = await tentar('fut_estado', client().from('fut_estado')
        .insert([{ empresa_id: emp.id, dados: comToken(estado), versao: 1, updated_by: usuario() }])
        .select('versao'));
      if (ins.error && !ehDuplicado(ins.error)) throw ins.error;
      r = ins.error ? { conflito: true, erro: MSG_CONFLITO } : { ok: true, versao: Number(lista(ins.data)[0]?.versao) || 1 };
    }
    if (r.conflito) {
      const lido = await tentar('fut_estado', client().from('fut_estado')
        .select('versao, dados').eq('empresa_id', emp.id).limit(1));
      if (lido.error) {
        if (ehRede(lido.error)) throw lido.error;   // não deu para saber: "sem conexão" (o app tenta de novo)
        return r;
      }
      const reg = lista(lido.data)[0];
      const marca = reg && reg.dados && typeof reg.dados === 'object' ? reg.dados.__gravacao : null;
      if (reg && marca && meusTokens.includes(marca) && Number(reg.versao) === v + 1) {
        r = await atualizarEstado(emp, estado, v + 1);
        if (r.ok) r.recuperado = true;
      }
    }
    if (r.ok) fixar(emp);
    return r;
  }

  // ---------- semanas fechadas (fut_semanas) ----------
  async function arquivarSemana(arquivo) {
    conferirEmpresa();
    const a = (arquivo && typeof arquivo === 'object') ? arquivo : {};
    const uid = texto(a.uid);
    const ini = texto(a.ini).slice(0, 10);
    const fim = texto(a.fim).slice(0, 10);
    if (!uid || !ehDataISO(ini) || !ehDataISO(fim)) return { erro: 'Semana inválida para guardar.' };
    const emp = await empresaParaGravar();
    const linha = { empresa_id: emp.id, uid, ini, fim, rotulo: texto(a.rotulo) || null, dados: a, created_by: usuario() };
    const r = await tentar('fut_semanas', client().from('fut_semanas')
      .upsert([linha], { onConflict: 'empresa_id,uid' })
      .select('uid'));
    if (r.error) {
      if (ehDuplicado(r.error)) return { erro: 'Já existe outra semana guardada começando em ' + ini.split('-').reverse().join('/') + '.' };
      throw r.error;
    }
    return { ok: true, uid };
  }

  // Lista leve (sem o JSON inteiro). Devolve um array (mais recente primeiro) que também
  // tem .ok = true e .semanas (o mesmo conteúdo), para servir aos dois jeitos de usar.
  async function listarSemanas() {
    const emp = await empresaParaLer();
    const { data } = await rodar('fut_semanas', client().from('fut_semanas')
      .select('uid, ini, fim, rotulo, saldoReal:dados->relatorios->fechamento->saldoReal')
      .eq('empresa_id', emp.id)
      .order('ini', { ascending: false })
      .limit(500));
    const semanas = lista(data).map(r => {
      const s = r?.saldoReal;
      const n = (s === null || s === undefined || s === '') ? null : Number(s);
      return {
        uid: r.uid, ini: texto(r.ini).slice(0, 10), fim: texto(r.fim).slice(0, 10),
        rotulo: r.rotulo || '', saldoReal: Number.isFinite(n) ? n : null
      };
    });
    const res = semanas.slice();
    res.ok = true;
    res.semanas = semanas;
    return res;
  }

  async function carregarSemana(uid) {
    const id = texto(uid);
    if (!id) return { erro: 'Semana não informada.' };
    const emp = await empresaParaLer();
    const { data } = await rodar('fut_semanas', client().from('fut_semanas')
      .select('uid, ini, fim, rotulo, dados').eq('empresa_id', emp.id).eq('uid', id).limit(1));
    const r = lista(data)[0];
    if (!r) return { erro: 'Essa semana não foi encontrada no banco.' };
    const dados = (r.dados && typeof r.dados === 'object' && !Array.isArray(r.dados)) ? r.dados : {};
    const arquivo = Object.assign({}, dados, {
      uid: r.uid, ini: texto(r.ini).slice(0, 10), fim: texto(r.fim).slice(0, 10), rotulo: r.rotulo || dados.rotulo || ''
    });
    return { ok: true, arquivo };
  }

  // ---------- caixa (lancamentos) ----------
  function linhaCaixa({ codigo, cx, gerente, valorCent, status, categoria, data, ref, company }) {
    const quem = usuario(), disp = dispositivo();
    return {
      uid: novoUid(),
      transaction_id: cx,
      codigo_origem: codigo,
      codigo_referencia: ref || null,
      gerente,
      valor: reais(valorCent),
      status,
      forma: 'PIX',
      categoria,
      modalidade: MODALIDADE,
      data,
      company: company || nomeEmpresa(),
      device: disp,
      user_agent: navegador(),
      originator_user: quem,
      originator_at: agoraISO(),
      originator_device: disp
    };
  }

  // Grava no caixa pelo SupabaseAPI.lancamentos.create (idempotente por codigo_origem).
  // codigoFixo = o código que o app já guardou (tentativa de novo): se já está no caixa, está feito.
  // ehNosso(cod) confere se a linha que já existe com o código fixo é mesmo esta (e não outra que
  // pegou o mesmo código por coincidência); se não for, o nosso nunca entrou com ele → código novo.
  // tentativa.codigo = último código tentado (vai junto no erro).
  async function gravarNoCaixa(montar, { codigo, codigoFixo, gerarCodigo, ehNosso, tentativa }) {
    const api = window.SupabaseAPI?.lancamentos;
    if (!api || typeof api.create !== 'function') {
      throw amigavel('O Financeiro ainda não carregou. Espere alguns segundos e tente de novo.');
    }
    let cod = codigo, fixo = !!codigoFixo, trocado = false;
    for (let t = 0; t < 5; t++) {
      if (tentativa) tentativa.codigo = cod;
      const cx = codigoCaixa();
      const linha = montar(cod, cx);
      const r = await api.create(linha);
      if (!r || !r.__jaExistia) return { codigo: cod, transactionId: r?.transaction_id || cx, trocado };
      if (r.codigo_origem === cod) {
        if (fixo) {
          if (!ehNosso || await ehNosso(cod)) return { codigo: cod, transactionId: r.transaction_id || null, jaExistia: true, trocado };
          fixo = false; trocado = true;
        }
        cod = gerarCodigo();   // código repetido por acaso: gera outro
      }
      // senão o código do caixa (CX) é que já existia: tenta com outro
    }
    throw amigavel('Não consegui gerar um código livre no caixa. Tente de novo.');
  }
  const mesmoTexto = (a, b) => texto(a).toUpperCase() === texto(b).toUpperCase();
  // A linha do caixa é ESTE recebimento do Futebol? (regra única do lancarRecebimento e do
  // statusRecebimentos, para os dois nunca discordarem sobre o mesmo código): recebimento do Futebol
  // desta empresa, do mesmo gerente ou do mesmo valor (o Financeiro pode ter corrigido um dos dois).
  function recebimentoNosso(l, empNome, gerente, valorCent) {
    if (!l || !mesmoTexto(l.status, 'RECEBIDO') || !mesmoTexto(l.modalidade, MODALIDADE) || !mesmoTexto(l.company, empNome)) return false;
    const g = texto(gerente), v = centavos(valorCent);
    if (!g && !(v > 0)) return true;
    return (!!g && mesmoTexto(l.gerente, g)) || (v > 0 && paraCentavos(l.valor) === v);
  }
  // Linha do Futebol desta empresa (é a que estornarRecebimento desfaria); de outro módulo não conta
  const linhaDoFutebol = (l, empNome) => !!l && mesmoTexto(l.modalidade, MODALIDADE) && mesmoTexto(l.company, empNome);
  // Erro com o código tentado (o app guarda e tenta de novo com ele)
  function erroComCodigo(res, tentativa) {
    if (res && res.erro && tentativa && tentativa.codigo && !res.codigo) res.codigo = tentativa.codigo;
    return res;
  }

  // Recebimento e estorno entram direto no caixa (sem passar pela fila do Financeiro): recarrega a lista do
  // caixa desta aba com a função do próprio Financeiro (a mesma que a Análise de gerente usa), para o
  // lançamento aparecer no Financeiro sem precisar recarregar a página. Agrupa vários lançamentos seguidos.
  let timerCaixa = null;
  function atualizarCaixaFinanceiro() {
    try {
      if (typeof window.carregarFinanceiroSupabase !== 'function') return;
      clearTimeout(timerCaixa);
      timerCaixa = setTimeout(() => {
        timerCaixa = null;
        try {
          const p = window.carregarFinanceiroSupabase();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) { /* Financeiro indisponível: aparece na próxima carga */ }
      }, 600);
    } catch (_) {}
  }

  // Recebimento do gerente: entra direto no caixa (regra do usuário: recebimento não precisa de aprovação).
  // O app manda o código que já guardou (codigo); repetir com ele não duplica.
  async function lancarRecebimento(args) {
    const a = (args && typeof args === 'object') ? args : {};
    const fixo = codigoDado(a.codigo, 'REC');
    const tentativa = { codigo: fixo };
    try {
      const res = await lancarRecebimentoAgora(a, fixo, tentativa);
      if (res && res.ok) atualizarCaixaFinanceiro();
      return erroComCodigo(res, tentativa);
    } catch (e) {
      return erroComCodigo(falha(e, 'lançar o recebimento no caixa'), tentativa);
    }
  }
  async function lancarRecebimentoAgora(a, fixo, tentativa) {
    conferirEmpresa();
    const valorCent = centavos(a.valorCent);
    if (!(valorCent > 0)) return { erro: 'Informe um valor maior que zero.' };
    const gerente = texto(a.gerenteNome) || texto(a.descricao) || 'Futebol';
    const conta = texto(a.conta);
    const data = dataOuHoje(a.data);
    const emp = await empresaParaGravar();
    const gerar = () => codigoOrigem('REC', gerente, data);
    const categoria = 'Futebol (ENTRADA)' + (conta ? ' · ' + conta : '');
    // Mesmo recebimento: recebimento do Futebol desta empresa, do mesmo gerente ou do mesmo valor
    // (o Financeiro pode ter corrigido um dos dois)
    const ehNosso = async cod => recebimentoNosso(await lancamentoDoCodigo(cod), emp.nome, gerente, valorCent);
    const r = await gravarNoCaixa(
      (codigo, cx) => linhaCaixa({ codigo, cx, gerente, valorCent, status: 'RECEBIDO', categoria, data, company: emp.nome }),
      { codigo: fixo || gerar(), codigoFixo: !!fixo, gerarCodigo: gerar, ehNosso, tentativa });
    const res = { ok: true, codigo: r.codigo, transactionId: r.transactionId };
    if (r.jaExistia) res.jaExistia = true;
    if (r.trocado) { res.codigoTrocado = true; res.codigoPedido = fixo; }
    return res;
  }

  // Desfaz um recebimento que já está no caixa: lança a saída do mesmo valor, ligada ao código original.
  // codigo (opcional) = código PAG do estorno que o app já guardou: repetir com ele não estorna 2 vezes.
  async function estornarRecebimento(args) {
    const a = (args && typeof args === 'object') ? args : {};
    const fixo = codigoDado(a.codigo, 'PAG');
    const tentativa = { codigo: fixo };
    try {
      const res = await estornarAgora(a, fixo, tentativa);
      if (res && res.ok && !res.naoEstavaNoCaixa) atualizarCaixaFinanceiro();
      return erroComCodigo(res, tentativa);
    } catch (e) {
      return erroComCodigo(falha(e, 'estornar o recebimento no caixa'), tentativa);
    }
  }
  async function estornarAgora(a, fixo, tentativa) {
    conferirEmpresa();
    const original = texto(a.codigoOriginal);
    if (!original) return { erro: 'Falta o código do recebimento para estornar.' };
    const emp = await empresaParaGravar();
    const c = client();
    const { data: achados } = await rodar('lancamentos', c.from('lancamentos')
      .select('codigo_origem, valor, status, gerente, modalidade, company').eq('codigo_origem', original).eq('company', emp.nome).limit(1));
    const orig = lista(achados)[0];
    // Não está no caixa (nunca entrou ou foi apagado lá): não há o que estornar
    if (!orig) return { ok: true, codigo: null, transactionId: null, valorCent: 0, naoEstavaNoCaixa: true };
    // O código é de um lançamento de OUTRO módulo (JB / Video Game): o recebimento do Futebol nunca entrou
    // com ele (o lancarRecebimento teria trocado o código) → nada nosso para estornar; nunca mexe na linha deles
    if (!linhaDoFutebol(orig, emp.nome)) return { ok: true, codigo: null, transactionId: null, valorCent: 0, naoEstavaNoCaixa: true, outroLancamento: true };
    if (texto(orig.status).toUpperCase() !== 'RECEBIDO') return { erro: 'Esse código não é de um recebimento; não dá para estornar.' };
    // Já estornado antes (tentativa repetida, com este código ou outro): não estorna duas vezes
    const { data: feitos } = await rodar('lancamentos', c.from('lancamentos')
      .select('codigo_origem, transaction_id, valor')
      .eq('codigo_referencia', original).eq('modalidade', MODALIDADE).eq('status', 'PAGO').eq('company', emp.nome).limit(1));
    const feito = lista(feitos)[0];
    if (feito) {
      return { ok: true, codigo: feito.codigo_origem || null, transactionId: feito.transaction_id || null,
               valorCent: paraCentavos(feito.valor), jaExistia: true };
    }
    // Estorna o valor que está no caixa (o Financeiro pode ter corrigido)
    const valorCent = paraCentavos(orig.valor) || centavos(a.valorCent);
    if (!(valorCent > 0)) return { erro: 'Valor do recebimento inválido para estornar.' };
    const gerente = texto(a.gerenteNome) || texto(orig.gerente) || 'Futebol';
    const conta = texto(a.conta);
    const data = dataOuHoje(a.data);
    const gerar = () => codigoOrigem('PAG', gerente, data);
    const categoria = 'Futebol (ESTORNO)' + (conta ? ' · ' + conta : '');
    // Linha que já existe com o código fixo só conta se for o estorno DESTE recebimento
    const ehNosso = async cod => {
      const l = await lancamentoDoCodigo(cod);
      return !!l && texto(l.codigo_referencia) === original && mesmoTexto(l.status, 'PAGO') &&
        mesmoTexto(l.modalidade, MODALIDADE) && mesmoTexto(l.company, emp.nome);
    };
    const r = await gravarNoCaixa(
      (codigo, cx) => linhaCaixa({ codigo, cx, gerente, valorCent, status: 'PAGO', categoria, data, ref: original, company: emp.nome }),
      { codigo: fixo || gerar(), codigoFixo: !!fixo, gerarCodigo: gerar, ehNosso, tentativa });
    const res = { ok: true, codigo: r.codigo, transactionId: r.transactionId, valorCent };
    if (r.jaExistia) res.jaExistia = true;
    if (r.trocado) { res.codigoTrocado = true; res.codigoPedido = fixo; }
    return res;
  }

  // Situação de recebimentos no caixa (para o app conferir os que ficaram 'pendente'/'erro' e os
  // estornos que não terminaram). Só desta empresa.
  //  detalhes[codigo] = { gerenteNome, valorCent } (o recebimento que o app espera): noCaixa só se a linha
  //    com esse código é ESTE recebimento — a mesma regra do lancarRecebimento (repetir o lançamento com o
  //    código responderia "já existia"; se não for nosso, ele lançaria com outro código).
  //  sem detalhes: noCaixa = há linha do Futebol desta empresa com esse código (a que o estorno desfaria);
  //    linha de outro módulo (JB / Video Game) com o mesmo código não conta.
  //  estornado = há estorno (PAGO do Futebol) ligado a ele por codigo_referencia.
  async function statusRecebimentos(codigos, detalhes) {
    const cods = [...new Set(lista(codigos).map(texto).filter(Boolean))];
    const det = (detalhes && typeof detalhes === 'object') ? detalhes : {};
    const status = {};
    if (!cods.length) return { ok: true, status };
    const emp = await empresaParaLer();
    const c = client();
    const noCaixa = new Set(), estornos = new Map();
    for (const parte of lotes(cods)) {
      const { data } = await rodar('lancamentos', c.from('lancamentos')
        .select('codigo_origem, status, modalidade, company, gerente, valor').in('codigo_origem', parte).eq('company', emp.nome));
      lista(data).forEach(r => {
        const cod = texto(r && r.codigo_origem);
        const d = Object.prototype.hasOwnProperty.call(det, cod) && det[cod] && typeof det[cod] === 'object' ? det[cod] : null;
        if (d ? recebimentoNosso(r, emp.nome, d.gerenteNome, d.valorCent) : linhaDoFutebol(r, emp.nome)) noCaixa.add(cod);
      });
    }
    for (const parte of lotes(cods)) {
      const { data } = await rodar('lancamentos', c.from('lancamentos')
        .select('codigo_origem, codigo_referencia').in('codigo_referencia', parte)
        .eq('modalidade', MODALIDADE).eq('status', 'PAGO').eq('company', emp.nome));
      lista(data).forEach(r => { if (r.codigo_referencia && !estornos.has(r.codigo_referencia)) estornos.set(r.codigo_referencia, r.codigo_origem || ''); });
    }
    for (const cod of cods) {
      const s = { noCaixa: noCaixa.has(cod), estornado: estornos.has(cod) };
      if (s.estornado) s.estornoCodigo = estornos.get(cod);
      status[cod] = s;
    }
    return { ok: true, status };
  }

  // ---------- fila de aprovação (pendencias) ----------
  function atualizarFilaFinanceiro() {
    try {
      const p = window.__getPendenciasAsync?.();
      const desenhar = () => { try { window.renderFinPendencias?.(); } catch (_) { /* tela do Financeiro fechada */ } };
      if (p && typeof p.then === 'function') p.then(desenhar, () => {});
      else desenhar();
    } catch (_) {}
  }

  // Mesmas colunas de PendenciasAPI.create (js/financeiro.js), para quando ele não estiver carregado
  function payloadPendencia(it) {
    const p = {
      uid: it.uid, alt_uid: null,
      gerente: it.gerenteNome || '', gerente_id: it.gerenteId || null,
      valor_original: Number(it.valorOriginal) || 0,
      valor_confirm: Number(it.valorConfirm || it.valorOriginal) || 0,
      forma: it.forma || 'PIX',
      data: it.data,
      info: it.info || '', prestacao_id: it.prestId,
      tipo_caixa: it.tipoCaixa,
      status: 'PENDENTE', edited: false, company: it.company,
      modalidade: it.modalidade
    };
    if (it.originator_user) p.originator_user = it.originator_user;
    if (it.originator_at) p.originator_at = it.originator_at;
    if (it.originator_device) p.originator_device = it.originator_device;
    return p;
  }

  async function criarPendencia(item) {
    const inserir = async it => {
      if (typeof window.PendenciasAPI?.create === 'function') { await window.PendenciasAPI.create(it); return; }
      await rodar('pendencias', client().from('pendencias').insert([payloadPendencia(it)]));
    };
    try {
      await inserir(item);
    } catch (e) {
      if (ehDuplicado(e) && await estaNaFila(item.uid)) return;   // já entrou na fila (clique repetido)
      // gerente_id pode ser uuid no banco; o id do gerente do Futebol é texto → grava sem ele
      if (item.gerenteId && (String(e?.code || '') === '22P02' || /uuid/i.test(String(e?.message || '')))) {
        await inserir(Object.assign({}, item, { gerenteId: null }));
        return;
      }
      throw e;
    }
  }

  // Já aprovado no Financeiro (tem lançamento no caixa): valor = o do caixa (quem aprovou pode ter editado)
  const jaAprovado = l => ({ erro: MSG_JA_APROVADO, aprovado: true, valorCent: paraCentavos(l.valor), em: l.created_at || null, por: l.created_by || '' });

  // Pagamento ao gerente / avulso: vai para "PAGAMENTOS PENDENTES" do Financeiro (precisa de aprovação)
  async function enviarPagamento(args) {
    conferirEmpresa();
    const a = (args && typeof args === 'object') ? args : {};
    const valorCent = centavos(a.valorCent);
    if (!(valorCent > 0)) return { erro: 'Informe um valor maior que zero.' };
    const descricao = texto(a.descricao);
    const gerenteNome = texto(a.gerenteNome) || descricao || 'Futebol';
    const conta = texto(a.conta);
    const data = dataOuHoje(a.data);
    const emp = await empresaParaGravar();
    let codigo = codigoDado(a.codigo, 'PAG');
    if (codigo) {   // tentativa de novo com o mesmo código
      const l = await lancamentoDoCodigo(codigo);
      if (l) return jaAprovado(l);
      if (await estaNaFila(codigo)) return { ok: true, codigo, jaExistia: true };
      if (await temTrava(codigo)) codigo = null;   // recusado/cancelado no Financeiro: vai com código novo
    }
    if (!codigo) codigo = await codigoPagamentoLivre(gerenteNome, data);
    const valor = reais(valorCent);
    await criarPendencia({
      uid: codigo, altUID: null,
      prestId: PREFIXO_PREST + emp.id,
      gerenteId: texto(a.gerenteId) || null,
      gerenteNome,
      data,
      valorOriginal: valor,
      valorConfirm: valor,
      info: ['Futebol', descricao || gerenteNome, conta].filter(Boolean).join(' · '),
      forma: 'PIX',
      tipoCaixa: 'PAGO',
      tipo: 'PAGAR',
      company: emp.nome,
      modalidade: MODALIDADE,
      codigoReferencia: null,
      originator_user: usuario(),
      originator_at: agoraISO(),
      originator_device: dispositivo()
    });
    atualizarFilaFinanceiro();
    return { ok: true, codigo };
  }

  // Tira o pagamento da fila (só se ainda não foi aprovado). Ordem:
  //  (a) já tem lançamento no caixa → aprovado (com o valor do caixa)
  //  (b) grava a TRAVA (pendencias_confirmadas, como o "Descartar" do Financeiro): uma tela do
  //      Financeiro aberta antes não consegue mais aprovar; falhou → erro e NÃO apaga
  //  (c) apaga a linha da fila  (d) confere de novo o caixa (aprovado no mesmo instante?)
  async function cancelarPagamento(codigo) {
    conferirEmpresa();
    const cod = texto(codigo);
    if (!cod) return { erro: 'Falta o código do pagamento.' };
    const emp = await empresaParaGravar();
    const c = client();
    const prestId = PREFIXO_PREST + emp.id;
    const l = await lancamentoDoCodigo(cod);
    if (l) return jaAprovado(l);
    // Na fila, mas de outro módulo/empresa: não é do Futebol → não trava nem apaga
    const { data: naFila } = await rodar('pendencias', c.from('pendencias')
      .select('uid, prestacao_id').eq('uid', cod).limit(5));
    if (lista(naFila).some(p => texto(p.prestacao_id) !== prestId)) return { ok: true };
    await rodar('pendencias_confirmadas', c.from('pendencias_confirmadas')
      .upsert([{ uid: cod, company: emp.nome, confirmed_by: TRAVA_CANCELADO }], { onConflict: 'uid' }));
    await rodar('pendencias', c.from('pendencias').delete()
      .eq('uid', cod).eq('prestacao_id', prestId));
    const l2 = await lancamentoDoCodigo(cod);
    if (l2) return jaAprovado(l2);
    atualizarFilaFinanceiro();
    return { ok: true };
  }

  // Situação de cada código no Financeiro:
  //  aprovado = já tem lançamento no caixa (valor = o do caixa; quem aprovou pode ter editado)
  //  recusado = tem trava (pendencias_confirmadas) sem lançamento → descartado no Financeiro
  //  pendente = ainda está na fila · sumiu = não está em lugar nenhum
  async function statusPagamentos(codigos) {
    const cods = [...new Set(lista(codigos).map(texto).filter(Boolean))];
    const status = {};
    if (!cods.length) return { ok: true, status };
    await empresaParaLer();
    const c = client();
    const fila = new Map(), travas = new Map(), caixa = new Map();
    // A ordem importa: fila → travas → caixa. O Financeiro grava o lançamento ANTES da trava,
    // então uma trava lida aqui sem lançamento (lido depois) é mesmo descarte.
    for (const parte of lotes(cods)) {
      const { data } = await rodar('pendencias', c.from('pendencias')
        .select('uid, valor_original, valor_confirm, data').in('uid', parte));
      lista(data).forEach(r => fila.set(r.uid, r));
    }
    for (const parte of lotes(cods)) {
      const { data } = await rodar('pendencias_confirmadas', c.from('pendencias_confirmadas')
        .select('uid, confirmed_by').in('uid', parte));
      lista(data).forEach(r => travas.set(r.uid, r.confirmed_by || ''));
    }
    for (const parte of lotes(cods)) {
      const { data } = await rodar('lancamentos', c.from('lancamentos')
        .select('codigo_origem, valor, status, created_at, created_by').in('codigo_origem', parte));
      lista(data).forEach(r => { if (!caixa.has(r.codigo_origem)) caixa.set(r.codigo_origem, r); });
    }
    for (const cod of cods) {
      const l = caixa.get(cod), p = fila.get(cod);
      if (l) status[cod] = { status: 'aprovado', valorCent: paraCentavos(l.valor), em: l.created_at || null, por: l.created_by || '' };
      else if (travas.has(cod)) status[cod] = { status: 'recusado', valorCent: null, em: null, por: travas.get(cod) || '' };
      else if (p) status[cod] = { status: 'pendente', valorCent: paraCentavos(p.valor_original), em: null, por: '' };
      else status[cod] = { status: 'sumiu', valorCent: null, em: null, por: '' };
    }
    return { ok: true, status };
  }

  // ---------- ponte com o Financeiro (confirmação de pagamento) ----------
  // Pagamentos do Futebol que o Financeiro deve considerar ATIVOS, no formato que
  // __localizarCodigoNaPrestacao lê ({ codigos:[{codigo, valor}] } por pagamento):
  //  - item aguardando aprovação (st.pendentes, status 'pendente' ou aprovado esperando a semana nova)
  //  - pagamento avulso enviado (pago 'pendente') ou já aprovado (pago true)
  //  - baixa de saída já aprovada (st.baixas): continua ativa para a conferência que o Financeiro
  //    faz logo depois de gravar não desfazer um lançamento que o Futebol já aplicou
  // Recusado ou cancelado (saiu do estado) NÃO entra → o Financeiro retira a pendência.
  // Sem "id" nem "codigo" no pagamento: assim o Financeiro não procura formato antigo.
  function pagamentosAtivos(estado) {
    const st = (estado && typeof estado === 'object') ? estado : {};
    const ini = texto(st.semana?.ini).slice(0, 10);
    const dia = s => texto(s).slice(0, 10) || ini;
    const vistos = new Set();
    const out = [];
    const add = (codigo, valorCent, data, extra) => {
      if (typeof codigo !== 'string' || !codigo || vistos.has(codigo)) return;
      vistos.add(codigo);
      const valor = reais(valorCent);
      out.push(Object.assign({ forma: 'DIVIDA_PAGA', valor, data, codigos: [{ codigo, valor }] }, extra));
    };
    const pend = (st.pendentes && typeof st.pendentes === 'object') ? st.pendentes : {};
    for (const cobId of Object.keys(pend)) {
      for (const it of lista(pend[cobId])) {
        if (!it || !(it.status === 'pendente' || it.aprovadoAguardando)) continue;
        add(it.codigo, it.valor, dia(it.criadoEm), {
          origem: 'cobranca', cobId, obs: texto(it.conta), situacao: it.aprovadoAguardando ? 'aprovado' : 'pendente'
        });
      }
    }
    for (const a of lista(st.avulsos)) {
      if (!a || a.tipo !== 'saida') continue;
      if (!(a.pago === 'pendente' || a.pago === true || a.aprovadoAguardando)) continue;
      add(a.codigo, a.valor, dia(a.aprovadoEm || a.criadoEm), {
        origem: 'avulso', avulsoId: a.id, obs: texto(a.descricao), situacao: (a.pago === true || a.aprovadoAguardando) ? 'aprovado' : 'pendente'
      });
    }
    const baixas = (st.baixas && typeof st.baixas === 'object') ? st.baixas : {};
    for (const cobId of Object.keys(baixas)) {
      for (const b of lista(baixas[cobId])) {
        if (!b || b.sentido !== 'saida' || b.tipo === 'adiantamento') continue;
        add(b.codigo, b.valor, dia(b.aprovadoEm), { origem: 'cobranca', cobId, obs: texto(b.conta), situacao: 'aprovado' });
      }
    }
    return out;
  }

  // Chamado por __carregarPrestacaoSalva (js/financeiro.js) para prestacao_id 'FUT:<empresa_id>'.
  // Erro de banco LANÇA (o Financeiro mostra "tente novamente" e não retira a pendência).
  async function prestacaoParaFinanceiro(prestId) {
    const id = String(prestId || '');
    if (!id.startsWith(PREFIXO_PREST)) return null;
    const c = client();
    if (!c) throw new Error('sem conexão');
    const empresaId = id.slice(PREFIXO_PREST.length).trim();
    if (!empresaId) return null;
    const r = await c.from('fut_estado').select('dados').eq('empresa_id', empresaId).limit(1);
    if (r?.error) throw erroBanco(r.error, 'fut_estado');
    const reg = lista(r?.data)[0];
    if (!reg) return null;   // empresa sem prestação do Futebol: nenhum pagamento ativo
    const st = (reg.dados && typeof reg.dados === 'object') ? reg.dados : {};
    const ini = texto(st.semana?.ini).slice(0, 10);
    const fim = texto(st.semana?.fim).slice(0, 10) || ini;
    return { id, ini, fim, gerenteNome: '', pagamentos: pagamentosAtivos(st) };
  }

  window.FutebolBanco = {
    empresaId: seguro('ler a empresa', async () => {
      const e = await empresa();
      return { ok: true, empresaId: e.id, empresaNome: e.nome };
    }),
    carregarEstado: seguro('carregar a prestação', carregarEstado),
    lerEstado: seguro('ler a prestação', lerEstado),
    salvarEstado: seguro('salvar a prestação', salvarEstado),
    arquivarSemana: seguro('guardar a semana fechada', arquivarSemana),
    listarSemanas: seguro('listar as semanas anteriores', listarSemanas),
    carregarSemana: seguro('abrir a semana', carregarSemana),
    lancarRecebimento: seguro('lançar o recebimento no caixa', lancarRecebimento),
    estornarRecebimento: seguro('estornar o recebimento no caixa', estornarRecebimento),
    enviarPagamento: seguro('enviar o pagamento para aprovação', enviarPagamento),
    cancelarPagamento: seguro('cancelar o pagamento', cancelarPagamento),
    statusPagamentos: seguro('ver as aprovações do Financeiro', statusPagamentos),
    statusRecebimentos: seguro('conferir os recebimentos no caixa', statusRecebimentos),
    prestacaoParaFinanceiro,
    codigosAtivos: estado => pagamentosAtivos(estado).map(p => p.codigos[0].codigo),
    ehFaltaTabela,
    novoCodigo,
    // Empresa da prestação aberta ({ id, nome } ou null)
    empresaFixada: () => (fixada ? { id: fixada.id, nome: fixada.nome } : null),
    // Troca de empresa nesta aba / reinício: solta a empresa fixada e limpa o cache
    soltarEmpresa() { fixada = null; cacheEmpresa.nome = null; cacheEmpresa.id = null; },
    limparCache() { cacheEmpresa.nome = null; cacheEmpresa.id = null; }
  };
})();
