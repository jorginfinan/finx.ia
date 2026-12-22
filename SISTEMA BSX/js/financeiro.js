// ==== FINANCEIRO (versão enxuta com delegação única) ====
/* === Persistência forte do Financeiro (autossalvar + travar window.lanc) === */

// ===== Cópia do caixa guardada no navegador (localStorage) =====
// O caixa completo vem do Supabase e fica em window.lanc. No navegador fica só uma
// cópia dos 1000 lançamentos mais recentes (o mesmo tamanho de antes), para o espaço
// do navegador não lotar conforme o caixa cresce.
window.__lancParaCache = function (arr) {
  const lista = Array.isArray(arr) ? arr : [];
  if (lista.length <= 1000) return lista;
  return lista.slice()
    .sort((a, b) => String(b?.data || '').localeCompare(String(a?.data || '')))
    .slice(0, 1000);
};

// ===== VERIFICAÇÃO E AGUARDO DE DEPENDÊNCIAS =====
(function waitForDeps() {
  const required = ['esc', 'uid', 'jget', 'jset'];
  const missing = required.filter(fn => typeof window[fn] === 'undefined');
  
  if (missing.length > 0) {
    console.warn('[Financeiro] Aguardando dependências:', missing.join(', '));
    setTimeout(waitForDeps, 100);
    return;
  }
  
  console.log('[Financeiro] ✅ Dependências OK, carregando módulo...');
  
  // Continua com o carregamento do módulo
  initFinanceiro();
})();

function initFinanceiro() {

(function persistFin(){
  const LS_KEY = 'bsx_fin_lanc';

  const load = () => {
    // Carrega do localStorage inicialmente (síncrono)
    // O Supabase será carregado depois de forma assíncrona
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') || []; }
    catch { return []; }
  };

  const persist = (arr) => {
    try {
      const json = JSON.stringify(arr || []);
      // chave oficial
      localStorage.setItem('bsx_fin_lanc', json);
      // espelho (legado)
      localStorage.setItem('lanc', json);
      // 🔧 backup SEMPRE igual ao estado atual (mesmo vazio)
      localStorage.setItem('bsx_fin_lanc_bak', json);
    } catch(_) {}
  };

  // ===== FUNÇÕES DE PERMISSÃO =====
window.canEditLanc = window.canEditLanc || function() {
  try {
    if (window.currentUser?.isAdmin) return true;
    if (window.IS_ADMIN) return true;
    // Adicione outras verificações de permissão aqui
    return true; // temporário: permite edição para todos
  } catch(_) {
    return true; // fallback seguro
  }
};

window.canDeleteLanc = window.canDeleteLanc || function() {
  try {
    if (window.currentUser?.isAdmin) return true;
    if (window.IS_ADMIN) return true;
    return false; // apenas admin pode deletar
  } catch(_) {
    return false;
  }
};

// ===== FUNÇÃO PARA CARREGAR DADOS DO FINANCEIRO =====
window.getFinanceiro = window.getFinanceiro || function() {
  return window.lanc || [];
};
  
// Se (e só se) a chave estiver ausente/corrompida, restaura.
// Vazio [] é um estado válido e NÃO deve restaurar.
(function finSelfHeal(){
  try{
    const curRaw = localStorage.getItem('bsx_fin_lanc');
    let cur = null, parseOk = true;
    if (curRaw != null) {
      try { cur = JSON.parse(curRaw); } catch(_) { parseOk = false; }
    }

    const precisaRestaurar = (curRaw == null) || !parseOk || (!Array.isArray(cur) && curRaw !== '[]');

    if (precisaRestaurar) {
      const mirrorRaw = localStorage.getItem('lanc');
      const bakRaw    = localStorage.getItem('bsx_fin_lanc_bak');
      const mirror = mirrorRaw ? JSON.parse(mirrorRaw) : null;
      const bak    = bakRaw    ? JSON.parse(bakRaw)    : null;
      const toUse  = Array.isArray(mirror) ? mirror
                    : Array.isArray(bak)    ? bak
                    : [];
      localStorage.setItem('bsx_fin_lanc', JSON.stringify(toUse));
    }
  }catch(_){}
})();

  

  // array “real” usado pelo proxy
  const backing = load();

  // proxy que salva a cada mudança (indices, length, etc.)
  const prox = new Proxy(backing, {
    set(target, prop, value){
      target[prop] = value;
      persist(target);
      return true;
    },
    deleteProperty(target, prop){
      delete target[prop];
      persist(target);
      return true;
    }
  });


  window.saveLanc = function () {
    try {
      const arr = window.__lancParaCache(Array.isArray(window.lanc) ? window.lanc : []);
      const json = JSON.stringify(arr);
      // Mantém localStorage como backup
      localStorage.setItem('bsx_fin_lanc', json);
      localStorage.setItem('lanc', json);
      if (arr.length) localStorage.setItem('bsx_fin_lanc_bak', json);
    } catch (_) {}
  };

})();

// ===== Fonte ÚNICA dos lançamentos do Financeiro =====
(function fixLancSource(){
  // carrega do localStorage se existir
  if (!Array.isArray(window.lanc)) {
    try{
      const cache = JSON.parse(localStorage.getItem('bsx_fin_lanc') || '[]');
      window.lanc = Array.isArray(cache) ? cache : [];
    } catch(_){ window.lanc = []; }
  }
  if (typeof lanc !== 'undefined' && Array.isArray(lanc) && lanc !== window.lanc
       && ((window.lanc?.length || 0) === 0)) {
     window.lanc = lanc;
   }
  // função de salvar
  window.saveLanc = window.saveLanc || function(){
    try {
      localStorage.setItem('bsx_fin_lanc', JSON.stringify(window.lanc)); // chave oficial
      // 🔔 Notifica sincronização (sem depender de novoLanc)
      if (typeof window.SyncManager !== 'undefined') {
        window.SyncManager.notify('financeiro', { changed: true });
      }
    } catch(_) {}
  };


})();

/* ===== Bootstrap Financeiro ===== */
window.sortState = window.sortState || { key: 'data', dir: 'desc' };

if (!Array.isArray(window.lanc)) {
  try {
    const cache = JSON.parse(localStorage.getItem('bsx_fin_lanc') || '[]');
    window.lanc = Array.isArray(cache) ? cache : [];
  } catch (_) {
    window.lanc = [];
  }
}
window.saveLanc = window.saveLanc || function () {
  try { localStorage.setItem('bsx_fin_lanc', JSON.stringify(window.lanc)); } catch(_) {}
};

/* dá uid a quem não tem (1x) */
(function ensureUids(){
  let changed = false;
  window.lanc.forEach(r=>{
    if (!r.uid) { r.uid = r.id || r.key || (crypto?.randomUUID?.() || String(Date.now()+Math.random())); changed = true; }
  });
  if (changed) window.saveLanc?.();
})();



// === Utils extras ===
const LSK_FIN_SORT   = 'bsx_fin_sort_v1';
const LSK_FIN_FILTER = 'bsx_fin_filter_v1';

// ===== Helpers de contexto (comprovante) =====
// Retorna 'mobile' | 'tablet' | 'desktop' com base no user-agent
window.__detectDevice = function () {
  try {
    const ua = navigator.userAgent || '';
    if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return 'tablet';
    if (/Mobile|iPhone|Android|IEMobile|Opera Mini|BlackBerry/i.test(ua)) return 'mobile';
    return 'desktop';
  } catch (_) { return 'desktop'; }
};

// User-agent curto e legível (browser + versão)
window.__uaShort = function () {
  try {
    const ua = navigator.userAgent || '';
    let browser = 'Navegador';
    if (/Edg\//.test(ua)) browser = 'Edge';
    else if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) browser = 'Chrome';
    else if (/Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) browser = 'Safari';
    else if (/Opera|OPR/.test(ua)) browser = 'Opera';
    let os = 'Sistema';
    if (/Windows/.test(ua)) os = 'Windows';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Android/.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    return `${browser} · ${os}`;
  } catch (_) { return 'Desconhecido'; }
};

// Nome/username do usuário atualmente logado
window.__currentUsername = function () {
  try {
    return window.UserAuth?.currentUser?.()?.username
        || window.currentUser?.nome
        || window.currentUser?.username
        || 'Sistema';
  } catch (_) { return 'Sistema'; }
};

// ===== CÓDIGOS DE TRANSAÇÃO =====
// Origem: DIR-EMPRESA-ROTA-AAMMDD-XXXX  (ex.: REC-BSX-041-261016-K7Q2)
//   DIR: REC = gerente → empresa · PAG = empresa → gerente · MAN = lançado direto no caixa
// Caixa:  CX-EMPRESA-AAMMDD-XXXX         (gerado na confirmação)
const __COD_ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // sem 0/O e 1/I
function __codSufixo(n = 4) {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => __COD_ALFABETO[b % __COD_ALFABETO.length]).join('');
}
function __codEmpresa(emp) {
  return String(emp || window.getCompany?.() || 'BSX').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'EMP';
}
function __codData(iso) {
  const d = String(iso || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10);
  const h = new Date();
  return String(h.getFullYear()).slice(2) + String(h.getMonth() + 1).padStart(2, '0') + String(h.getDate()).padStart(2, '0');
}
function __codRota(gerenteNome) {
  const m = String(gerenteNome || '').trim().match(/^(\d+)/);
  return m ? m[1].padStart(3, '0') : '000';
}

window.__gerarCodigoOrigem = function (direcao, { gerenteNome, data, empresa } = {}) {
  return [direcao, __codEmpresa(empresa), __codRota(gerenteNome), __codData(data), __codSufixo()].join('-');
};
window.__gerarCodigoCaixa = function (empresa) {
  return ['CX', __codEmpresa(empresa), __codData(), __codSufixo()].join('-');
};
const __RE_COD_ORIGEM = /^(REC|PAG|MAN)-([A-Z0-9]+)-(\d{3,})-(\d{2})(\d{2})(\d{2})-([A-Z0-9]{4})$/;
window.__ehCodigoOrigem = s => __RE_COD_ORIGEM.test(String(s || ''));
window.__decodificarCodigo = function (codigo) {
  const m = String(codigo || '').match(__RE_COD_ORIGEM);
  if (!m) return null;
  const tipos = {
    REC: 'Recebimento da prestação (gerente → empresa)',
    PAG: 'Pagamento da prestação (empresa → gerente)',
    MAN: 'Lançado direto no caixa'
  };
  return { direcao: m[1], tipo: tipos[m[1]], empresa: m[2], rota: m[3], data: `${m[6]}/${m[5]}/20${m[4]}` };
};

// Movimentos ativos de um pagamento da prestação: [{ codigo, valor, ref, lancadoPor, ... }].
// `valor` é o quanto aquele código move no caixa, no sentido do pagamento (negativo = estorno).
// Correção de valor já confirmado gera um movimento só com a diferença.
window.__codigosAtivos = function (pg) {
  if (Array.isArray(pg?.codigos)) return pg.codigos;
  if (!pg?.codigo) return [];
  return [{ codigo: pg.codigo, valor: Number(pg.valor) || 0,
            lancadoPor: pg.lancadoPor, lancadoEm: pg.lancadoEm, lancadoDispositivo: pg.lancadoDispositivo }];
};

// Cria (se faltar) a pendência de cada movimento ativo do pagamento. Idempotente.
window.__garantirPendenciasCodificadas = async function (prest, pg, { gerenteNome, company, jaConhecido, modalidade, infoBase } = {}) {
  const ehDivida = String(pg?.forma || '').toUpperCase() === 'DIVIDA_PAGA';
  const base = ehDivida ? 'PAGO' : 'RECEBIDO';
  const oposto = ehDivida ? 'RECEBIDO' : 'PAGO';
  const dm = iso => String(iso || '').slice(5).split('-').reverse().join('/');
  const periodo = infoBase || `${ehDivida ? 'Dívida ' : ''}Prest. ${dm(prest?.ini)}–${dm(prest?.fim)}`;
  let criadas = 0;

  for (const mov of window.__codigosAtivos(pg)) {
    const valor = Math.round((Number(mov?.valor) || 0) * 100) / 100;
    if (!mov?.codigo || !valor) continue;
    if (jaConhecido?.(mov.codigo)) continue;
    try {
      if (await window.PendenciasAPI.isConfirmed(mov.codigo)) continue;
      if (await window.PendenciasAPI.exists(mov.codigo)) continue;
      if (!mov.ref) {
        const antigo = await window.__legadoCobre(prest, pg);
        if (antigo) {
          console.warn('[Pendências] Pagamento já tratado no formato antigo', antigo, '→ trava', mov.codigo);
          await window.PendenciasAPI.confirm(mov.codigo);
          continue;
        }
      }
      const tipoCaixa = valor > 0 ? base : oposto;
      await window.PendenciasAPI.create({
        uid: mov.codigo, altUID: null,
        prestId: prest.id, gerenteId: prest.gerenteId,
        gerenteNome: gerenteNome || prest.gerenteNome || '',
        data: pg.data || prest.fim || prest.ini || '',
        valorOriginal: Math.abs(valor),
        valorConfirm: Math.abs(valor),
        info: periodo + (pg.obs && ehDivida ? ' - ' + pg.obs : '') +
              (mov.ref ? ` · correção de ${mov.ref}${valor < 0 ? ' (estorno)' : ''}` : ''),
        forma: ehDivida ? 'PIX' : (pg.forma || 'PIX'),
        tipoCaixa,
        tipo: tipoCaixa === 'PAGO' ? 'PAGAR' : 'RECEBER',
        company: company || undefined,
        modalidade: modalidade || 'JB',
        codigoReferencia: mov.ref || null,
        originator_user: mov.lancadoPor || null,
        originator_at: mov.lancadoEm || null,
        originator_device: mov.lancadoDispositivo || null
      });
      criadas++;
    } catch (e) {
      console.error('[Pendências] Falha ao criar pendência do código', mov.codigo, e);
    }
  }
  return criadas;
};

// Identificadores que o formato ANTIGO (sem código) usaria para este pagamento
window.__uidsLegados = function (prest, pg) {
  if (!prest?.id || !pg?.id || typeof window.__pgMakeUIDs !== 'function') return [];
  const orig = { ...pg, ...(pg.correcoes?.[0]?.de || {}) };   // valores de quando foi lançado
  if (String(orig.forma || '').toUpperCase() === 'DIVIDA_PAGA') {
    return [`DIVPAG:${prest.id}:${pg.id}:${Number(orig.valor) || 0}`];
  }
  const { stable, legacy } = window.__pgMakeUIDs(prest, orig);
  const ids = [legacy, `${stable}|I:${pg.id}`];
  const iguais = (prest.pagamentos || []).filter(x => x?.id !== pg.id &&
    window.__pgMakeUIDs(prest, { ...x, ...(x?.correcoes?.[0]?.de || {}) }).stable === stable);
  if (!iguais.length) ids.push(stable);   // código estável só identifica se for único
  return ids;
};

// O pagamento com código já foi CONFIRMADO/DESCARTADO pelo formato antigo (aparelho com
// versão antiga em cache)? Devolve o UID antigo, ou null. Pendência antiga apenas
// substituída pelo código novo (SUBSTITUIDO:) não conta.
window.__legadoCobre = async function (prest, pg) {
  const ids = window.__uidsLegados(prest, pg);
  if (!ids.length) return null;
  const info = await window.PendenciasAPI.travasInfo(ids);
  return ids.find(id => info.has(id) && !String(info.get(id)).startsWith('SUBSTITUIDO:')) || null;
};

