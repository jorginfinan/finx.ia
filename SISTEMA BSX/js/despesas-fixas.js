/* ============================================================
   DESPESAS FIXAS DO JB (js/despesas-fixas.js)
   - Despesas que se repetem para um gerente: toda semana, por quinzena (dias 15 e 30)
     ou por dezena (dias 10, 20 e 30). O valor é fixo (R$) ou um % da venda bruta da semana.
   - Ficam na tabela despesas_fixas do Supabase (db/despesas-fixas.sql). Enquanto o SQL não
     for rodado, ficam no localStorage 'despesas_fixas' deste aparelho (como era antes).
   - Na prestação: quadro #dfPainel (entre o Resumo e as Despesas) e gerenciador <dialog id="dfDlg">.
   Script clássico (defer), carregado DEPOIS de js/prestacoes.js.
   Lê e escreve o `prestacaoAtual` de core.js pelo nome (NUNCA window.prestacaoAtual).
   ============================================================ */
(function () {
  'use strict';
  const W = (typeof window !== 'undefined') ? window : globalThis;

  /* ============================================================
     A. REGRAS PURAS (sem DOM; testadas no node: jb-fixas/testes/teste-regras.js)
     ============================================================ */
  const PERIODICIDADES = ['semanal', 'quinzena', 'dezena'];
  const DIAS = { quinzena: [15, 30], dezena: [10, 20, 30] };
  const pad2 = n => String(n).padStart(2, '0');
  const isoDe = (a, m, d) => String(a).padStart(4, '0') + '-' + pad2(m) + '-' + pad2(d);

  function ultimoDia(ano, mes) {
    const a = Number(ano), m = Number(mes);
    if (!Number.isInteger(a) || !Number.isInteger(m) || m < 1 || m > 12) return NaN;
    const d = new Date(2000, m, 0);          // ano neutro para o mês...
    d.setFullYear(a, m, 0);                  // ...e depois o ano certo (evita 0-99 virar 1900+)
    return d.getDate();
  }
  function diaAjustado(ano, mes, dia) { return Math.min(Number(dia), ultimoDia(ano, mes)); }

  // 'AAAA-MM-DD' válido → {a, m, d}; senão null
  function lerISO(s) {
    const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!x) return null;
    const a = +x[1], m = +x[2], d = +x[3];
    if (m < 1 || m > 12 || d < 1 || d > ultimoDia(a, m)) return null;
    return { a, m, d };
  }
  const dataValida = s => !!lerISO(s);

  // Vencimentos de uma despesa fixa dentro do período [ini, fim] (inclusive)
  //   'semanal'  → ['S'] (uma ocorrência por prestação, mesmo sem datas)
  //   'quinzena' → dias 15 e 30 (30 vira o último dia em fevereiro)
  //   'dezena'   → dias 10, 20 e 30
  function vencimentos(periodicidade, ini, fim) {
    if (periodicidade === 'semanal') return ['S'];
    const dias = DIAS[periodicidade];
    if (!dias) return [];
    const a = lerISO(ini), b = lerISO(fim);
    if (!a || !b) return [];
    const i0 = isoDe(a.a, a.m, a.d), f0 = isoDe(b.a, b.m, b.d);
    if (i0 > f0) return [];
    const out = new Set();
    let y = a.a, m = a.m;
    for (let guarda = 0; (y < b.a || (y === b.a && m <= b.m)) && guarda < 1200; guarda++) {
      for (const dia of dias) {
        const x = isoDe(y, m, diaAjustado(y, m, dia));
        if (x >= i0 && x <= f0) out.add(x);
      }
      m++; if (m > 12) { m = 1; y++; }
    }
    return [...out].sort();
  }

  // 1º vencimento DEPOIS de uma data (para "próxima: 20/12"); semanal/sem data → null
  function proximoVencimento(periodicidade, depoisDe) {
    const dias = DIAS[periodicidade];
    if (!dias) return null;
    const p = lerISO(depoisDe);
    if (!p) return null;
    const ref = isoDe(p.a, p.m, p.d);
    let y = p.a, m = p.m;
    for (let k = 0; k < 3; k++) {
      for (const dia of dias) {
        const x = isoDe(y, m, diaAjustado(y, m, dia));
        if (x > ref) return x;
      }
      m++; if (m > 12) { m = 1; y++; }
    }
    return null;
  }

  // Lê dinheiro digitado: "12.500,50", "12500,5", "12500.50", "R$ 1.234,56", "12.500"; vazio → 0; inválido → NaN
  function lerValor(str) {
    if (typeof str === 'number') return Number.isFinite(str) ? str : NaN;
    if (str === null || str === undefined) return 0;
    let s = String(str).replace(/R\$/gi, '').replace(/[\s\u00a0]/g, '');
    if (!s) return 0;
    let neg = false;
    if (s[0] === '-') { neg = true; s = s.slice(1); if (!s) return NaN; }
    let n;
    if (s.includes(',')) {
      const partes = s.split(',');
      if (partes.length !== 2) return NaN;
      const [int, dec] = partes;
      if (int.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(int)) return NaN;
      const ii = int.replace(/\./g, '');
      if (!/^\d*$/.test(ii) || !/^\d*$/.test(dec) || (!ii && !dec)) return NaN;
      n = Number((ii || '0') + '.' + (dec || '0'));
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      n = Number(s.replace(/\./g, ''));          // "12.500" = doze mil e quinhentos
    } else if (/^\d+(\.\d*)?$/.test(s) || /^\.\d+$/.test(s)) {
      n = Number(s);                             // "12500.50"
    } else return NaN;
    if (!Number.isFinite(n)) return NaN;
    return neg ? -n : n;
  }

  // Valor de uma despesa percentual, arredondado ao centavo
  function valorPercentual(base, perc) {
    if (base === null || base === undefined || perc === null || perc === undefined) return 0;
    const b = typeof base === 'string' ? lerValor(base) : Number(base);
    const p = typeof perc === 'string' ? lerValor(perc) : Number(perc);
    if (!Number.isFinite(b) || !Number.isFinite(p) || b < 0 || p < 0) return 0;
    const v = Math.round(Math.round(b * 100) * p / 100) / 100;
    return Number.isFinite(v) ? v + 0 : 0;
  }

  function fmtData(iso) {
    const p = lerISO(iso);
    return p ? pad2(p.d) + '/' + pad2(p.m) : '';
  }
  // 12500.5 → "12.500,50"
  function fmtNum(n, casas) {
    const c = casas === undefined ? 2 : casas;
    const v = Number(n);
    if (!Number.isFinite(v)) return c ? '0,' + '0'.repeat(c) : '0';
    const txt = Math.abs(v).toFixed(c);
    const [i, d] = txt.split('.');
    const neg = v < 0 && Number(txt) !== 0;
    return (neg ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (c ? ',' + d : '');
  }
  // 500 → "R$ 500,00" (espaço comum, igual em qualquer navegador)
  function fmtBRL(n) {
    const s = fmtNum(n, 2);
    return s[0] === '-' ? '-R$ ' + s.slice(1) : 'R$ ' + s;
  }
  // 4 → "4"; 4.5 → "4,5"
  function fmtPerc(p) {
    const v = Number(p);
    if (!Number.isFinite(v)) return '';
    return String(Math.round(v * 1000) / 1000).replace('.', ',');
  }
  // texto para comparar: sem acento, maiúsculo, sem espaços extras
  function normTexto(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().replace(/\s+/g, ' ').trim();
  }
  function hojeISO() {
    const d = new Date();
    return isoDe(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  // Banco (snake_case) ou localStorage (antigo ou novo) → objeto JS
  function normalizar(r) {
    if (!r || typeof r !== 'object') return null;
    // número do banco vem como 800 ou "800.00" (numeric em texto): ponto é decimal; outros textos → lerValor
    const num = x => {
      const v = typeof x === 'string' ? (/^\s*-?\d+(\.\d+)?\s*$/.test(x) ? Number(x) : lerValor(x)) : Number(x);
      return Number.isFinite(v) ? v : 0;
    };
    const tipo = r.tipo === 'percentual' ? 'percentual' : 'fixo';
    let perc = null;
    if (tipo === 'percentual') {
      const p = (r.percentual === null || r.percentual === undefined || r.percentual === '') ? NaN : num(r.percentual);
      perc = p > 0 ? Math.round(p * 1000) / 1000 : 4;
    }
    const txt = x => String(x == null ? '' : x).trim();
    return {
      uid: txt(r.uid != null ? r.uid : r.id),
      gerenteUid: txt(r.gerente_uid != null ? r.gerente_uid : (r.gerenteUid != null ? r.gerenteUid : r.gerenteId)),
      gerenteNome: txt(r.gerente_nome != null ? r.gerente_nome : r.gerenteNome),
      ficha: txt(r.ficha),
      descricao: txt(r.descricao != null && String(r.descricao).trim() !== '' ? r.descricao : r.info),
      tipo,
      valor: Math.round(num(r.valor) * 100) / 100,
      percentual: perc,
      periodicidade: PERIODICIDADES.includes(r.periodicidade) ? r.periodicidade : 'semanal',
      ativo: !(r.ativo === false || r.ativo === 'false'),
      createdAt: r.created_at != null ? r.created_at : (r.createdAt != null ? r.createdAt : null),
      updatedAt: r.updated_at != null ? r.updated_at : (r.updatedAt != null ? r.updatedAt : null)
    };
  }

  function textoQuando(f) {
    const p = f && f.periodicidade;
    if (p === 'quinzena') return 'Quinzena (dias 15 e 30)';
    if (p === 'dezena') return 'Dezena (dias 10, 20 e 30)';
    return 'Toda semana';
  }
  function textoValor(f) {
    if (f && f.tipo === 'percentual') return fmtPerc(f.percentual) + '% da venda bruta';
    return fmtBRL(f ? f.valor : 0);
  }
  // Texto automático da linha na prestação: "SALÁRIO 20/12", "TAXA (4% de R$ 12.500,00)"
  function textoLinha(f, venc, base) {
    let t = String((f && f.descricao) || '').trim();
    if (venc && venc !== 'S') t += ' ' + fmtData(venc);
    if (f && f.tipo === 'percentual' && base !== null && base !== undefined && base !== '' && Number.isFinite(Number(base))) {
      t += ' (' + fmtPerc(f.percentual) + '% de ' + fmtBRL(base) + ')';
    }
    return t;
  }

  const regras = {
    ultimoDia, diaAjustado, dataValida, vencimentos, proximoVencimento, valorPercentual, lerValor,
    fmtData, fmtNum, fmtBRL, fmtPerc, normTexto, hojeISO, normalizar, textoQuando, textoValor, textoLinha
  };
  const R = regras;

  /* ============================================================
     B. DADOS (Supabase, ou localStorage enquanto o SQL não foi rodado)
     ============================================================ */
  const TABELA = 'despesas_fixas';
  const LS_FIXAS = 'despesas_fixas';           // formato antigo do prestacoes.js (+ campos novos)
  const LS_IMPORTADAS = 'DF_IMPORTADAS_V1';    // sem a palavra "despesas" (o sync-manager reage a ela)
  const MSG_SQL = 'Falta rodar o arquivo db/despesas-fixas.sql no Supabase. Até lá, as despesas fixas ficam só neste aparelho.';
  const MSG_REDE = 'Não consegui ler as despesas fixas (sem internet?)';
  const MSG_EMPRESA = 'A empresa foi trocada em outra aba. Aperte F5 antes de mexer nas despesas fixas.';
  const MSG_GRAVAR = 'Não consegui gravar a despesa fixa (sem internet?). Tente de novo.';
  const MSG_DUPLICADA = 'Já existe uma despesa fixa igual para este gerente (mesma ficha e descrição).';
  const MSG_SUMIU = 'Esta despesa fixa foi excluída em outro aparelho. A lista foi atualizada.';
  const VALIDADE_MS = 30000;

  const est = {
    iniciado: false,
    empresaNome: null, empresaId: null,
    modo: null,              // null (ainda não leu) | 'banco' | 'local' | 'erro'
    erroMsg: '',
    fixas: [],               // ativas da empresa (normalizadas)
    carregadoEm: 0, carregando: null,
    prest: { em: 0, lista: null, carregando: null },   // prestações salvas (para "já lançada")
    objPrest: undefined,     // o objeto prestacaoAtual que estamos acompanhando
    ultimas: new Set(),      // ocorrências ("uid|venc") que estavam na prestação no último desenho
    ultGer: '',
    tiradas: new Set(),      // ocorrências que o usuário tirou da prestação (não voltam sozinhas)
    guardadas: new Map(),    // "gerente|uid|venc" → linha que saiu porque o período mudou (volta como estava)
    renderPendente: false,
    salvando: false
  };

  const client = () => (W.SupabaseAPI && W.SupabaseAPI.client) || null;
  const nomeEmpresaAtual = () => {
    try { return String((W.getCompany && W.getCompany()) || 'BSX').trim().toUpperCase(); } catch (_) { return 'BSX'; }
  };
  const usuarioAtual = () => {
    try { const u = W.UserAuth && W.UserAuth.currentUser && W.UserAuth.currentUser(); return (u && (u.nome || u.username)) || ''; }
    catch (_) { return ''; }
  };
  function ehFaltaTabela(e, status) {
    if (!e) return false;
    const code = String(e.code || '');
    if (code === 'PGRST205' || code === '42P01') return true;
    const msg = [e.message, e.details, e.hint].map(x => String(x || '')).join(' ');
    if (/relation\s+"?[\w.]+"?\s+does not exist/i.test(msg) || /could not find the table/i.test(msg)) return true;
    return Number(status) === 404 && /(relation|table)/i.test(msg) && /(does not exist|not find|não existe)/i.test(msg);
  }
  async function consultar(consulta) {
    try {
      const r = await consulta;
      return { data: r && r.data !== undefined ? r.data : null, error: (r && r.error) || null, status: r && r.status };
    } catch (e) { return { data: null, error: e || new Error('erro'), status: 0 }; }
  }
  function auditar(acao, detalhes) {
    try {
      const p = W.AuditLog && typeof W.AuditLog.log === 'function' ? W.AuditLog.log(acao, detalhes || {}) : null;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
  }
  function avisar(msg, tipo, ms) {
    // com o gerenciador aberto, o aviso aparece também dentro dele (o aviso do sistema fica atrás do diálogo)
    try { if (typeof mostrarMsgDlg === 'function') mostrarMsgDlg(msg, tipo, ms); } catch (_) {}
    try { if (typeof W.showNotification === 'function') { W.showNotification(msg, tipo || 'info', ms || 3500); return; } } catch (_) {}
    try { console.log('[DespesasFixas]', msg); } catch (_) {}
  }

  // ---- localStorage ----
  function lerLocal() {
    try { const a = JSON.parse(localStorage.getItem(LS_FIXAS) || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; }
  }
  function gravarLocalTudo(arr) { localStorage.setItem(LS_FIXAS, JSON.stringify(arr)); }
  const daEmpresa = x => !!x && String(x.empresa || '').trim().toUpperCase() === est.empresaNome;
  function lerImportadas() {
    try { const o = JSON.parse(localStorage.getItem(LS_IMPORTADAS) || '{}'); return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; } catch (_) { return {}; }
  }
  function gravarLocal(f) {
    const arr = lerLocal();
    const i = arr.findIndex(x => daEmpresa(x) && String(x.uid != null ? x.uid : x.id) === f.uid);
    const agora = new Date().toISOString();
    const antes = i >= 0 ? arr[i] : null;
    const reg = Object.assign({}, antes || {}, {
      id: f.uid, gerenteId: f.gerenteUid, empresa: est.empresaNome,
      ficha: f.ficha || '', info: f.descricao || '', descricao: f.descricao || '',
      valor: f.tipo === 'fixo' ? Number(f.valor) || 0 : 0,
      tipo: f.tipo, percentual: f.tipo === 'percentual' ? f.percentual : null,
      periodicidade: f.periodicidade, ativo: f.ativo !== false,
      gerenteNome: f.gerenteNome || '',
      createdAt: (antes && antes.createdAt) || f.createdAt || agora, updatedAt: agora
    });
    if (i >= 0) arr[i] = reg; else arr.push(reg);
    gravarLocalTudo(arr);
  }

  // ---- empresa ----
  async function resolverEmpresa() {
    if (!est.empresaNome) est.empresaNome = nomeEmpresaAtual();
    if (est.empresaId) return { id: est.empresaId };
    const c = client();
    if (!c) return { erro: 'rede' };
    const r = await consultar(c.from('empresas').select('id,nome'));
    if (r.error) return { erro: 'rede' };
    const e = (Array.isArray(r.data) ? r.data : []).find(x => String((x && x.nome) || '').trim().toUpperCase() === est.empresaNome);
    if (!e || !e.id) return { erro: 'empresa' };
    est.empresaId = e.id;
    return { id: e.id };
  }

  function paraBanco(f, empresaId, criando) {
    const u = usuarioAtual();
    const row = {
      uid: f.uid, empresa_id: empresaId,
      gerente_uid: f.gerenteUid, gerente_nome: f.gerenteNome || null,
      ficha: f.ficha || '', descricao: f.descricao || '',
      tipo: f.tipo === 'percentual' ? 'percentual' : 'fixo',
      valor: f.tipo === 'percentual' ? 0 : (Math.round((Number(f.valor) || 0) * 100) / 100),
      percentual: f.tipo === 'percentual' ? Number(f.percentual) : null,
      periodicidade: PERIODICIDADES.includes(f.periodicidade) ? f.periodicidade : 'semanal',
      ativo: f.ativo !== false,
      updated_by: u
    };
    if (criando) {
      row.created_by = u;
      if (f.createdAt && !isNaN(Date.parse(f.createdAt))) row.created_at = new Date(f.createdAt).toISOString();
    }
    return row;
  }

  function falhaLeitura(msg) {
    est.modo = 'erro'; est.erroMsg = msg || MSG_REDE; est.fixas = []; est.carregadoEm = 0;
    try { console.warn('[DespesasFixas]', est.erroMsg); } catch (_) {}
  }
  function usarLocal() {
    est.modo = 'local'; est.erroMsg = '';
    est.fixas = lerLocal().filter(daEmpresa).map(normalizar).filter(f => f && f.uid && f.ativo);
    est.carregadoEm = Date.now();
  }
  async function lerDoBanco(empresaId) {
    const r = await consultar(client().from(TABELA).select('*').eq('empresa_id', empresaId).eq('ativo', true));
    if (r.error) return { error: r.error, status: r.status };
    return { lista: (Array.isArray(r.data) ? r.data : []).map(normalizar).filter(f => f && f.uid && f.ativo) };
  }

  // Traz para o banco (uma vez por aparelho e empresa) as fixas que só existiam no localStorage
  async function importarLocais(empresaId) {
    if (nomeEmpresaAtual() !== est.empresaNome) return 0;   // empresa trocada em outra aba: não grava nada
    const locais = lerLocal().filter(x => daEmpresa(x) && (x.uid != null || x.id != null));
    if (!locais.length) return 0;
    const mapa = lerImportadas();
    const ja = new Set((Array.isArray(mapa[est.empresaNome]) ? mapa[est.empresaNome] : []).map(String));
    const cand = locais.filter(x => !ja.has(String(x.uid != null ? x.uid : x.id)));
    if (!cand.length) return 0;
    const c = client();
    const r0 = await consultar(c.from(TABELA).select('uid,gerente_uid,ficha,descricao,ativo').eq('empresa_id', empresaId));
    if (r0.error) return 0;   // tenta de novo na próxima leitura
    const doBanco = Array.isArray(r0.data) ? r0.data : [];
    const noBanco = new Set(doBanco.map(x => String(x && x.uid)));
    // a mesma despesa pode ter sido fixada em outro aparelho (outro uid): a que já está ativa no banco vale; não repete
    const iguais = new Set(doBanco.filter(x => x && !(x.ativo === false || x.ativo === 'false')).map(x => chaveIgual(x.gerente_uid, x.ficha, x.descricao)));
    const enviar = [];
    let repetidas = 0;
    for (const f of cand.map(normalizar)) {
      if (!f || !f.uid || !f.gerenteUid || noBanco.has(f.uid)) continue;
      const k = chaveIgualF(f);
      if (iguais.has(k)) { if (f.ativo) repetidas++; continue; }
      if (f.ativo) iguais.add(k);   // duas iguais no mesmo aparelho: vai só a primeira
      enviar.push(f);
    }
    let n = 0;
    if (enviar.length) {
      const rows = enviar.map(f => paraBanco(f, empresaId, true));
      const r = await consultar(c.from(TABELA).upsert(rows, { onConflict: 'empresa_id,uid', ignoreDuplicates: true }).select('uid'));
      if (r.error) { try { console.warn('[DespesasFixas] importação:', r.error.message || r.error); } catch (_) {} return 0; }
      n = Array.isArray(r.data) ? r.data.length : enviar.length;
    }
    mapa[est.empresaNome] = [...new Set([...ja, ...cand.map(x => String(x.uid != null ? x.uid : x.id))])];
    try { localStorage.setItem(LS_IMPORTADAS, JSON.stringify(mapa)); } catch (_) {}
    const txtRep = repetidas === 1 ? '1 já existia (mesmo gerente, ficha e descrição) e não foi repetida'
                                   : repetidas + ' já existiam (mesmo gerente, ficha e descrição) e não foram repetidas';
    if (n > 0) {
      avisar('Trouxe ' + n + (n === 1 ? ' despesa fixa' : ' despesas fixas') + ' deste aparelho para o banco.' + (repetidas ? ' ' + txtRep[0].toUpperCase() + txtRep.slice(1) + '.' : ''), 'success', 5000);
      auditar('despesa_fixa_importada', { quantidade: n, repetidas, uids: enviar.map(f => f.uid).slice(0, 50), empresa: est.empresaNome });
    } else if (repetidas) {
      avisar('Despesas fixas deste aparelho: ' + txtRep + '.', 'info', 5000);
    }
    return n;
  }

  async function carregarAgora() {
    if (!est.empresaNome) est.empresaNome = nomeEmpresaAtual();
    const emp = await resolverEmpresa();
    if (emp.erro) { falhaLeitura(emp.erro === 'empresa' ? 'A empresa ' + est.empresaNome + ' não foi encontrada no cadastro de empresas.' : MSG_REDE); return; }
    const r = await lerDoBanco(emp.id);
    if (r.error) {
      if (ehFaltaTabela(r.error, r.status)) { usarLocal(); return; }
      falhaLeitura(MSG_REDE); return;
    }
    est.modo = 'banco'; est.erroMsg = ''; est.fixas = r.lista; est.carregadoEm = Date.now();
    const n = await importarLocais(emp.id);
    if (n > 0) { const r2 = await lerDoBanco(emp.id); if (!r2.error) est.fixas = r2.lista; }
  }

  const modoPronto = () => est.modo === 'banco' || est.modo === 'local';

  // Lê a lista (no máximo a cada 30 s, salvo {forcar:true}); depois sincroniza a prestação
  function carregar(opts) {
    const o = opts || {};
    if (est.carregando) return est.carregando;
    if (!o.forcar && modoPronto() && est.carregadoEm && Date.now() - est.carregadoEm < VALIDADE_MS) return Promise.resolve();
    est.carregando = (async () => {
      try { await carregarAgora(); }
      catch (e) { falhaLeitura(MSG_REDE); }
      finally { est.carregando = null; }
      renderTudo();
      await sincronizar('carregou');
    })();
    renderTudo();
    return est.carregando;
  }

  async function gravarFixa(f, criando) {
    if (nomeEmpresaAtual() !== est.empresaNome) return { erro: MSG_EMPRESA };
    if (!modoPronto()) await carregar({ forcar: true });
    if (est.modo === 'local') { gravarLocal(f); return { ok: true }; }
    if (est.modo !== 'banco') return { erro: est.erroMsg || MSG_REDE };
    const emp = await resolverEmpresa();
    if (emp.erro) return { erro: MSG_GRAVAR };
    const c = client();
    // a lista deste aparelho pode estar velha: confere no banco se já existe uma fixa ativa igual (outro aparelho)
    const rd = await consultar(c.from(TABELA).select('uid,ficha,descricao').eq('empresa_id', emp.id).eq('gerente_uid', f.gerenteUid).eq('ativo', true));
    if (rd.error) { try { console.warn('[DespesasFixas] gravar (conferir):', rd.error.message || rd.error); } catch (_) {} return { erro: MSG_GRAVAR }; }
    const k = chaveIgual(f.gerenteUid, f.ficha, f.descricao);
    if ((Array.isArray(rd.data) ? rd.data : []).some(x => x && String(x.uid) !== f.uid && chaveIgual(f.gerenteUid, x.ficha, x.descricao) === k)) {
      return { erro: MSG_DUPLICADA, recarregar: true };
    }
    let r;
    if (criando) {
      r = await consultar(c.from(TABELA).upsert([paraBanco(f, emp.id, true)], { onConflict: 'empresa_id,uid' }).select('*'));
    } else {
      // editar: só muda a fixa se ela ainda estiver ativa (não desfaz a exclusão feita em outro aparelho)
      const row = paraBanco(f, emp.id, false);
      delete row.ativo; delete row.uid; delete row.empresa_id;
      r = await consultar(c.from(TABELA).update(row).eq('empresa_id', emp.id).eq('uid', f.uid).eq('ativo', true).select('uid'));
      if (!r.error && !(Array.isArray(r.data) && r.data.length)) return { erro: MSG_SUMIU, sumiu: true };
    }
    if (r.error) {
      try { console.warn('[DespesasFixas] gravar:', r.error.message || r.error); } catch (_) {}
      return { erro: MSG_GRAVAR };
    }
    return { ok: true };
  }
  async function excluirNoBanco(f) {
    if (nomeEmpresaAtual() !== est.empresaNome) return { erro: MSG_EMPRESA };
    if (est.modo === 'local') { gravarLocal(Object.assign({}, f, { ativo: false })); return { ok: true }; }
    if (est.modo !== 'banco') return { erro: est.erroMsg || MSG_REDE };
    const emp = await resolverEmpresa();
    if (emp.erro) return { erro: MSG_GRAVAR };
    const r = await consultar(client().from(TABELA).update({ ativo: false, updated_by: usuarioAtual() }).eq('empresa_id', emp.id).eq('uid', f.uid));
    if (r.error) return { erro: 'Não consegui excluir a despesa fixa (sem internet?). Tente de novo.' };
    return { ok: true };
  }

  // Prestações salvas (para não lançar o mesmo vencimento duas vezes); cache de 30 s
  function prestacoesSalvas(forcar) {
    const c = est.prest;
    if (!forcar && c.lista && Date.now() - c.em < VALIDADE_MS) return Promise.resolve(c.lista);
    if (c.carregando) return c.carregando;
    c.carregando = (async () => {
      try {
        const arr = typeof W.carregarPrestacoesGlobal === 'function' ? await W.carregarPrestacoesGlobal() : [];
        c.lista = Array.isArray(arr) ? arr : [];
      } catch (_) { c.lista = c.lista || []; }
      c.em = Date.now();
      c.carregando = null;
      return c.lista;
    })();
    return c.carregando;
  }
  function lancadaEm(fixaUid, venc, gid) {
    const editId = W.__prestBeingEdited && W.__prestBeingEdited.id;
    for (const p of (est.prest.lista || [])) {
      if (!p || (editId && p.id === editId) || String(p.gerenteId) !== String(gid)) continue;
      const ds = Array.isArray(p.despesas) ? p.despesas : ((p.dados && p.dados.despesas) || []);
      if (ds.some(d => d && d._despesaFixaId === fixaUid && d._fixaVenc === venc)) return p;
    }
    return null;
  }

  /* ============================================================
     C. LIGAÇÃO COM A PRESTAÇÃO
     ============================================================ */
  const P = () => (typeof prestacaoAtual !== 'undefined' ? prestacaoAtual : null); // let global de core.js
  const $ = id => (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
  const valorDe = id => { const el = $(id); return el ? String(el.value || '').trim() : ''; };
  const editando = () => !!(W.__prestBeingEdited && W.__prestBeingEdited.id);
  const chave = (fid, venc) => fid + '|' + (venc || 'S');
  const vencDaLinha = d => (d && d._fixaVenc) || 'S';
  function novoIdLinha() {
    try { if (typeof uid === 'function') return String(uid()); } catch (_) {}
    return 'd_' + Math.random().toString(36).slice(2, 10);
  }
  const novoUidFixa = () => 'df_' + Math.random().toString(36).slice(2, 10);

  // Ano plausível para uma prestação. Ao digitar a data no teclado o Chrome passa por valores como
  // 0002-12-16 e 0202-12-16 (um 'change' por tecla); esses valores não podem gerar milhares de vencimentos.
  const anoPlausivel = s => { const a = Number(String(s || '').slice(0, 4)); return a >= 2000 && a <= 2100; };
  function contexto() {
    const gid = valorDe('pcGerente'), ini = valorDe('pcIni'), fim = valorDe('pcFim');
    const datasOk = R.dataValida(ini) && R.dataValida(fim) && anoPlausivel(ini) && anoPlausivel(fim) && ini <= fim;
    return { gid, ini, fim, datasOk, editando: editando() };
  }
  // vencimentos da fixa no período da tela (periódica só com datas válidas e plausíveis)
  const vencsNoPeriodo = (f, ctx) => f.periodicidade === 'semanal' ? ['S'] : (ctx.datasOk ? R.vencimentos(f.periodicidade, ctx.ini, ctx.fim) : []);
  const fixasDoGerente = gid => gid ? est.fixas.filter(f => f.ativo && f.gerenteUid === gid) : [];
  const fixaPorUid = id => est.fixas.find(f => f.uid === id) || null;
  // Duas fixas ativas iguais (mesmo gerente + ficha + descrição normalizadas) são a mesma despesa:
  // na prestação, uma linha de qualquer uma delas cumpre a ocorrência das outras (nunca cobra em dobro).
  const chaveIgual = (ger, ficha, desc) => String(ger || '') + '|' + R.normTexto(ficha) + '|' + R.normTexto(desc);
  const chaveIgualF = f => chaveIgual(f.gerenteUid, f.ficha, f.descricao);
  const irmas = f => { const k = chaveIgualF(f); return est.fixas.filter(x => x.ativo && x.uid !== f.uid && chaveIgualF(x) === k); };
  const uidsDoGrupo = f => [f.uid, ...irmas(f).map(x => x.uid)];

  function nomeGerente(gid, reserva) {
    if (!gid) return '';
    const sel = $('pcGerente');
    if (sel && sel.value === gid && sel.selectedIndex >= 0) {
      const t = (sel.options[sel.selectedIndex] || {}).textContent;
      if (t && t.trim() && t.trim() !== 'Selecione') return t.trim();
    }
    const g = (Array.isArray(W.gerentes) ? W.gerentes : []).find(x => String((x && (x.uid || x.id)) || '') === String(gid));
    return (g && g.nome) || reserva || '';
  }

  // Acha a linha que já cumpre a ocorrência (fixa+vencimento). Linha comum com a mesma ficha+descrição
  // (como o sistema evitava duplicar antes) também vale — cada linha comum cumpre só uma ocorrência.
  function acharOcorrencia(lista, f, venc, consumidas) {
    const exata = lista.find(d => d && d._despesaFixaId === f.uid && vencDaLinha(d) === venc);
    if (exata) return exata;
    const ir = irmas(f).map(x => x.uid);
    if (ir.length) {
      const daIrma = lista.find(d => d && ir.includes(d._despesaFixaId) && vencDaLinha(d) === venc);
      if (daIrma) return daIrma;
    }
    const nf = R.normTexto(f.ficha), nd = R.normTexto(f.descricao);
    const ndv = venc !== 'S' ? R.normTexto(f.descricao + ' ' + R.fmtData(venc)) : null;
    const livre = d => d && !d._despesaFixaId && !consumidas.has(d) && R.normTexto(d.ficha) === nf;
    const comum = (ndv && lista.find(d => livre(d) && R.normTexto(d.info) === ndv)) ||
                  lista.find(d => livre(d) && R.normTexto(d.info) === nd);
    if (comum) { consumidas.add(comum); return comum; }
    return null;
  }
  // Situação de cada fixa do gerente no período
  function analisar(ctx, lista) {
    const consumidas = new Set();
    return fixasDoGerente(ctx.gid).map(f => {
      const vencs = vencsNoPeriodo(f, ctx);
      const ocs = vencs.map(v => {
        const linha = acharOcorrencia(lista, f, v, consumidas);
        if (linha) return { v, estado: 'presente', linha };
        const p = v !== 'S' ? lancadaEm(f.uid, v, ctx.gid) : null;
        if (p) return { v, estado: 'lancada', prest: p };
        return { v, estado: 'falta' };
      });
      return { f, vencs, ocs };
    });
  }

  function novaLinha(f, venc, lista, gid) {
    const l = { id: novoIdLinha(), ficha: f.ficha || '', info: '', valor: 0, _despesaFixaId: f.uid, _fixaVenc: venc, _fixaGer: gid };
    if (venc !== 'S') l.data = venc;
    if (f.tipo === 'percentual') {
      l._fixaTipo = 'percentual';
      l._fixaPerc = f.percentual;
      const irma = lista.find(d => d && d._despesaFixaId === f.uid && d._fixaTipo === 'percentual' && d._fixaBase !== undefined && d._fixaBase !== null);
      if (irma) l._fixaBase = irma._fixaBase;
      l.valor = (l._fixaBase !== undefined) ? R.valorPercentual(l._fixaBase, l._fixaPerc) : 0;
    } else {
      l.valor = Number(f.valor) || 0;
    }
    l.info = R.textoLinha(f, venc, l._fixaBase);
    return l;
  }

  const chavesFixa = p => new Set(((p && p.despesas) || []).filter(d => d && d._despesaFixaId).map(d => chave(d._despesaFixaId, vencDaLinha(d))));
  // est.ultGer = último gerente escolhido (o seletor em branco não conta como troca de gerente)
  function marcarUltimas() { est.ultimas = chavesFixa(P()); const g = valorDe('pcGerente'); if (g) est.ultGer = g; }
  // Prestação trocada (salvou e limpou, ou abriu outra para editar): recomeça o acompanhamento
  function conferirIdentidade() {
    const p = P();
    if (p === est.objPrest) return false;
    est.objPrest = p;
    est.tiradas.clear();
    est.guardadas.clear();
    est.prest.em = 0;          // pode ter acabado de salvar: relê as prestações salvas na próxima conferência
    est.ultimas = chavesFixa(p); est.ultGer = valorDe('pcGerente');
    return true;
  }
  // Ocorrência que sumiu da prestação sem ter sido o módulo = o usuário tirou (✕ ou "Limpar"): não volta sozinha
  function detectarTiradas() {
    const gid = valorDe('pcGerente');
    const atual = chavesFixa(P());
    if (gid && gid !== est.ultGer) { est.tiradas.clear(); est.guardadas.clear(); }
    else for (const k of est.ultimas) if (!atual.has(k)) est.tiradas.add(k);
    est.ultimas = atual; if (gid) est.ultGer = gid;
  }
  const chaveGuarda = (gid, fid, venc) => String(gid) + '|' + chave(fid, venc);
  function esquecerGuardadas(fid) { for (const [k, d] of [...est.guardadas]) if (!d || d._despesaFixaId === fid) est.guardadas.delete(k); }

  function redesenharPrestacao() {
    marcarUltimas();
    try { if (typeof pcRender === 'function') pcRender(); } catch (e) { try { console.warn('[DespesasFixas] pcRender:', e); } catch (_) {} }
    try { if (typeof pcSchedule === 'function') pcSchedule({ render: true }); } catch (_) {}
  }

  // Aplica as regras na prestação nova; devolve true se mudou alguma linha
  function aplicar(ctx) {
    const p = P();
    if (!p) return false;
    // seletor de gerente em branco (escolheu "Selecione" ou a lista de gerentes foi refeita): não tira nem põe nada
    if (!ctx.gid) return false;
    const lista0 = Array.isArray(p.despesas) ? p.despesas : [];
    const saiu = [];
    // a) tira ocorrências que não valem mais (outro gerente, fora do período, tipo de período trocado)
    const lista = lista0.filter(d => {
      if (!d || !d._despesaFixaId || !d._fixaGer) return true;
      if (String(d._fixaGer) !== String(ctx.gid)) { saiu.push(d); return false; }
      const venc = vencDaLinha(d);
      if (venc !== 'S' && ctx.datasOk && (venc < ctx.ini || venc > ctx.fim)) {
        // guarda a linha como está (valor mudado à mão, venda bruta): se o período voltar a conter o dia, ela volta igual
        est.guardadas.set(chaveGuarda(ctx.gid, d._despesaFixaId, venc), d);
        saiu.push(d); return false;
      }
      const f = fixaPorUid(d._despesaFixaId);
      if (f && f.gerenteUid === ctx.gid && ((f.periodicidade === 'semanal') !== (venc === 'S'))) { saiu.push(d); return false; }
      return true;
    });
    let mudou = lista.length !== lista0.length;
    // b) inclui o que falta
    for (const a of analisar(ctx, lista)) {
      const grupo = uidsDoGrupo(a.f);
      for (const o of a.ocs) {
        if (o.estado !== 'falta' || grupo.some(u => est.tiradas.has(chave(u, o.v)))) continue;
        // uma fixa igual (do mesmo grupo) pode ter acabado de pôr a linha desta ocorrência
        if (grupo.length > 1 && lista.some(d => d && grupo.includes(d._despesaFixaId) && vencDaLinha(d) === o.v)) continue;
        const kg = chaveGuarda(ctx.gid, a.f.uid, o.v);
        const volta = est.guardadas.get(kg);
        if (volta) { est.guardadas.delete(kg); alinharBase(volta, lista, a.f); lista.push(volta); }
        else lista.push(novaLinha(a.f, o.v, lista, ctx.gid));
        mudou = true;
      }
    }
    if (mudou) p.despesas = lista;
    if (saiu.length) {
      const nomes = saiu.map(d => String(d.info || d.ficha || 'despesa fixa').trim()).slice(0, 4).join(', ');
      avisar((saiu.length === 1 ? 'Saiu da prestação: ' : 'Saíram da prestação: ') + nomes + (saiu.length > 4 ? '…' : '') + '.', 'info', 4000);
    }
    return mudou;
  }

  // Confere a prestação aberta com as despesas fixas (fila: uma de cada vez)
  let filaSync = Promise.resolve();
  function sincronizar(motivo) {
    const vez = filaSync.then(() => sincronizarAgora(motivo)).catch(e => { try { console.warn('[DespesasFixas] sincronizar:', e); } catch (_) {} });
    filaSync = vez;
    return vez;
  }
  async function sincronizarAgora() {
    if (!est.iniciado) return;
    conferirIdentidade();
    if (est.modo === null && !est.carregando) { carregar(); return; }   // carregar() sincroniza no fim
    const ctx0 = contexto();
    if (ctx0.editando || !modoPronto()) { renderPainel(); return; }
    const periodicas = fixasDoGerente(ctx0.gid).some(f => f.periodicidade !== 'semanal' && vencsNoPeriodo(f, ctx0).length);
    if (periodicas) await prestacoesSalvas(false);
    conferirIdentidade();
    const ctx = contexto();
    if (ctx.editando || !modoPronto()) { renderPainel(); return; }
    if (ctx.gid !== ctx0.gid || ctx.ini !== ctx0.ini || ctx.fim !== ctx0.fim) { renderPainel(); return; } // outra conferência já está na fila
    detectarTiradas();
    if (aplicar(ctx)) redesenharPrestacao();
    else renderPainel();
  }

  // Chamado no fim do pcRender (prestacoes.js)
  function aoRenderizar() {
    if (!est.iniciado) return;
    conferirIdentidade();
    detectarTiradas();
    renderPainel();
  }

  // "Pôr na prestação"
  async function porNaPrestacao(fid, venc) {
    const f = fixaPorUid(fid);
    const p = P();
    if (!f || !p) { avisar('Esta despesa fixa não está mais cadastrada.', 'warning'); renderPainel(); return; }
    const ctx = contexto();
    if (!ctx.gid) { avisar('Escolha o gerente primeiro.', 'warning'); return; }
    const lista = Array.isArray(p.despesas) ? p.despesas : (p.despesas = []);
    if (lista.some(d => d && d._despesaFixaId === fid && vencDaLinha(d) === venc)) { renderPainel(); return; }
    lista.push(novaLinha(f, venc, lista, ctx.gid));
    est.tiradas.delete(chave(fid, venc));
    redesenharPrestacao();
  }

  // Venda bruta digitada no quadro → recalcula as linhas percentuais dessa fixa (sem redesenhar o quadro)
  const RE_SUFIXO = /\s\(\d+(?:,\d+)?% de -?R\$ [^)]*\)$/;
  function infoComBase(d, f, base) {
    const atual = String(d.info || '');
    const sufixo = (base !== null && base !== undefined) ? ' (' + R.fmtPerc(d._fixaPerc) + '% de ' + R.fmtBRL(base) + ')' : '';
    if (RE_SUFIXO.test(atual)) return atual.replace(RE_SUFIXO, '') + sufixo;
    if (f) {
      const auto0 = R.textoLinha(Object.assign({}, f, { percentual: d._fixaPerc }), vencDaLinha(d), null);
      if (atual.trim() === auto0.trim()) return auto0 + sufixo;
    }
    return atual;
  }
  // "= R$ 500,00"; com mais de uma linha (ex.: quinzena num período mensal) mostra o total cobrado
  function textoResultado(linhas, reserva) {
    if (!linhas.length) return '= ' + R.fmtBRL(reserva);
    const soma = Math.round(linhas.reduce((t, d) => t + Math.round((Number(d.valor) || 0) * 100), 0)) / 100;
    if (linhas.length === 1) return '= ' + R.fmtBRL(soma);
    return '= ' + R.fmtBRL(soma) + ' (' + linhas.length + ' vencimentos × ' + R.fmtBRL(linhas[0].valor) + ')';
  }
  // linha de fixa percentual que volta para a prestação: usa a mesma venda bruta das outras linhas dessa fixa
  function alinharBase(d, lista, f) {
    if (!d || d._fixaTipo !== 'percentual') return;
    const irma = lista.find(x => x && x !== d && x._despesaFixaId === d._despesaFixaId && x._fixaTipo === 'percentual');
    if (!irma) return;
    const base = (irma._fixaBase !== undefined && irma._fixaBase !== null) ? irma._fixaBase : null;
    if (base === null) delete d._fixaBase; else d._fixaBase = base;
    d.valor = base === null ? 0 : R.valorPercentual(base, d._fixaPerc);
    d.info = infoComBase(d, f, base);
  }
  function aplicarBase(fid, texto) {
    const p = P();
    const painel = $('dfPainel');
    const res = painel && painel.querySelector('[data-df-base-res="' + cssEsc(fid) + '"]');
    const t = String(texto || '').trim();
    const base = t === '' ? null : R.lerValor(t);
    if (base !== null && (!Number.isFinite(base) || base < 0)) { if (res) res.textContent = 'Valor inválido'; return; }
    const f = fixaPorUid(fid);
    const linhas = ((p && p.despesas) || []).filter(d => d && d._despesaFixaId === fid && d._fixaTipo === 'percentual');
    const tbody = $('pcDespesasBody');
    for (const d of linhas) {
      if (base === null) delete d._fixaBase; else d._fixaBase = base;
      d.valor = base === null ? 0 : R.valorPercentual(base, d._fixaPerc);
      d.info = infoComBase(d, f, base);
      if (tbody) {
        const iv = tbody.querySelector('input[data-id="' + cssEsc(d.id) + '"][data-field="valor"]');
        if (iv) iv.value = String(Number(d.valor || 0));
        const ii = tbody.querySelector('input[data-id="' + cssEsc(d.id) + '"][data-field="info"]');
        if (ii) ii.value = d.info;
      }
    }
    if (res) res.textContent = textoResultado(linhas, base === null ? 0 : R.valorPercentual(base, f ? f.percentual : 0));
    if (painel) painel.__dfHtml = null;   // o quadro mudou fora do renderPainel: o próximo desenho não pode ser pulado
    try { if (typeof pcUpdateTotals === 'function') pcUpdateTotals(false); } catch (_) {}
    try { if (typeof pcSchedule === 'function') pcSchedule(); } catch (_) {}
  }

  /* ============================================================
     D. TELA — quadro #dfPainel
     ============================================================ */
  function escH(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function cssEsc(s) {
    const t = String(s == null ? '' : s);
    try { if (W.CSS && typeof W.CSS.escape === 'function') return W.CSS.escape(t); } catch (_) {}
    return t.replace(/["\\]/g, '\\$&');
  }

  function garantirPainel() {
    let painel = $('dfPainel');
    if (painel) return painel;
    const tbody = $('pcDespesasBody');
    const tabela = tbody && tbody.closest ? tbody.closest('table') : null;
    if (!tabela || !tabela.parentNode) return null;
    let antes = tabela;
    const h = tabela.previousElementSibling;
    if (h && /^H[1-6]$/.test(h.tagName) && /despesas/i.test(h.textContent || '')) antes = h;
    painel = document.createElement('div');
    painel.id = 'dfPainel';
    painel.className = 'card df-painel';
    antes.parentNode.insertBefore(painel, antes);
    // no celular a tabela de despesas precisa rolar para o lado (o ✕ e o 📌 ficam na última coluna): ver css/despesas-fixas.css
    try { tabela.classList.add('df-tabela-desp'); } catch (_) {}
    return painel;
  }

  function htmlStatus(estado, texto, venc, botao) {
    return '<div class="df-status" data-df-estado="' + estado + '"' + (venc ? ' data-df-venc="' + escH(venc) + '"' : '') + '>' +
      '<span class="df-status-txt">' + escH(texto) + '</span>' + (botao || '') + '</div>';
  }
  const htmlBotaoPor = (fid, venc) => '<button type="button" class="btn df-btn df-btn-por" data-df-por="' + escH(fid + '|' + venc) + '">Pôr na prestação</button>';

  function htmlItem(a, ctx, lista) {
    const f = a.f;
    const st = [];
    if (f.periodicidade === 'semanal') {
      const o = a.ocs[0] || { estado: 'falta', v: 'S' };
      st.push(o.estado === 'presente' ? htmlStatus('presente', '✓ Na prestação', null)
                                      : htmlStatus('falta', 'Cai neste período', null, htmlBotaoPor(f.uid, 'S')));
    } else if (!ctx.datasOk) {
      st.push(htmlStatus('sem-datas', 'Preencha o período para saber se cai nesta semana', null));
    } else if (!a.vencs.length) {
      const prox = R.proximoVencimento(f.periodicidade, ctx.fim);
      st.push(htmlStatus('fora', 'Não cai neste período' + (prox ? ' · próxima: ' + R.fmtData(prox) : ''), null));
    } else {
      for (const o of a.ocs) {
        if (o.estado === 'presente') st.push(htmlStatus('presente', '✓ Na prestação · dia ' + R.fmtData(o.v), o.v));
        else if (o.estado === 'lancada') st.push(htmlStatus('lancada', 'Já lançada na prestação de ' + R.fmtData(o.prest.ini) + ' a ' + R.fmtData(o.prest.fim), o.v));
        else st.push(htmlStatus('falta', 'Cai neste período (dia ' + R.fmtData(o.v) + ')', o.v, htmlBotaoPor(f.uid, o.v)));
      }
    }
    let base = '';
    if (f.tipo === 'percentual') {
      const linhas = lista.filter(d => d && d._despesaFixaId === f.uid && d._fixaTipo === 'percentual');
      if (linhas.length) {
        const l0 = linhas.find(d => d._fixaBase !== undefined && d._fixaBase !== null) || linhas[0];
        const temBase = l0._fixaBase !== undefined && l0._fixaBase !== null && Number.isFinite(Number(l0._fixaBase));
        base = '<div class="df-base">' +
          '<label class="df-base-rot"><span>Venda bruta da semana (R$)</span>' +
          '<input type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" data-df-base="' + escH(f.uid) + '" value="' + (temBase ? escH(R.fmtNum(l0._fixaBase)) : '') + '"></label>' +
          '<span class="df-base-res" data-df-base-res="' + escH(f.uid) + '">' + escH(textoResultado(linhas, 0)) + '</span></div>';
      }
    }
    return '<div class="df-item" data-df-uid="' + escH(f.uid) + '">' +
      '<div class="df-item-cab"><span class="df-desc">' + escH(f.descricao || '(sem descrição)') + '</span>' +
      (f.ficha ? ' <span class="df-ficha">Ficha ' + escH(f.ficha) + '</span>' : '') + '</div>' +
      '<div class="df-det"><span class="df-valor">' + escH(R.textoValor(f)) + '</span> · <span class="df-quando">' + escH(R.textoQuando(f)) + '</span></div>' +
      st.join('') + base + '</div>';
  }

  function htmlAviso() {
    if (est.modo === 'local') return { cls: 'df-aviso df-aviso-local', html: '<span>' + escH(MSG_SQL) + '</span>' };
    if (est.modo === 'erro') return { cls: 'df-aviso df-aviso-erro', html: '<span>' + escH(est.erroMsg || MSG_REDE) + '</span> <button type="button" class="btn df-btn" data-df-tentar="1">Tentar de novo</button>' };
    return null;
  }

  function focoNoPainel() {
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    const painel = $('dfPainel');
    return !!(a && painel && painel.contains(a) && a.matches && a.matches('input[data-df-base]'));
  }

  function renderPainel() {
    if (!est.iniciado) return;
    const painel = garantirPainel();
    if (!painel) return;
    if (focoNoPainel()) { est.renderPendente = true; return; }   // não tira o foco de quem está digitando
    est.renderPendente = false;
    const ctx = contexto();
    const p = P();
    const lista = (p && Array.isArray(p.despesas)) ? p.despesas : [];
    const nome = nomeGerente(ctx.gid);
    const aviso = htmlAviso();
    let corpo = '';
    if (!ctx.gid) corpo = '<p class="df-vazio">Escolha o gerente para ver as despesas fixas dele.</p>';
    else if (est.modo === null || (est.carregando && !modoPronto())) corpo = '<p class="df-vazio">Carregando despesas fixas…</p>';
    else if (est.modo === 'erro') corpo = '';
    else {
      const an = analisar(ctx, lista);
      corpo = an.length ? '<div class="df-lista-painel">' + an.map(a => htmlItem(a, ctx, lista)).join('') + '</div>'
                        : '<p class="df-vazio">Nenhuma despesa fixa para este gerente.</p>';
    }
    const nota = (ctx.editando && ctx.gid && modoPronto())
      ? '<p class="df-nota">Editando uma prestação salva: as despesas fixas não entram nem saem sozinhas. Use “Pôr na prestação” se faltar alguma.</p>' : '';
    const html =
      '<div class="df-cab">' +
        '<div class="df-tit"><span class="df-tit-txt">📌 Despesas fixas</span>' + (nome ? ' <span class="df-ger">· ' + escH(nome) + '</span>' : '') + '</div>' +
        '<div class="df-acoes">' +
          '<button type="button" class="btn ghost df-btn" id="dfBtnGerenciar">Gerenciar</button>' +
          '<button type="button" class="btn df-btn" id="dfBtnNova">+ Nova</button>' +
        '</div>' +
      '</div>' +
      '<div id="dfAviso" class="' + (aviso ? aviso.cls : 'df-aviso') + '" role="status" aria-live="polite"' + (aviso ? '' : ' hidden') + '>' + (aviso ? aviso.html : '') + '</div>' +
      nota + corpo;
    // nada mudou no quadro: não refaz (evita trabalho e não faz o leitor de tela reler tudo)
    if (painel.__dfHtml === html) return;
    painel.innerHTML = html;
    painel.__dfHtml = html;
  }

  function renderTudo() {
    renderPainel();
    if (dlgAberto()) { renderAvisoDlg(); if (vistaAtual() === 'lista') renderLista(); }
  }

  /* ============================================================
     D. TELA — gerenciador <dialog id="dfDlg">
     ============================================================ */
  let dlg = null;
  const dlgAberto = () => !!(dlg && dlg.open);
  const vistaAtual = () => (dlg && !dlg.querySelector('#dfForm').hidden) ? 'form' : 'lista';

  function garantirDialogo() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'dfDlg';
    dlg.className = 'df-dlg';
    dlg.setAttribute('aria-labelledby', 'dfDlgTitulo');
    dlg.innerHTML =
      '<div class="df-dlg-cab">' +
        '<h3 id="dfDlgTitulo" class="df-dlg-tit">Despesas fixas</h3>' +
        '<button type="button" id="dfFechar" class="df-dlg-x" aria-label="Fechar" title="Fechar">✕</button>' +
      '</div>' +
      '<div class="df-dlg-corpo">' +
        '<div id="dfDlgMsg" class="df-dlg-msg" role="status" aria-live="polite" hidden></div>' +
        '<div id="dfDlgAviso" class="df-aviso" hidden></div>' +
        '<div id="dfVistaLista" class="df-vista">' +
          '<div class="df-filtro">' +
            '<label class="df-campo"><span>Gerente</span><select id="dfFiltroGerente"></select></label>' +
            '<button type="button" id="dfNovaLista" class="btn df-btn">+ Nova despesa fixa</button>' +
          '</div>' +
          '<div id="dfLista" class="df-lista"></div>' +
        '</div>' +
        '<form id="dfForm" class="df-form" hidden novalidate>' +
          '<h4 id="dfFormTit" class="df-form-tit">Nova despesa fixa</h4>' +
          '<label class="df-campo"><span>Gerente</span><select id="dfGerente"></select></label>' +
          '<label class="df-campo"><span>Descrição</span><input id="dfDesc" type="text" maxlength="80" autocomplete="off" placeholder="ex.: SALÁRIO"></label>' +
          '<label class="df-campo"><span>Ficha (opcional, só números)</span><input id="dfFicha" type="text" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="ex.: 100"></label>' +
          '<fieldset class="df-grupo"><legend>Valor</legend>' +
            '<div class="df-opcoes">' +
              '<label class="df-opcao"><input type="radio" name="dfTipo" value="fixo" checked><span>Valor fixo (R$)</span></label>' +
              '<label class="df-opcao"><input type="radio" name="dfTipo" value="percentual"><span>% da venda bruta da semana</span></label>' +
            '</div>' +
            '<label class="df-campo" id="dfCampoValor"><span>Valor (R$)</span><input id="dfValor" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>' +
            '<label class="df-campo" id="dfCampoPerc" hidden><span>Percentual (%)</span><input id="dfPerc" type="text" inputmode="decimal" autocomplete="off" placeholder="4" value="4"></label>' +
            '<p class="df-dica" id="dfDicaPerc" hidden>Na prestação você digita a venda bruta da semana e o sistema calcula o valor.</p>' +
          '</fieldset>' +
          '<fieldset class="df-grupo"><legend>Quando entra na prestação</legend>' +
            '<div class="df-opcoes">' +
              '<label class="df-opcao"><input type="radio" name="dfPer" value="semanal" checked><span>Toda semana</span></label>' +
              '<label class="df-opcao"><input type="radio" name="dfPer" value="quinzena"><span>Quinzena (dias 15 e 30)</span></label>' +
              '<label class="df-opcao"><input type="radio" name="dfPer" value="dezena"><span>Dezena (dias 10, 20 e 30)</span></label>' +
            '</div>' +
            '<p class="df-dica">Em fevereiro o dia 30 vira o último dia do mês.</p>' +
          '</fieldset>' +
          '<div id="dfErro" class="df-erro" role="alert" hidden></div>' +
          '<div class="df-form-acoes">' +
            '<button type="button" id="dfCancelar" class="btn ghost df-btn">Cancelar</button>' +
            '<button type="submit" id="dfSalvar" class="btn primary df-btn">Salvar</button>' +
          '</div>' +
        '</form>' +
      '</div>';
    const casa = $('pagePrestacoes') || document.body;
    casa.appendChild(dlg);

    // fundo escuro: só fecha se o toque/clique COMEÇOU no fundo (arrastar para selecionar texto e soltar fora não fecha)
    // e se o formulário não tem nada digitado (para não perder o que foi preenchido)
    let apertouNoFundo = false;
    dlg.addEventListener('pointerdown', e => { apertouNoFundo = e.target === dlg; });
    dlg.addEventListener('click', e => {
      if (e.target === dlg) {
        const comecouNoFundo = apertouNoFundo; apertouNoFundo = false;
        if (!comecouNoFundo) return;
        if (formularioMexido()) { mostrarMsgDlg('Para sair sem salvar, toque em Cancelar ou no ✕.', 'info', 3500); return; }
        fecharDialogo(); return;
      }
      const t = e.target.closest ? e.target.closest('button') : null;
      if (!t || !dlg.contains(t)) return;
      if (t.id === 'dfFechar') { fecharDialogo(); return; }
      if (t.id === 'dfNovaLista') { abrirFormulario({ origem: 'lista', preset: { gerenteUid: dlg.querySelector('#dfFiltroGerente').value || contexto().gid } }); return; }
      if (t.id === 'dfCancelar') { voltarDoFormulario(); return; }
      if (t.hasAttribute('data-df-editar')) { abrirFormulario({ origem: 'lista', editarUid: t.getAttribute('data-df-editar') }); return; }
      if (t.hasAttribute('data-df-excluir')) { excluirFixa(t.getAttribute('data-df-excluir')); return; }
      if (t.hasAttribute('data-df-tentar')) { carregar({ forcar: true }); return; }
    });
    dlg.querySelector('#dfFiltroGerente').addEventListener('change', renderLista);
    const form = dlg.querySelector('#dfForm');
    form.addEventListener('submit', e => { e.preventDefault(); salvarFormulario(); });
    const atualizaTipo = () => mostrarCamposTipo();
    form.querySelectorAll('input[name=dfTipo]').forEach(r => { r.addEventListener('change', atualizaTipo); r.addEventListener('click', atualizaTipo); });
    form.querySelector('#dfFicha').addEventListener('input', e => {
      const el = e.target, limpo = el.value.replace(/\D+/g, '').slice(0, 5);
      if (limpo !== el.value) el.value = limpo;
    });
    form.addEventListener('input', () => { const er = form.querySelector('#dfErro'); if (er && !er.hidden) { er.hidden = true; er.textContent = ''; } });
    const sujar = () => { form.dataset.dfMexido = '1'; };
    form.addEventListener('input', sujar); form.addEventListener('change', sujar);
    dlg.addEventListener('close', () => esconderMsgDlg());
    return dlg;
  }

  // Mensagem dentro do diálogo: com o <dialog> aberto (camada de cima), o aviso do sistema fica escondido atrás dele
  let tMsgDlg = null;
  function mostrarMsgDlg(msg, tipo, ms) {
    if (!dlgAberto()) return;
    const box = dlg.querySelector('#dfDlgMsg');
    if (!box) return;
    const er = dlg.querySelector('#dfErro');
    if (er && !er.hidden && er.textContent === msg && !dlg.querySelector('#dfForm').hidden) return;   // o erro já está no formulário
    box.textContent = String(msg == null ? '' : msg);
    box.className = 'df-dlg-msg df-msg-' + (/^(success|error|warning|info)$/.test(tipo || '') ? tipo : 'info');
    box.hidden = false;
    clearTimeout(tMsgDlg);
    tMsgDlg = setTimeout(esconderMsgDlg, Math.max(ms || 0, tipo === 'error' ? 7000 : 4000));
  }
  function esconderMsgDlg() {
    clearTimeout(tMsgDlg); tMsgDlg = null;
    const box = dlg && dlg.querySelector('#dfDlgMsg');
    if (box) { box.hidden = true; box.textContent = ''; }
  }
  function formularioMexido() {
    const form = dlg && dlg.querySelector('#dfForm');
    return !!(form && !form.hidden && form.dataset.dfMexido === '1');
  }

  function gerentesParaSelect() {
    const vistos = new Set();
    const out = [];
    for (const g of (Array.isArray(W.gerentes) ? W.gerentes : [])) {
      const id = String((g && (g.uid || g.id)) || '');
      if (!id || vistos.has(id)) continue;
      vistos.add(id); out.push({ uid: id, nome: (g && g.nome) || '(sem nome)' });
    }
    for (const f of est.fixas) {
      if (f.gerenteUid && !vistos.has(f.gerenteUid)) { vistos.add(f.gerenteUid); out.push({ uid: f.gerenteUid, nome: (f.gerenteNome || f.gerenteUid) + ' (fora da lista)' }); }
    }
    return out;
  }
  function opcoesGerentes(sel, valor, comTodos) {
    const gs = gerentesParaSelect();
    if (valor && !gs.some(g => g.uid === valor)) gs.push({ uid: valor, nome: nomeGerente(valor) || valor });
    sel.innerHTML = (comTodos ? '<option value="">Todos os gerentes</option>' : '<option value="">Escolha o gerente</option>') +
      gs.map(g => '<option value="' + escH(g.uid) + '">' + escH(g.nome) + '</option>').join('');
    sel.value = valor || '';
    if (sel.value !== (valor || '')) sel.value = '';
  }

  function renderAvisoDlg() {
    if (!dlg) return;
    const box = dlg.querySelector('#dfDlgAviso');
    const a = htmlAviso();
    box.className = a ? a.cls : 'df-aviso';
    box.innerHTML = a ? a.html : '';
    box.hidden = !a;
  }

  function renderLista() {
    if (!dlg) return;
    const filtro = dlg.querySelector('#dfFiltroGerente').value;
    const box = dlg.querySelector('#dfLista');
    if (!modoPronto()) {
      box.innerHTML = est.modo === 'erro' ? '' : '<p class="df-vazio">Carregando despesas fixas…</p>';
      return;
    }
    const nomeDe = f => nomeGerente(f.gerenteUid, f.gerenteNome) || f.gerenteNome || f.gerenteUid;
    const fs = est.fixas.filter(f => f.ativo && (!filtro || f.gerenteUid === filtro))
      .sort((a, b) => (filtro ? 0 : nomeDe(a).localeCompare(nomeDe(b), 'pt-BR')) || a.descricao.localeCompare(b.descricao, 'pt-BR'));
    if (!fs.length) {
      box.innerHTML = '<p class="df-vazio">' + (filtro ? 'Nenhuma despesa fixa para este gerente.' : 'Nenhuma despesa fixa cadastrada.') + '</p>';
      return;
    }
    box.innerHTML = fs.map(f =>
      '<div class="df-card" data-df-uid="' + escH(f.uid) + '">' +
        '<div class="df-card-info">' +
          (filtro ? '' : '<div class="df-card-ger">' + escH(nomeDe(f)) + '</div>') +
          '<div class="df-card-desc"><span class="df-desc">' + escH(f.descricao || '(sem descrição)') + '</span>' +
            (f.ficha ? ' <span class="df-ficha">Ficha ' + escH(f.ficha) + '</span>' : '') + '</div>' +
          '<div class="df-det"><span class="df-valor">' + escH(R.textoValor(f)) + '</span> · <span class="df-quando">' + escH(R.textoQuando(f)) + '</span></div>' +
        '</div>' +
        '<div class="df-card-acoes">' +
          '<button type="button" class="btn ghost df-btn" data-df-editar="' + escH(f.uid) + '">✎ Editar</button>' +
          '<button type="button" class="btn danger df-btn" data-df-excluir="' + escH(f.uid) + '">🗑 Excluir</button>' +
        '</div>' +
      '</div>').join('');
  }

  function mostrarVista(v) {
    if (!dlg) return;
    dlg.querySelector('#dfVistaLista').hidden = v !== 'lista';
    dlg.querySelector('#dfForm').hidden = v !== 'form';
    dlg.querySelector('#dfDlgTitulo').textContent = 'Despesas fixas';
  }
  function abrirDialogo() {
    garantirDialogo();
    // fica dentro da página de prestações; se ela estiver escondida, vai para o <body> (senão o modal ficaria invisível)
    const casa = $('pagePrestacoes');
    const alvo = (casa && !casa.classList.contains('hidden')) ? casa : document.body;
    if (dlg.parentNode !== alvo && !dlg.open) alvo.appendChild(dlg);
    if (!dlg.open) {
      try { dlg.showModal(); } catch (_) { dlg.setAttribute('open', ''); }
    }
  }
  function fecharDialogo() {
    if (!dlg) return;
    try { dlg.close(); } catch (_) { dlg.removeAttribute('open'); }
    if (est.renderPendente) renderPainel();
  }

  // Abre o gerenciador (lista); opcional: já editando uma fixa
  function abrirGerenciador(opts) {
    const o = opts || {};
    garantirDialogo();
    const filtro = o.filtro !== undefined ? o.filtro : contexto().gid;
    opcoesGerentes(dlg.querySelector('#dfFiltroGerente'), filtro, true);
    mostrarVista('lista');
    renderAvisoDlg();
    renderLista();
    abrirDialogo();
    carregar();
    if (o.editarUid) {
      if (fixaPorUid(o.editarUid)) abrirFormulario({ origem: 'lista', editarUid: o.editarUid });
      else avisar('Esta despesa fixa não está mais cadastrada.', 'warning');
    }
  }

  function mostrarCamposTipo() {
    if (!dlg) return;
    const tipo = (dlg.querySelector('input[name=dfTipo]:checked') || {}).value || 'fixo';
    dlg.querySelector('#dfCampoValor').hidden = tipo !== 'fixo';
    dlg.querySelector('#dfCampoPerc').hidden = tipo !== 'percentual';
    dlg.querySelector('#dfDicaPerc').hidden = tipo !== 'percentual';
  }

  // origem: 'painel' (+ Nova do quadro) | 'lista' (dentro do gerenciador) | 'linha' (📌 numa linha comum)
  function abrirFormulario(opts) {
    const o = opts || {};
    garantirDialogo();
    const f = o.editarUid ? fixaPorUid(o.editarUid) : null;
    if (o.editarUid && !f) { avisar('Esta despesa fixa não está mais cadastrada.', 'warning'); return; }
    const pr = o.preset || {};
    const origem = o.origem || (dlgAberto() ? 'lista' : 'painel');
    definirForm({ editarUid: f ? f.uid : null, origem, linhaId: o.linhaId || null });
    const form = dlg.querySelector('#dfForm');
    dlg.querySelector('#dfFormTit').textContent = f ? 'Editar despesa fixa' : 'Nova despesa fixa';
    const gerente = f ? f.gerenteUid : (pr.gerenteUid || contexto().gid || '');
    opcoesGerentes(form.querySelector('#dfGerente'), gerente, false);
    form.querySelector('#dfDesc').value = f ? f.descricao : (pr.descricao || '');
    form.querySelector('#dfFicha').value = String(f ? f.ficha : (pr.ficha || '')).replace(/\D+/g, '').slice(0, 5);
    const tipo = f ? f.tipo : 'fixo';
    form.querySelectorAll('input[name=dfTipo]').forEach(r => { r.checked = r.value === tipo; });
    const valor = f ? (f.tipo === 'fixo' ? f.valor : 0) : Number(pr.valor) || 0;
    form.querySelector('#dfValor').value = valor > 0 ? R.fmtNum(valor) : '';
    form.querySelector('#dfPerc').value = f && f.tipo === 'percentual' ? R.fmtPerc(f.percentual) : '4';
    const per = f ? f.periodicidade : 'semanal';
    form.querySelectorAll('input[name=dfPer]').forEach(r => { r.checked = r.value === per; });
    const er = form.querySelector('#dfErro'); er.hidden = true; er.textContent = '';
    const bt = form.querySelector('#dfSalvar'); bt.disabled = false; bt.textContent = 'Salvar';
    form.dataset.dfMexido = '';
    mostrarCamposTipo();
    renderAvisoDlg();
    mostrarVista('form');
    abrirDialogo();
    try { const corpo = dlg.querySelector('.df-dlg-corpo'); if (corpo) corpo.scrollTop = 0; } catch (_) {}
    try { if (W.matchMedia && W.matchMedia('(pointer: fine)').matches) form.querySelector('#dfDesc').focus(); } catch (_) {}
  }

  // o que o formulário aberto está fazendo fica no próprio <form> (data-df-*), sem estado solto
  function definirForm(fm) {
    const form = dlg.querySelector('#dfForm');
    form.dataset.dfEditar = fm.editarUid || ''; form.dataset.dfOrigem = fm.origem || 'lista'; form.dataset.dfLinha = fm.linhaId || '';
  }
  function lerForm() {
    const form = dlg && dlg.querySelector('#dfForm');
    if (!form) return null;
    return { editarUid: form.dataset.dfEditar || null, origem: form.dataset.dfOrigem || 'lista', linhaId: form.dataset.dfLinha || null };
  }
  function voltarDoFormulario() {
    const origem = (lerForm() || {}).origem;
    if (origem === 'lista') { mostrarVista('lista'); renderAvisoDlg(); renderLista(); }
    else fecharDialogo();
  }

  function lerFormulario() {
    const form = dlg.querySelector('#dfForm');
    const tipo = (form.querySelector('input[name=dfTipo]:checked') || {}).value === 'percentual' ? 'percentual' : 'fixo';
    const perEl = form.querySelector('input[name=dfPer]:checked');
    return {
      gerenteUid: form.querySelector('#dfGerente').value || '',
      descricao: form.querySelector('#dfDesc').value.replace(/\s+/g, ' ').trim(),
      ficha: form.querySelector('#dfFicha').value.trim(),
      tipo,
      valor: R.lerValor(form.querySelector('#dfValor').value),
      perc: R.lerValor(form.querySelector('#dfPerc').value),
      periodicidade: perEl && PERIODICIDADES.includes(perEl.value) ? perEl.value : 'semanal'
    };
  }
  function validar(d, editarUid) {
    if (!d.gerenteUid) return 'Escolha o gerente.';
    if (!d.descricao) return 'Digite a descrição da despesa.';
    if (d.ficha && !/^\d{1,5}$/.test(d.ficha)) return 'A ficha deve ter só números (até 5).';
    if (d.tipo === 'fixo') {
      if (!Number.isFinite(d.valor)) return 'Valor inválido. Digite, por exemplo, 500,00.';
      if (Math.round(d.valor * 100) <= 0) return 'O valor tem de ser maior que zero.';
    } else if (!Number.isFinite(d.perc) || Math.round(d.perc * 1000) <= 0 || d.perc > 100) {   // grava com 3 casas: 0,0004 viraria 0
      return 'O percentual tem de ser maior que 0 e no máximo 100.';
    }
    const nf = R.normTexto(d.ficha), nd = R.normTexto(d.descricao);
    if (est.fixas.some(x => x.ativo && x.uid !== editarUid && x.gerenteUid === d.gerenteUid && R.normTexto(x.ficha) === nf && R.normTexto(x.descricao) === nd)) {
      return MSG_DUPLICADA;
    }
    return '';
  }
  function mostrarErro(msg) {
    const er = dlg && dlg.querySelector('#dfErro');
    if (!er) { avisar(msg, 'error'); return; }
    er.textContent = msg; er.hidden = false;
    try { er.scrollIntoView({ block: 'nearest' }); } catch (_) {}
  }

  async function salvarFormulario() {
    if (est.salvando || !dlg || dlg.querySelector('#dfForm').hidden) return;
    const fm = lerForm();
    const bt = dlg.querySelector('#dfSalvar');
    est.salvando = true; bt.disabled = true; bt.textContent = 'Salvando...';
    try {
      if (nomeEmpresaAtual() !== est.empresaNome) { mostrarErro(MSG_EMPRESA); avisar(MSG_EMPRESA, 'error', 6000); return; }
      if (!modoPronto()) await carregar({ forcar: true });
      if (!modoPronto()) { mostrarErro(est.erroMsg || MSG_REDE); return; }
      const d = lerFormulario();
      const erro = validar(d, fm.editarUid);
      if (erro) { mostrarErro(erro); return; }
      const antiga = fm.editarUid ? fixaPorUid(fm.editarUid) : null;
      if (fm.editarUid && !antiga) { mostrarErro('Esta despesa fixa não está mais cadastrada.'); return; }
      const nova = {
        uid: antiga ? antiga.uid : novoUidFixa(),
        gerenteUid: d.gerenteUid,
        gerenteNome: nomeGerente(d.gerenteUid, antiga && antiga.gerenteNome) || (antiga && antiga.gerenteNome) || '',
        ficha: d.ficha, descricao: d.descricao, tipo: d.tipo,
        valor: d.tipo === 'fixo' ? Math.round(d.valor * 100) / 100 : 0,
        percentual: d.tipo === 'percentual' ? Math.round(d.perc * 1000) / 1000 : null,
        periodicidade: d.periodicidade, ativo: true,
        createdAt: antiga ? antiga.createdAt : new Date().toISOString(), updatedAt: new Date().toISOString()
      };
      // 📌 numa linha periódica: precisa das prestações salvas antes de decidir (sem esperar depois de gravar)
      if (fm.origem === 'linha' && nova.periodicidade !== 'semanal') await prestacoesSalvas(false);
      const r = await gravarFixa(nova, !antiga);
      if (r.erro) {
        mostrarErro(r.erro);
        if (r.sumiu) { est.fixas = est.fixas.filter(x => x.uid !== nova.uid); esquecerGuardadas(nova.uid); }
        if (r.sumiu || r.recarregar) carregar({ forcar: true });   // relê a lista (e confere a prestação) com o que está no banco
        return;
      }
      // --- daqui até o fim do bloco, nada de await (a prestação não pode mudar no meio) ---
      if (antiga) est.fixas = est.fixas.map(x => x.uid === nova.uid ? nova : x); else est.fixas.push(nova);
      auditar(antiga ? 'despesa_fixa_editada' : 'despesa_fixa_criada', detalhesAudit(nova, antiga));
      let msg = antiga ? 'Despesa fixa alterada.' : 'Despesa fixa salva.';
      let mexeu = false;
      if (antiga) mexeu = aplicarEdicao(antiga, nova);
      if (fm.origem === 'linha' && fm.linhaId) {
        const rr = converterLinha(fm.linhaId, nova);
        if (rr.msg) msg = rr.msg;
        mexeu = mexeu || rr.mexeu;
      }
      if (mexeu) redesenharPrestacao();
      avisar(msg, 'success', 4000);
      if (fm.origem === 'lista') {
        opcoesGerentes(dlg.querySelector('#dfFiltroGerente'), dlg.querySelector('#dfFiltroGerente').value && dlg.querySelector('#dfFiltroGerente').value !== nova.gerenteUid ? nova.gerenteUid : dlg.querySelector('#dfFiltroGerente').value, true);
        mostrarVista('lista'); renderAvisoDlg(); renderLista();
      } else {
        fecharDialogo();
      }
      renderPainel();
      sincronizar('fixa-salva');
    } catch (e) {
      try { console.warn('[DespesasFixas] salvar:', e); } catch (_) {}
      mostrarErro(MSG_GRAVAR);
    } finally {
      est.salvando = false;
      if (bt) { bt.disabled = false; bt.textContent = 'Salvar'; }
    }
  }

  function detalhesAudit(f, antiga) {
    const d = {
      uid: f.uid, gerente_uid: f.gerenteUid, gerente_nome: f.gerenteNome, descricao: f.descricao, ficha: f.ficha,
      tipo: f.tipo, valor: f.valor, percentual: f.percentual, periodicidade: f.periodicidade, modo: est.modo
    };
    if (antiga) d.antes = { gerente_uid: antiga.gerenteUid, descricao: antiga.descricao, ficha: antiga.ficha, tipo: antiga.tipo, valor: antiga.valor, percentual: antiga.percentual, periodicidade: antiga.periodicidade };
    return d;
  }

  // Edição: na prestação NOVA aberta, linhas dessa fixa que não foram mexidas na semana seguem a fixa
  function aplicarEdicao(antiga, nova) {
    const p = P();
    if (!p || editando()) return false;
    const lista = Array.isArray(p.despesas) ? p.despesas : [];
    const trocouForma = antiga.tipo !== nova.tipo || antiga.periodicidade !== nova.periodicidade || antiga.gerenteUid !== nova.gerenteUid;
    esquecerGuardadas(nova.uid);   // linhas guardadas com o valor antigo não voltam mais
    let mexeu = false;
    const out = [];
    for (const d of lista) {
      if (!d || d._despesaFixaId !== nova.uid) { out.push(d); continue; }
      const venc = vencDaLinha(d);
      const percAntigo = d._fixaPerc !== undefined && d._fixaPerc !== null ? d._fixaPerc : antiga.percentual;
      const valorAntigo = antiga.tipo === 'percentual' ? R.valorPercentual(d._fixaBase, percAntigo) : antiga.valor;
      const intacta = Math.abs((Number(d.valor) || 0) - (Number(valorAntigo) || 0)) < 0.005;
      if (trocouForma) {
        if (intacta) { mexeu = true; continue; }   // sai; a conferência põe a ocorrência certa
        // mexida à mão: fica na prestação como linha comum (desligada da fixa, para a conferência não tirá-la)
        for (const k of ['_despesaFixaId', '_fixaVenc', '_fixaGer', '_fixaTipo', '_fixaPerc', '_fixaBase']) delete d[k];
        mexeu = true;
        out.push(d); continue;
      }
      const infoAntiga = R.textoLinha(Object.assign({}, antiga, { percentual: percAntigo }), venc, d._fixaBase);
      if (intacta) {
        if (nova.tipo === 'percentual') {
          d._fixaPerc = nova.percentual;
          d.valor = (d._fixaBase !== undefined && d._fixaBase !== null) ? R.valorPercentual(d._fixaBase, nova.percentual) : 0;
        } else d.valor = nova.valor;
        mexeu = true;
      }
      if (String(d.info || '').trim() === infoAntiga.trim()) { d.info = R.textoLinha(nova, venc, d._fixaBase); mexeu = true; }
      if (String(d.ficha || '') === String(antiga.ficha || '')) { d.ficha = nova.ficha; mexeu = true; }
      out.push(d);
    }
    if (out.length !== lista.length) p.despesas = out;
    return mexeu;
  }

  // 📌 numa linha comum: depois de criar a fixa, a própria linha vira a ocorrência deste período (se houver)
  function converterLinha(linhaId, f) {
    const p = P();
    const lista = (p && Array.isArray(p.despesas)) ? p.despesas : [];
    const d = lista.find(x => x && x.id === linhaId);
    const ctx = contexto();
    const proximaTxt = () => {
      if (f.periodicidade === 'semanal') return 'Fixada. Entra nas próximas prestações.';
      const ref = ctx.datasOk ? ctx.fim : (R.dataValida(ctx.fim) ? ctx.fim : diaAnterior(R.hojeISO()));
      const prox = R.proximoVencimento(f.periodicidade, ref);
      return 'Fixada. Entra nas próximas prestações' + (prox ? ' (próxima: ' + R.fmtData(prox) + ')' : '') + '.';
    };
    if (!d || d._despesaFixaId || editando() || ctx.gid !== f.gerenteUid) return { mexeu: false, msg: proximaTxt() };
    const outras = lista.filter(x => x !== d);
    const cons = new Set();
    const venc = vencsNoPeriodo(f, ctx)
      .find(v => !acharOcorrencia(outras, f, v, cons) && !(v !== 'S' && lancadaEm(f.uid, v, ctx.gid)));
    if (!venc) return { mexeu: false, msg: proximaTxt() };
    d._despesaFixaId = f.uid; d._fixaVenc = venc; d._fixaGer = ctx.gid;
    if (venc !== 'S') d.data = venc;
    d.ficha = f.ficha || '';
    let msg = 'Fixada. Esta linha já é a despesa fixa desta prestação.';
    if (f.tipo === 'percentual') {
      d._fixaTipo = 'percentual'; d._fixaPerc = f.percentual; delete d._fixaBase; d.valor = 0;
      msg = 'Fixada. Digite a venda bruta da semana no quadro Despesas fixas.';
    }
    d.info = R.textoLinha(f, venc, d._fixaBase);
    return { mexeu: true, msg };
  }
  function diaAnterior(iso) {
    const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!x) return iso;
    const dt = new Date(+x[1], +x[2] - 1, +x[3] - 1);
    return isoDe(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }

  async function excluirFixa(fid) {
    const f = fixaPorUid(fid);
    if (!f) { avisar('Esta despesa fixa não está mais cadastrada.', 'warning'); renderLista(); return; }
    if (nomeEmpresaAtual() !== est.empresaNome) { avisar(MSG_EMPRESA, 'error', 6000); return; }
    const nomeG = nomeGerente(f.gerenteUid, f.gerenteNome) || f.gerenteNome || 'este gerente';
    if (!confirm('Excluir a despesa fixa "' + f.descricao + '" de ' + nomeG + '? Ela deixa de entrar nas próximas prestações. As prestações já salvas não mudam.')) return;
    const r = await excluirNoBanco(f);
    if (r.erro) { avisar(r.erro, 'error', 5000); return; }
    est.fixas = est.fixas.filter(x => x.uid !== fid);
    esquecerGuardadas(fid);
    auditar('despesa_fixa_excluida', detalhesAudit(f));
    let msg = 'Despesa fixa excluída.';
    const p = P();
    if (p && !editando() && Array.isArray(p.despesas)) {
      const sai = p.despesas.filter(d => d && d._despesaFixaId === fid);
      if (sai.length) {
        p.despesas = p.despesas.filter(d => !(d && d._despesaFixaId === fid));
        msg = 'Despesa fixa excluída. Saiu desta prestação: ' + sai.map(d => d.info || d.ficha).join(', ') + '.';
        redesenharPrestacao();
      }
    }
    avisar(msg, 'success', 4500);
    if (dlgAberto() && vistaAtual() === 'lista') renderLista();
    renderPainel();
    sincronizar('fixa-excluida');
  }

  /* ============================================================
     E. LIGAÇÕES
     ============================================================ */
  function aoClicarPainel(e) {
    const t = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!t) return;
    if (t.id === 'dfBtnGerenciar') { abrirGerenciador(); return; }
    if (t.id === 'dfBtnNova') { abrirFormulario({ origem: dlgAberto() ? 'lista' : 'painel', preset: { gerenteUid: contexto().gid } }); return; }
    if (t.hasAttribute('data-df-tentar')) { carregar({ forcar: true }); return; }
    const por = t.getAttribute('data-df-por');
    if (por) { const i = por.lastIndexOf('|'); porNaPrestacao(por.slice(0, i), por.slice(i + 1)); }
  }
  // 📌 nas linhas da prestação
  function aoClicarFixar(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-fixar-id]') : null;
    if (!btn) return;
    const tbody = $('pcDespesasBody');
    if (!tbody || !tbody.contains(btn)) return;
    e.preventDefault();
    const p = P();
    const d = ((p && p.despesas) || []).find(x => x && x.id === btn.getAttribute('data-fixar-id'));
    if (!d) { avisar('Despesa não encontrada.', 'error'); return; }
    if (d._despesaFixaId) { abrirGerenciador({ editarUid: d._despesaFixaId, filtro: contexto().gid }); return; }
    const gid = contexto().gid;
    if (!gid) { avisar('Escolha o gerente primeiro.', 'warning'); return; }
    abrirFormulario({ origem: 'linha', linhaId: d.id, preset: { gerenteUid: gid, ficha: d.ficha, descricao: d.info, valor: d.valor } });
  }

  const ESPERA_DATA_MS = 1200;
  let tPeriodo = null;
  function periodoMudou(el) {
    clearTimeout(tPeriodo); tPeriodo = null;
    const focado = typeof document !== 'undefined' && document.activeElement === el;
    if (focado) tPeriodo = setTimeout(() => { tPeriodo = null; sincronizar('periodo'); }, ESPERA_DATA_MS);
    else sincronizar('periodo');
  }
  function periodoSaiu() {
    if (!tPeriodo) return;
    clearTimeout(tPeriodo); tPeriodo = null;
    sincronizar('periodo');
  }

  // valor da linha percentual (só leitura): tocar nele explica onde se digita
  let ultimoAvisoRO = 0;
  function aoClicarValorCalculado(e) {
    const inp = e.target && e.target.closest ? e.target.closest('input[data-field="valor"][readonly]') : null;
    if (!inp) return;
    const tbody = $('pcDespesasBody');
    if (!tbody || !tbody.contains(inp)) return;
    if (Date.now() - ultimoAvisoRO < 2500) return;
    ultimoAvisoRO = Date.now();
    const p = P();
    const d = ((p && p.despesas) || []).find(x => x && String(x.id) === inp.getAttribute('data-id'));
    const perc = d && d._fixaPerc !== undefined && d._fixaPerc !== null ? R.fmtPerc(d._fixaPerc) : '';
    avisar('Este valor é calculado' + (perc ? ': ' + perc + '% da venda bruta' : '') + '. Digite a venda bruta da semana no quadro Despesas fixas.', 'info', 4500);
  }

  function iniciar() {
    if (est.iniciado) return;
    if (typeof document === 'undefined' || !document.getElementById) return;
    if (!$('pcDespesasBody')) return;
    est.iniciado = true;
    est.empresaNome = nomeEmpresaAtual();
    est.objPrest = P();
    marcarUltimas();
    const painel = garantirPainel();
    if (painel) {
      painel.addEventListener('click', aoClicarPainel);
      painel.addEventListener('input', e => {
        const inp = e.target && e.target.closest ? e.target.closest('input[data-df-base]') : null;
        if (inp) aplicarBase(inp.getAttribute('data-df-base'), inp.value);
      });
      painel.addEventListener('focusout', () => {
        setTimeout(() => { if (est.renderPendente && !focoNoPainel()) renderPainel(); }, 0);
      });
    }
    document.addEventListener('click', aoClicarFixar);
    document.addEventListener('click', aoClicarValorCalculado);
    const sel = $('pcGerente');
    if (sel) sel.addEventListener('change', () => { sincronizar('gerente'); });
    // datas do período: no computador o Chrome dispara 'change' a cada tecla de um <input type=date>
    // (31/12/2026 passa por 03/12/2026, 31/01/2026, 31/12/0002…). Enquanto o campo está com o foco,
    // espera o usuário parar de digitar; ao sair do campo confere na hora.
    ['pcIni', 'pcFim'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => periodoMudou(el));
      el.addEventListener('blur', periodoSaiu);
    });
    // abrir a página de prestações → relê a lista (no máximo a cada 30 s)
    const anterior = W.onShow_pagePrestacoes;
    W.onShow_pagePrestacoes = function () {
      try { if (typeof anterior === 'function') anterior.apply(this, arguments); } catch (_) {}
      renderPainel();
      carregar();
    };
    renderPainel();
    const pg = $('pagePrestacoes');
    if (pg && !pg.classList.contains('hidden')) carregar();
  }

  W.DespesasFixas = {
    regras,
    iniciar,
    carregar,
    sincronizar,
    aoRenderizar,
    abrirGerenciador,
    abrirFormulario,
    porNaPrestacao,
    estado: () => ({ modo: est.modo, empresa: est.empresaNome, fixas: est.fixas.map(f => Object.assign({}, f)), tiradas: [...est.tiradas], carregadoEm: est.carregadoEm })
  };

  try {
    if (typeof document !== 'undefined' && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
  } catch (e) { try { console.warn('[DespesasFixas] iniciar:', e); } catch (_) {} }
})();