// Prestação salva no banco no formato usado pelos helpers ({ id, ini, fim, pagamentos }) ou null
window.__carregarPrestacaoSalva = async function (prestId) {
  // FUTEBOL: pagamento da Prestação Futebol (prestacao_id 'FUT:<empresa>') fica em fut_estado.
  // Sem o módulo carregado dá erro ("tente novamente"), nunca retira a pendência como corrigida.
  if (String(prestId || '').startsWith('FUT:')) {
    if (!window.FutebolBanco?.prestacaoParaFinanceiro) throw new Error('módulo Futebol não carregado');
    return await window.FutebolBanco.prestacaoParaFinanceiro(prestId);
  }
  const client = window.SupabaseAPI?.client;
  if (!client || !prestId) throw new Error('sem conexão');
  const { data, error } = await client.from('prestacoes')
    .select('uid, periodo_ini, periodo_fim, dados').eq('uid', prestId).limit(1);
  if (error) throw error;
  const reg = data?.[0];
  if (!reg) {
    const { data: vg, error: eVg } = await client.from('vg_prestacoes').select('uid, data, dados').eq('uid', prestId).limit(1);
    if (eVg) { if (/vg_prestacoes/i.test(String(eVg.message || ''))) return null; throw eVg; }
    const r = vg?.[0];
    return r && Array.isArray(r.dados?.pagamentos)
      ? { id: r.uid, ini: r.data, fim: r.data, pagamentos: r.dados.pagamentos } : null;
  }
  if (!Array.isArray(reg.dados?.pagamentos)) return null;
  return { id: reg.uid, ini: reg.periodo_ini, fim: reg.periodo_fim, pagamentos: reg.dados.pagamentos };
};

// Localiza o código na prestação salva: { status: 'ativo'|'inativo'|'erro', prest, pg, mov }
window.__localizarCodigoNaPrestacao = async function (prestId, codigo) {
  try {
    const prest = await window.__carregarPrestacaoSalva(prestId);
    if (!prest) return { status: 'inativo' };
    for (const pg of prest.pagamentos) {
      const mov = window.__codigosAtivos(pg).find(m => m.codigo === codigo);
      if (mov) return { status: 'ativo', prest, pg, mov };
    }
    return { status: 'inativo', prest };
  } catch (e) {
    console.error('[Pendências] Não foi possível verificar o código na prestação:', e);
    return { status: 'erro' };
  }
};

// Pendência no formato antigo pertence a um pagamento que JÁ TEM código?
// { prest, pg } se sim; null se não; 'erro' se não deu para verificar
window.__pagamentoComCodigoDoLegado = async function (prestId, uids) {
  try {
    const prest = await window.__carregarPrestacaoSalva(prestId);
    if (!prest) return null;
    const alvo = new Set((uids || []).filter(Boolean));
    const pg = prest.pagamentos.find(x => x?.codigo && window.__uidsLegados(prest, x).some(u => alvo.has(u)));
    return pg ? { prest, pg } : null;
  } catch (e) {
    console.error('[Pendências] Não foi possível verificar a prestação:', e);
    return 'erro';
  }
};

// ===== COMPROVANTE (extrato bancário) =====
// Formata data/hora ISO em PT-BR (dd/mm/aaaa HH:MM)
window.__cmpFmtDT = function (iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    const dd = String(d.getDate()).padStart(2,'0');
    const mm = String(d.getMonth()+1).padStart(2,'0');
    const yy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2,'0');
    const mi = String(d.getMinutes()).padStart(2,'0');
    return `${dd}/${mm}/${yy} às ${hh}:${mi}`;
  } catch (_) { return '—'; }
};

// Emoji do dispositivo
window.__cmpDeviceLabel = function (dev) {
  const d = String(dev || '').toLowerCase();
  if (d === 'mobile') return '📱 Celular';
  if (d === 'tablet') return '📱 Tablet';
  if (d === 'desktop') return '💻 Computador';
  return '—';
};

// Abre o dialog do comprovante para um lançamento identificado por uid
window.abrirComprovante = function (uid) {
  try {
    const dlg = document.getElementById('dlgComprovante');
    if (!dlg) return;
    const lista = Array.isArray(window.lanc) ? window.lanc : [];
    const item = lista.find(l => (l?.uid || l?.id || l?.key) === uid);
    if (!item) {
      alert('Comprovante não encontrado.');
      return;
    }

    const isPago = String(item.status || '').toUpperCase() === 'PAGO';
    const txn = item.transaction_id || item.meta?.transaction_id || '';
    const NR = 'não registrado';

    // Faixa de cor conforme tipo
    const faixa = document.getElementById('cmpFaixa');
    const tipo  = document.getElementById('cmpTipo');
    if (faixa && tipo) {
      if (isPago) {
        faixa.style.background   = '#fef2f2';
        faixa.style.borderLeftColor = '#dc2626';
        tipo.style.color = '#991b1b';
        tipo.textContent = 'PAGAMENTO';
      } else {
        faixa.style.background   = '#f0fdf4';
        faixa.style.borderLeftColor = '#16a34a';
        tipo.style.color = '#166534';
        tipo.textContent = 'RECEBIMENTO';
      }
    }

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val ?? '—'; };

    // Cabeçalho
    set('cmpEmpresa', item.company || (window.getCompany?.() || '—'));

    // Valor
    const valorFmt = (typeof fmtBRL === 'function')
      ? fmtBRL(item.valor)
      : ('R$ ' + Number(item.valor || 0).toFixed(2).replace('.', ','));
    set('cmpValor', valorFmt);

    // Transação: código de origem (prestação/manual) + código do caixa
    const codigoOrigem = item.codigo_origem || item.meta?.codigo_origem || '';
    set('cmpCodOrigem', !codigoOrigem ? '— (lançamento anterior aos códigos)'
      : window.__ehCodigoOrigem(codigoOrigem) ? codigoOrigem : `${codigoOrigem} (formato antigo)`);
    const codeTxn = document.getElementById('cmpTxn');
    if (codeTxn) codeTxn.textContent = txn || '— (lançamento anterior aos códigos)';
    const correcaoDe = item.codigo_referencia || '';
    const rowCorr = document.getElementById('cmpCorrecaoRow');
    if (rowCorr) rowCorr.hidden = !correcaoDe;
    set('cmpCorrecaoDe', correcaoDe);
    const dec = window.__decodificarCodigo(codigoOrigem);
    set('cmpOrigTipo', dec
      ? `${dec.tipo} · ${dec.empresa}${dec.rota !== '000' ? ' · rota ' + dec.rota : ''} · ${dec.data}`
      : (/prest/i.test(item.categoria || '') ? 'Prestação de contas' : 'Lançamento no caixa'));
    set('cmpGerente', item.gerente || '—');
    set('cmpForma', item.forma || '—');
    set('cmpCategoria', item.categoria || '—');
    const dataFmt = (item.data || '').split('-').reverse().join('/') || '—';
    set('cmpData', dataFmt);

    // Origem: na prestação, quem lançou o pagamento; no lançamento manual, quem lançou no caixa
    const ehPrestacao = /^(REC|PAG)-/.test(codigoOrigem) || /^presta[cç][aã]o de contas/i.test(item.categoria || '');
    let origUser = item.originator_user || item.meta?.originator_user || '';
    let origAt   = item.originator_at   || item.meta?.originator_at   || null;
    let origDev  = item.originator_device || item.meta?.originator_device || '';
    if (!ehPrestacao && !origUser) {
      origUser = item.created_by || '';
      origAt   = origAt || item.created_at || null;
      origDev  = origDev || item.device || '';
    }
    set('cmpOrigUser', origUser || NR);
    set('cmpOrigAt',   origAt ? window.__cmpFmtDT(origAt) : NR);
    set('cmpOrigDev',  origDev ? window.__cmpDeviceLabel(origDev) : NR);

    // Confirmação (caixa)
    const confUser = item.created_by || item.meta?.confirmer_user || '';
    const confAt   = item.created_at || item.meta?.confirmer_at   || null;
    const confDev  = item.device     || item.meta?.confirmer_device || '';
    const confUA   = item.user_agent || item.meta?.confirmer_ua   || '';
    set('cmpConfUser', confUser || NR);
    set('cmpConfAt',   confAt ? window.__cmpFmtDT(confAt) : NR);
    set('cmpConfDev',  confDev ? window.__cmpDeviceLabel(confDev) : NR);
    const uaRow = document.getElementById('cmpConfUARow');
    if (uaRow) uaRow.textContent = confUA ? ('via ' + confUA)
      : ([origUser, origAt, origDev, confDev].some(v => !v) ? '"não registrado": lançamento feito antes de o sistema gravar esses dados' : '');

    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open','');
  } catch (e) {
    console.error('[Comprovante] erro:', e);
  }
};

// Delegação de clique: abre comprovante e fecha
document.addEventListener('click', function (ev) {
  const btn = ev.target.closest?.('[data-comprovante]');
  if (btn) {
    ev.preventDefault();
    ev.stopPropagation();
    window.abrirComprovante(btn.getAttribute('data-comprovante'));
    return;
  }
  if (ev.target?.id === 'cmpClose') {
    const dlg = document.getElementById('dlgComprovante');
    if (dlg?.open) dlg.close();
  }
}, true);

// ===== FUNÇÃO PARA RECARREGAR DO SUPABASE =====
window.carregarFinanceiroSupabase = async function() {
  try {
    if (window.SupabaseAPI?.lancamentos) {
      const data = await window.SupabaseAPI.lancamentos.getAll();
      if (Array.isArray(data)) {
        window.lanc = data;
        try {
          const cache = JSON.stringify(window.__lancParaCache(data));
          localStorage.setItem('bsx_fin_lanc', cache);
          localStorage.setItem('lanc', cache);
        } catch(_) {}
        window.renderFin?.();
        console.log('[Financeiro] ✅ Recarregado do Supabase:', data.length);
        return data;
      }
    }
  } catch(e) {
    console.error('[Financeiro] Erro ao recarregar:', e);
  }
  return window.lanc || [];
};
// === Helpers globais de UID (deixe no ESCOPO GLOBAL)
// ===== Helpers globais e robustos para UID =====
window.__fin_getUidFromClick = function(el){
  if (!el) return '';
  return el.dataset.id || el.dataset.edit || el.dataset.del || el.closest('tr')?.dataset?.uid || '';
};

window.__fin_findByUid = function(uid){
  const arr = window.lanc || [];
  let idx = arr.findIndex(x => String(x.uid) === String(uid));
  if (idx < 0) idx = arr.findIndex(x => String(x.id)  === String(uid));
  if (idx < 0) idx = arr.findIndex(x => String(x.key) === String(uid));
  return { idx, row: idx >= 0 ? arr[idx] : null };
};
// Procura o registro pelo conteúdo da <tr> quando o uid não bate
window.__fin_guessByRowEl = function(el){
  const tr = el && el.closest ? el.closest('tr') : null;
  if (!tr) return { idx:-1, row:null };

  const tds = tr.querySelectorAll('td');
  const gerente   = (tds[0]?.innerText || '').trim();
  const valorNum  = (()=> {
    const s = (tds[1]?.innerText || '').replace(/[^\d,,-]/g,'').replace(/\./g,'').replace(',','.');
    const n = parseFloat(s); return isFinite(n) ? n : 0;
  })();
  const status    = /RECEBIDO|PAGO/.exec(tds[2]?.innerText || '')?.[0] || '';
  const forma     = (tds[3]?.innerText || '').trim();
  const categoria = (tds[4]?.innerText || '').trim();
  const dataIso   = ((tds[5]?.innerText || '').trim().split('/').reverse().join('-')) || '';

  const arr = window.lanc || [];
  for (let i=0; i<arr.length; i++){
    const r = arr[i] || {};
    const rData = (r.data || '').slice(0,10);
    if (
      String((r.gerente||'').trim()) === gerente &&
      Math.abs(Number(r.valor||0) - valorNum) < 0.005 &&
      String(r.status||'') === status &&
      String(r.forma||'') === forma &&
      String(r.categoria||'') === categoria &&
      String(rData) === dataIso
    ){
      return { idx:i, row:r };
    }
  }
  return { idx:-1, row:null };
};


// ====== Abrir modal de edição (versão corrigida) ======
window.__fin_openDialog = function(src){
  const dlg  = document.getElementById('dlgLanc');
  const form = document.getElementById('formLanc');
  if (!dlg || !form) {
    console.error('Dialog ou formulário não encontrado');
    return;
  }

  let uid = '';
  let row = null;
  
  if (typeof src === 'string') {
    uid = src;
  } else if (src && src.nodeType === 1) {
    uid = window.__fin_getUidFromClick(src);
  }
  
  if (uid) {
    const result = window.__fin_findByUid(uid);
    row = result.row;
    
    if (!row && src && src.nodeType === 1) {
      const guess = window.__fin_guessByRowEl(src);
      row = guess.row;
    }
  }

  if (row) {
    dlg.setAttribute('data-editing', row.uid || row.id || row.key || uid);
    
    // Preenche o formulário
    if (form.gerente) form.gerente.value = row.gerente || '';
    if (form.valor) {
      const valorStr = row.valor != null ? String(row.valor).replace('.', ',') : '';
      form.valor.value = valorStr;
    }
    if (form.status) form.status.value = row.status || 'RECEBIDO';
    if (form.forma) form.forma.value = row.forma || 'PIX';
    if (form.categoria) form.categoria.value = row.categoria || '';
    if (form.data) {
      const dataVal = row.data || new Date().toISOString().slice(0,10);
      form.data.value = dataVal;
    }
  } else {
    // Novo lançamento
    dlg.removeAttribute('data-editing');
    form.reset();
    const dataInput = form.querySelector('[name="data"]');
    if (dataInput) {
      dataInput.value = new Date().toISOString().slice(0,10);
    }
  }

  // Abre o diálogo
  if (typeof dlg.showModal === 'function') {
    dlg.showModal();
  } else {
    dlg.setAttribute('open', 'open');
    dlg.style.display = 'block';
  }
};


// ====== Salvar (edita por uid/id/key de forma segura) ======
window.__fin_saveFromForm = async function(){
  const dlg  = document.getElementById('dlgLanc');
  const form = document.getElementById('formLanc');
  const btn  = document.getElementById('salvarLanc');

  if (btn?.dataset.busy === '1') return;
  if (btn) btn.dataset.busy = '1';

  const f   = new FormData(form);
  let valor = String(f.get('valor')||'').trim();
  if (valor.includes(',')) valor = valor.replace(/\./g,'').replace(',','.');

  const toIso = (typeof toISO==='function') ? toISO : (d)=>d;

  const reg = {
    gerente:   String(f.get('gerente')||'').trim(),
    valor:     parseFloat(valor||'0'),
    status:    f.get('status'),
    forma:     f.get('forma'),
    categoria: String(f.get('categoria')||'').trim(),
    data:      toIso(f.get('data'))
  };
  if (!reg.gerente || !reg.data || isNaN(reg.valor)){
    alert('Preencha os campos corretamente.');
    if (btn) btn.dataset.busy = '0';
    return;
  }

  const editing = dlg.getAttribute('data-editing');

  if (editing){
    if (!canEditLanc()){ alert('Você não tem permissão para editar.'); if (btn) btn.dataset.busy='0'; return; }
    const { idx, row } = window.__fin_findByUid(editing);
    if (idx > -1){
      // ✅ Atualiza no Supabase
      if (window.SupabaseAPI?.lancamentos) {
        try {
          await window.SupabaseAPI.lancamentos.update(editing, reg);
        } catch(e) {
          console.error('[Financeiro] Erro ao atualizar no Supabase:', e);
        }
      }
      window.lanc[idx] = {
        ...(row||{}),
        ...reg,
        uid: row?.uid || row?.id || row?.key || editing,
        editedAt: new Date().toISOString(),
        editedBy: (window.currentUser?.nome || window.UserAuth?.currentUser()?.username || 'Usuário')
      };
      
      // ✅ AUDITORIA - Lançamento editado
      if (typeof window.AuditLog !== 'undefined' && typeof window.AuditLog.log === 'function') {
        window.AuditLog.log('lancamento_editado', {
          id: window.lanc[idx].uid,
          gerente: reg.gerente,
          valor: reg.valor
        });
      }
    }
    dlg.removeAttribute('data-editing');
  } else {
    if (!Array.isArray(window.lanc)) window.lanc = [];
    const newId = (typeof uid === 'function' ? uid()
                    : (crypto?.randomUUID?.() || String(Date.now())));
    const agora = new Date().toISOString();
    const quem = window.__currentUsername?.() || 'Sistema';
    const disp = window.__detectDevice?.() || 'desktop';
    const novoManual = {
      uid: newId, ...reg,
      modalidade: window.RamoEmpresa?.atual?.() === 'VG' ? 'VG' : 'JB',
      codigo_origem: window.__gerarCodigoOrigem('MAN', { gerenteNome: reg.gerente, data: reg.data }),
      transaction_id: window.__gerarCodigoCaixa(),
      device: disp, user_agent: window.__uaShort?.() || '',
      originator_user: quem, originator_at: agora, originator_device: disp,
      created_by: quem, created_at: agora
    };
    window.lanc.push(novoManual);
    // ✅ Cria no Supabase
    if (window.SupabaseAPI?.lancamentos) {
      try {
        await window.SupabaseAPI.lancamentos.create(novoManual);
      } catch(e) {
        console.error('[Financeiro] Erro ao criar no Supabase:', e);
      }
    }
    
    // ✅ AUDITORIA - Lançamento criado
    if (typeof window.AuditLog !== 'undefined' && typeof window.AuditLog.log === 'function') {
      window.AuditLog.log('lancamento_criado', {
        id: newId,
        gerente: reg.gerente,
        valor: reg.valor
      });
    }
  }
  

  window.saveLanc?.();
  if (typeof dlg.close==='function') dlg.close(); else { dlg.removeAttribute('open'); dlg.style.display=''; }
  window.renderFin?.();
  if (btn) btn.dataset.busy = '0';
};

// ====== Excluir robusto (procura por uid/id/key) ======
window.__fin_deleteRow = async function(uid, el){
  const key = uid || '';
  if (!key) return;
  if (!canDeleteLanc()) { alert('Apenas ADMIN pode deletar.'); return; }
  if (!confirm('Deletar este lançamento?')) return;

  let { idx } = window.__fin_findByUid(key);
  if (idx === -1 && el && el.nodeType === 1){
    const g = window.__fin_guessByRowEl(el);
    idx = g.idx;
  }
  if (idx === -1) { alert('Registro não encontrado.'); return; }

  // garante uid estável daqui pra frente
  if (!window.lanc[idx].uid){
    window.lanc[idx].uid = window.lanc[idx].id || window.lanc[idx].key || (crypto?.randomUUID?.() || String(Date.now()));
    window.saveLanc?.();
  }

  // Salva dados para auditoria antes de excluir
  const lancExcluido = window.lanc[idx];

  // ✅ Deleta do Supabase
  const uidToDelete = window.lanc[idx]?.uid || window.lanc[idx]?.id || key;
  if (window.SupabaseAPI?.lancamentos) {
    try {
      await window.SupabaseAPI.lancamentos.delete(uidToDelete);
    } catch(e) {
      console.error('[Financeiro] Erro ao deletar do Supabase:', e);
    }
  }
  window.lanc.splice(idx, 1);
  window.saveLanc?.();
  window.renderFin?.();
  
  // ✅ AUDITORIA - Lançamento excluído
  if (typeof window.AuditLog !== 'undefined') {
    window.AuditLog.log('lancamento_excluido', {
      id: lancExcluido.uid,
      tipo: lancExcluido.tipo,
      gerente: lancExcluido.gerente,
      valor: lancExcluido.valor
    });
  }
};



function normalize(str){
  return (str||'')
    .toString()
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'') // tira acento
    .toLowerCase().trim();
}
function numSafe(x){ const n = Number(x); return isFinite(n) ? n : 0; }

function debounce(fn, wait=180){
  let t; return (...args)=>{ clearTimeout(t); t = setTimeout(()=>fn(...args), wait); };
}

// carrega/persiste sortState (assumindo sortState global já exista)
(function(){
  try{
    const saved = JSON.parse(localStorage.getItem(LSK_FIN_SORT)||'null');
    if(saved && saved.key && saved.dir) sortState = saved;
  }catch(e){}
})();
function saveSortState(){ try{ localStorage.setItem(LSK_FIN_SORT, JSON.stringify(sortState)); }catch(e){} }

// filtros (persistência opcional)
function saveFilters(){
  const payload = {
    mes:    document.getElementById('mes')?.value || '',
    ano:    document.getElementById('ano')?.value || '',
    status: document.getElementById('status')?.value || '',
    forma:  document.getElementById('forma')?.value || '',
    busca:  document.getElementById('busca')?.value || '',
    de:     document.getElementById('dataDe')?.value || '',
    ate:    document.getElementById('dataAte')?.value || ''
  };
  try{ localStorage.setItem(LSK_FIN_FILTER, JSON.stringify(payload)); }catch(e){}
}
function loadFilters(){
  try{
    const v = JSON.parse(localStorage.getItem(LSK_FIN_FILTER)||'null');
    if(!v) return;
    const set = (id,val)=>{ const el=document.getElementById(id); if(el) el.value = val||''; };
    set('mes',v.mes); set('ano',v.ano); set('status',v.status); set('forma',v.forma);
    set('busca',v.busca); set('dataDe',v.de); set('dataAte',v.ate);
  }catch(e){}
}

// aplica filtros atuais
function applyFilters(rows){
  const mes    = (document.getElementById('mes')?.value||'').trim();
  const ano    = (document.getElementById('ano')?.value||'').trim();
  const status = (document.getElementById('status')?.value||'').trim();
  const forma  = (document.getElementById('forma')?.value||'').trim();
  const buscaI = normalize(document.getElementById('busca')?.value||'');
  const de     = (document.getElementById('dataDe')?.value||'').trim();   // YYYY-MM-DD
  const ate    = (document.getElementById('dataAte')?.value||'').trim();  // YYYY-MM-DD

  return (rows||[]).filter(r=>{

    const d  = (r.data||'').slice(0,10);         // garantir YYYY-MM-DD
    const yy = d ? d.slice(0,4) : '';
    const mm = d ? d.slice(5,7) : '';

    if (mes && parseInt(mm||'0',10) !== parseInt(mes,10)) return false;
    if (ano && yy !== String(ano)) return false;

    if (status && (r.status||'') !== status) return false;
    if (forma  && (r.forma ||'') !== forma ) return false;

    if (de  && d && d < de)  return false;  // inclusivo no >= de
    if (ate && d && d > ate) return false;  // inclusivo no <= ate

    if (buscaI){
      const hay = [ r.gerente, r.categoria, r.forma, r.status,
                    r.codigo_origem, r.transaction_id, r.codigo_referencia ]
        .map(normalize).join(' ');
      if (!hay.includes(buscaI)) return false;
    }
    return true;
  });
}

// ordenação
function sortRows(rows){
  const {key,dir} = sortState || {key:'data', dir:'desc'};
  const asc = dir === 'asc';
  const arr = (rows||[]).slice();

  return arr.sort((a,b)=>{
    const va = a?.[key]; const vb = b?.[key];
    if (key === 'valor') {
      return asc ? numSafe(va)-numSafe(vb) : numSafe(vb)-numSafe(va);
    }
    if (key === 'data') {
      const da = (a?.data||''); const db = (b?.data||'');
      return asc ? da.localeCompare(db) : db.localeCompare(da);
    }
    const sa = String(va??''); const sb = String(vb??'');
    return asc ? sa.localeCompare(sb) : sb.localeCompare(sa);
  });
}

// ===== RENDER PRINCIPAL DO FINANCEIRO =====
function renderFin() {
  const tbody = document.getElementById('tbody');
  if (!tbody) {
    console.warn('tbody não encontrado');
    return;
  }
  
  try {
    // Garante que lanc existe
    if (!Array.isArray(window.lanc)) {
      window.lanc = [];
    }
    
    // Aplica filtros e ordenação
    let filtered = applyFilters(window.lanc);
    filtered = sortRows(filtered);
    
    // Calcula totais
    let totalRecebimentos = 0;
    let totalPagamentos = 0;
    
    filtered.forEach(function(item) {
      const valor = parseFloat(item.valor) || 0;
      if (item.status === 'RECEBIDO') {
        totalRecebimentos += valor;
      } else if (item.status === 'PAGO') {
        totalPagamentos += valor;
      }
    });
    
    const saldo = totalRecebimentos - totalPagamentos;
    
    // Atualiza totais na UI
    const elTotalRec = document.getElementById('totalRecebimentos');
    const elTotalPag = document.getElementById('totalPagamentos');
    const elSaldo = document.getElementById('saldo');
    
    if (elTotalRec) elTotalRec.textContent = fmtBRL(totalRecebimentos);
    if (elTotalPag) elTotalPag.textContent = fmtBRL(totalPagamentos);
    if (elSaldo) elSaldo.textContent = fmtBRL(saldo);
    
    // Renderiza linhas
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px">Nenhum lançamento encontrado.</td></tr>';
      return;
    }

    // Permissões (mesma convenção de core.js: excluir = admin)
    const cuRole  = window.UserAuth?.currentUser?.()?.role;
    const canDel  = (typeof window.canDeleteLanc === 'function')
      ? window.canDeleteLanc()
      : (cuRole === 'admin');
    const canEdit = (typeof window.canEditLanc === 'function')
      ? window.canEditLanc()
      : (window.UserAuth?.can ? window.UserAuth.can('financeiro_edit') : cuRole === 'admin');

    const rows = filtered.map(function(item) {
      const uid = item.uid || item.id || item.key || '';
      const data = (item.data || '').split('-').reverse().join('/');

      // Ícone de edição se o item foi editado
      let editIcon = '';
      if (item.editedAt) {
        const editDate = new Date(item.editedAt);
        const dateStr = editDate.toLocaleDateString('pt-BR');
        const timeStr = editDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const tooltip = 'Editado por: ' + (item.editedBy || 'Usuário') + '\\nEm: ' + dateStr + ' às ' + timeStr;
        editIcon = ' <span class="edit-icon" title="' + esc(tooltip) + '" style="cursor:help;font-size:0.85em;opacity:0.7;">✏️</span>';
      }

      return '<tr data-uid="' + uid + '" data-context="financeiro">' +
        '<td style="text-align:center">' +
          '<button type="button" class="btn ghost sm" data-comprovante="' + esc(uid) + '" title="Ver comprovante" ' +
          'style="padding:4px 10px; font-size:16px; line-height:1; cursor:pointer;">🧾</button>' +
        '</td>' +
        '<td>' + esc(item.gerente || '') + '</td>' +
        '<td style="text-align:right">' + fmtBRL(item.valor) + editIcon + '</td>' +
        '<td>' + esc(item.status || '') + '</td>' +
        '<td>' + esc(item.forma || '') + '</td>' +
        '<td>' + esc(item.categoria || '') + '</td>' +
        '<td>' + data + '</td>' +
        '<td class="fin-actions" style="white-space:nowrap">' +
          (canEdit ? '<button class="btn sm" data-edit="' + uid + '" data-context="financeiro">Editar</button> ' : '') +
          (canDel  ? '<button class="btn danger sm" data-del="' + uid + '" data-context="financeiro">Excluir</button>' : '') +
        '</td>' +
      '</tr>';
    }).join('');

    tbody.innerHTML = rows;

  } catch(error) {
    console.error('Erro em renderFin:', error);
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:red">Erro ao carregar dados</td></tr>';
  }
}

// Expor globalmente
window.renderFin = renderFin;

// Helper para carregar mais linhas
function loadMoreRows(data, startIndex) {
  const tbody = document.getElementById('tbody');
  if (!tbody) return;
  
  const fragment = document.createDocumentFragment();
  const nextBatch = data.slice(startIndex, startIndex + 100);
  
  // Remove botão "Carregar mais" anterior (última linha)
  const lastRow = tbody.lastElementChild;
  if (lastRow && lastRow.querySelector('button')) {
    lastRow.remove();
  }
  
  // Renderiza próximo lote
  nextBatch.forEach(item => {
    const tr = createTableRow(item);
    fragment.appendChild(tr);
  });
  
  tbody.appendChild(fragment);
  
  // Adiciona novo botão se ainda há mais
  const nextIndex = startIndex + 100;
  if (nextIndex < data.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.textAlign = 'center';
    td.style.padding = '20px';
    
    const btnMore = document.createElement('button');
    btnMore.className = 'btn';
    btnMore.textContent = `Carregar mais (${data.length - nextIndex} restantes)`;
    btnMore.onclick = () => loadMoreRows(data, nextIndex);
    
    td.appendChild(btnMore);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

// Cria uma linha da tabela a partir de um item
function createTableRow(item) {
  const tr = document.createElement('tr');
  
  const cells = [
    item.gerente || '',
    formatMoney(item.valor),
    item.status || '',
    item.forma || '',
    item.categoria || '',
    formatDate(item.data)
  ];
  
  cells.forEach(content => {
    const td = document.createElement('td');
    td.textContent = content;
    tr.appendChild(td);
  });
  
  // Ações (respeita permissões: mesma convenção de renderFin)
  const tdActions = document.createElement('td');
  const cuRole  = window.UserAuth?.currentUser?.()?.role;
  const canDel  = (typeof window.canDeleteLanc === 'function')
    ? window.canDeleteLanc()
    : (cuRole === 'admin');
  const canEdit = (typeof window.canEditLanc === 'function')
    ? window.canEditLanc()
    : (window.UserAuth?.can ? window.UserAuth.can('financeiro_edit') : cuRole === 'admin');

  if (canEdit) {
    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn sm';
    btnEdit.textContent = 'Editar';
    btnEdit.onclick = () => editarLancamento(item.id);
    tdActions.appendChild(btnEdit);
  }

  if (canDel) {
    if (canEdit) tdActions.appendChild(document.createTextNode(' '));
    const btnDel = document.createElement('button');
    btnDel.className = 'btn danger sm';
    btnDel.textContent = 'Excluir';
    btnDel.onclick = () => excluirLancamento(item.id);
    tdActions.appendChild(btnDel);
  }

  tr.appendChild(tdActions);
  
  return tr;
}

// Helpers
function formatMoney(value) {
  return 'R$ ' + (parseFloat(value) || 0)
    .toFixed(2)
    .replace('.', ',');
}
// ===== HELPER DE ESCAPE HTML =====
window.esc = window.esc || function(s) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  return String(s ?? '').replace(/[&<>"']/g, function(m) { return map[m]; });
};

// ===== HELPER DE FORMATAÇÃO DE MOEDA =====
window.fmtBRL = window.fmtBRL || function(n) {
  const num = parseFloat(n) || 0;
  return 'R$ ' + num.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

function formatDate(date) {
  if (!date) return '';
  const [y, m, d] = String(date).split('-');
  if (!y || !m || !d) return '';
  return `${d}/${m}/${y}`;
}



// ====================== FINANCEIRO: Confirmação de valores vindos de Prestações ======================

// ============================================
// PENDÊNCIAS - INTEGRAÇÃO SUPABASE
// ============================================
(function initFinanceiroPendencias() {
  if (window.__FIN_PEND_INITIALIZED) return;
  window.__FIN_PEND_INITIALIZED = true;

  // Constantes (compatibilidade)
  window.DB_CAIXA_PEND = 'DB_CAIXA_PEND';
  window.DB_CAIXA_CONF_OK = 'DB_CAIXA_CONF_OK';

  // ===== API SUPABASE =====
  const PendenciasAPI = {
    get client() { return window.SupabaseAPI?.client; },

    async getAll(empresa) {
      try {
        if (!this.client) {
          // Fallback localStorage
          try { return JSON.parse(localStorage.getItem('DB_CAIXA_PEND') || '[]'); } catch { return []; }
        }
        const company = empresa || window.getCompany?.() || 'BSX';
        const { data, error } = await this.client
          .from('pendencias')
          .select('*')
          .eq('company', company)
          .eq('status', 'PENDENTE')
          .order('data', { ascending: false });
        
        if (error) { console.error('[Pendencias] Erro:', error); return []; }

        // 🔒 Pendência já processada não pode ficar na fila: código com trava
        // (confirmada/descartada) ou já presente num lançamento do caixa
        const linhas = data || [];
        const ids = linhas.flatMap(r => [r.uid, r.alt_uid]);
        const travadas = await this.travadas(ids);
        const noCaixa = await this.jaNoCaixa(ids);
        const ja = id => !!id && (travadas.has(id) || noCaixa.has(id));
        const velhas = linhas.filter(r => ja(r.uid) || ja(r.alt_uid));
        for (const r of velhas) {
          console.warn('[Pendencias] Já processada antes; retirando da fila:', r.uid);
          await this.confirm(r.uid);   // grava a trava (se faltava) e apaga da fila
        }

        return linhas.filter(r => !velhas.includes(r)).map(r => ({
          id: r.id, uid: r.uid, altUID: r.alt_uid,
          gerenteId: r.gerente_id, gerenteNome: r.gerente,
          valorOriginal: Number(r.valor_original) || 0,
          valorConfirm: Number(r.valor_confirm) || 0,
          forma: r.forma || 'PIX', data: r.data || '',
          info: r.info || '', prestId: r.prestacao_id,
          tipoCaixa: r.tipo_caixa || 'RECEBIDO',
          status: r.status || 'PENDENTE', edited: r.edited || false,
          company: r.company || null,   // ✅ Necessário p/ propagar ao lançamento
          // Metadados de auditoria (para o comprovante)
          originator_user: r.originator_user || null,
          originator_at: r.originator_at || null,
          originator_device: r.originator_device || null,
          codigoReferencia: r.codigo_referencia || null,
          modalidade: r.modalidade || 'JB'
        }));
      } catch(e) { console.error('[Pendencias] Erro:', e); return []; }
    },

    async create(item) {
      try {
        if (!this.client) {
          // Fallback localStorage
          const arr = JSON.parse(localStorage.getItem('DB_CAIXA_PEND') || '[]');
          arr.push(item);
          localStorage.setItem('DB_CAIXA_PEND', JSON.stringify(arr));
          return item.uid;
        }
        // ✅ Prioriza a empresa do item (vem da prestação/gerente).
        // Só cai no getCompany() se o item não tiver company definida.
        const company = item.company || window.getCompany?.() || 'BSX';
        const uid = item.uid || window.uid?.() || crypto.randomUUID();

        // Payload base (sem colunas opcionais que podem não existir no banco)
        const payload = {
          uid, alt_uid: item.altUID || null,
          gerente: item.gerenteNome || '', gerente_id: item.gerenteId || null,
          valor_original: Number(item.valorOriginal) || 0,
          valor_confirm: Number(item.valorConfirm || item.valorOriginal) || 0,
          forma: item.forma || 'PIX',
          data: item.data || new Date().toISOString().slice(0,10),
          info: item.info || '', prestacao_id: item.prestId || null,
          tipo_caixa: item.tipoCaixa || 'RECEBIDO',
          status: 'PENDENTE', edited: false, company
        };
        // Metadados de auditoria (só grava se o item forneceu — colunas devem existir no banco)
        if (item.originator_user)   payload.originator_user   = item.originator_user;
        if (item.originator_at)     payload.originator_at     = item.originator_at;
        if (item.originator_device) payload.originator_device = item.originator_device;
        if (item.codigoReferencia)  payload.codigo_referencia = item.codigoReferencia;
        if (item.modalidade && item.modalidade !== 'JB') payload.modalidade = item.modalidade;

        let { error: errIns } = await this.client.from('pendencias').insert([payload]);
        // Fallback enquanto o SQL não foi rodado: tenta sem as colunas opcionais
        for (let t = 0; t < 2 && errIns && errIns.code !== '23505'; t++) {
          const msg = String(errIns.message || '');
          if (/originator_/i.test(msg)) {
            delete payload.originator_user;
            delete payload.originator_at;
            delete payload.originator_device;
          } else if (/codigo_referencia/i.test(msg)) {
            delete payload.codigo_referencia;
          } else break;
          ({ error: errIns } = await this.client.from('pendencias').insert([payload]));
        }
        if (errIns) throw errIns;
        console.log('[Pendencias] ✅ Criada:', uid);
        return uid;
      } catch(e) { console.error('[Pendencias] Erro ao criar:', e); throw e; }
    },

    async update(uid, dados) {
      try {
        if (!this.client) return;
        const dbRow = {};
        if (dados.valorConfirm !== undefined) dbRow.valor_confirm = Number(dados.valorConfirm);
        if (dados.edited !== undefined) dbRow.edited = dados.edited;
        if (dados.status !== undefined) dbRow.status = dados.status;
        
        await this.client.from('pendencias').update(dbRow).eq('uid', uid);
        console.log('[Pendencias] ✅ Atualizada:', uid);
      } catch(e) { console.error('[Pendencias] Erro ao atualizar:', e); }
    },

    async delete(uid) {
      try {
        if (!this.client) {
          let arr = JSON.parse(localStorage.getItem('DB_CAIXA_PEND') || '[]');
          arr = arr.filter(p => p.uid !== uid);
          localStorage.setItem('DB_CAIXA_PEND', JSON.stringify(arr));
          return;
        }
        await this.client.from('pendencias').delete().eq('uid', uid);
        console.log('[Pendencias] ✅ Deletada:', uid);
      } catch(e) { console.error('[Pendencias] Erro ao deletar:', e); }
    },

    async confirm(uid) {
      try {
        if (!this.client) {
          const s = new Set(JSON.parse(localStorage.getItem('DB_CAIXA_CONF_OK') || '[]'));
          s.add(uid);
          localStorage.setItem('DB_CAIXA_CONF_OK', JSON.stringify([...s]));
          return true;
        }
        const company = window.getCompany?.() || 'BSX';
        const quem = window.__currentUsername?.() || window.currentUser?.nome || '';
        // Trava primeiro, depois tira da fila; qualquer erro é devolvido (não fica silencioso)
        for (let tentativa = 1; tentativa <= 2; tentativa++) {
          const { error: e1 } = await this.client.from('pendencias_confirmadas')
            .upsert([{ uid, company, confirmed_by: quem }], { onConflict: 'uid' });
          const { error: e2 } = e1 ? { error: null }
            : await this.client.from('pendencias').delete().eq('uid', uid);
          if (!e1 && !e2) { console.log('[Pendencias] ✅ Confirmada:', uid); return true; }
          console.error(`[Pendencias] Erro ao confirmar (tentativa ${tentativa}):`, e1 || e2);
        }
        return false;
      } catch(e) { console.error('[Pendencias] Erro ao confirmar:', e); return false; }
    },

    // UIDs (entre os informados) que já viraram lançamento no caixa (codigo_origem)
    async jaNoCaixa(uids) {
      const lista = [...new Set((uids || []).filter(Boolean))];
      const res = new Set();
      if (!this.client || !lista.length) return res;
      for (let i = 0; i < lista.length; i += 50) {
        const { data, error } = await this.client.from('lancamentos')
          .select('codigo_origem').in('codigo_origem', lista.slice(i, i + 50));
        if (error) { if (!/codigo_origem/i.test(String(error.message || ''))) console.error('[Pendencias] Erro ao ler caixa:', error); break; }
        (data || []).forEach(r => res.add(r.codigo_origem));
      }
      return res;
    },

    // Trava → quem/como processou (confirmed_by). "SUBSTITUIDO:<código>" = pendência no formato
    // antigo descartada porque o pagamento tem código novo (NÃO significa que entrou no caixa).
    async travasInfo(uids) {
      const lista = [...new Set((uids || []).filter(Boolean))];
      const res = new Map();
      if (!this.client || !lista.length) return res;
      for (let i = 0; i < lista.length; i += 50) {
        const { data, error } = await this.client.from('pendencias_confirmadas')
          .select('uid, confirmed_by').in('uid', lista.slice(i, i + 50));
        if (error) throw error;
        (data || []).forEach(r => res.set(r.uid, r.confirmed_by || ''));
      }
      return res;
    },

    async marcarSubstituida(uid, codigoNovo) {
      if (!this.client || !uid) return false;
      const { error } = await this.client.from('pendencias_confirmadas').insert([{
        uid, company: window.getCompany?.() || 'BSX', confirmed_by: 'SUBSTITUIDO:' + codigoNovo
      }]);
      if (error && error.code !== '23505') { console.error('[Pendencias] Erro ao marcar substituída:', error); return false; }
      const { error: e2 } = await this.client.from('pendencias').delete().eq('uid', uid);
      return !e2;
    },

    // UIDs (entre os informados) que já têm trava de confirmação/descarte
    async travadas(uids) {
      const lista = [...new Set((uids || []).filter(Boolean))];
      const res = new Set();
      if (!this.client || !lista.length) return res;
      for (let i = 0; i < lista.length; i += 50) {
        const { data, error } = await this.client.from('pendencias_confirmadas')
          .select('uid').in('uid', lista.slice(i, i + 50));
        if (error) { console.error('[Pendencias] Erro ao ler travas:', error); continue; }
        (data || []).forEach(r => res.add(r.uid));
      }
      return res;
    },

    async exists(uid) {
      try {
        if (!this.client) return false;
        const { data } = await this.client.from('pendencias').select('uid').eq('uid', uid).maybeSingle();
        return !!data;
      } catch { return false; }
    },

    async isConfirmed(uid) {
      try {
        if (!this.client) {
          const s = new Set(JSON.parse(localStorage.getItem('DB_CAIXA_CONF_OK') || '[]'));
          return s.has(uid);
        }
        const { data } = await this.client
          .from('pendencias_confirmadas')
          .select('uid').eq('uid', uid).maybeSingle();
        return !!data;
      } catch { return false; }
    },

    async getConfirmedSet() {
      try {
        if (!this.client) {
          return new Set(JSON.parse(localStorage.getItem('DB_CAIXA_CONF_OK') || '[]'));
        }
        const company = window.getCompany?.() || 'BSX';
        const { data } = await this.client
          .from('pendencias_confirmadas')
          .select('uid').eq('company', company);
        return new Set((data || []).map(r => r.uid));
      } catch { return new Set(); }
    },

    async migrate() {
      try {
        const raw = localStorage.getItem('DB_CAIXA_PEND');
        if (!raw) { console.log('[Pendencias] Nada para migrar'); return { migrated: 0 }; }
        
        const local = JSON.parse(raw);
        if (!Array.isArray(local) || !local.length) return { migrated: 0 };
        
        console.log(`[Pendencias] 🔄 Migrando ${local.length} pendências...`);
        let migrated = 0;
        
        for (const item of local) {
          try {
            const { data: existing } = await this.client
              .from('pendencias').select('uid').eq('uid', item.uid).maybeSingle();
            if (existing) continue;
            
            await this.create(item);
            migrated++;
          } catch(e) { console.warn('Erro ao migrar:', e); }
        }
        
        // Migra confirmações
        const confRaw = localStorage.getItem('DB_CAIXA_CONF_OK');
        if (confRaw) {
          const confs = JSON.parse(confRaw);
          for (const uid of confs) {
            try {
              await this.client.from('pendencias_confirmadas')
                .upsert([{ uid, company: window.getCompany?.() || 'BSX' }], { onConflict: 'uid' });
            } catch {}
          }
          console.log(`[Pendencias] ✅ ${confs.length} confirmações migradas`);
        }
        
        console.log(`[Pendencias] ✅ Migradas: ${migrated}`);
        localStorage.setItem('DB_CAIXA_PEND_backup', raw);
        return { migrated };
      } catch(e) { console.error('[Pendencias] Erro:', e); return { migrated: 0 }; }
    }
  };

// Expor globalmente
window.PendenciasAPI = PendenciasAPI;
window.SupabaseAPI = window.SupabaseAPI || {};
window.SupabaseAPI.pendencias = PendenciasAPI;  // ✅ ADICIONE ESTA LINHA
window.migrarPendenciasParaSupabase = () => PendenciasAPI.migrate();


// ===== FUNÇÕES DE COMPATIBILIDADE - SOMENTE SUPABASE =====
let _pendCache = null;

window.__getPendencias = function() {
  // Retorna o cache se existir, senão array vazio
  // O cache é preenchido pelo __getPendenciasAsync
  return _pendCache || [];
};

window.__getPendenciasAsync = async function() {
  _pendCache = await PendenciasAPI.getAll();
  console.log('[Pendencias] ✅ Carregado do Supabase:', _pendCache.length);
  return _pendCache;
};

window.__setPendencias = function(arr) {
  _pendCache = arr;
  // NÃO salva no localStorage - o Supabase é a fonte única
};

window.__addPendencia = async function(item) {
  await PendenciasAPI.create(item);
  _pendCache = await PendenciasAPI.getAll(); // Recarrega do Supabase
};

window.__removePendencia = async function(uid) {
  await PendenciasAPI.delete(uid);
  _pendCache = await PendenciasAPI.getAll(); // Recarrega do Supabase
};

window.__getConfSet = async function() {
  return await PendenciasAPI.getConfirmedSet();
};

window.__getConfSetAsync = async function() {
  return await PendenciasAPI.getConfirmedSet();
};

window.__addConf = async function(uid) {
  if (!uid) return true;
  return await PendenciasAPI.confirm(uid);
};

window.__getLanc = function() {
  return Array.isArray(window.lanc) ? window.lanc : (window.lanc = []);
};

window.__setLanc = function(novo) {
  try {
    if (Array.isArray(novo)) window.lanc = novo;
    window.saveLanc?.();
  } catch {}
};

// ✅ CARREGA DO SUPABASE NA INICIALIZAÇÃO
(async function initPendenciasFromSupabase() {
  try {
    // Aguarda o client estar pronto
    let tentativas = 0;
    while (!PendenciasAPI.client && tentativas < 50) {
      await new Promise(r => setTimeout(r, 100));
      tentativas++;
    }
    
    if (PendenciasAPI.client) {
      _pendCache = await PendenciasAPI.getAll();
      console.log('[Pendencias] ✅ Inicializado do Supabase:', _pendCache.length, 'pendências');
      
      // Re-renderiza se a tela de pendências estiver aberta
      if (typeof renderFinPendencias === 'function') {
        renderFinPendencias();
      }
    }
  } catch(e) {
    console.error('[Pendencias] Erro ao inicializar:', e);
  }
})();

  // ===== FUNÇÕES DE UID =====
  window.__pgMakeUIDs = function(prest, pg) {
    const pid = prest?.id ?? 'prest';
    const data = pg?.data || prest?.fim || prest?.ini || '';
    const v = Number(pg?.valor) || 0;
    const forma = String(pg?.forma || pg?.tipo || '').trim().toUpperCase();
    const stable = `P:${pid}|D:${data}|V:${v.toFixed(2)}|F:${forma}`;
    const legacy = `prest:${pid}:${pg?.id ?? ''}:${data}:${v}`;
    return { stable, legacy };
  };

  window.__negMakeUID = function(prest, valorAbs) {
    const pid = prest?.id ?? 'prest';
    const data = prest?.fim || prest?.ini || '';
    const v = Number(valorAbs) || 0;
    return { stable: `NEG:${pid}|D:${data}|V:${v.toFixed(2)}`, legacy: `prest:saida:${pid}:${data}:${v}` };
  };

  // ===== SINCRONIZAÇÃO =====
  window.syncPendenciasFromPrest = async function() {
    try {
      // ✅ CORREÇÃO: Carrega prestações do Supabase (fonte principal)
      let prests = [];
      try {
        if (window.carregarPrestacoesGlobal) {
          prests = await window.carregarPrestacoesGlobal();
        } else {
          // Fallback para localStorage
          const DB_PREST_KEY = window.DB_PREST || 'bsx_prestacoes_v1';
          const raw = localStorage.getItem(DB_PREST_KEY);
          prests = raw ? JSON.parse(raw) : [];
        }
        if (!Array.isArray(prests)) prests = [];
      } catch { return 0; }

      // Carrega pendências do Supabase
      const pend = await window.__getPendenciasAsync();
      const pendUIDs = new Set(pend.map(p => p.uid).filter(Boolean));
      const pendAlt = new Set(pend.map(p => p.altUID).filter(Boolean));

      const lancs = window.__getLanc();
      const confirmados = await window.__getConfSetAsync();
      const confirmadosFromUID = new Set([
        ...(lancs || []).map(x => x?.meta?.fromUID).filter(Boolean),
        ...confirmados
      ]);

      let novos = 0;
      let removidas = 0;

      for (const p of prests) {
        const gerenteNome = (window.gerentes || []).find(g =>
          String(g.uid) === String(p.gerenteId)
        )?.nome || p?.gerenteNome || '(excluído)';

        const pagamentos = []
          .concat(Array.isArray(p.pagamentos) ? p.pagamentos : [])
          .concat(Array.isArray(p.pagamentosNormais) ? p.pagamentosNormais : [])
          .filter(x => {
            const f = String((x.forma || x.tipo || '') + '').trim().toUpperCase();
            // DIVIDA_PAGA antiga (sem código) é tratada só no salvamento da prestação
            return !x?.cancelado && f !== 'ADIANTAMENTO' && f !== 'VALE' && (f !== 'DIVIDA_PAGA' || !!x?.codigo);
          });

        const info = 'Prest. ' + (p.ini || '').slice(5).split('-').reverse().join('/') +
                     '–' + (p.fim || '').slice(5).split('-').reverse().join('/');

        // Pagamentos com código de origem: cada movimento (original/correção) é a própria pendência
        for (const pg of pagamentos.filter(x => x?.codigo)) {
          // Pagamento com código: pendência no formato antigo para ele é sempre duplicata → sai da fila
          for (const antigo of window.__uidsLegados(p, pg).filter(u => pendUIDs.has(u) || pendAlt.has(u))) {
            const pAnt = pend.find(x => x.uid === antigo || x.altUID === antigo);
            if (!pAnt) continue;
            console.warn('[Pendências] Pendência antiga duplicada de pagamento com código; retirando:', pAnt.uid, '→', pg.codigo);
            if (await PendenciasAPI.marcarSubstituida(pAnt.uid, pg.codigo)) {
              if (pAnt.altUID) await PendenciasAPI.marcarSubstituida(pAnt.altUID, pg.codigo);
              pendUIDs.delete(pAnt.uid); pendAlt.delete(pAnt.altUID);
              removidas++;
            }
          }
          // Original na fila, mas o pagamento já foi confirmado pelo formato antigo → sai da fila
          for (const mov of window.__codigosAtivos(pg).filter(m => !m.ref && pendUIDs.has(m.codigo))) {
            if (await window.__legadoCobre(p, pg)) {
              console.warn('[Pendências] Já confirmado no formato antigo; retirando da fila:', mov.codigo);
              if (await PendenciasAPI.confirm(mov.codigo)) { pendUIDs.delete(mov.codigo); confirmadosFromUID.add(mov.codigo); removidas++; }
            }
          }
          novos += await window.__garantirPendenciasCodificadas(p, pg, {
            gerenteNome,
            jaConhecido: uid => pendUIDs.has(uid) || confirmadosFromUID.has(uid)
          });
          window.__codigosAtivos(pg).forEach(m => pendUIDs.add(m.codigo));
        }

        // Pagamentos antigos (sem código): pagamentos iguais (mesma data, valor e forma)
        // têm o mesmo código "estável"; por isso cada um também é identificado pelo próprio id.
        const grupos = new Map();
        pagamentos.filter(x => !x?.codigo).forEach((pg, idx) => {
          const uids = window.__pgMakeUIDs(p, pg);
          const proprios = pg?.id ? [uids.legacy, `${uids.stable}|I:${pg.id}`] : [];
          if (!grupos.has(uids.stable)) grupos.set(uids.stable, []);
          grupos.get(uids.stable).push({ pg, uids, proprios, idx });
        });

        const marcado = uid => pendUIDs.has(uid) || pendAlt.has(uid) || confirmadosFromUID.has(uid);

        for (const [stable, itens] of grupos) {
          const stableUsado = marcado(stable);
          const cobertos = itens.filter(it => it.proprios.some(marcado));
          const aCriar = itens.filter(it => !cobertos.includes(it));
          // Registro antigo só com o código estável cobre um (e apenas um) pagamento do grupo
          if (stableUsado && cobertos.length === 0) aCriar.shift();

          let stableLivre = !stableUsado;
          for (const it of aCriar) {
            const uid = stableLivre ? stable : `${stable}|I:${it.pg.id || it.idx}`;
            const altUID = it.pg?.id ? it.uids.legacy : `${it.uids.legacy}|I:${it.idx}`;

            // Falha em um pagamento não pode interromper a sincronização dos demais
            try {
              // ✅ CORREÇÃO: Verificação extra no Supabase antes de criar
              const jaConfirmado = await PendenciasAPI.isConfirmed(uid) ||
                                   await PendenciasAPI.isConfirmed(altUID);
              if (jaConfirmado) {
                console.log('⚠️ Pendência já confirmada no Supabase, ignorando:', uid);
                confirmadosFromUID.add(uid);
                if (uid === stable) stableLivre = false;
                continue;
              }

              await PendenciasAPI.create({
                uid, altUID,
                prestId: p.id, gerenteId: p.gerenteId, gerenteNome,
                data: it.pg.data || p.fim || p.ini || '',
                valorOriginal: Number(it.pg.valor) || 0,
                valorConfirm: Number(it.pg.valor) || 0,
                info,
                forma: it.pg.forma || it.pg.tipo || 'PRESTAÇÃO',
                tipoCaixa: 'RECEBIDO'
              });

              pendUIDs.add(uid);
              pendAlt.add(altUID);
              if (uid === stable) stableLivre = false;
              novos++;
            } catch (e) {
              console.error('[syncPendenciasFromPrest] Falha ao criar pendência:', uid, e);
            }
          }
        }
      }

      // Video game: segunda garantia caso a pendência não tenha nascido ao salvar a prestação
      try {
        novos += await window.VideoGame?.garantirPendencias?.({
          jaConhecido: uid => pendUIDs.has(uid) || confirmadosFromUID.has(uid)
        }) || 0;
      } catch (e) { console.error('[syncPendenciasFromPrest] Video game:', e); }

      if (novos > 0 || removidas > 0) {
        _pendCache = await PendenciasAPI.getAll();
        try { renderFinPendencias?.(); } catch(_){}
        console.log('✅ Pendências sincronizadas:', novos, 'novas,', removidas, 'retiradas');
      }
      return novos;
    } catch (e) { console.error('Erro em syncPendenciasFromPrest:', e); return 0; }
  };

  // Carrega pendências do Supabase no início
  setTimeout(async () => {
    if (window.SupabaseAPI?.client) {
      await window.__getPendenciasAsync();
      console.log('[Pendencias] ✅ Cache carregado do Supabase');
    }
  }, 2000);

  console.log('✅ [Pendencias] API Supabase inicializada. Use migrarPendenciasParaSupabase() para migrar.');
})();

// ===== HELPER PARA FORMATAÇÃO DE DATA =====
function fmtData(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

window.fmtData = fmtData; // Expõe globalmente


// ===== RENDERIZAÇÃO DE PENDÊNCIAS =====


// FUTEBOL: a lista fica acessível para quem cria pendências (Futebol, Video game e sync já chamam window.renderFinPendencias)
window.renderFinPendencias = renderFinPendencias;

function renderFinPendencias(){
  const box = document.getElementById('finPendenciasBox');
  if(!box) return;

  const pend = __getPendencias().filter(p => p.status === 'PENDENTE');
  
  // Separa recebimentos e pagamentos
  const recebimentos = pend.filter(p => p.tipoCaixa === 'RECEBIDO' || p.tipo === 'RECEBER');
  const pagamentos = pend.filter(p => p.tipoCaixa === 'PAGO' || p.tipo === 'PAGAR');

  if (pend.length === 0) {
    box.innerHTML = '<p style="padding:20px;text-align:center;color:#666">Nenhuma pendência no momento.</p>';
    return;
  }

  let html = '';

  // ===== SEÇÃO: PAGAMENTOS PENDENTES =====
  if (pagamentos.length > 0) {
    html += `
      <div style="margin-bottom: 30px;">
        <h3 style="
          background: #fee; 
          color: #c00; 
          padding: 12px 16px; 
          margin: 0 0 16px 0;
          border-radius: 8px;
          font-size: 18px;
        ">
          ⚠️ PAGAMENTOS PENDENTES (Empresa deve ao gerente)
        </h3>
        <table class="fin-table" style="margin-bottom: 20px;">
          <thead>
            <tr>
              <th>Data</th>
              <th>Gerente</th>
              <th>Info</th>
              <th>Valor original</th>
              <th>Valor p/ confirmar</th>
              <th>Forma</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>`;

    pagamentos.forEach(p => {
      html += `
        <tr data-pend-id="${p.id}" style="background: #fff3f3;">
          <td>${fmtData(p.data||'')}</td>
          <td><strong>${esc(p.gerenteNome||'')}</strong></td>
          <td>${esc(p.info||'')}</td>
          <td style="color:#b91c1c;font-weight:600">-${fmtBRL(p.valorOriginal||0)}</td>
          <td>
            <input 
              type="number" 
              step="0.01" 
              value="${Number(p.valorConfirm||0)}"
              data-pend-edit="${p.id}"
              style="width:120px;padding:6px;border:2px solid #fca5a5;border-radius:4px"
            >
            ${p.edited ? '<span class="pill-editado" style="background:#fca5a5;color:#7f1d1d">EDITADO</span>' : ''}
          </td>
          <td>${esc(p.forma||'PIX')}</td>
          <td style="white-space:nowrap">
            <button 
              class="btn" 
              data-pend-confirm="${p.id}"
              style="background:#b91c1c"
            >Confirmar Pagamento</button>
            <button 
              class="btn ghost" 
              data-pend-discard="${p.id}"
            >Descartar</button>
          </td>
        </tr>`;
    });

    html += '</tbody></table></div>';
  }

  // ===== SEÇÃO: RECEBIMENTOS PENDENTES =====
  if (recebimentos.length > 0) {
    html += `
      <div>
        <h3 style="
          background: #eff; 
          color: #06c; 
          padding: 12px 16px; 
          margin: 0 0 16px 0;
          border-radius: 8px;
          font-size: 18px;
        ">
          💰 RECEBIMENTOS PENDENTES (Gerente deve à empresa)
        </h3>
        <table class="fin-table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Gerente</th>
              <th>Info</th>
              <th>Valor original</th>
              <th>Valor p/ confirmar</th>
              <th>Forma</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>`;

    recebimentos.forEach(p => {
      html += `
        <tr data-pend-id="${p.id}">
          <td>${fmtData(p.data||'')}</td>
          <td><strong>${esc(p.gerenteNome||'')}</strong></td>
          <td>${esc(p.info||'')}</td>
          <td style="color:#16a34a;font-weight:600">${fmtBRL(p.valorOriginal||0)}</td>
          <td>
            <input 
              type="number" 
              step="0.01" 
              value="${Number(p.valorConfirm||0)}"
              data-pend-edit="${p.id}"
              style="width:120px;padding:6px;border:2px solid #d1d5db;border-radius:4px"
            >
            ${p.edited ? '<span class="pill-editado">EDITADO</span>' : ''}
          </td>
          <td>${esc(p.forma||'PRESTAÇÃO')}</td>
          <td style="white-space:nowrap">
            <button 
              class="btn" 
              data-pend-confirm="${p.id}"
            >Confirmar</button>
            <button 
              class="btn ghost" 
              data-pend-discard="${p.id}"
            >Descartar</button>
          </td>
        </tr>`;
    });

    html += '</tbody></table></div>';
  }

  box.innerHTML = html;
}

// Delegação de eventos da área de pendências
// Delegação de eventos da área de pendências
(function bindFinPendEvents(){
  if (window.__finPendBound) return; 
  window.__finPendBound = true;

  // Event listener para inputs
  document.addEventListener('input', async function(e) {
    const inp = e.target.closest('#finPendenciasBox [data-pend-edit]');
    if (!inp) return;

    const tr = inp.closest('tr[data-pend-id]');
    const id = tr?.getAttribute('data-pend-id');
    if (!id) return;

    const pend = __getPendencias();
    const idx = pend.findIndex(function(x) { return x.id === id; });
    if (idx < 0) return;

    const val = parseFloat(String(inp.value).replace(',','.')) || 0;
    pend[idx].valorConfirm = val;
    pend[idx].edited = (Math.abs(val - (Number(pend[idx].valorOriginal)||0)) > 0.0001);
    __setPendencias(pend);

    // Re-render só a badge "EDITADO"
    const badgeCell = tr.querySelector('td:nth-child(5)');
    if (badgeCell) {
      const had = badgeCell.querySelector('.pill-editado');
      if (pend[idx].edited && !had) {
        const span = document.createElement('span');
        span.className = 'pill-editado';
        span.textContent = 'EDITADO';
        badgeCell.appendChild(span);
      }
      if (!pend[idx].edited && had) {
        had.remove();
      }
    }
  }, true);

  // Event listener para cliques
  document.addEventListener('click', async function(e) {
    const target = e.target;
    
    const btnC = target.closest('#finPendenciasBox [data-pend-confirm]');
    if (btnC) {
      e.preventDefault();
      e.stopPropagation();

      // ⚡ IMEDIATO: bloqueia o botão AO PRIMEIRO click (antes de qualquer await)
      // Isso é o que resolve o problema de double-tap no mobile.
      if (btnC.disabled || btnC.dataset.processing === '1') {
        console.log('[Fin] Confirm já em processamento — ignorando clique duplicado.');
        return;
      }
      btnC.dataset.processing = '1';
      btnC.disabled = true;
      const textoOriginal = btnC.textContent;
      btnC.textContent = '⏳ Processando...';

      const tr = btnC.closest('tr[data-pend-id]');
      const id = tr?.getAttribute('data-pend-id');

      if (!id) {
        console.error('ID não encontrado');
        btnC.disabled = false;
        btnC.dataset.processing = '';
        btnC.textContent = textoOriginal;
        return;
      }

      // ⚡ LOCK global por UID da pendência
      // (evita 2 handlers concorrentes com mesma pendência processando em paralelo)
      window.__pendConfirmLock = window.__pendConfirmLock || new Set();
      if (window.__pendConfirmLock.has(id)) {
        console.log('[Fin] Pendência já em processamento (lock global) — abortando.');
        return;
      }
      window.__pendConfirmLock.add(id);

      const pend = __getPendencias();
      const i = pend.findIndex(function(x) { return x.id == id; });

      if (i < 0) {
        alert('Pendência não encontrada (talvez já tenha sido confirmada por outra sessão).');
        window.__pendConfirmLock.delete(id);
        // Re-render pra remover a linha zumbi
        try { renderFinPendencias?.(); } catch(_){}
        return;
      }

      const p = pend[i];

      try {
        const lancs = __getLanc();

        // ✅ DETERMINA SE É ENTRADA OU SAÍDA
        const ehSaida = (p.tipoCaixa === 'PAGO') || (p.tipo === 'PAGAR');
        const statusFinal = ehSaida ? 'PAGO' : 'RECEBIDO';

        // Mensagem de confirmação diferente para pagamentos
        if (ehSaida) {
          const confirmMsg = `Confirmar PAGAMENTO de ${fmtBRL(p.valorConfirm||0)} para ${p.gerenteNome}?\n\nEste valor SAIRÁ do caixa.`;
          if (!confirm(confirmMsg)) {
            btnC.disabled = false;
            btnC.dataset.processing = '';
            btnC.textContent = textoOriginal;
            window.__pendConfirmLock.delete(id);
            return;
          }
        }

        // ⚡ IDEMPOTÊNCIA (memória deste aparelho)
        const codigoOrigem = window.__ehCodigoOrigem?.(p.uid) ? p.uid : null;   // código novo (REC/PAG)
        const jaConfirmado = (lancs || []).find(l =>
          l?.meta?.fromUID === p.uid ||
          (p.altUID && l?.meta?.fromUID === p.altUID) ||
          l?.codigo_origem === p.uid ||
          (p.altUID && l?.codigo_origem === p.altUID)
        );

        // Retira da fila. comTrava = o valor já foi tratado no caixa (grava a trava para não voltar).
        const retirarPendencia = async (msg, comTrava) => {
          alert(msg);
          pend.splice(i, 1);
          __setPendencias(pend);
          try {
            if (comTrava) { await __addConf(p.uid); if (p.altUID) await __addConf(p.altUID); }
            else await window.PendenciasAPI?.delete?.(p.uid);
          } catch(_){}
          try { renderFinPendencias?.(); } catch(_){}
          try { window.renderFin?.(); } catch(_){}
        };
        const MSG_JA = (detalhe) => '⚠️ Este valor JÁ foi lançado no caixa antes.\n\n' +
          (detalhe ? detalhe + '\n\n' : '') + 'Nada foi lançado de novo. A pendência será retirada da fila.';
        const MSG_CORRIGIDO = '⚠️ Este valor foi corrigido ou removido na prestação depois de ir para o caixa.\n\n' +
          'Nada foi lançado. A pendência será retirada; o valor correto aparece como nova pendência.';

        if (jaConfirmado) {
          console.warn('[Fin] Pendência já confirmada anteriormente:', p.uid, '→ lanc:', jaConfirmado.uid);
          await retirarPendencia(MSG_JA(`Código do caixa: ${jaConfirmado.transaction_id || '—'}`), true);
          return;
        }

        // 🔒 Trava no banco: este código já foi confirmado/descartado → pendência velha
        const travas = await window.PendenciasAPI.travadas([p.uid, p.altUID]);
        if (travas.size) {
          await retirarPendencia(MSG_JA(`Código já processado: ${[...travas].join(', ')}`), true);
          return;
        }

        // 🔒 Pendência no formato antigo de um pagamento que já tem código (criada por aparelho
        // com versão antiga em cache) é cópia: nunca pode ser confirmada
        if (!codigoOrigem && p.prestId) {
          const dono = await window.__pagamentoComCodigoDoLegado(p.prestId, [p.uid, p.altUID]);
          if (dono === 'erro') {
            alert('Não foi possível verificar a prestação deste pagamento. Tente novamente.');
            btnC.disabled = false;
            btnC.dataset.processing = '';
            btnC.textContent = textoOriginal;
            return;
          }
          if (dono) {
            const codigoNovo = dono.pg.codigo;
            const noCaixa = await window.PendenciasAPI.jaNoCaixa(window.__codigosAtivos(dono.pg).map(m => m.codigo));
            await window.PendenciasAPI.marcarSubstituida(p.uid, codigoNovo);
            if (p.altUID) await window.PendenciasAPI.marcarSubstituida(p.altUID, codigoNovo);
            pend.splice(i, 1);
            __setPendencias(pend);
            alert(noCaixa.size
              ? MSG_JA(`Este pagamento já entrou no caixa pelo código ${[...noCaixa].join(', ')}.`)
              : `⚠️ Esta pendência é uma cópia antiga do pagamento ${codigoNovo}.\n\n` +
                `Nada foi lançado. Confirme pela pendência com o código ${codigoNovo}.`);
            if (!noCaixa.size) {
              try { await window.__garantirPendenciasCodificadas(dono.prest, dono.pg, { gerenteNome: p.gerenteNome, company: p.company }); } catch(_){}
              try { await window.__getPendenciasAsync(); } catch(_){}
            }
            try { renderFinPendencias?.(); } catch(_){}
            return;
          }
        }

        // 🔒 Código novo: precisa continuar ativo na prestação e não pode ter sido
        // confirmado antes pelo formato antigo (aparelho com versão antiga em cache)
        if (codigoOrigem) {
          const loc = await window.__localizarCodigoNaPrestacao(p.prestId, codigoOrigem);
          if (loc.status === 'erro') {
            alert('Não foi possível verificar a prestação deste pagamento. Tente novamente.');
            btnC.disabled = false;
            btnC.dataset.processing = '';
            btnC.textContent = textoOriginal;
            return;
          }
          if (loc.status === 'inativo') { await retirarPendencia(MSG_CORRIGIDO, false); return; }
          if (!loc.mov.ref) {
            const antigo = await window.__legadoCobre(loc.prest, loc.pg);
            if (antigo) {
              await retirarPendencia(MSG_JA(`Já confirmado pelo formato antigo: ${antigo}`), true);
              return;
            }
          }
        }

        // 🆔 Código do caixa (CX-EMPRESA-AAMMDD-XXXX), ligado ao código de origem
        const uidLanc = (typeof window.uid === 'function' ? window.uid() : 'f_' + Date.now() + '_' + Math.random());
        const txnId = window.__gerarCodigoCaixa(p.company);

        // ✅ Metadados do CONFIRMADOR (usuário atual, dispositivo, momento)
        const confirmerUser   = window.__currentUsername?.() || 'Sistema';
        const confirmerDevice = window.__detectDevice?.()    || 'desktop';
        const confirmerUA     = window.__uaShort?.()         || '';

        // Cria o novo lançamento
        const novoLanc = {
          uid: uidLanc,
          transaction_id: txnId,          // 🆔 código do caixa
          codigo_origem: p.uid,           // 🆔 identidade do pagamento (único no banco: nunca entra 2x)
          codigo_referencia: p.codigoReferencia || null,  // código corrigido por este movimento
          gerente: p.gerenteNome || '',
          valor: Number(p.valorConfirm) || 0,
          status: statusFinal,
          forma: p.forma || (ehSaida ? 'PIX' : 'PRESTAÇÃO'),
          // FUTEBOL: modalidade FUTEBOL → 'Futebol (SAÍDA)'/'Futebol (ENTRADA)'; JB e VG continuam iguais
          categoria: (p.modalidade === 'FUTEBOL' ? 'Futebol' : p.modalidade === 'VG' ? 'Video game' : 'Prestação de contas') + (ehSaida ? ' (SAÍDA)' : ' (ENTRADA)'),
          modalidade: p.modalidade || 'JB',
          data: p.data || (new Date()).toISOString().slice(0,10),
          // ✅ CRÍTICO: herda a company da pendência para não gravar no caixa errado
          company: p.company || (window.getCompany?.() || 'BSX'),
          // Metadados de auditoria (para o comprovante)
          device: confirmerDevice,
          user_agent: confirmerUA,
          originator_user: p.originator_user || null,
          originator_at: p.originator_at || null,
          originator_device: p.originator_device || null,
          meta: {
            from: 'prestacao',
            fromUID: p.uid,
            prestId: p.prestId || null,
            editado: !!p.edited,
            editadoDe: Number(p.valorOriginal) || 0,
            tipoPendencia: ehSaida ? 'PAGAMENTO' : 'RECEBIMENTO',
            transaction_id: txnId,
            codigo_origem: p.uid,
            // Contexto adicional
            confirmer_user: confirmerUser,
            confirmer_device: confirmerDevice,
            confirmer_ua: confirmerUA,
            originator_user: p.originator_user || null,
            originator_at: p.originator_at || null,
            originator_device: p.originator_device || null
          },
          createdAt: new Date().toISOString()
        };

        // Se o valor foi editado, marca como editado
        if (p.edited) {
          novoLanc.editedAt = new Date().toISOString();
          novoLanc.editedBy = (window.currentUser?.nome || window.UserAuth?.currentUser()?.username || 'Usuário');
        }
    
        // ✅ SALVA NO SUPABASE primeiro: se o banco recusar, nada entra no caixa local
        if (window.SupabaseAPI?.lancamentos?.create) {
          const criado = await window.SupabaseAPI.lancamentos.create(novoLanc);
          if (criado?.__jaExistia) {
            await retirarPendencia(MSG_JA(`Código de origem: ${criado.codigo_origem || p.uid}\n` +
                                          `Código do caixa: ${criado.transaction_id || '—'}`), true);
            try { await window.carregarFinanceiroSupabase?.(); } catch(_){}
            return;
          }

          // 🔒 Conferência pós-gravação: se a prestação foi corrigida neste mesmo instante, desfaz
          if (codigoOrigem &&
              (await window.__localizarCodigoNaPrestacao(p.prestId, codigoOrigem)).status === 'inativo') {
            try { await window.SupabaseAPI.lancamentos.delete(uidLanc); } catch(_){}
            await retirarPendencia(MSG_CORRIGIDO, false);
            return;
          }
        }

        lancs.push(novoLanc);

// Salva localmente como backup
__setLanc(lancs);
if (typeof window.saveLanc === 'function') {
  window.saveLanc();
}
        
        // ✅ AUDITORIA - Registra confirmação
        if (typeof window.AuditLog !== 'undefined' && typeof window.AuditLog.log === 'function') {
          const acaoAudit = ehSaida ? 'pagamento_confirmado' : 'recebimento_confirmado';
          window.AuditLog.log(acaoAudit, {
            id: novoLanc.uid,
            gerente: novoLanc.gerente,
            valor: novoLanc.valor,
            valorOriginal: Number(p.valorOriginal) || 0,
            editado: !!p.edited
          });
        }
        
        // Marca como confirmado (trava + retira da fila) — com verificação
        const travou = await __addConf(p.uid) && (!p.altUID || await __addConf(p.altUID));
        if (!travou) {
          alert('⚠️ O valor FOI lançado no caixa, mas a pendência não pôde ser retirada da fila agora.\n\n' +
                'NÃO confirme de novo. Ao atualizar a página ela some sozinha; se continuar, avise o administrador.');
        }
    
        // Remove da fila de pendências
        pend.splice(i, 1);
        __setPendencias(pend);
    
        // Atualiza as interfaces
        if (typeof renderFinPendencias === 'function') {
          renderFinPendencias();
        }
        if (typeof window.renderFin === 'function') {
          window.renderFin();
        }
        
        // Feedback
        const mensagem = ehSaida 
          ? 'Pagamento confirmado! Valor debitado do caixa.'
          : 'Recebimento confirmado! Valor creditado no caixa.';
          
        if (typeof window.showNotification === 'function') {
          window.showNotification(mensagem, 'success');
        } else {
          alert(mensagem);
        }
        
        // ✅ NOTIFICA SINCRONIZAÇÃO
        if (typeof window.SyncManager !== 'undefined') {
          window.SyncManager.notify('financeiro', {
            confirmacao: true,
            tipo: ehSaida ? 'pagamento' : 'recebimento'
          });
        }

      } catch(error) {
        console.error('Erro ao confirmar:', error);
        alert('Erro ao confirmar: ' + error.message);
        // Reabilita o botão em caso de erro
        btnC.disabled = false;
        btnC.dataset.processing = '';
        btnC.textContent = textoOriginal;
      } finally {
        // ⚡ SEMPRE libera o lock global, sucesso ou erro
        window.__pendConfirmLock?.delete(id);
      }

      return;
    }

    // ✅ Botão DESCARTAR
    const btnD = target.closest('#finPendenciasBox [data-pend-discard]');
    if (btnD) {
      e.preventDefault();
      e.stopPropagation();
      
      // ✅ Executa como async
      (async () => {
      // Só ADMIN pode descartar
      if (!(window.canDeleteLanc && window.canDeleteLanc())) {
        alert('Apenas ADMIN pode descartar pendências.');
        return;
      }

      const tr = btnD.closest('tr[data-pend-id]');
      const id = tr?.getAttribute('data-pend-id');

      if (!confirm('Remover esta pendência da fila? Isso NÃO cria lançamento no caixa.')) {
        return;
      }

      const pendencias = __getPendencias();
      const pendenciaDescartada = pendencias.find(function(x) { return x.id == id; });
      
// ✅ DELETA DO SUPABASE (não apenas do cache local)
if (pendenciaDescartada) {
  // Usa o uid ou id para deletar
  const uidToDelete = pendenciaDescartada.uid || pendenciaDescartada.id;
  await window.__removePendencia(uidToDelete);

  // ✅ Marca como "processada" para não recriar automaticamente.
  // Trava intencional: protege o caixa contra duplicações se o mesmo
  // pagamento for salvo de novo na prestação sem intenção.
  // Para "desfazer" uma trava específica (recuperar em outra empresa,
  // por exemplo), use db/destravar-pendencias-descartadas.sql.
  if (window.PendenciasAPI?.confirm) {
    await window.PendenciasAPI.confirm(uidToDelete);
  }
  if (pendenciaDescartada.altUID) {
    await window.PendenciasAPI?.confirm(pendenciaDescartada.altUID);
  }

  console.log('[Pendencias] ✅ Descartada e marcada como processada:', uidToDelete);
}
      // ✅ AUDITORIA - Registra descarte
      if (pendenciaDescartada && typeof window.AuditLog !== 'undefined' && typeof window.AuditLog.log === 'function') {
        const ehSaida = (pendenciaDescartada.tipoCaixa === 'PAGO') || (pendenciaDescartada.tipo === 'PAGAR');
        const acaoAudit = ehSaida ? 'pagamento_descartado' : 'recebimento_descartado';
        window.AuditLog.log(acaoAudit, {
          gerente: pendenciaDescartada.gerenteNome,
          valor: pendenciaDescartada.valorConfirm || pendenciaDescartada.valorOriginal,
          info: pendenciaDescartada.info
        });
      }
      
      if (typeof renderFinPendencias === 'function') {
        renderFinPendencias();
      }
      
      })(); // ✅ Fecha a função async
      return;
    }
  }, true);
})();

// Hook principal: sempre que abrir/atualizar o Financeiro, sincroniza e renderiza pendências
(function hookFinanceiro(){
  // Guarda referência do renderFin original (se houver)
  const _origRenderFin = window.renderFin;
  window.renderFin = function(){
    try {
      syncPendenciasFromPrest();   // puxa novas pendências das prestações
      renderFinPendencias();       // mostra a seção "A confirmar"
    } catch(_) {}
    // chama o render original do caixa
    if (typeof _origRenderFin === 'function') return _origRenderFin();
  };

  // Se já estamos no financeiro e alguém chamou renderFin antes:
  // rodamos uma vez agora também
  try {
    syncPendenciasFromPrest();
    renderFinPendencias();
  } catch(_){}
})();

(function bindFinRowActions(){
  const page = document.getElementById('pageFinanceiro');
  if (!page || page.__finRowsBound) return;
  page.__finRowsBound = true;

  page.addEventListener('click', (e)=>{
    const btn = e.target.closest('[data-fin],[data-edit],[data-del]');
    if (!btn) return;

    const action =
      btn.dataset.fin ||
      (btn.hasAttribute('data-edit') ? 'edit'
       : btn.hasAttribute('data-del') ? 'del' : '');

    const uid = window.__fin_getUidFromClick(btn);

    if (action === 'edit'){
      e.preventDefault();
      window.__fin_openDialog(uid || btn);
      return;
    }

    if (action === 'del'){
      e.preventDefault();
      if (!canDeleteLanc()) { alert('Apenas ADMIN pode excluir.'); return; }
      if (!uid) return;
      if (!confirm('Excluir este lançamento?')) return;

      const { idx } = window.__fin_findByUid(uid);
      if (idx === -1) { alert('Registro não encontrado.'); return; }

      window.lanc.splice(idx, 1);
      window.saveLanc?.();
      window.renderFin?.();
      return;
    }
  }, {capture:false});
})();

// filtros reagem
['mes','ano','status','forma','busca','dataDe','dataAte'].forEach(id=>{
  const el = document.getElementById(id);
  if (!el) return;
  const fn = ()=>{ saveFilters(); renderFin(); };
  el.addEventListener('input', fn);
  el.addEventListener('change', fn);
});

// impressão A4
function imprimirFinanceiroA4(){
  const rows = sortRows(applyFilters(window.lanc));
  const empresa = window.getCompany?.() || 'BSX';
  const dataAtual = new Date().toLocaleDateString('pt-BR');
  
  const linhas = rows.map(r => `
    <tr>
      <td>${esc(r.gerente||'')}</td>
      <td class="valor">${fmtBRL(numSafe(r.valor))}</td>
      <td class="status ${r.status==='RECEBIDO'?'recebido':'pago'}">${esc(r.status||'')}</td>
      <td>${esc(r.forma||'')}</td>
      <td>${esc(r.categoria||'')}</td>
      <td class="data">${(r.data||'').split('-').reverse().join('/')}</td>
    </tr>`).join('');

  const html = `
<!doctype html><html>
<head>
<meta charset="utf-8">
<title>Financeiro - ${empresa}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 3mm 8mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: Arial, sans-serif;
    color: #111;
    margin: 0;
    padding: 0;
    font-size: 9px;
    line-height: 1.2;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 4px 0;
    border-bottom: 2px solid #222;
    margin-bottom: 4px;
    page-break-after: avoid;
  }
  .header-left { font-weight: bold; font-size: 12px; }
  .header-right { font-size: 8px; color: #666; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 8px;
  }
  th, td {
    padding: 3px 4px;
    border-bottom: 1px solid #ddd;
    text-align: left;
  }
  thead th {
    background: #222;
    color: #fff;
    font-size: 8px;
    font-weight: bold;
  }
  thead { display: table-header-group; }
  tbody tr { page-break-inside: avoid; }
  tbody tr:nth-child(even) { background: #f9f9f9; }
  .valor { text-align: right; white-space: nowrap; font-family: monospace; }
  .data { white-space: nowrap; text-align: center; }
  .status { text-align: center; font-weight: bold; font-size: 7px; }
  .status.recebido { color: #0b6b0b; }
  .status.pago { color: #b00; }
  .total-rows {
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px solid #222;
    font-size: 8px;
    text-align: right;
    color: #666;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="header-left">FINANCEIRO - ${esc(empresa)}</div>
    <div class="header-right">Impresso em ${dataAtual} | ${rows.length} registros</div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:25%">GERENTE/ROTA</th>
        <th style="width:12%">VALOR</th>
        <th style="width:12%">STATUS</th>
        <th style="width:12%">FORMA</th>
        <th style="width:25%">CATEGORIA</th>
        <th style="width:14%">DATA</th>
      </tr>
    </thead>
    <tbody>${linhas || '<tr><td colspan="6" style="text-align:center">Sem lançamentos.</td></tr>'}</tbody>
  </table>
  <div class="total-rows">Total: ${rows.length} lançamentos</div>
  <script>window.print(); setTimeout(()=>window.close(), 500);<\/script>
</body></html>`.trim();

  let w = null;
  try { w = window.open('', '_blank'); } catch(_) {}

  if (w && w.document){
    w.document.open();
    w.document.write(html);
    w.document.close();
    try { w.focus(); } catch(_) {}
    return;
  }

  const blob = new Blob([html], {type:'text/html'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 30000);
}


// ===== Helpers de ações gerais (usados pela delegação única) =====
function __fin_printCaixa(){
  // ✅ Usa os MESMOS filtros aplicados na tela (mês, ano, status, forma, busca, período)
  const rows = (typeof sortRows === 'function' && typeof applyFilters === 'function')
    ? sortRows(applyFilters(window.lanc || []))
    : (window.lanc || []);

  const empresa = window.getCompany?.() || 'BSX';
  const dataAtual = new Date().toLocaleString('pt-BR');

  // Rótulo do período (para o cabeçalho)
  const mes  = document.getElementById('mes')?.value || '';
  const ano  = document.getElementById('ano')?.value || '';
  const de   = document.getElementById('dataDe')?.value || '';
  const ate  = document.getElementById('dataAte')?.value || '';
  const busca = document.getElementById('busca')?.value || '';
  const forma = document.getElementById('forma')?.value || '';
  const mesesNome = ['','Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  let periodoTxt = '';
  if (de || ate) {
    periodoTxt = `${de ? de.split('-').reverse().join('/') : '…'} a ${ate ? ate.split('-').reverse().join('/') : '…'}`;
  } else if (mes || ano) {
    periodoTxt = `${mes ? mesesNome[Number(mes)] + '/' : ''}${ano || ''}`;
  } else {
    periodoTxt = 'Todos os lançamentos';
  }
  const filtrosExtras = [];
  if (forma) filtrosExtras.push(`Forma: ${forma}`);
  if (busca) filtrosExtras.push(`Busca: "${busca}"`);

  // Separa recebidos e pagos
  const recebidos = rows.filter(r => String(r.status || '').toUpperCase() === 'RECEBIDO');
  const pagos     = rows.filter(r => String(r.status || '').toUpperCase() === 'PAGO');

  const num = (v) => Number(v) || 0;
  const totalRec = recebidos.reduce((a, r) => a + num(r.valor), 0);
  const totalPag = pagos.reduce((a, r) => a + num(r.valor), 0);
  const saldo    = totalRec - totalPag;

  const linhas = (lista) => lista.map(r => `
    <tr>
      <td>${esc(r.gerente || '—')}</td>
      <td>${esc(r.forma || '—')}</td>
      <td>${esc(r.categoria || '—')}</td>
      <td class="data">${(r.data || '').split('-').reverse().join('/')}</td>
      <td class="num">${fmtBRL(num(r.valor))}</td>
    </tr>`).join('') || `<tr><td colspan="5" class="vazio">Nenhum lançamento nesta categoria.</td></tr>`;

  const html = `
<!doctype html><html>
<head>
<meta charset="utf-8">
<title>Caixa - ${empresa}</title>
<style>
  @page { size: A4 portrait; margin: 8mm 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; color: #111; margin: 0; padding: 0; font-size: 11px; }
  .header {
    display: flex; justify-content: space-between; align-items: center;
    padding: 4px 0 6px; border-bottom: 2px solid #111; margin-bottom: 8px;
  }
  .header-title { font-size: 18px; font-weight: 700; }
  .header-sub { font-size: 10px; color: #555; margin-top: 2px; }
  .header-right { font-size: 10px; color: #666; text-align: right; }

  .totais {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;
    margin-bottom: 10px;
  }
  .card {
    padding: 10px 12px; border-radius: 8px;
    color: #fff; text-align: left;
    print-color-adjust: exact; -webkit-print-color-adjust: exact;
  }
  .card .lbl { font-size: 10px; opacity: 0.9; text-transform: uppercase; letter-spacing: 0.4px; }
  .card .val { font-size: 18px; font-weight: 700; margin-top: 3px; }
  .card.rec { background: #16a34a; }
  .card.pag { background: #dc2626; }
  .card.sal { background: ${saldo >= 0 ? '#2563eb' : '#7c2d12'}; }
  .card .sub { font-size: 10px; opacity: 0.85; margin-top: 2px; }

  /* Seções: NÃO usar page-break-inside: avoid porque com listas longas
     isso força quebra da página inteira para não cortar a seção.
     Deixamos a impressão fluir naturalmente. */
  .secao { margin-bottom: 10px; }
  .secao h3 {
    font-size: 12px; margin: 0 0 4px; padding: 5px 10px;
    color: #fff; border-radius: 4px 4px 0 0;
    print-color-adjust: exact; -webkit-print-color-adjust: exact;
  }
  .secao.rec h3 { background: #16a34a; }
  .secao.pag h3 { background: #dc2626; }
  .secao .count { font-size: 10px; opacity: 0.9; font-weight: 400; margin-left: 6px; }
  /* Cabeçalho da tabela repete em todas as páginas */
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }

  table { width: 100%; border-collapse: collapse; font-size: 10px; }
  th, td { padding: 5px 8px; border-bottom: 1px solid #e5e7eb; text-align: left; }
  th {
    background: #f3f4f6; color: #333;
    text-transform: uppercase; font-size: 9px; letter-spacing: 0.3px;
  }
  td.num { text-align: right; font-family: ui-monospace, monospace; font-weight: 600; }
  td.data { white-space: nowrap; }
  tfoot td {
    background: #f9fafb; font-weight: 700; font-size: 11px;
    border-top: 2px solid #333; border-bottom: none;
  }
  .vazio {
    text-align: center; color: #6b7280; font-style: italic; padding: 12px !important;
  }

  .rodape {
    margin-top: 20px; padding-top: 10px; border-top: 1px solid #e5e7eb;
    display: grid; grid-template-columns: 1fr 1fr; gap: 20px;
    font-size: 11px;
  }
  .rodape .box {
    background: #f9fafb; padding: 10px 12px; border-radius: 6px;
    border-left: 4px solid #333;
  }
  .rodape .box.saldo { border-left-color: ${saldo >= 0 ? '#2563eb' : '#dc2626'}; background: ${saldo >= 0 ? '#eff6ff' : '#fef2f2'}; }
  .rodape .box .lbl { font-size: 10px; text-transform: uppercase; color: #555; letter-spacing: 0.4px; }
  .rodape .box .val { font-size: 18px; font-weight: 700; margin-top: 3px; color: ${saldo >= 0 ? '#1e40af' : '#991b1b'}; }

  .assinaturas {
    margin-top: 30px; display: grid; grid-template-columns: 1fr 1fr; gap: 60px;
    padding-top: 10px;
  }
  .assinaturas .linha {
    border-top: 1px solid #333; padding-top: 4px;
    text-align: center; font-size: 10px; color: #555;
  }
  .print-btn {
    position: fixed; top: 16px; right: 16px;
    padding: 10px 18px; background: #2563eb; color: white;
    border: none; border-radius: 8px; font-weight: 700; cursor: pointer;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
  }
  @media print { .print-btn { display: none; } }
</style>
</head>
<body>
  <button class="print-btn" onclick="window.print()">🖨️ Imprimir / Salvar PDF</button>

  <div class="header">
    <div>
      <div class="header-title">📒 ${empresa} — Resumo do Caixa</div>
      <div class="header-sub">
        Período: <strong>${periodoTxt}</strong>
        ${filtrosExtras.length ? '• ' + filtrosExtras.join(' • ') : ''}
      </div>
    </div>
    <div class="header-right">
      Emitido em: <strong>${dataAtual}</strong>
    </div>
  </div>

  <!-- CARDS DE TOTAIS -->
  <div class="totais">
    <div class="card rec">
      <div class="lbl">Total Recebimentos</div>
      <div class="val">${fmtBRL(totalRec)}</div>
      <div class="sub">${recebidos.length} lançamento(s)</div>
    </div>
    <div class="card pag">
      <div class="lbl">Total Pagamentos</div>
      <div class="val">${fmtBRL(totalPag)}</div>
      <div class="sub">${pagos.length} lançamento(s)</div>
    </div>
    <div class="card sal">
      <div class="lbl">Saldo do Caixa</div>
      <div class="val">${fmtBRL(saldo)}</div>
      <div class="sub">${saldo >= 0 ? 'positivo' : 'negativo'}</div>
    </div>
  </div>

  <!-- SEÇÃO RECEBIDOS -->
  <div class="secao rec">
    <h3>💰 RECEBIDOS <span class="count">(${recebidos.length} lançamento(s) — ${fmtBRL(totalRec)})</span></h3>
    <table>
      <thead>
        <tr>
          <th>Gerente / Rota</th>
          <th>Forma</th>
          <th>Categoria</th>
          <th>Data</th>
          <th style="text-align:right;">Valor</th>
        </tr>
      </thead>
      <tbody>${linhas(recebidos)}</tbody>
      ${recebidos.length ? `
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right;">TOTAL RECEBIDOS:</td>
          <td class="num">${fmtBRL(totalRec)}</td>
        </tr>
      </tfoot>` : ''}
    </table>
  </div>

  <!-- SEÇÃO PAGOS -->
  <div class="secao pag">
    <h3>💸 PAGOS <span class="count">(${pagos.length} lançamento(s) — ${fmtBRL(totalPag)})</span></h3>
    <table>
      <thead>
        <tr>
          <th>Gerente / Rota</th>
          <th>Forma</th>
          <th>Categoria</th>
          <th>Data</th>
          <th style="text-align:right;">Valor</th>
        </tr>
      </thead>
      <tbody>${linhas(pagos)}</tbody>
      ${pagos.length ? `
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right;">TOTAL PAGOS:</td>
          <td class="num">${fmtBRL(totalPag)}</td>
        </tr>
      </tfoot>` : ''}
    </table>
  </div>

  <!-- RODAPÉ COM SALDO FINAL -->
  <div class="rodape">
    <div class="box">
      <div class="lbl">Recebimentos − Pagamentos</div>
      <div class="val" style="color:#111;">${fmtBRL(totalRec)} − ${fmtBRL(totalPag)}</div>
    </div>
    <div class="box saldo">
      <div class="lbl">Saldo Final do Caixa</div>
      <div class="val">${fmtBRL(saldo)}</div>
    </div>
  </div>

  <!-- ASSINATURAS -->
  <div class="assinaturas">
    <div class="linha">Responsável pela emissão</div>
    <div class="linha">Confere / Visto</div>
  </div>

  <script>setTimeout(() => window.print(), 300);<\/script>
</body></html>`.trim();

  // tenta abrir janela
  let w = null;
  try { w = window.open('', '_blank'); } catch(_) {}

  if (w && w.document) {
    w.document.open();
    w.document.write(html);
    w.document.close();
    try { w.focus(); } catch(_) {}
    return;
  }

  // Fallback: abre via Blob/URL (contorna bloqueio de popup)
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// === Delegação ÚNICA de cliques do Financeiro ===
(function () {
  if (window.__fin_clicks_bound__) return;
  window.__fin_clicks_bound__ = true;

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, a, [data-edit], [data-del]');
    if (!t) return;
  
    // --- Dialog Novo lançamento ---
    if (t.id === 'salvarLanc')  { e.preventDefault(); __fin_saveFromForm?.(); return; }
    if (t.id === 'btnCloseDlg') {
      e.preventDefault();
      const d = document.getElementById('dlgLanc');
      if (d?.close) d.close(); else d?.removeAttribute('open');
      if (d) d.style.display = '';
      return;
    } 
   
    // --- Submenu Financeiro ---
    if (t.id === 'btnImprimirTabela') { e.preventDefault(); imprimirFinanceiroA4?.(); return; }
    if (t.id === 'btnImprimirCaixa')  { e.preventDefault(); __fin_printCaixa?.(); return; }
    if (t.id === 'btnExportar')       { e.preventDefault(); __fin_exportCSV?.(); return; }
    if (t.id === 'btnNovo')           { e.preventDefault(); __fin_openDialog?.(null); return; }
  
    // --- Ações na Tabela (EDITAR/EXCLUIR) ---
    if (t.hasAttribute('data-edit')) {
      e.preventDefault();
      const uid = t.getAttribute('data-edit');
      __fin_openDialog?.(uid);
      return;
    }
    if (t.hasAttribute('data-del')) { 
      e.preventDefault();
      const uid = t.getAttribute('data-del');
      __fin_deleteRow?.(uid, t);   // <-- passa t
      return;
    }    
  }, { capture: true });
  
})();


// Placeholders seguros (remova quando ligar às suas rotinas reais)
window.__fin_deleteRow = window.__fin_deleteRow || function(uid){
  console.warn('Excluir não implementado. uid:', uid);
};
window.__fin_saveFromForm = window.__fin_saveFromForm || function(){
  console.warn('Salvar do formulário não implementado.');
};


// reforça quando entrar na aba #fin
window.addEventListener('hashchange', ()=>{
  if ((location.hash||'#').slice(1)==='fin') renderFin?.();
});

// carrega filtros salvos e faz o primeiro render (se a tela já existir)
loadFilters();
if (document.getElementById('tbody')) renderFin();


// ========= HOTFIX: binds diretos p/ botões do Financeiro + render seguro =========
(function finHotfix(){
  function bind(id, fn){
    const el = document.getElementById(id);
    if (el && !el.__finBound){
      el.addEventListener('click', (e)=>{ e.preventDefault(); fn?.(); }, {passive:false});
      el.__finBound = true;
    }
  }

  function tryRenderFin(){
    try { 
      if (typeof window.renderFin === 'function' && document.getElementById('tbody')) {
        window.renderFin();
      }
    } catch(err){
      console.error('[Financeiro] renderFin falhou:', err);
    }
  }

  // Liga assim que o DOM estiver pronto
  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init(){
    // Binds diretos (funcionam mesmo se a delegação global for impedida por CSS/overlay)
    bind('btnImprimirTabela', ()=> { try { imprimirFinanceiroA4(); } catch(e){ console.error(e); } });
    bind('btnImprimirCaixa',  ()=> { try { __fin_printCaixa(); }         catch(e){ console.error(e); } });
    bind('btnNovo',           ()=> { try { __fin_openDialog(null); }      catch(e){ console.error(e); } });

    // Se estiver na aba Financeiro ou se o tbody já existir no DOM, renderiza com proteção
    if ((location.hash||'#').slice(1) === 'fin' || document.getElementById('tbody')){
      tryRenderFin();
    }
  }

  // Se o usuário navegar para #fin depois, garante o render
  window.addEventListener('hashchange', ()=>{
    if ((location.hash||'#').slice(1) === 'fin') init();
  });
})();
// expõe funções para outros arquivos
window.renderFin             = window.renderFin || renderFin;
window.imprimirFinanceiroA4  = imprimirFinanceiroA4;
window.__fin_printCaixa      = __fin_printCaixa;

/* ==================== DIAGNÓSTICO DOS BOTÕES (Financeiro) ==================== */
window.BSX_fin_diag = function(){
  const q = s => document.querySelector(s);
  const o = {
    pagina_visivel: !document.getElementById('pageFinanceiro')?.classList.contains('hidden'),
    btnImprimirTabela: !!q('#btnImprimirTabela'),
    btnImprimirCaixa:  !!q('#btnImprimirCaixa'),
    btnNovo:           !!q('#btnNovo'),
    dlgLanc:           !!q('#dlgLanc'),
    fn_imprimirFinanceiroA4: typeof window.imprimirFinanceiroA4,
    fn___fin_printCaixa:     typeof window.__fin_printCaixa,
    fn___fin_openDialog:     typeof window.__fin_openDialog,
    fn___fin_saveFromForm:   typeof window.__fin_saveFromForm,
  };
  console.table(o);
  if (!o.pagina_visivel) console.warn('A aba Financeiro não está visível (#pageFinanceiro está com .hidden).');
  return o;
};
// Garante que "Novo" abra sempre limpo, mesmo se alguém chamar showModal() direto
(function forceCleanNewOpen(){
  const dlg  = document.getElementById('dlgLanc');
  const form = document.getElementById('formLanc');
  if (!dlg || !form) return;

  function resetIfNotEditing(){
    if (!dlg.hasAttribute('data-editing')){
      form.reset();
      form.querySelector('[name="data"]').value = new Date().toISOString().slice(0,10);
    }
  }

  // Se o dialog for aberto "na marra" (showModal direto), detecta o atributo open e limpa
  const mo = new MutationObserver((muts)=>{
    if (dlg.open) resetIfNotEditing();
  });
  mo.observe(dlg, { attributes:true, attributeFilter:['open'] });

  // Botão "Cancelar": além de fechar, tira o data-editing e limpa
  const btnClose = document.getElementById('btnCloseDlg');
  if (btnClose && !btnClose.__bound){
    btnClose.addEventListener('click', ()=>{
      dlg.removeAttribute('data-editing');
      form.reset();
      if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
    });
    btnClose.__bound = true;
  }

  // Tecla ESC (cancel)
  dlg.addEventListener('cancel', ()=>{
    dlg.removeAttribute('data-editing');
    form.reset();
  });
})();

// --- sinaliza que o Financeiro está pronto (persistência OK)
window.__FIN_READY__ = true;
document.dispatchEvent(new Event('fin:ready'));

// ===== EXPORTAÇÕES GLOBAIS =====
window.renderFin = renderFin;
window.imprimirFinanceiroA4 = imprimirFinanceiroA4;
window.__fin_printCaixa = __fin_printCaixa;
window.__fin_openDialog = __fin_openDialog;
window.__fin_saveFromForm = __fin_saveFromForm;
window.__fin_deleteRow = __fin_deleteRow;
window.canEditLanc = canEditLanc;
window.canDeleteLanc = canDeleteLanc;
window.getFinanceiro = getFinanceiro;

// Sinaliza que está pronto
window.__FIN_READY__ = true;
document.dispatchEvent(new Event('fin:ready'));

console.log('[Financeiro] Módulo carregado e pronto');

// ========= CORREÇÃO DO BOTÃO NOVO LANÇAMENTO =========
(function fixBtnNovo() {
  console.log('🔧 Corrigindo botão Novo lançamento...');
  
  function setupButton() {
    const btn = document.getElementById('btnNovo');
    const dlg = document.getElementById('dlgLanc');
    
    if (!btn || !dlg) {
      console.warn('btnNovo ou dlgLanc não encontrado');
      return false;
    }
    
    // Remove listener anterior se existir
    if (btn.__fixedListener) return true;
    
    btn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      
      console.log('✅ Botão Novo clicado!');
      
      // Limpa o dialog
      const form = document.getElementById('formLanc');
      if (form) {
        form.reset();
        form.removeAttribute('data-editing-uid');
        
        // Define data de hoje
        const dataInput = form.querySelector('[name="data"]');
        if (dataInput) {
          dataInput.value = new Date().toISOString().slice(0, 10);
        }
      }
      
      // Remove atributo de edição
      dlg.removeAttribute('data-editing');
      
      // Abre o dialog
      if (typeof dlg.showModal === 'function') {
        dlg.showModal();
      } else {
        dlg.setAttribute('open', '');
        dlg.style.display = 'block';
      }
      
      // Foca no primeiro campo
      setTimeout(() => {
        const firstInput = form?.querySelector('input[name="gerente"]');
        if (firstInput) firstInput.focus();
      }, 100);
    }, true);
    
    btn.__fixedListener = true;
    console.log('✅ Listener instalado no btnNovo');
    return true;
  }
  
  // Tenta instalar agora
  if (!setupButton()) {
    // Se falhar, tenta quando a página do financeiro for mostrada
    document.addEventListener('click', function(e) {
      if (e.target.closest('[data-tab="fin"]')) {
        setTimeout(setupButton, 100);
      }
    });
    
    // Tenta também quando o hash mudar
    window.addEventListener('hashchange', function() {
      if (location.hash === '#fin') {
        setTimeout(setupButton, 100);
      }
    });
    
    // Tenta depois de 2 segundos (fallback)
    setTimeout(setupButton, 2000);
  }
})();

}
// ===== FORÇA RENDERIZAÇÃO DE PENDÊNCIAS AO ABRIR FINANCEIRO =====
(function autoRenderPendencias() {
  // Quando mudar para a página financeiro
  function tryRender() {
    const page = document.getElementById('pageFinanceiro');
    if (!page || page.classList.contains('hidden')) return;
    
    setTimeout(function() {
      try {
        if (typeof syncPendenciasFromPrest === 'function') {
          // FUTEBOL: depois de recarregar as pendências do banco, desenha de novo (pagamento enviado de outro aparelho)
          Promise.resolve(syncPendenciasFromPrest()).then(function () {
            if (typeof renderFinPendencias === 'function') renderFinPendencias();
          }).catch(function () {});
        }
        if (typeof renderFinPendencias === 'function') {
          renderFinPendencias();
        }
        console.log('[Financeiro] ✅ Pendências renderizadas automaticamente');
      } catch(e) {
        console.warn('[Financeiro] Erro ao renderizar pendências:', e);
      }
    }, 300);
  }
  
  // Monitora navegação
  window.addEventListener('hashchange', function() {
    if (location.hash === '#fin' || location.hash === '#financeiro') {
      tryRender();
    }
  });
  
  // Monitora cliques no menu
  document.addEventListener('click', function(e) {
    const btn = e.target.closest('[data-tab="fin"]');
    if (btn) {
      setTimeout(tryRender, 300);
    }
  });
  
  // Se já estiver na página, renderiza agora
  if (location.hash === '#fin' || location.hash === '#financeiro') {
    setTimeout(tryRender, 1000);
  }
})();

// ===== ESTILO PARA ÍCONE DE EDIÇÃO =====
(function addEditIconStyles() {
  if (document.getElementById('fin-edit-icon-styles')) return;
  
  const style = document.createElement('style');
  style.id = 'fin-edit-icon-styles';
  style.textContent = `
    .edit-icon {
      display: inline-block;
      transition: opacity 0.2s;
    }
    .edit-icon:hover {
      opacity: 1 !important;
    }
  `;
  document.head.appendChild(style);

  
})();
// ============================================
// API DE LANÇAMENTOS PARA SUPABASE
// ============================================
(function initLancamentosAPI() {
  
  function waitForSupabase(callback, retries = 100) {
    if (window.SupabaseAPI?.client) {
      callback();
    } else if (retries > 0) {
      setTimeout(() => waitForSupabase(callback, retries - 1), 100);
    }
  }

  waitForSupabase(() => {
    
    window.SupabaseAPI.lancamentos = {
      
      async getAll(empresa) {
        const company = empresa || window.getCompany?.() || 'BSX';
        // O Supabase entrega no máximo 1000 linhas por consulta. Sem buscar em lotes,
        // só vinham os 1000 lançamentos mais recentes e os meses antigos sumiam do caixa.
        // Ordem estável (data + uid) para nenhum lançamento pular ou repetir entre lotes.
        const LOTE = 1000;
        const linhas = [];
        for (let de = 0; ; de += LOTE) {
          const { data, error } = await window.SupabaseAPI.client
            .from('lancamentos')
            .select('*')
            .eq('company', company)
            .order('data', { ascending: false })
            .order('uid', { ascending: true })
            .range(de, de + LOTE - 1);

          // Erro: devolve null para quem chamou manter o caixa que já está na tela (em vez de zerar)
          if (error) { console.error('[Lancamentos] Erro:', error); return null; }
          linhas.push(...(data || []));
          if (!data || data.length < LOTE) break;
        }

        return linhas.map(r => ({
          id: r.id, uid: r.uid, key: r.uid,
          gerente: r.gerente || '', valor: Number(r.valor) || 0,
          status: r.status || 'RECEBIDO', forma: r.forma || 'PIX',
          categoria: r.categoria || '', data: r.data || '',
          editedAt: r.edited_at, editedBy: r.edited_by || '',
          transaction_id: r.transaction_id || null,
          // ✅ Comprovante / auditoria
          company: r.company || '',
          created_by: r.created_by || '',
          created_at: r.created_at || null,
          device: r.device || '',
          user_agent: r.user_agent || '',
          originator_user: r.originator_user || '',
          originator_at: r.originator_at || null,
          originator_device: r.originator_device || '',
          codigo_origem: r.codigo_origem || '',
          codigo_referencia: r.codigo_referencia || '',
          modalidade: r.modalidade || 'JB'
        }));
      },

      async create(item) {
        const company = item.company || window.getCompany?.() || 'BSX';
        const uid = item.uid || window.uid?.() || crypto.randomUUID();

        const client = window.SupabaseAPI.client;
        const ehDuplicado = e => !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message || '')));
        const buscarExistente = async (coluna, valor) => {
          try {
            const { data } = await client.from('lancamentos')
              .select('id, uid, transaction_id, codigo_origem').eq(coluna, valor).maybeSingle();
            return data || null;
          } catch (_) { return null; } // coluna pode não existir ainda
        };

        // ⚡ Idempotência: o mesmo pagamento (código de origem) ou a mesma transação
        // do caixa nunca geram um segundo lançamento.
        const txnId = item.transaction_id || item.meta?.transaction_id || null;
        const codOrigem = item.codigo_origem || item.meta?.codigo_origem || null;
        for (const [coluna, valor] of [['codigo_origem', codOrigem], ['transaction_id', txnId]]) {
          if (!valor) continue;
          const existente = await buscarExistente(coluna, valor);
          if (existente) {
            console.warn('[Lancamentos] Idempotência: já existe lançamento com', coluna, valor);
            return { ...existente, __jaExistia: true };
          }
        }

        // Nome do usuário confirmador (prioriza UserAuth, cai para currentUser.nome)
        const confirmerName =
          (window.__currentUsername?.()) ||
          (window.UserAuth?.currentUser?.()?.username) ||
          (window.currentUser?.nome) || '';

        const payload = {
          uid, gerente: item.gerente || '', valor: Number(item.valor) || 0,
          status: item.status || 'RECEBIDO', forma: item.forma || 'PIX',
          categoria: item.categoria || '', data: item.data || new Date().toISOString().slice(0,10),
          company, created_by: confirmerName
        };
        if (txnId)     payload.transaction_id = txnId;
        if (codOrigem) payload.codigo_origem  = codOrigem;
        if (item.codigo_referencia) payload.codigo_referencia = item.codigo_referencia;
        if (item.modalidade && item.modalidade !== 'JB') payload.modalidade = item.modalidade;

        // ✅ Metadados de comprovante
        if (item.device)            payload.device            = item.device;
        if (item.user_agent)        payload.user_agent        = item.user_agent;
        if (item.originator_user)   payload.originator_user   = item.originator_user;
        if (item.originator_at)     payload.originator_at     = item.originator_at;
        if (item.originator_device) payload.originator_device = item.originator_device;

        const inserir = () => client.from('lancamentos').insert([payload]).select().single();
        let { data, error } = await inserir();

        // Fallback enquanto o SQL não foi rodado: remove só a coluna que o banco
        // disse não existir. Nunca em caso de duplicidade (aí o bloqueio é o objetivo).
        const gruposOpcionais = [
          { re: /codigo_origem/i, campos: ['codigo_origem'] },
          { re: /codigo_referencia/i, campos: ['codigo_referencia'] },
          { re: /transaction_id/i, campos: ['transaction_id'] },
          { re: /device|user_agent|originator_/i,
            campos: ['device', 'user_agent', 'originator_user', 'originator_at', 'originator_device'] }
        ];
        for (let t = 0; t < gruposOpcionais.length && error && !ehDuplicado(error); t++) {
          const msg = String(error.message || '');
          const g = gruposOpcionais.find(x => x.re.test(msg) && x.campos.some(c => c in payload));
          if (!g) break;
          console.warn('[Lancamentos] Coluna ausente no banco; salvando sem:', g.campos.join(', '));
          g.campos.forEach(c => delete payload[c]);
          ({ data, error } = await inserir());
        }

        // 🔒 Banco recusou por duplicidade: devolve o lançamento que já existe
        if (ehDuplicado(error)) {
          const existente = (codOrigem && await buscarExistente('codigo_origem', codOrigem)) ||
                            (txnId && await buscarExistente('transaction_id', txnId));
          if (existente) return { ...existente, __jaExistia: true };
        }

        if (error) throw error;
        console.log('[Lancamentos] ✅ Criado:', uid, codOrigem || '', txnId || '');
        return data;
      },

      async update(uid, dados) {
        const dbRow = { edited_at: new Date().toISOString(), edited_by: window.currentUser?.nome || window.UserAuth?.currentUser()?.username || '' };
        if (dados.gerente !== undefined) dbRow.gerente = dados.gerente;
        if (dados.valor !== undefined) dbRow.valor = Number(dados.valor);
        if (dados.status !== undefined) dbRow.status = dados.status;
        if (dados.forma !== undefined) dbRow.forma = dados.forma;
        if (dados.categoria !== undefined) dbRow.categoria = dados.categoria;
        if (dados.data !== undefined) dbRow.data = dados.data;

        const { error } = await window.SupabaseAPI.client
          .from('lancamentos').update(dbRow).eq('uid', uid);
        
        if (error) throw error;
        console.log('[Lancamentos] ✅ Atualizado:', uid);
      },

      async delete(uid) {
        const { error } = await window.SupabaseAPI.client
          .from('lancamentos').delete().eq('uid', uid);
        
        if (error) throw error;
        console.log('[Lancamentos] ✅ Deletado:', uid);
      },

      async migrate() {
        const raw = localStorage.getItem('bsx_fin_lanc');
        if (!raw) { console.log('[Lancamentos] Nada para migrar'); return { migrated: 0 }; }
        
        const local = JSON.parse(raw);
        if (!Array.isArray(local) || !local.length) return { migrated: 0 };
        
        console.log(`[Lancamentos] 🔄 Migrando ${local.length} itens...`);
        let migrated = 0;
        
        for (const item of local) {
          try {
            const uid = item.uid || item.id || item.key;
            // Verifica se já existe
            const { data: existing } = await window.SupabaseAPI.client
              .from('lancamentos').select('uid').eq('uid', uid).maybeSingle();
            
            if (existing) { console.log('Já existe:', uid); continue; }
            
            await this.create(item);
            migrated++;
          } catch(e) { console.warn('Erro ao migrar:', e); }
        }
        
        console.log(`[Lancamentos] ✅ Migrados: ${migrated}`);
        localStorage.setItem('bsx_fin_lanc_backup_pre_supabase', raw);
        return { migrated };
      }
    };

    // Função global para migrar
    window.migrarLancamentosParaSupabase = () => window.SupabaseAPI.lancamentos.migrate();

// ✅ Carrega do Supabase e SUBSTITUI o localStorage
window.SupabaseAPI.lancamentos.getAll().then(data => {
  if (Array.isArray(data)) {
    window.lanc = data;
    // Atualiza localStorage como cache (só os mais recentes; o caixa completo fica em window.lanc)
    try {
      const cache = JSON.stringify(window.__lancParaCache(data));
      localStorage.setItem('bsx_fin_lanc', cache);
      localStorage.setItem('lanc', cache);
    } catch(_) {}
    window.renderFin?.();
    console.log('[Financeiro] ✅ Carregado do Supabase:', data.length, 'lançamentos');
  }
}).catch(e => {
  console.error('[Financeiro] Erro ao carregar do Supabase:', e);
});

    console.log('✅ [Lancamentos API] Pronta! Use migrarLancamentosParaSupabase() para migrar.');
  });
})();