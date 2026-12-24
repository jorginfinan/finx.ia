/* =====================================================================
   PRESTAÇÃO FUTEBOL — NÚCLEO (js/futebol/fut-nucleo.js)
   Estado + regras das telas, sem DOM e sem banco. Valores em CENTAVOS.
   Global: window.FutebolNucleo (no Node: module.exports, para os testes).

   criar(estado, M, opcoes)
     estado = objeto salvo (o que exportar() devolve) ou null;
     M      = window.FutebolMotor;
     opcoes = { semente?: window.FutebolSemente (só quando estado é null),
                hoje?: 'AAAA-MM-DD' (semana inicial = segunda a domingo de hoje) }
   O estado é 100% JSON (sem funções e sem datas). exportar() devolve uma cópia.

   Dinheiro:
     - recebimento (gerente → empresa): vale na hora e vai direto para o caixa
       (o app lança no Financeiro e chama marcarCaixa / marcarCaixaAvulso);
     - pagamento (empresa → gerente) e pagamento avulso: fica AGUARDANDO
       aprovação no Financeiro (st.pendentes / avulso.pago = 'pendente') e só
       conta no caixa e nos relatórios depois de aprovarPagamento(codigo, ...).
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && root.FutebolNucleo) return;   // já carregado

  // ---------- utilitários ----------
  const clone = o => JSON.parse(JSON.stringify(o));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const num = c => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl = c => ((Number(c) || 0) < 0 ? '-' : '') + 'R$ ' + num(Math.abs(Number(c) || 0));
  const up = s => String(s ?? '').trim().toUpperCase();

  // "1.500" = mil e quinhentos; "1.500,50"; "1500,5"; "1500.50"; "-200". Inválido → NaN.
  function lerValor(s) {
    let t = String(s ?? '').trim().replace(/R\$|\s/g, '');
    if (!t) return 0;
    const neg = /^[-−]/.test(t);
    t = t.replace(/^[-−]/, '');
    const ok = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t) || /^\d+(,\d{1,2})?$/.test(t) || /^\d+\.\d{1,2}$/.test(t);
    if (!ok) return NaN;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const v = Math.round(parseFloat(t) * 100);
    return neg && v ? -v : v;
  }
  // "25", "25%", "2,5" → número; inválido ou fora de 0–100 → NaN
  function lerPct(s) {
    const t = String(s ?? '').replace(/[\s%]/g, '').replace(',', '.');
    if (t === '') return NaN;
    if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
    const v = parseFloat(t);
    return v >= 0 && v <= 100 ? v : NaN;
  }

  // ---------- planilha de despesas (Excel / CSV / linhas coladas) ----------
  // Nome para comparar: sem acento, maiúsculo, só letras e números ("Júnior GE-Bets" → "JUNIORGEBETS")
  const chaveNome = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  // Texto colado do Excel (colunas com TAB) ou CSV (; , ou TAB, com aspas) → [[células]] sem linhas vazias.
  // op.vazias: mantém as linhas vazias como [] (o índice continua sendo o número da linha do arquivo).
  // Separador: TAB (o Excel sempre cola com TAB) > ";" (CSV do Excel em português) > "," — a vírgula só
  // separa quando não é a dos centavos ("535,00") e aparece igual em todas as linhas.
  function linhasDeTexto(texto, op = {}) {
    const t = String(texto ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    // amostra: as 5 primeiras linhas do arquivo, sem o que está entre aspas (a célula com quebra de linha fica numa linha só)
    const amostra = [];
    { let o = '', q = false, ini = true;
      for (const c of t) {
        if (q) { if (c === '"') q = false; continue; }
        if (c === '"' && ini) { q = true; continue; }
        if (c === '\n') { if (o.trim()) amostra.push(o); o = ''; ini = true; if (amostra.length >= 5) break; continue; }
        o += c; ini = /[\t;,]/.test(c) || (ini && c === ' ');
      }
      if (o.trim() && amostra.length < 5) amostra.push(o); }
    const conta = (l, ch) => l.split(ch).length - 1;
    const em = ch => amostra.filter(l => conta(l, ch)).length;
    const emVirgula = amostra.filter(l => /,/.test(l.replace(/\d,\d{1,2}(?!\d)/g, ''))).length;
    let sep = null;
    if (em('\t')) sep = '\t';
    else if (em(';') && em(';') >= emVirgula) sep = ';';
    else if (emVirgula && new Set(amostra.map(l => conta(l, ','))).size === 1) sep = ',';
    // [F13] CSV com vírgula em que uma linha omitiu as vírgulas finais (célula vazia no fim): o título manda
    // (com centavos sem aspas, "80,50", a vírgula é ambígua: não aceita)
    else if (emVirgula === amostra.length && amostra.length > 1 && amostra.every(l => conta(l, ',') <= conta(amostra[0], ','))
      && !amostra.some(l => /\d,(\d{2}|[2-9])(?=\s*(,|$))/.test(l))
      && amostra[0].split(',').map(tipoCabecalho).filter(Boolean).length >= 2) sep = ',';
    const linhas = [];
    let lin = [], cel = '', aspas = false, quebras = 0;
    const fimCel = () => { lin.push(cel.trim()); cel = ''; };
    const fimLin = () => {
      fimCel();
      if (lin.some(c => c !== '')) linhas.push(lin); else if (op.vazias) linhas.push([]);
      if (op.vazias) for (; quebras > 0; quebras--) { const v = []; v.quebra = true; linhas.push(v); }     // célula com quebra de linha: ocupa mais linhas no arquivo
      lin = []; quebras = 0;
    };
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (aspas) {
        if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; }
        else if (c === '"') aspas = false;
        else { if (c === '\n') quebras++; cel += c; }
      } else if (c === '"' && cel.trim() === '') { aspas = true; cel = ''; }
      else if (sep && c === sep) fimCel();
      else if (c === '\n') fimLin();
      else cel += c;
    }
    fimLin();
    return linhas;
  }
  const MAX_LINHAS_PLANILHA = 500;
  // Valor de uma célula: número do Excel (reais) ou texto "R$ 1.234,56" → centavos; vazio → null; inválido → NaN
  function valorCelula(c) {
    if (c === null || c === undefined || c instanceof Date) return null;
    if (typeof c === 'number') return Number.isFinite(c) ? Math.round(Number((c * 100).toPrecision(15))) : NaN;
    const t = String(c).trim();
    if (!t) return null;
    return lerValor(t);
  }
  // SIM/NÃO escrito (coluna "desconta da base" sem cabeçalho): número não conta
  const ehSimNaoTexto = c => typeof c === 'string' && /^(SIM|NAO|S|N|X|VERDADEIRO|FALSO)$/.test(chaveNome(c));
  const semAcento = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  // linha de total da planilha: "TOTAL", "Total de despesas", "Total R$", "Subtotal Ronaldo", "Soma", "Valor total"
  const ehTotal = s => /^(SUB\s*-?\s*)?TOTA(L|IS)\b|^SOMA\b|^VALOR\s+TOTAL\b|^(SUB)?TOTALGERAL$/.test(semAcento(s));
  // [F11] só a palavra de total (como na 1ª versão): vale mesmo com o nome do gerente na linha
  const ehTotalExato = s => /^(TOTAL|TOTAIS|SUBTOTAL|SOMA|TOTALGERAL|VALORTOTAL)$/.test(chaveNome(s));
  // [F9] ✓ / ✔ / OK também são SIM
  const ehSim = c => { if (/^[✓✔☑]$/.test(String(c ?? '').trim())) return true; const k = chaveNome(c); return /^(SIM|S|X|VERDADEIRO|TRUE|1|OK)$/.test(k) || (/^(SIM|DESCONTA|ABATE)/.test(k) && !/\bN(AO)?\b/.test(semAcento(c))); };
  const textoCelula = c => (c === null || c === undefined || c instanceof Date ? '' : String(c).replace(/\s+/g, ' ').trim());
  const NAO_VALOR = /^(DATA|DIA\b|QTD|QTDE|QUANT(?!IA)|N[º°O.]?\s*(DO|DA|DE)?\s*(RECIBO|NOTA|DOC)|NUMERO|SEMANA)/;
  // Título de coluna → tipo. "Data da despesa", "Qtd" e "Dia" não são colunas de despesa.
  function tipoCabecalho(c) {
    const k = typeof c === 'string' ? semAcento(c) : '';
    if (!k || NAO_VALOR.test(k)) return null;
    // [F12] "Tipo (entrada/saída)", "D/C (débito/crédito)": é o tipo do lançamento, não o valor
    if (/^TIPO\b/.test(k)) return 'desc';
    if (/^(D\s*\/\s*C|C\s*\/\s*D|E\s*\/\s*S)\b|ENTRADA\s*\/\s*SAIDA|SAIDA\s*\/\s*ENTRADA|DEBITO\s*\/\s*CREDITO|CREDITO\s*\/\s*DEBITO/.test(k) && !/VALOR|\bVLR\b|R\$/.test(k)) return null;
    if (/DESCONTA|ABATE|\bBASE\b/.test(k)) return 'abate';
    if (/VALOR|QUANTIA|R\$|^TOTAL$|PRECO|\bVLR\b|^VL\b|DEBITO|SAIDA|MONTANTE/.test(k)) return 'valor';
    if (/GERENTE|SUPERVISOR|CAMBISTA|VENDEDOR|^NOME$|RESPONSAVEL/.test(k)) return 'gerente';
    if (/DESCR|DESPESA|HISTORICO|INFORMA|^OBS|MOTIVO|REFERENTE|^ITEM|DETALHE|^TIPO\b|CATEGORIA/.test(k)) return 'desc';
    return null;
  }
  // Duas colunas do mesmo tipo: fica a mais clara ("Descrição" ganha de "Tipo de despesa"; "Valor total" de "Valor unitário")
  // [F1] preço de uma unidade (litro, diária, hora, km, pessoa): perde do TOTAL
  const POR_UNIDADE = /UNIT|PRECO|\bP\s*\/|\bPOR\b|DIARIA|\bHORA\b|\bKM\b|LITRO|PESSOA/;
  // [F1] coluna de quantidade além de QTD: LITROS, DIÁRIAS, HORAS, KM, PESSOAS, Nº DE DIAS
  const QTD_TITULO = /^(QTD|QTDE|QUANT(?!IA))|UNIT|^N[º°O.]?\s*(DE\s+)?(DIAS|DIARIAS|HORAS|PESSOAS|LITROS)\b|^(LITROS?|DIAS|DIARIAS|HORAS|PESSOAS|KM)\b/;
  // [F2] o valor final (pago, líquido, aprovado) ganha do previsto / bruto / orçado / solicitado
  const VALOR_FINAL = /PAGO|LIQUIDO|APROVADO|FINAL|EFETIVO/;
  const NAO_FINAL = /\b(A\s+SER|JA|NAO)\s+PAGO/;      // "valor a ser pago", "já pago", "não pago": não é o valor da despesa
  const VALOR_DESPESA = /^(R\$\s*)?((VALOR|VLR|VL)\.?\s+((DAS?|DOS?|DE)\s+)?)?(DESPESAS?|GASTOS?)(\s*[-–:]?\s*\(?\s*(EM\s+)?(R\$|REAIS)\s*\)?)?$/;
  function pesoCabecalho(tipo, c, temQtd) {
    const k = semAcento(c);
    if (tipo === 'desc') return /DESCR|HISTORICO/.test(k) ? 2 : /^TIPO\b|CATEGORIA/.test(k) ? 0 : 1;
    if (tipo === 'valor') return /TOTAL/.test(k) ? (temQtd ? 3 : 1) : POR_UNIDADE.test(k) ? 0 : (VALOR_FINAL.test(k) && !NAO_FINAL.test(k)) || VALOR_DESPESA.test(k) ? 2 : 1;
    if (tipo === 'gerente') return /^((NOME|RESP|RESPONSAVEL|SUP|GER)(?![A-Z0-9])([\s.\-–:\/()_]|\b(DOS?|DAS?|DE|A|O)\b)*)?(GERENTE|SUPERVISOR)/.test(k) ? 2 : /^((NOME|RESP|RESPONSAVEL|SUP|GER|LOGIN|USUARIO)(?![A-Z0-9])([\s.\-–:\/()_]|\b(DOS?|DAS?|DE|COMPLETO|A|O)\b)*|SUB\s*-?\s*)?(GERENTE|SUPERVISOR)/.test(k) ? 1.5 : 1;      // [F10] GERENTE ganha de CAMBISTA (não "VISTO GERENTE")
    return 1;
  }
  const ehDinheiro = c => { const v = valorCelula(c); return v !== null && !Number.isNaN(v); };
  // parece dinheiro: "535,00", "R$ 80", 45,9 (número com centavos)
  const pareceDinheiro = c => (typeof c === 'number' ? !Number.isInteger(c) : /R\$|\d,\d{1,2}\s*$/.test(textoCelula(c)));
  const ehZeroUm = c => c === 0 || c === 1 || /^[01]$/.test(textoCelula(c));

  const PLANOS = {
    opcao1: { nome: 'Opção 1 — 15% + corretor 10%', pctCorretor: 10, aplica: g => { g.supervisor = { pct: 15, base: 'liquido_menos_despesas' }; delete g.sociedade; } },
    opcao2: { nome: 'Opção 2 — 25% direto no líquido', pctCorretor: 0, aplica: g => { g.supervisor = { pct: 25, base: 'liquido' }; delete g.sociedade; } },
    opcao3: { nome: 'Opção 3 — 20% + corretor 5%', pctCorretor: 5, aplica: g => { g.supervisor = { pct: 20, base: 'liquido_menos_despesas' }; delete g.sociedade; } },
    opcao4: { nome: 'Opção 4 — R$ 250 fixo + 5% + corretor 10%', pctCorretor: 10, aplica: g => { g.supervisor = { pct: 5, ajudaFixa: 25000, base: 'liquido_menos_despesas' }; delete g.sociedade; } },
    opcao5: { nome: 'Opção 5 — Escalonado + corretor 10%', pctCorretor: 10, aplica: g => { g.supervisor = { escalonado: true, pctComFaixa: 5, pctSemFaixa: 15, base: 'liquido_menos_despesas' }; delete g.sociedade; } },
    personalizado: { nome: 'Acordo próprio', pctCorretor: null, aplica: g => { if (g.sociedade) { delete g.sociedade; g.supervisor = { pct: 0, base: 'liquido_menos_despesas' }; } } },
    sociedade: { nome: 'Sociedade 50%', pctCorretor: null, aplica: g => { g.supervisor = { pct: 0 }; g.sociedade = { pct: 50, dividaSobre: 'enviado' }; } },
  };

  // ---------- semana (segunda a domingo) e estado inicial ----------
  const FORMATO = 1;
  const MENSAGEM_PADRAO = 'Bom dia @, tudo bem?\nSegue sua prestação de contas.\nPor gentileza, verifique se está tudo certo.';
  // Lembrete de cobrança ("Lembrar no WhatsApp" na gaveta): {falta} e {semana} são trocados na hora
  const LEMBRETE_PADRAO = 'Bom dia @, tudo bem?\nAinda falta {falta} da prestação {semana}.\nQuando puder, me avise.';
  const pad2 = n => String(n).padStart(2, '0');
  function somarDias(iso, d) { const x = new Date(iso + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); }
  function hojeLocal() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
  const dataValida = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(new Date(s + 'T12:00:00Z').getTime());
  // Semana que contém o dia: { ini: segunda, fim: domingo, uid: 'futsem-<ini>' }
  function semanaDe(hoje) {
    const iso = dataValida(hoje) ? String(hoje) : hojeLocal();
    const dow = new Date(iso + 'T12:00:00Z').getUTCDay();          // 0 = domingo
    const ini = somarDias(iso, -((dow + 6) % 7));
    return { ini, fim: somarDias(ini, 6), uid: 'futsem-' + ini };
  }
  const tabelaEscalonado = M => ({ id: 'escalonado', nome: 'Escalonado (supervisor)', faixas: ((M && M.TABELA_ESCALONADO) || []).map(f => ({ min: f.min, valor: f.valor })) });

  function estadoVazio(M, hoje) {
    return {
      formato: FORMATO,
      semana: semanaDe(hoje),
      gerentes: [], redes: [], tabelas: [tabelaEscalonado(M)], socios: [], contas: [],
      pdf: null, totalBanca: null, pdfInfo: null, pdfMeta: null,
      pdfCorrecoes: {},  // login do PDF corrigido à mão: "BLOCO|LOGIN" → { producao, liquido, lido:{producao, liquido}, pdf (de qual PDF), em }
      lanc: {},          // por gerente: adiantamento, semanaPassada, credito, valesAplicados{}, despesasOff{}, avulsas[]
      dividas: {},       // dívida guardada por cobrança (sociedades)
      baixas: {},        // por cobrança: o que já valeu [{id, valor, conta, tipo:'pagamento'|'adiantamento', sentido, codigo?, caixa?, aprovadoEm?}]
      pendentes: {},     // por cobrança: pagamentos da empresa aguardando aprovação no Financeiro [{id, valor, conta, status, codigo, criadoEm, erro?}]
      enviadas: {},      // "id|visao" → assinatura da imagem enviada
      avulsos: [],       // entradas/saídas avulsas; saída: pago = false | 'pendente' | 'recusado' | true
      negativoAnterior: 0,
      fechada: null,     // { em, ativos[], valesDebitados[], proxima:{semanaPassada{}, dividas{}, negativoAnterior}, resumo }
      vales: [],
      seq: 100,
      devendoBsx: 0,     // "Devendo à BSX hoje" do fechamento (digitado)
      blocosIgnorados: [],   // vendedores do PDF que o usuário mandou ignorar (não pergunta de novo)
      spAuto: {},        // semana passada automática (veio do fechamento anterior)
      historico: [],     // semanas encerradas (resumo): [{uid, ini, fim, rotulo, saldoReal}] (no máximo 60)
      mensagemModelo: MENSAGEM_PADRAO,
      contaDe: {},       // última conta usada com cada cobrança: { cobId: { entrada, saida } } (só sugestão; passa de semana)
      contaAvulso: {},   // última conta usada nos avulsos: { entrada, saida }
      lembreteModelo: LEMBRETE_PADRAO,
    };
  }

  // Cadastro da planilha (FutebolSemente). Aceita chaves em maiúsculas (GERENTES) ou minúsculas (gerentes).
  function aplicarSemente(st, S, M) {
    const pega = (...ks) => { for (const k of ks) if (S[k] !== undefined && S[k] !== null) return clone(S[k]); return undefined; };
    const gs = pega('GERENTES', 'gerentes'); if (Array.isArray(gs)) st.gerentes = gs;
    const rs = pega('REDES', 'redes'); if (Array.isArray(rs)) st.redes = rs;
    const ts = pega('TABELAS', 'tabelas'); if (Array.isArray(ts) && ts.length) st.tabelas = ts;
    const so = pega('SOCIOS', 'socios'); if (Array.isArray(so)) st.socios = so;
    const co = pega('CONTAS', 'contas'); if (Array.isArray(co)) st.contas = co;
    const dv = pega('DIVIDAS', 'dividas'); if (dv && typeof dv === 'object') st.dividas = dv;
    const vl = pega('VALES', 'vales');
    if (Array.isArray(vl)) st.vales = vl.filter(v => v && !/EXEMPLO/i.test(`${v.obs || ''} ${v.cod || ''}`));   // vale de exemplo nunca entra
    const mm = pega('MENSAGEM_MODELO', 'mensagemModelo'); if (typeof mm === 'string' && mm.trim()) st.mensagemModelo = mm;
    st.gerentes = st.gerentes.map(g => Object.assign({ ativo: true, despesas: [], logins: [] }, g));
    // Inativos guardados (regra 9) que ainda não têm cadastro completo: [id, nome, saldo]
    for (const x of (pega('INATIVOS_EXTRA', 'inativos') || [])) {
      const [id, nome, saldo] = Array.isArray(x) ? x : [x.id, x.nome, x.saldo !== undefined ? x.saldo : x.saldoInicial];
      if (id && !st.gerentes.some(g => g.id === id)) st.gerentes.push({ id, nome, ativo: false, blocoPdf: '', plano: 'personalizado', supervisor: { pct: 0 }, logins: [], despesas: [], saldoInicial: Math.round(Number(saldo) || 0) });
    }
    if (!st.tabelas.some(t => t.id === 'escalonado')) st.tabelas.unshift(tabelaEscalonado(M));
  }

  // Estado salvo: completa o que faltar (versões anteriores do módulo) sem apagar nada.
  function completar(st, M) {
    const base = estadoVazio(M, st.semana && st.semana.ini);
    for (const k of Object.keys(base)) if (st[k] === undefined || (st[k] === null && base[k] !== null)) st[k] = base[k];
    if (!st.semana.ini || !dataValida(st.semana.ini)) st.semana = semanaDe();
    if (!st.semana.fim) st.semana.fim = somarDias(st.semana.ini, 6);
    st.semana.uid = 'futsem-' + st.semana.ini;
    if (!st.tabelas.some(t => t.id === 'escalonado')) st.tabelas.unshift(tabelaEscalonado(M));
    if (!st.pdfCorrecoes || typeof st.pdfCorrecoes !== 'object' || Array.isArray(st.pdfCorrecoes)) st.pdfCorrecoes = {};
    // seq nunca volta para trás (ids continuam únicos mesmo se o seq salvo estiver menor)
    let maior = Number(st.seq) || 100;
    const ver = id => { const n = typeof id === 'number' ? id : Number(String(id || '').replace(/^v/, '')); if (Number.isFinite(n) && n > maior) maior = n; };
    for (const l of Object.values(st.baixas)) for (const b of (l || [])) ver(b.id);
    for (const l of Object.values(st.pendentes)) for (const p of (l || [])) ver(p.id);
    for (const a of st.avulsos) ver(a.id);
    for (const v of st.vales) ver(v.id);
    for (const l of Object.values(st.lanc)) for (const a of ((l && l.avulsas) || [])) ver(a.id);
    st.seq = maior;
  }

  // Códigos de pagamento que existem no estado (cobranças aguardando/recusadas e saídas avulsas
  // enviadas ao Financeiro). Funciona com o estado salvo (objeto puro), sem criar().
  function codigosAtivos(estado) {
    const s = estado || {}, out = [];
    for (const [cobId, lista] of Object.entries(s.pendentes || {})) {
      for (const p of (lista || [])) {
        if (!p || !p.codigo) continue;
        out.push({ codigo: p.codigo, tipo: 'cobranca', cobId, id: p.id, valor: p.valor, conta: p.conta || '', status: p.status, aprovadoAguardando: !!p.aprovadoAguardando });
      }
    }
    for (const a of (s.avulsos || [])) {
      if (!a || a.tipo !== 'saida' || !a.codigo || (a.pago !== 'pendente' && a.pago !== 'recusado')) continue;
      out.push({ codigo: a.codigo, tipo: 'avulso', id: a.id, valor: a.valor, conta: a.conta || '', status: a.pago, descricao: a.descricao, aprovadoAguardando: !!a.aprovadoAguardando });
    }
    return out;
  }

  function criar(estado, M, opcoes) {
    const op = opcoes || {};
    const ARR = { arredondamento: 'planilha' };
    let st;
    // correções do PDF gravadas (não vazias ou estragadas): a conferência é refeita no fim (ver exportar)
    const corGravadas = estado && typeof estado === 'object' && estado.pdfCorrecoes !== undefined
      && !(estado.pdfCorrecoes && typeof estado.pdfCorrecoes === 'object' && !Array.isArray(estado.pdfCorrecoes) && !Object.keys(estado.pdfCorrecoes).length);
    if (estado && typeof estado === 'object') { st = clone(estado); completar(st, M); }
    else { st = estadoVazio(M, op.hoje); if (op.semente) aplicarSemente(st, op.semente, M); }
    // tabela de ajuda escrita dentro do login → liga à tabela do cadastro (editar a tabela muda o cálculo)
    for (const g of st.gerentes) for (const l of (g.logins || [])) {
      if (!l.tabelaAjuda || l.tabelaAjudaId) continue;
      const t = st.tabelas.find(x => JSON.stringify(x.faixas.map(f => [f.min, f.valor])) === JSON.stringify(l.tabelaAjuda.map(f => [f.min, f.valor])));
      if (t) { l.tabelaAjudaId = t.id; delete l.tabelaAjuda; }
    }

    function lanc(id) { return (st.lanc[id] = st.lanc[id] || {}); }
    const gerente = id => st.gerentes.find(g => g.id === id);
    const ativos = () => st.gerentes.filter(g => g.ativo !== false);
    const redeDe = id => st.redes.find(r => r.gerencias.includes(id));
    const tabela = id => (st.tabelas.find(t => t.id === id) || {}).faixas;
    const travada = () => !!st.fechada;
    const erroTravada = () => ({ erro: 'A semana está fechada. Reabra para alterar.' });

    // ---------- logins de cada gerente no PDF ----------
    function fontesDe(g) {
      const f = [];
      if (g.blocoPdf) f.push({ bloco: g.blocoPdf, logins: g.loginsPdf || null });
      for (const x of (g.extrasPdf || [])) f.push({ bloco: x.bloco, logins: x.logins || null });
      return f;
    }
    // ---------- login do PDF corrigido à mão (st.pdfCorrecoes) ----------
    // A correção vale POR CIMA do que foi lido: st.pdf continua com a leitura do arquivo. Tudo que usa os
    // valores do PDF (prestações, conferência, imagem, relatórios, Início) passa por pdfCorrigido().
    // Só vale no mesmo PDF (idPdf), enquanto a leitura do login for a mesma de quando foi feita (lido) e o login
    // aparecer uma vez só no bloco. Trocar o PDF e começar a semana nova apagam as correções. O TOTAL BANCA nunca é corrigido.
    const chaveLogin = (bloco, login) => up(bloco) + '|' + up(login);
    const lidoDe = l => ({ producao: Math.round(Number(l.producao) || 0), liquido: Math.round(Number(l.liquido) || 0) });
    // De qual PDF é a correção: TOTAL BANCA + "gerado em" (como o aviso de PDF repetido) + o que foi lido.
    // A página antiga (aberta antes de publicar esta versão) não conhece st.pdfCorrecoes: não apaga ao trocar o
    // PDF nem ao começar a semana nova. Presa ao PDF, a correção de um PDF nunca vale em outro.
    function idPdf() {
      if (!st.pdf) return '';
      let n = 0, p = 0, q = 0;
      for (const ls of Object.values(st.pdf)) for (const l of (ls || [])) { const x = lidoDe(l); n++; p += x.producao; q += x.liquido; }
      const tb = st.totalBanca || {};
      return [tb.producao, tb.liquido, (st.pdfMeta && st.pdfMeta.gerado) || '', n, p, q].join('|');
    }
    function correcaoVale(c, l, id) {
      if (!c || typeof c !== 'object' || !Number.isInteger(c.producao) || !Number.isInteger(c.liquido) || c.producao < 0 || !c.lido) return false;
      if (c.pdf !== (id === undefined ? idPdf() : id)) return false;
      const lido = lidoDe(l);
      return c.lido.producao === lido.producao && c.lido.liquido === lido.liquido;
    }
    function contagemLogins() {             // "BLOCO|LOGIN" → quantas vezes aparece no PDF
      const n = {};
      for (const [b, ls] of Object.entries(st.pdf || {})) for (const l of (ls || [])) { const k = chaveLogin(b, l.login); n[k] = (n[k] || 0) + 1; }
      return n;
    }
    // st.pdf com as correções aplicadas (cópia; sem correção devolve o próprio st.pdf)
    function pdfCorrigido() {
      if (!st.pdf) return null;
      const cor = st.pdfCorrecoes || {};
      if (!Object.keys(cor).length) return st.pdf;
      const n = contagemLogins(), id = idPdf(), out = {};
      for (const [b, ls] of Object.entries(st.pdf)) {
        out[b] = (ls || []).map(l => {
          const k = chaveLogin(b, l.login), c = cor[k];
          return n[k] === 1 && correcaoVale(c, l, id) ? Object.assign({}, l, { producao: c.producao, liquido: c.liquido }) : l;
        });
      }
      return out;
    }
    function blocoPdf(nome) {
      const P = pdfCorrigido();
      if (!P) return null;
      const k = Object.keys(P).find(b => up(b) === up(nome));
      return k ? { nome: k, logins: P[k] } : null;
    }
    // Um login que veio no PDF: { chave, bloco, login, lido, atual, corrigido, repetido, em } ou null
    function loginPdf(bloco, login) {
      if (!st.pdf) return null;
      const achados = [];
      for (const b of Object.keys(st.pdf)) if (up(b) === up(bloco)) for (const l of (st.pdf[b] || [])) if (up(l.login) === up(login)) achados.push({ b, l });
      if (!achados.length) return null;
      const { b, l } = achados[0], k = chaveLogin(b, l.login), c = (st.pdfCorrecoes || {})[k];
      const lido = lidoDe(l), vale = achados.length === 1 && correcaoVale(c, l);
      return { chave: k, bloco: b, login: String(l.login ?? ''), lido, atual: vale ? { producao: c.producao, liquido: c.liquido } : clone(lido),
        corrigido: vale, repetido: achados.length > 1, em: vale && c.em ? c.em : null };
    }
    // As correções que valem agora, na ordem do PDF
    function correcoesPdf() {
      const out = [], vistos = new Set();
      if (!st.pdf || !Object.keys(st.pdfCorrecoes || {}).length) return out;
      for (const [b, ls] of Object.entries(st.pdf)) for (const l of (ls || [])) {
        const k = chaveLogin(b, l.login);
        if (vistos.has(k) || !st.pdfCorrecoes[k]) continue;
        vistos.add(k);
        const x = loginPdf(b, l.login);
        if (x && x.corrigido) out.push(x);
      }
      return out;
    }
    // Confere os dois valores digitados (venda = Entradas, nunca negativa; líquido = Saldo Colaborador, pode ser negativo)
    function lerCorrecao(bloco, login, vendaTxt, liquidoTxt) {
      if (!st.pdf) return { erro: 'Importe o PDF da semana antes de corrigir um login.' };
      const x = loginPdf(bloco, login);
      if (!x) return { erro: 'Esse login não veio no PDF desta semana. Só dá para corrigir um login que está no PDF.' };
      if (x.repetido) return { erro: `O login ${x.login || '(sem nome)'} aparece mais de uma vez no bloco ${x.bloco} do PDF. Não dá para corrigir só um deles.` };
      if (!String(vendaTxt ?? '').trim() || !String(liquidoTxt ?? '').trim()) return { erro: 'Preencha a venda e o líquido (use 0,00 se for zero).' };
      const producao = lerValor(vendaTxt), liquido = lerValor(liquidoTxt);
      if (Number.isNaN(producao)) return { erro: 'Venda inválida. Use, por exemplo, 1.500,00' };
      if (producao < 0) return { erro: 'A venda não pode ser negativa.' };
      if (Number.isNaN(liquido)) return { erro: 'Líquido inválido. Use, por exemplo, 1.500,00 ou -150,00' };
      return { x, producao, liquido };
    }
    // Guarda (ou tira) a correção do login. Igual ao lido = volta ao lido (a correção sai).
    function aplicarCorrecao(x, producao, liquido) {
      const voltou = producao === x.lido.producao && liquido === x.lido.liquido;
      if (voltou) delete st.pdfCorrecoes[x.chave];
      else st.pdfCorrecoes[x.chave] = { producao, liquido, lido: clone(x.lido), pdf: idPdf(), em: agoraIso() };
      return voltou;
    }
    function corrigirLoginPdf(bloco, login, vendaTxt, liquidoTxt) {
      if (travada()) return erroTravada();
      const v = lerCorrecao(bloco, login, vendaTxt, liquidoTxt);
      if (v.erro) return v;
      const { x, producao, liquido } = v, antes = clone(x.atual), depois = { producao, liquido };
      const base = { bloco: x.bloco, login: x.login, lido: clone(x.lido), antes, depois };
      if (producao === antes.producao && liquido === antes.liquido) return Object.assign({ ok: true, igual: true, voltou: false }, base);
      const voltou = aplicarCorrecao(x, producao, liquido);
      analisarPdf();
      return Object.assign({ ok: true, igual: false, voltou }, base);
    }
    function voltarLoginLido(bloco, login) {
      if (travada()) return erroTravada();
      const x = loginPdf(bloco, login);
      if (!x) return { erro: 'Esse login não veio no PDF desta semana.' };
      const base = { bloco: x.bloco, login: x.login, lido: clone(x.lido), antes: clone(x.atual), depois: clone(x.lido) };
      if (!(st.pdfCorrecoes || {})[x.chave]) return Object.assign({ ok: true, igual: true, voltou: false }, base);
      delete st.pdfCorrecoes[x.chave];
      analisarPdf();
      return Object.assign({ ok: true, igual: !x.corrigido, voltou: true }, base);
    }
    // Como ficaria com a correção (sem gravar nada): { erro } ou { lido, depois, info, cobs:[{id, nome, antes, depois}], semDono }
    function simularCorrecaoPdf(bloco, login, vendaTxt, liquidoTxt) {
      const v = lerCorrecao(bloco, login, vendaTxt, liquidoTxt);
      if (v.erro) return v;
      const { x, producao, liquido } = v;
      const antes = calcular(), cor0 = st.pdfCorrecoes, info0 = st.pdfInfo;
      let depois, info;
      try {
        st.pdfCorrecoes = Object.assign({}, cor0);
        aplicarCorrecao(x, producao, liquido);
        info = analisarPdf();
        depois = calcular();
      } finally { st.pdfCorrecoes = cor0; st.pdfInfo = info0; }
      const cobs = depois.cobs.map(c => { const a = antes.cobs.find(y => y.id === c.id); return { id: c.id, nome: c.nome, antes: a ? a.total : 0, depois: c.total }; })
        .filter(c => c.antes !== c.depois);
      const semDono = !st.gerentes.some(g => g.ativo !== false && loginsDoGerente(g).some(l => chaveLogin(l.bloco, l.login) === x.chave));
      return { ok: true, lido: clone(x.lido), atual: clone(x.atual), depois: { producao, liquido }, info: info ? { confere: info.confere, diferenca: info.diferenca } : null, cobs, semDono };
    }
    function loginsDoGerente(g) {
      const out = [];
      for (const f of fontesDe(g)) {
        const b = blocoPdf(f.bloco);
        if (!b) continue;
        const filtro = f.logins ? new Set(f.logins.map(up)) : null;
        for (const l of b.logins) if (!filtro || filtro.has(up(l.login))) out.push(Object.assign({ bloco: b.nome }, l));
      }
      return out;
    }

    // ---------- importação e conferência do PDF ----------
    function importarPdf(pdf, totalBanca, meta) {
      if (travada()) return erroTravada();
      st.pdf = clone(pdf);
      st.pdfCorrecoes = {};          // PDF novo: as correções feitas à mão no anterior não valem mais
      st.totalBanca = clone(totalBanca);
      st.pdfMeta = meta || null;
      return analisarPdf();
    }
    function analisarPdf() {
      if (!st.pdf) return null;
      const dono = {};            // "BLOCO|LOGIN" → [ids de gerentes ativos]
      const donoInativo = {};
      for (const g of st.gerentes) for (const l of loginsDoGerente(g)) {
        const k = up(l.bloco) + '|' + up(l.login);
        ((g.ativo !== false) ? dono : donoInativo)[k] = ((g.ativo !== false) ? dono : donoInativo)[k] || [];
        ((g.ativo !== false) ? dono : donoInativo)[k].push(g.id);
      }
      let somaPdf = 0, somaAtribuida = 0;
      const naoAtribuidos = [], duplicados = [], semCadastro = [], mapeados = [];
      for (const [bloco, logins] of Object.entries(pdfCorrigido())) {      // com as correções feitas à mão
        const gsAtivos = st.gerentes.filter(g => g.ativo !== false && fontesDe(g).some(f => up(f.bloco) === up(bloco)));
        const gsTodos = st.gerentes.filter(g => fontesDe(g).some(f => up(f.bloco) === up(bloco)));
        const movBloco = logins.some(l => l.liquido || l.producao);
        if (!gsTodos.length) semCadastro.push({ bloco, mov: movBloco, liquido: logins.reduce((t, l) => t + l.liquido, 0), producao: logins.reduce((t, l) => t + (l.producao || 0), 0), logins: logins.map(l => l.login), ignorado: st.blocosIgnorados.includes(up(bloco)) });
        else mapeados.push({ bloco, gerentes: gsAtivos.map(g => g.nome), inativos: gsTodos.filter(g => g.ativo === false).map(g => g.nome) });
        for (const l of logins) {
          somaPdf += l.liquido;
          const k = up(bloco) + '|' + up(l.login);
          const ds = dono[k] || [];
          if (ds.length) somaAtribuida += l.liquido;
          if (ds.length > 1) duplicados.push({ bloco, login: l.login, gerentes: ds.map(id => gerente(id).nome), gerenteIds: ds.slice() });
          if (!ds.length && (l.liquido || l.producao)) {
            const motivo = donoInativo[k] ? `gerente inativo (${donoInativo[k].map(id => gerente(id).nome).join(', ')})`
              : (gsTodos.length ? 'login não escolhido para nenhum gerente do bloco' : 'bloco sem cadastro');
            naoAtribuidos.push({ bloco, login: l.login, liquido: l.liquido, motivo, gerenteIds: donoInativo[k] ? donoInativo[k].slice() : gsTodos.map(g => g.id) });
          }
        }
      }
      // logins novos com movimento em gerentes que têm corretores
      const loginsNovos = [];
      for (const g of ativos()) {
        if (!(g.logins || []).some(l => l.pct > 0)) continue;   // sem corretor com %: todos os logins são dele
        const cad = new Set(g.logins.map(l => up(l.login)));
        for (const l of loginsDoGerente(g)) if ((l.liquido || l.producao) && !cad.has(up(l.login))) loginsNovos.push({ gerente: g.nome, gerenteId: g.id, login: l.login, liquido: l.liquido });
      }
      const total = st.totalBanca ? st.totalBanca.liquido : somaPdf;
      const info = {
        blocos: Object.keys(st.pdf).length, mapeados, semCadastro, naoAtribuidos, duplicados, loginsNovos,
        novos: semCadastro.filter(b => !b.ignorado),          // vendedores novos que ainda precisam de decisão
        somaPdf, somaAtribuida, total, pdfIntegro: somaPdf === total,
        confere: somaAtribuida === total && !duplicados.length,
        diferenca: total - somaAtribuida,
      };
      st.pdfInfo = info;
      return info;
    }

    // ---------- semana de cada gerente ----------
    function cfgMotor(g) {
      const c = clone(g);
      if (c.supervisor && c.supervisor.escalonado) c.supervisor.tabela = tabela('escalonado');
      c.logins = (c.logins || []).map(l => Object.assign({}, l, l.tabelaAjudaId ? { tabelaAjuda: tabela(l.tabelaAjudaId) } : {}));
      if (c.rede && c.rede.pct > 0) { const r = st.redes.find(x => x.id === c.rede.id); c.rede.responsavel = r ? (gerente(r.responsavel) || {}).nome || 'responsável' : 'responsável'; }
      return c;
    }
    // Semana passada: o que foi digitado; se nunca foi, o saldo guardado do gerente (inativo que voltou).
    const semanaPassadaAuto = g => (st.spAuto[g.id] !== undefined ? st.spAuto[g.id] : (g.saldoInicial || 0));
    const semanaPassadaDe = g => (lanc(g.id).semanaPassada !== undefined ? lanc(g.id).semanaPassada : semanaPassadaAuto(g));
    function valesDaSemana(gid) {
      const l = lanc(gid), ap = l.valesAplicados || {};
      return st.vales.filter(v => v.gerenteId === gid && (!v.quitado || ap[v.id])).map(v => {
        const deb = st.fechada && st.fechada.valesDebitados.find(x => x.valeId === v.id && x.gerenteId === gid);
        const saldoAntes = deb ? deb.saldoAntes : v.saldo;
        return { vale: v, aplicado: ap[v.id] || 0, saldoAntes, resta: Math.max(0, saldoAntes - (ap[v.id] || 0)) };
      });
    }
    function dadosSemana(g) {
      const l = lanc(g.id);
      const acrescimos = [];
      if (l.adiantamento) acrescimos.push({ tipo: 'adiantamento', nome: 'Adiantamento', valor: l.adiantamento });
      const sp = semanaPassadaDe(g);
      if (sp) acrescimos.push({ tipo: 'semana_passada', nome: 'Semana passada', valor: sp });
      if (l.credito) acrescimos.push({ tipo: 'credito', nome: 'Depósito antecipado (crédito)', valor: -Math.abs(l.credito) });
      for (const x of valesDaSemana(g.id)) if (x.aplicado) acrescimos.push({ tipo: 'vale', nome: `Vale ${x.vale.cod} (resta ${num(x.resta)})`, valor: x.aplicado });
      const off = l.despesasOff || {};
      const despesas = M.despesasDaSemana(g, st.semana).filter(d => d.valor && !off[d.nome])
        .concat((l.avulsas || []).map(a => ({ nome: a.nome, valor: a.valor, abateBase: a.abateBase, origem: 'avulsa' })));
      return { semana: st.semana, logins: loginsDoGerente(g), acrescimos, despesas };
    }
    // O que entra no cálculo: os dados da semana com o valor da despesa fixa trocado só nesta semana
    // (lanc.despesasValor[nome], centavos). dadosSemana continua com o valor do cadastro (a conferência
    // de "despesa fixa igual" da importação compara com ele).
    function dadosCalculo(g) {
      const d = dadosSemana(g), dv = lanc(g.id).despesasValor || {};
      d.despesas = d.despesas.map(x => (x.origem !== 'avulsa' && dv[x.nome] > 0 ? Object.assign({}, x, { valor: dv[x.nome] }) : x));
      return d;
    }

    function calcular() {
      const res = {};
      for (const g of ativos()) res[g.id] = M.calcularGerencia(cfgMotor(g), dadosCalculo(g), ARR);
      const cobs = [], emRede = new Set();
      for (const r of st.redes) {
        const ger = r.gerencias.filter(id => res[id]);
        if (!ger.length) continue;
        ger.forEach(id => emRede.add(id));
        const cb = M.calcularCobranca({ nome: r.nome, sociedade: r.sociedade, acrescimos: [], dividaAnterior: st.dividas[r.id] || 0 }, ger.map(id => res[id]), ARR);
        cobs.push(Object.assign(cb, { id: r.id, tipo: 'rede', gerencias: ger, responsavel: r.responsavel, sociedadeCfg: r.sociedade || null }));
      }
      for (const g of ativos()) {
        if (emRede.has(g.id)) continue;
        const cb = M.calcularCobranca({ nome: g.nome, sociedade: g.sociedade || null, acrescimos: [], dividaAnterior: st.dividas[g.id] || 0 }, [res[g.id]], ARR);
        cobs.push(Object.assign(cb, { id: g.id, tipo: 'individual', gerencias: [g.id], sociedadeCfg: g.sociedade || null }));
      }
      for (const c of cobs) { c.baixa = situacaoCob(c.total, st.baixas[c.id]); c.pendente = pendenteDe(c.id); c.recusado = recusadoDe(c.id); }
      cobs.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      return { res, cobs };
    }
    const cobrancaDe = (calc, gid) => calc.cobs.find(c => c.gerencias.includes(gid));
    // Cada baixa guarda o sentido de quando foi lançada (entrada = gerente pagou; saída = empresa pagou).
    // Saldo com sinal: positivo = gerente ainda deve; negativo = empresa ainda deve.
    const sentidoDe = (b, total) => b.sentido || (total < 0 ? 'saida' : 'entrada');
    function situacaoCob(total, baixas) {
      const lista = baixas || [];
      const assinado = lista.reduce((t, b) => t + (sentidoDe(b, total) === 'saida' ? -b.valor : b.valor), 0);
      const resta = total - assinado;
      const restaNoSentido = total < 0 ? -resta : resta;        // quanto falta no sentido da cobrança (negativo = pagou a mais)
      const status = restaNoSentido <= 100 ? 'pago' : (lista.length ? 'parcial' : 'em_aberto');
      return { pago: total < 0 ? -assinado : assinado, resta: resta === 0 ? 0 : resta, status, carregarProxima: Math.abs(resta) <= 100 ? 0 : resta };
    }

    // ---------- edição da prestação (com validação) ----------
    const CAMPOS = {
      adiantamento: { min: 0, rotulo: 'Adiantamento' },
      credito: { min: 0, rotulo: 'Depósito antecipado' },
      semanaPassada: { rotulo: 'Semana passada' },
    };
    function setCampo(gid, campo, texto) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v)) return { erro: `Valor inválido em ${CAMPOS[campo].rotulo}. Use, por exemplo, 1.500,00` };
      if (CAMPOS[campo].min !== undefined && v < CAMPOS[campo].min) return { erro: `${CAMPOS[campo].rotulo} não pode ser negativo.` };
      lanc(gid)[campo] = v;
      return { ok: true, valor: v };
    }
    function somarCampo(gid, campo, texto) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v) || v <= 0) return { erro: `${CAMPOS[campo].rotulo}: informe um valor maior que zero.` };
      lanc(gid)[campo] = (lanc(gid)[campo] || 0) + v;
      return { ok: true };
    }
    function zerarCampo(gid, campo) { if (travada()) return erroTravada(); delete lanc(gid)[campo]; return { ok: true }; }
    function voltarAutomatico(gid) { if (travada()) return erroTravada(); delete lanc(gid).semanaPassada; return { ok: true }; }
    function previewGerente(g) { return M.calcularGerencia(cfgMotor(g), dadosCalculo(g), ARR); }
    function setDivida(cobId, texto) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v) || v < 0) return { erro: 'Dívida guardada: informe um valor positivo.' };
      st.dividas[cobId] = v;
      return { ok: true };
    }
    function aplicarVale(gid, valeId, texto) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === valeId);
      let val = lerValor(texto);
      if (Number.isNaN(val) || val < 0) return { erro: 'Desconto do vale: informe um valor positivo.' };
      let aviso = null;
      if (val > v.saldo) { val = v.saldo; aviso = `Desconto limitado ao saldo do vale (${brl(v.saldo)}).`; }
      (lanc(gid).valesAplicados = lanc(gid).valesAplicados || {})[valeId] = val;
      return { ok: true, aviso };
    }
    function alternarDespesa(gid, nome) {
      if (travada()) return erroTravada();
      const off = (lanc(gid).despesasOff = lanc(gid).despesasOff || {});
      off[nome] = !off[nome];
      return { ok: true };
    }
    // Despesa fixa com outro valor só nesta semana (a semana nova volta ao do cadastro).
    // Texto vazio ou igual ao do cadastro → volta ao do cadastro. Para zerar, continua o "não cobrar".
    function setDespesaValor(gid, nome, texto) {
      if (travada()) return erroTravada();
      const g = gerente(gid);
      if (!g || g.ativo === false) return { erro: 'Gerente não encontrado ou inativo.' };
      const d = M.despesasDaSemana(g, st.semana).find(x => x.nome === nome && x.valor);
      if (!d) return { erro: 'Essa despesa fixa não entra nesta semana.' };
      const l = lanc(gid);
      const volta = () => { if (l.despesasValor) { delete l.despesasValor[nome]; if (!Object.keys(l.despesasValor).length) delete l.despesasValor; } };
      if (!String(texto ?? '').trim()) { volta(); return { ok: true, voltou: true }; }
      const v = lerValor(texto);
      if (Number.isNaN(v)) return { erro: 'Valor inválido. Use, por exemplo, 1.500,00' };
      if (v <= 0) return { erro: 'O valor precisa ser maior que zero. Para não cobrar nesta semana, desmarque a despesa.' };
      if (v === d.valor) { volta(); return { ok: true, voltou: true }; }
      (l.despesasValor = l.despesasValor || {})[nome] = v;
      return { ok: true, valor: v };
    }
    function voltarDespesaCadastro(gid, nome) { return setDespesaValor(gid, nome, ''); }
    // Corrige uma despesa avulsa já lançada (mesmas regras do addDespesasAvulsas)
    function editarDespesaAvulsa(gid, id, dados) {
      if (travada()) return erroTravada();
      const g = gerente(gid);
      if (!g || g.ativo === false) return { erro: 'Gerente não encontrado ou inativo.' };
      const a = (lanc(gid).avulsas || []).find(x => String(x.id) === String(id));
      if (!a) return { erro: 'Despesa não encontrada.' };
      const x = dados || {};
      const nome = textoCelula(x.nome);
      if (!nome) return { erro: 'Informe a descrição da despesa.' };
      const v = Number.isInteger(x.valorCent) ? x.valorCent : lerValor(x.valor);
      if (Number.isNaN(v) || v <= 0) return { erro: 'Valor da despesa precisa ser maior que zero.' };
      a.nome = nome; a.valor = v;
      // gerente que ganha direto no líquido: despesa não desconta da base
      a.abateBase = !!x.abate && (g.supervisor || {}).base !== 'liquido';
      return { ok: true, despesa: clone(a) };
    }
    function addDespesaAvulsa(gid, nome, texto, abateBase) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (!String(nome || '').trim()) return { erro: 'Informe a descrição da despesa.' };
      if (Number.isNaN(v) || v <= 0) return { erro: 'Valor da despesa precisa ser maior que zero.' };
      (lanc(gid).avulsas = lanc(gid).avulsas || []).push({ id: ++st.seq, nome: String(nome).trim(), valor: v, abateBase: !!abateBase });
      return { ok: true };
    }
    function rmDespesaAvulsa(gid, id) {
      if (travada()) return erroTravada();
      lanc(gid).avulsas = (lanc(gid).avulsas || []).filter(a => a.id !== id);
      return { ok: true };
    }
    // Várias despesas avulsas de uma vez (bloco "+ Ajuste" ou planilha do Excel).
    // itens: [{ gid, nome, valor (texto "1.234,56") ou valorCent (centavos), abate, linha }]
    // Confere TODAS antes: com qualquer erro, nada muda.
    function addDespesasAvulsas(itens) {
      if (travada()) return erroTravada();
      const lista = (Array.isArray(itens) ? itens : []).filter(Boolean);
      if (!lista.length) return { erro: 'Nenhuma despesa para adicionar.' };
      if (lista.length > MAX_LINHAS_PLANILHA) return { erro: `No máximo ${MAX_LINHAS_PLANILHA} despesas de uma vez.` };
      const prontas = [];
      for (const x of lista) {
        const msg = t => (x.linha ? `Linha ${x.linha}: ${t}` : t[0].toUpperCase() + t.slice(1));
        const g = gerente(x.gid);
        if (!g || g.ativo === false) return { erro: msg('gerente não encontrado ou inativo.') };
        const nome = textoCelula(x.nome);
        if (!nome) return { erro: msg('informe a descrição da despesa.') };
        const v = Number.isInteger(x.valorCent) ? x.valorCent : lerValor(x.valor);
        if (Number.isNaN(v) || v <= 0) return { erro: msg('o valor da despesa precisa ser maior que zero.') };
        // gerente que ganha direto no líquido: despesa não desconta da base (a tela nem deixa marcar)
        prontas.push({ gid: g.id, nome, valor: v, abateBase: !!x.abate && (g.supervisor || {}).base !== 'liquido' });
      }
      for (const p of prontas) (lanc(p.gid).avulsas = lanc(p.gid).avulsas || []).push({ id: ++st.seq, nome: p.nome, valor: p.valor, abateBase: p.abateBase });
      return { ok: true, n: prontas.length, total: prontas.reduce((t, p) => t + p.valor, 0), gerentes: [...new Set(prontas.map(p => p.gid))] };
    }
    // Já existe nesta semana uma despesa igual (mesma descrição e valor) para o gerente?
    // 'avulsa' (lançada) | 'fixa' (do cadastro, já entra na semana) | null
    function qualJaLancada(gid, nome, valor) {
      const k = chaveNome(nome), g = gid ? gerente(gid) : null;
      if (!g || !k) return null;
      const igual = d => chaveNome(d.nome) === k && d.valor === valor;
      if ((lanc(gid).avulsas || []).some(igual)) return 'avulsa';
      // fixa: igual ao valor do cadastro ou ao valor só desta semana (S12, lanc.despesasValor)
      const fixa = d => d.origem !== 'avulsa' && igual(d);
      return dadosSemana(g).despesas.some(fixa) || dadosCalculo(g).despesas.some(fixa) ? 'fixa' : null;
    }
    function despesaJaLancada(gid, nome, valor) { return !!qualJaLancada(gid, nome, valor); }
    // Acha o gerente (ativo) pelo nome escrito na planilha: nome ou bloco do PDF → exato;
    // login do PDF → "pelo login"; começo do nome → "confira". Dois gerentes possíveis → nenhum (escolher na lista).
    function acharGerentePlanilha(texto) {
      const c = chaveNome(texto);
      if (c.length < 2) return null;
      const gs = ativos();
      const pega = (lista, como) => { const ids = [...new Set(lista.map(g => g.id))]; return ids.length === 1 ? { gid: ids[0], como } : ids.length > 1 ? { ambiguo: ids } : null; };
      const exato = gs.filter(g => [g.nome, g.blocoPdf].concat((g.extrasPdf || []).map(x => x.bloco)).some(n => chaveNome(n) === c));
      if (exato.length) return pega(exato, 'exato');
      const porLogin = gs.filter(g => [].concat(g.loginsPdf || [], (g.logins || []).map(l => (l && typeof l === 'object' ? l.login : l))).some(n => chaveNome(n) === c));
      if (porLogin.length) return pega(porLogin, 'login');
      if (c.length < 4) return null;
      const parecido = gs.filter(g => { const n = chaveNome(g.nome); return n.length >= 4 && (n.startsWith(c) || c.startsWith(n)); });
      return parecido.length ? pega(parecido, 'parecido') : null;
    }
    // Lê as linhas de uma planilha de despesas → prévia (não grava nada).
    // linhas: [[células]] (Excel: sheet_to_json header:1; colado: linhasDeTexto).
    // op.gerenteFixo: id do gerente (bloco do ajuste dele) — a coluna de gerente vira opcional.
    // op.primeiraLinha: número (no Excel) da primeira linha recebida, para as mensagens "Linha N".
    // Cada linha: { n, gerenteTexto, gid, como ('exato'|'login'|'parecido'|'cima'|'fixo'), ambiguo, nome,
    //               valorCent, valorTexto, abate, erro, outroGerente, jaExiste, jaFixa, confiraValor }
    // op.ocultas: Set com os índices (em linhas) das linhas ocultas no Excel — ficam de fora.
    function lerPlanilhaDespesas(linhas, op = {}) {
      const fixo = op.gerenteFixo ? gerente(op.gerenteFixo) : null;
      const base = Number.isInteger(op.primeiraLinha) && op.primeiraLinha > 0 ? op.primeiraLinha : 1;
      const rows = (Array.isArray(linhas) ? linhas : []).map(r => (Array.isArray(r) ? r : [r]));
      const temDinheiro = r => r.some(c => { const v = valorCelula(c); return v !== null && !Number.isNaN(v) && v > 0; });
      // cabeçalho: uma das 10 primeiras linhas com 2+ títulos conhecidos (valor ou descrição entre eles) e sem dinheiro
      let cab = -1, empateValor = [], colData = -1, redeValor = [], redeQtd = [], redeGer = [], redeTit = [];
      const col = {}, peso = {};
      for (let i = 0, vistas = 0; i < rows.length && vistas < 10 && cab < 0; i++) {
        if ((op.ocultas && op.ocultas.has(i)) || !rows[i].some(c => textoCelula(c) !== '' || typeof c === 'number')) continue;
        vistas++;
        const tipos = rows[i].map(tipoCabecalho), achados = tipos.filter(Boolean);
        if (achados.length >= 2 && (achados.includes('valor') || achados.includes('desc')) && !temDinheiro(rows[i])) {
          cab = i;
          let temQtd = rows[i].some((c, j) => { const k = semAcento(c); return QTD_TITULO.test(k) || (tipos[j] === 'valor' && !/TOTAL/.test(k) && POR_UNIDADE.test(k)); });
          // coluna oculta no Excel (op.colunasOcultas) só vale se não houver outra visível do mesmo tipo
          const pesoCol = (t, j) => pesoCabecalho(t, rows[i][j], temQtd) - (op.colunasOcultas && op.colunasOcultas.has(j) ? 10 : 0);
          const escolher = () => tipos.forEach((t, j) => { if (!t) return; const p = pesoCol(t, j); if (col[t] === undefined || p > peso[t]) { col[t] = j; peso[t] = p; } });
          escolher();
          // [F1] o TOTAL ganhou pela coluna de quantidade (KM, DIAS, HORAS…), mas numa linha ele não é QTD × VALOR
          // (hodômetro, dia da semana, total acumulado): não é o total da linha — volta a empatar com o VALOR
          const jqs = rows[i].some(c => /^(QTD|QTDE|QUANT(?!IA))|UNIT/.test(semAcento(c))) ? [] : rows[i].map((c, j) => (QTD_TITULO.test(semAcento(c)) ? j : -1)).filter(j => j >= 0), jq = jqs.length ? jqs[0] : -1;
          const nr = c => (typeof c === 'number' ? c : ehDinheiro(c) ? valorCelula(c) / 100 : NaN);
          const nq = c => (typeof c === 'number' ? c : parseFloat(String(c ?? '').replace(/\./g, '').replace(',', '.')));
          const naoBate = r => !r.some(c => typeof c === 'string' && ehTotal(c)) && r[jq] !== '' && r[jq] !== undefined && r[jq] !== null
            && tipos.some((t, j) => { if (t !== 'valor' || j === col.valor || pesoCol(t, j) < 1) return false; const v = nr(r[j]), tt = nr(r[col.valor]); return v > 0 && tt > 0 && v !== tt && !(Math.abs(nq(r[jq]) * v - tt) <= Math.max(0.05, tt / 100)); });
          const dados = rows.slice(i + 1).filter((r, k) => !(op.ocultas && op.ocultas.has(i + 1 + k)));
          const bate = r => !r.some(c => typeof c === 'string' && ehTotal(c)) && !tipos.some((t, j) => t === 'valor' && j !== col.valor && pesoCol(t, j) >= 1 && nr(r[j]) > 0 && Math.abs(nr(r[j]) - nr(r[col.valor])) < 0.005) && jqs.some(q => { const x = nq(r[q]); return x > 0 && tipos.some((t, j) => { if (t !== 'valor' || j === col.valor || (op.colunasOcultas && op.colunasOcultas.has(j))) return false; const v = nr(r[j]), tt = nr(r[col.valor]); return v > 0 && tt > 0 && v !== tt && Math.abs(x * v - tt) <= Math.max(0.05, tt / 100); }); });
          if (peso.valor === 3 && jq >= 0 && dados.some(naoBate) && !dados.some(bate)) { temQtd = false; for (const t in col) delete col[t]; escolher(); }
          // [F1/F2] outra coluna de valor com o mesmo peso: a linha em que ela tem outro número pede "confira o valor"
          empateValor = tipos.map((t, j) => (t === 'valor' && j !== col.valor && pesoCol(t, j) === peso.valor ? j : -1)).filter(j => j >= 0);
          // [rede] as outras colunas de valor / de gerente visíveis e as de quantidade: servem só para AVISAR (nunca mudam o valor)
          const visivel = j => !(op.colunasOcultas && op.colunasOcultas.has(j));
          // (o par explícito do valor final não avisa: PREVISTO / BRUTO / SOLICITADO / DESCONTO ao lado do PAGO / LÍQUIDO / APROVADO;
          //  com PAGO / APROVADO / EFETIVO, também o VALOR sem nada; LÍQUIDO ao lado de DESPESA avisa sempre)
          const kEsc = col.valor !== undefined ? semAcento(rows[i][col.valor]) : '';
          const ehFinal = VALOR_FINAL.test(kEsc) && !NAO_FINAL.test(kEsc), finalForte = ehFinal && /PAGO|APROVADO|EFETIVO/.test(kEsc);
          const parDoFinal = j => { const k2 = semAcento(rows[i][j]); return (ehFinal && /PREVIST|ORCAD|SOLICITAD|BRUT|ESTIMAD|DESCONTO|ABATIMENTO|ACRESC|JUROS|MULTA/.test(k2)) || (finalForte && /^(VALOR|VLR|VL)\.?\s*(\(?\s*(EM\s+)?R\$\s*\)?)?$/.test(k2)); };
          // (com o escolhido de título DESPESA / GASTO, VENDAS / SALDO / ACUMULADO / COMISSÃO não avisam: nunca são a despesa da linha;
          //  com LÍQUIDO / PAGO escolhido continuam avisando: o líquido sai das vendas, o pago pode ser o acerto do cambista)
          const escDespesa = /DESP|GAST/.test(kEsc) && !ehFinal;
          const naoDespesa = j => escDespesa && /VEND|SALDO|ACUMUL|COMISS/.test(semAcento(rows[i][j]));
          redeValor = tipos.map((t, j) => (t === 'valor' && j !== col.valor && visivel(j) && !parDoFinal(j) && !naoDespesa(j) ? j : -1)).filter(j => j >= 0);
          // (QT / QT. / UN / UND / UNID. também são quantidade aqui: só para a conta QTD × preço = valor)
          redeQtd = rows[i].map((c, j) => (tipos[j] !== 'valor' && typeof c === 'string' && (QTD_TITULO.test(semAcento(c)) || /^(QTS?|UNID(ADES?)?|UND|UN)\b/.test(semAcento(c))) ? j : -1)).filter(j => j >= 0);
          // (coluna DESPESA / GASTO / CUSTO / PAGO que o título não marca como valor — "DESPESAS" sem R$ — e que tem número: também avisa)
          redeTit = rows[i].map((c, j) => { const k2 = semAcento(c); return tipos[j] !== 'valor' && j !== col.gerente && visivel(j) && typeof c === 'string' && /DESPESA|GASTO|CUSTO|\bPAGO\b/.test(k2) && !/DESCR|HISTORICO|TIPO|CATEGORIA|^N[º°O.]?\s|^COD|NUMERO|CENTRO|\bC\.?\s*C\b|\bID\b|\bN[º°]|%|^(MES|ANO|PARCELAS?)\b/.test(k2) && !NAO_VALOR.test(k2) && !QTD_TITULO.test(k2) && !POR_UNIDADE.test(k2) ? j : -1; }).filter(j => j >= 0);
          redeGer = tipos.map((t, j) => (t === 'gerente' && j !== col.gerente && visivel(j) ? j : -1)).filter(j => j >= 0);
          // [F5] a data da despesa: DATA DE PAGAMENTO ganha das outras; DATA DE VENCIMENTO não é a data da despesa
          const datas = rows[i].map((c, j) => (typeof c === 'string' && /^DATA\b/.test(semAcento(c)) && !/VENC|VCTO|PREVIS|LIMITE|PRAZO/.test(semAcento(c)) ? j : -1)).filter(j => j >= 0);
          colData = datas.find(j => /PAG|PGTO/.test(semAcento(rows[i][j]))) ?? datas[0] ?? -1;
        }
      }
      // valor sem título conhecido: a última célula que parece dinheiro ("535,00"); sem nenhuma, a última com número
      const acharValor = (r, usadas) => {
        const cand = [];
        r.forEach((c, j) => { if (!usadas.has(j) && ehDinheiro(c) && !ehSimNaoTexto(c)) cand.push(j); });
        const din = cand.filter(j => pareceDinheiro(r[j]));
        if (!din.length) return cand.length ? cand[cand.length - 1] : -1;
        const jd = din[din.length - 1], maior = cand.filter(j => j > jd && Math.abs(valorCelula(r[j])) > Math.abs(valorCelula(r[jd])));
        return maior.length ? maior[maior.length - 1] : jd;
      };
      // colunas que o título já explica (e DATA / QTD / Nº RECIBO)
      const usadasCab = new Set(Object.values(col));
      if (cab >= 0) rows[cab].forEach((c, j) => { if (typeof c === 'string' && NAO_VALOR.test(semAcento(c))) usadasCab.add(j); });
      // [F7] título do valor desconhecido ("Gasto", "Pago"): o valor é a ÚNICA coluna com números na planilha toda
      // (com duas — "Nº" e "Gasto" —, não adivinha em nenhuma linha, nem na que tem o gasto vazio)
      let colSemTitulo = -1;
      if (cab >= 0 && col.valor === undefined) {
        const comNumero = new Set();
        for (let i = cab + 1; i < rows.length; i++) {
          const r = rows[i];
          if (op.ocultas && op.ocultas.has(i)) continue;
          if ((col.gerente !== undefined && ehTotal(textoCelula(r[col.gerente]))) || (col.desc !== undefined && ehTotal(textoCelula(r[col.desc])))) continue;
          r.forEach((c, j) => { if (!usadasCab.has(j) && ehDinheiro(c) && !ehSimNaoTexto(c)) comNumero.add(j); });
        }
        if (comNumero.size === 1) colSemTitulo = [...comNumero][0];
      }
      // [F5] data da linha (coluna DATA) fora desta semana (com 1 dia de folga por causa do fuso)
      const dataDe = c => {
        if (Object.prototype.toString.call(c) === '[object Date]') return Number.isNaN(c.getTime()) ? null : `${c.getFullYear()}-${pad2(c.getMonth() + 1)}-${pad2(c.getDate())}`;
        const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(textoCelula(c));
        if (!m) return null;
        const ref = Number(st.semana.ini.slice(0, 4)), mes = Number(m[2]), dia = Number(m[1]);
        if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
        const anos = m[3] ? [m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])] : [ref - 1, ref, ref + 1];
        const iso = anos.map(a => `${a}-${pad2(mes)}-${pad2(dia)}`).sort((a, b) => Math.abs(new Date(a) - new Date(st.semana.ini)) - Math.abs(new Date(b) - new Date(st.semana.ini)))[0];
        return iso;
      };
      // [F8] sem título: o "1"/"0" do fim só é a coluna DESCONTA se nenhuma linha tiver outro número inteiro (4, 100) nessa ponta
      const ultCel = r => r.reduce((u, c, j) => (textoCelula(c) !== '' || typeof c === 'number' ? j : u), -1);
      // (só na mesma coluna em que as outras linhas têm o 1/0; a linha de TOTAL não conta)
      const fimNum = r => { const u = ultCel(r); return u > 0 && ehDinheiro(r[u - 1]) && !ehSimNaoTexto(r[u - 1]) && !r.some(c => typeof c === 'string' && ehTotal(c)) ? u : -1; };
      const colZeroUm = new Set(rows.map(r => { const u = fimNum(r); return u >= 0 && ehZeroUm(r[u]) ? u : -1; }).filter(u => u >= 0));
      const fimQuantidade = cab < 0 && rows.some(r => !r.some(c => typeof c === 'string' && ehTotal(c)) && [...colZeroUm].some(u => ehDinheiro(r[u - 1]) && !ehSimNaoTexto(r[u - 1]) && /^\d+$/.test(textoCelula(r[u])) && !ehZeroUm(r[u])));
      const foraDaSemana = iso => !!iso && (iso < somarDias(st.semana.ini, -1) || iso > somarDias(st.semana.fim || somarDias(st.semana.ini, 6), 1));
      const saida = [];
      let ignoradas = 0, cortadas = 0, ultimoGer = null, ultimoGerJ = -1;
      const somaGer = {};      // [F11] soma das linhas de cada gerente desde o último total
      for (let i = cab + 1; i < rows.length; i++) {
        const r = rows[i], n = base + i;
        if (op.ocultas && op.ocultas.has(i)) {      // oculta / filtrada no Excel: fica de fora, mas o gerente dela vale para as de baixo
          const t = cab >= 0 && col.gerente !== undefined ? textoCelula(r[col.gerente]) : '';
          if (t && !ehTotal(t)) { const a = acharGerentePlanilha(t); ultimoGer = a && a.gid ? a.gid : null; }
          continue;
        }
        if (!r.some(c => textoCelula(c) !== '' || typeof c === 'number')) { if (!r.quebra) ultimoGer = null; continue; }   // linha vazia [F4]: fecha o bloco do gerente de cima
        if (saida.length >= MAX_LINHAS_PLANILHA) { cortadas++; continue; }
        let gerTxt = '', desc = '', vCel, abate = false, semColValor = false, confira = false, gerJ = -1, conflito = false;
        if (cab >= 0) {
          gerTxt = col.gerente !== undefined ? textoCelula(r[col.gerente]) : '';
          gerJ = col.gerente !== undefined ? col.gerente : -1;
          desc = col.desc !== undefined ? textoCelula(r[col.desc]) : '';
          vCel = col.valor !== undefined ? r[col.valor] : undefined;
          if (col.abate !== undefined) abate = ehSim(r[col.abate]);
          // título que o sistema não conhece ("Vlr pago", "Obs."): procura o valor / a descrição na própria linha
          const usadas = new Set(usadasCab);
          if (col.valor === undefined) {
            if (colSemTitulo >= 0 && ehDinheiro(r[colSemTitulo]) && !ehSimNaoTexto(r[colSemTitulo])) { vCel = r[colSemTitulo]; usadas.add(colSemTitulo); } else semColValor = true;
          } else if (empateValor.length) {      // [F1/F2] outra coluna de valor (mesmo peso) com outro número
            confira = empateValor.some(j => { const v = valorCelula(r[j]); return v !== null && !Number.isNaN(v) && v > 0 && v !== valorCelula(vCel); });
          }
          // [rede] qualquer outra coluna de valor com OUTRO número na linha pede "confira o valor" (o valor escolhido não muda),
          // a não ser que o escolhido seja QTD × essa coluna (litros × preço do litro = total da linha)
          const vEsc = col.valor !== undefined ? valorCelula(vCel) : null;
          if (!confira && vEsc !== null && !Number.isNaN(vEsc) && vEsc > 0) {
            const qtd = c => (typeof c === 'number' ? c : parseFloat(String(c ?? '').replace(/\./g, '').replace(',', '.')));
            confira = redeValor.some(j => {
              const v = valorCelula(r[j]);
              if (v === null || Number.isNaN(v) || v <= 0 || v === vEsc) return false;
              return !redeQtd.some(q => { const x = qtd(r[q]); return x > 0 && Math.abs(x * v - vEsc) <= Math.max(5, vEsc / 100); });
            }) || redeTit.some(j => { const c = r[j]; if (ehZeroUm(c) || !(typeof c === 'number' || /^\s*(R\$\s*)?[\d.]+(,\d{1,2})?\s*$/.test(String(c ?? '')))) return false; const v = valorCelula(c); return v !== null && !Number.isNaN(v) && v > 0 && v !== vEsc; });
          }
          // [rede] na importação, outra coluna de gerente com o nome / login de OUTRO gerente: "confira o gerente"
          if (!fixo && gerTxt && redeGer.length) {
            const g0 = acharGerentePlanilha(gerTxt);
            conflito = !!(g0 && g0.gid) && redeGer.some(j => { const t2 = textoCelula(r[j]); const a2 = t2 ? acharGerentePlanilha(t2) : null; return !!(a2 && a2.gid && /^(exato|login)$/.test(a2.como) && a2.gid !== g0.gid); });
          }
          if (col.desc === undefined) desc = r.map((c, j) => (usadas.has(j) || c instanceof Date || ehDinheiro(c) ? '' : textoCelula(c))).filter(Boolean).join(' · ');
        } else {
          // sem cabeçalho (modelo GERENTE | DESCRIÇÃO | VALOR | SIM/NÃO, em qualquer ordem)
          const usadas = new Set();
          // "1"/"0" no fim da linha, depois de outro valor: é a coluna DESCONTA (1 = SIM)
          const ult = ultCel(r);
          const outros = r.filter((c, j) => j !== ult && ehDinheiro(c) && !ehSimNaoTexto(c)).length;
          let flag = false;
          if (!fimQuantidade && ult > 0 && outros && ehDinheiro(r[ult - 1]) && !ehSimNaoTexto(r[ult - 1]) && ehZeroUm(r[ult])) { abate = Number(r[ult]) === 1; usadas.add(ult); flag = true; }
          let jv = acharValor(r, usadas);   // sem dinheiro válido: a última célula com algum número (mostra o erro)
          for (let j = r.length - 1; j >= 0 && jv < 0; j--) if (!usadas.has(j) && /^(R\$)?\s*[-−]?[\d.,\s]*\d[\d.,\s]*$/.test(textoCelula(r[j]))) jv = j;
          if (jv >= 0) { vCel = r[jv]; usadas.add(jv); }
          confira = jv >= 0 && r.some((c, j) => !usadas.has(j) && ehDinheiro(c) && !ehSimNaoTexto(c));
          if (!flag) for (let j = 1; j < r.length; j++) if (!usadas.has(j) && ehSimNaoTexto(r[j])) { abate = ehSim(r[j]); usadas.add(j); break; }
          const textos = [];
          for (let j = 0; j < r.length; j++) if (!usadas.has(j) && textoCelula(r[j])) textos.push(j);
          const soGerente = !fixo && textos.length === 1 && (acharGerentePlanilha(r[textos[0]]) || {}).como === 'exato';
          if (textos.length >= 2 || soGerente) {
            // gerente: a célula com nome de gerente (o nome exato ganha do login [F10]); sem nenhuma, a primeira (fora do bloco de um gerente só)
            const achou = textos.map((j, k) => ({ j, k, a: acharGerentePlanilha(r[j]) })).filter(x => x.a && (!fixo || x.a.como === 'exato' || (x.k === 0 && (x.a.gid || x.a.ambiguo))));
            const ex = achou.find(x => x.a.como === 'exato');
            // no bloco de um gerente, o nome / login dele na 1ª coluna ganha; na importação, nome exato e login de OUTRO gerente na linha: confira
            let jg = ((fixo && achou.find(x => x.k === 0 && x.a.gid === fixo.id)) || ex || achou[0] || {}).j;
            conflito = !fixo && !!ex && achou.some(x => x !== ex && /^(exato|login)$/.test(x.a.como) && x.a.gid !== ex.a.gid);
            if (jg === undefined && !fixo) jg = textos[0];
            if (jg !== undefined) { gerTxt = textoCelula(r[jg]); usadas.add(jg); gerJ = jg; }
          }
          const resto = r.map((c, j) => (usadas.has(j) ? '' : textoCelula(c))).filter(Boolean);
          desc = resto.join(' · ');
          if (vCel === undefined && resto.length === 1) {   // "aluguel 535,00" numa célula só
            const m = resto[0].match(/^(.*?\S)\s*[:=–-]?\s*(R\$\s*)?(\d[\d.,]*)$/);
            if (m && !Number.isNaN(lerValor(m[3]))) { desc = m[1].replace(/[\s:=–-]+$/, ''); vCel = m[3]; }
          }
        }
        const vc = valorCelula(vCel);
        // linha de total da planilha. [F11] Com o nome do gerente na linha, "Total Distribuidora" é despesa:
        // só é total a palavra sozinha (TOTAL, SOMA…) ou quando o valor é a soma das linhas dele logo acima
        const aG = gerTxt ? acharGerentePlanilha(gerTxt) : null;
        const kG = aG && aG.gid ? aG.gid : gerTxt ? 'txt:' + chaveNome(gerTxt) : null;
        if (ehTotal(gerTxt) || (!gerTxt ? ehTotal(desc) : ehTotalExato(desc) || (ehTotal(desc) && vc !== null && vc === (somaGer[kG] || 0)))) {
          ignoradas++; delete somaGer[kG || ultimoGer]; ultimoGer = null; continue;      // [F4] o total fecha o bloco
        }
        const linha = { n, gerenteTexto: gerTxt, gid: null, como: null, ambiguo: null, nome: desc,
          valorCent: vc === null || Number.isNaN(vc) ? null : vc, valorTexto: textoCelula(vCel), abate, erro: null, outroGerente: null, jaExiste: false, confiraValor: confira };
        if (cab >= 0 && colData >= 0) { linha.data = dataDe(r[colData]); linha.foraSemana = foraDaSemana(linha.data); }   // [F5]
        if (gerTxt && ehTotal(desc)) linha.pareceTotal = true;      // [F11] "Total Distribuidora" com gerente: entra na prévia, desmarcada
        if (fixo) {
          const a = aG;
          if (a && a.gid && a.gid !== fixo.id) linha.outroGerente = a.gid;
          else if (a && a.ambiguo && !a.ambiguo.includes(fixo.id)) { linha.outroGerente = a.ambiguo[0]; linha.erro = `é de outro gerente (${gerTxt})`; }
          // [F3] gerente em branco (célula mesclada) logo abaixo de OUTRO gerente: é dele, não do bloco
          else if (!gerTxt && ultimoGer && ultimoGer !== fixo.id && (cab >= 0 ? col.gerente !== undefined : ultimoGerJ === 0 && textoCelula(r[0]) === '')) linha.outroGerente = ultimoGer;
          if (gerTxt) { ultimoGer = linha.outroGerente || (a && (a.gid === fixo.id || (a.ambiguo || []).includes(fixo.id)) ? fixo.id : null); ultimoGerJ = gerJ; }
          linha.gid = fixo.id; linha.como = 'fixo';
        } else if (gerTxt) {
          const a = aG;
          if (a && a.gid) { linha.gid = a.gid; linha.como = conflito && /^(exato|login)$/.test(a.como) ? 'parecido' : a.como; } else if (a && a.ambiguo) linha.ambiguo = a.ambiguo;
          ultimoGer = a && a.gid ? a.gid : null;
        } else if (cab >= 0 && col.gerente !== undefined && ultimoGer) {
          linha.gid = ultimoGer; linha.como = 'cima';       // célula mesclada / em branco: gerente da linha de cima
        }
        if (!gerTxt && vc === null) ultimoGer = null;      // [F4] linha de seção ("DESPESAS DO ESCRITÓRIO"): fecha o bloco
        if (linha.erro) { /* já tem o motivo */ }
        else if (linha.outroGerente) linha.erro = ('é do gerente ' + ((gerente(linha.outroGerente) || {}).nome || '')).trim();
        else if (!linha.nome) linha.erro = 'sem descrição';
        else if (vc === null) linha.erro = semColValor ? 'sem valor: falta a coluna VALOR' : 'sem valor';
        else if (Number.isNaN(vc)) linha.erro = 'valor inválido';
        else if (vc <= 0) linha.erro = 'valor precisa ser maior que zero';
        if (!linha.erro && linha.gid) { const ja = qualJaLancada(linha.gid, linha.nome, linha.valorCent); linha.jaExiste = !!ja; linha.jaFixa = ja === 'fixa'; }
        { const kL = linha.outroGerente || linha.gid || kG; if (kL && linha.valorCent) somaGer[kL] = (somaGer[kL] || 0) + linha.valorCent; }
        saida.push(linha);
      }
      return { linhas: saida, cabecalho: cab >= 0, colunas: col, ignoradas, cortadas };
    }
    // Envio das imagens: st.enviadas["id|visao"] guarda a assinatura da imagem enviada;
    // se a prestação muda depois, o estado vira 'mudou'.
    function assinaturaImg(calc, key) { const [id, visao] = String(key).split('|'); return JSON.stringify(infoImagem(calc, id, visao || 'gerente', '')); }
    function envioImg(calc, key) { const v = st.enviadas[key]; return !v ? 'nao' : (v === assinaturaImg(calc, key) ? 'ok' : 'mudou'); }
    function marcarEnviada(key, sim = true) { if (sim) st.enviadas[key] = assinaturaImg(calcular(), key); else delete st.enviadas[key]; return { ok: true }; }

    // ---------- recebimentos / pagamentos ----------
    // Recebimento (entrada): vale na hora e vai direto para o caixa (app → marcarCaixa).
    // Pagamento da empresa (saída): fica em st.pendentes até o Financeiro aprovar; só então vira baixa.
    const agoraIso = () => new Date().toISOString();
    const mesmoId = (a, b) => String(a) === String(b);
    const OBS_ZERO = 'aprovado com R$ 0,00 no Financeiro';
    const OBS_DESFEITO = 'pagamento desfeito no Financeiro';
    function pendDe(cobId) { return st.pendentes[cobId] || []; }
    function pendenteDe(cobId) { return pendDe(cobId).filter(p => p.status === 'pendente').reduce((t, p) => t + p.valor, 0); }
    function recusadoDe(cobId) { return pendDe(cobId).filter(p => p.status === 'recusado').reduce((t, p) => t + p.valor, 0); }
    function pendentesDe(cobId) { return clone(pendDe(cobId)); }
    function nomeCob(cobId) { const r = st.redes.find(x => x.id === cobId); return r ? r.nome : ((gerente(cobId) || {}).nome || String(cobId)); }
    function cobAtiva(cobId) { return calcular().cobs.some(c => c.id === cobId); }
    function acharPendente(cobId, id) { return pendDe(cobId).find(p => mesmoId(p.id, id)) || null; }
    function tirarPendente(cobId, item) {
      const lista = pendDe(cobId).filter(p => p !== item);
      if (lista.length) st.pendentes[cobId] = lista; else delete st.pendentes[cobId];
    }

    // Data do recebimento (entrada que vai ao caixa): do início da semana da prestação até hoje (data local),
    // nunca no futuro. Vazio = hoje. Devolve { ok, data:'AAAA-MM-DD' } ou { erro }.
    const diaBr = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    function dataRecebimento(texto) {
      const s = String(texto ?? '').trim(), hoje = hojeLocal(), ini = st.semana.ini;
      const d = s || hoje;
      if (hoje < ini) return { erro: `A semana da prestação começa em ${diaBr(ini)}, depois de hoje. Confira as datas da semana antes de receber.` };
      if (!dataValida(d) || somarDias(d, 0) !== d) return { erro: `Data do recebimento inválida. Escolha um dia de ${diaBr(ini)} até hoje.` };
      if (d > hoje) return { erro: `A data do recebimento não pode ser depois de hoje (${diaBr(hoje)}).` };
      if (d < ini) return { erro: `A data do recebimento não pode ser antes do início da semana da prestação (${diaBr(ini)}).` };
      return { ok: true, data: d };
    }
    // data (opcional, só no recebimento que vai ao caixa): ver dataRecebimento. Sem o argumento (chamada
    // antiga) o recebimento fica sem data e o caixa usa o dia do lançamento, como antes.
    function registrarBaixa(cobId, texto, conta, tipo, data) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v) || v <= 0) return { erro: 'Informe um valor maior que zero.' };
      const cob = calcular().cobs.find(c => c.id === cobId);
      if (!cob) return { erro: 'Cobrança não encontrada.' };
      const sentido = (cob.baixa.resta < 0 || (cob.baixa.resta === 0 && cob.total < 0)) ? 'saida' : 'entrada';
      if (tipo === 'adiantamento') {                 // já contado no caixa antes: não vai ao Financeiro
        const b = { id: ++st.seq, valor: v, conta: '', tipo: 'adiantamento', sentido, criadoEm: agoraIso() };
        (st.baixas[cobId] = st.baixas[cobId] || []).push(b);
        return { ok: true, sentido, baixa: clone(b) };
      }
      if (sentido === 'entrada') {
        const dr = data === undefined ? null : dataRecebimento(data);
        if (dr && dr.erro) return dr;
        const b = { id: ++st.seq, valor: v, conta: conta || '', tipo: 'pagamento', sentido, codigo: null, caixa: 'pendente', criadoEm: agoraIso() };
        if (dr) b.data = dr.data;
        (st.baixas[cobId] = st.baixas[cobId] || []).push(b);
        return { ok: true, sentido, baixa: clone(b) };
      }
      // saída: vai para aprovação no Financeiro
      if (!conta) return { erro: 'Escolha a conta que vai pagar.' };
      const deve = Math.max(0, -cob.baixa.resta), jaPendente = pendenteDe(cobId), livre = deve - jaPendente;
      if (v > livre) {
        if (jaPendente > 0) return { erro: `Já tem ${brl(jaPendente)} aguardando aprovação. ${livre > 0 ? `Dá para enviar no máximo mais ${brl(livre)}.` : 'Não falta nada para enviar.'}` };
        return { erro: deve > 0 ? `O valor passa do que falta pagar (${brl(deve)}).` : 'Não falta nada para pagar nesta cobrança.' };
      }
      const item = { id: ++st.seq, valor: v, conta, status: 'pendente', codigo: null, criadoEm: agoraIso() };
      (st.pendentes[cobId] = st.pendentes[cobId] || []).push(item);
      return { ok: true, sentido: 'saida', pendente: clone(item) };
    }
    // Pagamento já aprovado no Financeiro não sai daqui (o dinheiro já saiu): use { forcar: true } só para corrigir.
    function removerBaixa(cobId, id, opRm) {
      if (travada()) return erroTravada();
      const lista = st.baixas[cobId] || [], b = lista.find(x => mesmoId(x.id, id));
      if (!b) return { ok: true, baixa: null };
      if (b.sentido === 'saida' && b.tipo === 'pagamento' && b.aprovadoEm && !(opRm && opRm.forcar)) {
        return { erro: 'Esse pagamento já foi aprovado no Financeiro. Para desfazer, fale com quem aprova no Financeiro.' };
      }
      st.baixas[cobId] = lista.filter(x => x !== b);
      return { ok: true, baixa: clone(b) };
    }

    // ---------- pagamentos aguardando aprovação no Financeiro ----------
    // O app cria a pendência no Financeiro e guarda o código aqui.
    function definirCodigoPendente(cobId, id, codigo) {
      const it = acharPendente(cobId, id);
      if (!it) return { erro: 'Pagamento não encontrado.' };
      if (!String(codigo || '').trim()) return { erro: 'Código do pagamento vazio.' };
      it.codigo = String(codigo).trim();
      if (!it.aprovadoAguardando) it.status = 'pendente';
      delete it.erro; delete it.obs;
      return { ok: true };
    }
    function marcarErroPendente(cobId, id, msg) {
      const it = acharPendente(cobId, id);
      if (!it) return { erro: 'Pagamento não encontrado.' };
      it.erro = String(msg || 'Não foi para o Financeiro.');
      return { ok: true };
    }
    // Recusado no Financeiro → mandar de novo (o app chama enviarPagamento e depois definirCodigoPendente)
    function reenviarPendente(cobId, id) {
      const it = acharPendente(cobId, id);
      if (!it) return { erro: 'Pagamento não encontrado.' };
      if (it.aprovadoAguardando) return { erro: 'Esse pagamento já foi aprovado no Financeiro.' };
      if (it.status === 'recusado') {
        const cob = calcular().cobs.find(c => c.id === cobId);
        const deve = cob ? Math.max(0, -cob.baixa.resta) : 0, livre = deve - pendenteDe(cobId);
        if (it.valor > livre) return { erro: livre > 0 ? `O valor passa do que falta pagar (falta enviar ${brl(livre)}). Cancele e lance de novo.` : 'Não falta nada para pagar nesta cobrança. Cancele este pagamento.' };
      }
      it.status = 'pendente'; it.codigo = null; delete it.erro; delete it.obs;
      return { ok: true, item: clone(it) };
    }
    function acharPorCodigo(codigo) {
      const k = String(codigo || '').trim();
      if (!k) return null;
      for (const [cobId, lista] of Object.entries(st.pendentes)) for (const p of (lista || [])) if (p.codigo === k) return { tipo: 'cobranca', cobId, item: p };
      for (const a of st.avulsos) if (a.tipo === 'saida' && a.codigo === k) return { tipo: 'avulso', item: a };
      return null;
    }
    // Baixa aprovada de uma cobrança. Se a cobrança saiu das prestações (gerente/rede inativo),
    // o dinheiro saiu do caixa mesmo assim: entra como saída avulsa paga e ajusta o saldo guardado.
    // O avulso guarda de onde veio (origem 'cobranca') e o ajuste feito no saldo (ajusteSaldo), para
    // reverterAprovacao desfazer exatamente isso.
    function lancarBaixaAprovada(cobId, b) {
      if (cobAtiva(cobId)) { (st.baixas[cobId] = st.baixas[cobId] || []).push(b); return; }
      const av = { id: ++st.seq, tipo: 'saida', descricao: `${nomeCob(cobId)} (pagamento aprovado)`, valor: b.valor, conta: b.conta, pago: true, codigo: b.codigo, aprovadoEm: b.aprovadoEm, aprovadoPor: b.aprovadoPor, cobId, origem: 'cobranca' };
      st.avulsos.push(av);
      const r = st.redes.find(x => x.id === cobId);
      const alvo = r ? gerente(r.gerencias.includes(r.responsavel) ? r.responsavel : r.gerencias[0]) : gerente(cobId);
      if (alvo && alvo.ativo === false) {
        alvo.saldoInicial = (alvo.saldoInicial || 0) + b.valor;
        av.ajusteSaldo = { gid: alvo.id, valor: b.valor };
      }
    }
    function aplicarAprovacao(achado, v, em, por) {
      const it = achado.item;
      if (achado.tipo === 'avulso') {
        if (it.valorPedido === undefined && v !== it.valor) it.valorPedido = it.valor;
        it.valor = v; it.pago = true; it.aprovadoEm = em; it.aprovadoPor = por;
        delete it.aprovadoAguardando; delete it.erro; delete it.obs;
        return;
      }
      tirarPendente(achado.cobId, it);
      const b = { id: it.id, valor: v, conta: it.conta, tipo: 'pagamento', sentido: 'saida', codigo: it.codigo, aprovadoEm: em, aprovadoPor: por };
      if (v !== it.valor) b.valorPedido = it.valor;
      lancarBaixaAprovada(achado.cobId, b);
    }
    // Aprovação que chegou com a semana fechada: entra quando a semana volta a ficar aberta
    // (reabrirSemana) ou na semana nova (novaSemana).
    function aplicarAprovacoesGuardadas() {
      let n = 0;
      for (const [cobId, lista] of Object.entries(st.pendentes)) {
        for (const p of (lista || []).slice()) {
          if (!p.aprovadoAguardando) continue;
          const ap = p.aprovadoAguardando;
          aplicarAprovacao({ tipo: 'cobranca', cobId, item: p }, ap.valor, ap.em, ap.por); n++;
        }
      }
      for (const a of st.avulsos.slice()) {
        if (a.tipo !== 'saida' || !a.aprovadoAguardando) continue;
        const ap = a.aprovadoAguardando;
        aplicarAprovacao({ tipo: 'avulso', item: a }, ap.valor, ap.em, ap.por); n++;
      }
      return n;
    }
    // Financeiro aprovou (valor = o que o aprovador confirmou, em centavos). Idempotente.
    function aprovarPagamento(codigo, valorCent, info) {
      const i = info || {};
      const achado = acharPorCodigo(codigo);
      if (!achado) return { ok: true, aplicado: false, mudou: false };
      const it = achado.item;
      if (achado.tipo === 'avulso' && it.pago === true) return { ok: true, aplicado: false, mudou: false };
      if (it.aprovadoAguardando) return { ok: true, aplicado: false, mudou: false, guardado: true };
      // sem valor (inválido/ausente) → o pedido; aprovado com R$ 0,00 (ou menos) → nada saiu do caixa:
      // não aplica, fica como recusado (dá para enviar de novo)
      const n = (valorCent === null || valorCent === undefined || valorCent === '') ? NaN : Number(valorCent);
      let v = Math.round(n);
      if (!Number.isFinite(v)) v = it.valor;
      if (v <= 0) {
        const antes = JSON.stringify([it.status, it.pago, it.obs]);
        if (achado.tipo === 'avulso') it.pago = 'recusado'; else it.status = 'recusado';
        it.obs = OBS_ZERO;
        return { ok: true, aplicado: false, recusado: true, mudou: antes !== JSON.stringify([it.status, it.pago, it.obs]) };
      }
      const em = i.em || agoraIso(), por = i.por || '';
      if (st.fechada) { it.aprovadoAguardando = { valor: v, em, por }; return { ok: true, aplicado: false, mudou: true, guardado: true }; }
      aplicarAprovacao(achado, v, em, por);
      return { ok: true, aplicado: true, mudou: true };
    }
    function recusarPagamento(codigo) {
      const achado = acharPorCodigo(codigo);
      if (!achado) return { ok: true, mudou: false };
      const it = achado.item;
      if (it.aprovadoAguardando) return { ok: true, mudou: false };
      if (achado.tipo === 'avulso') {
        if (it.pago !== 'pendente') return { ok: true, mudou: false };
        it.pago = 'recusado';
        return { ok: true, mudou: true };
      }
      if (it.status !== 'pendente') return { ok: true, mudou: false };
      it.status = 'recusado';
      return { ok: true, mudou: true };
    }
    // Cancelar (o app cancela no Financeiro antes). Devolve o item removido.
    function removerPendente(cobId, id) {
      const it = acharPendente(cobId, id);
      if (!it) return { erro: 'Pagamento não encontrado.' };
      if (it.aprovadoAguardando) return { erro: 'Esse pagamento já foi aprovado no Financeiro.' };
      if (it.status !== 'pendente' && it.status !== 'recusado') return { erro: 'Esse pagamento não pode ser cancelado.' };
      tirarPendente(cobId, it);
      return { ok: true, item: clone(it) };
    }
    // Tudo que foi mandado ao Financeiro e ainda não valeu (cobranças e avulsos)
    function pagamentosEmAndamento() {
      const out = [];
      for (const [cobId, lista] of Object.entries(st.pendentes)) {
        for (const p of (lista || [])) out.push(Object.assign({ tipo: 'cobranca', cobId, id: p.id, nome: nomeCob(cobId), valor: p.valor, conta: p.conta, status: p.status, codigo: p.codigo || null, erro: p.erro || null, aprovadoAguardando: p.aprovadoAguardando ? clone(p.aprovadoAguardando) : null }, p.obs ? { obs: p.obs } : {}));
      }
      for (const a of st.avulsos) {
        if (a.tipo !== 'saida' || (a.pago !== 'pendente' && a.pago !== 'recusado')) continue;
        out.push(Object.assign({ tipo: 'avulso', id: a.id, nome: a.descricao, valor: a.valor, conta: a.conta, status: a.pago, codigo: a.codigo || null, erro: a.erro || null, aprovadoAguardando: a.aprovadoAguardando ? clone(a.aprovadoAguardando) : null }, a.obs ? { obs: a.obs } : {}));
      }
      return out;
    }
    function avisoPagamentos(lista) {
      const ag = lista.filter(x => x.status === 'pendente' && !x.aprovadoAguardando), ja = lista.filter(x => x.aprovadoAguardando), rc = lista.filter(x => x.status === 'recusado' && !x.aprovadoAguardando);
      const nomes = l => l.map(x => `${x.nome} ${brl(x.valor)}`).join(', ');
      const partes = [];
      if (ag.length) partes.push(`${ag.length} pagamento(s) ainda aguardando aprovação no Financeiro (${nomes(ag)}). Quando forem aprovados, entram no caixa da semana em que a aprovação chegar.`);
      if (ja.length) partes.push(`${ja.length} pagamento(s) aprovado(s) depois de fechar (${nomes(ja)}): entram na próxima semana.`);
      if (rc.length) partes.push(`${rc.length} pagamento(s) recusado(s) no Financeiro (${nomes(rc)}): cancele ou envie de novo.`);
      return partes.length ? partes.join(' ') : null;
    }
    function codigosPagamento() { return codigosAtivos(st); }
    // Recebimentos que ainda não foram para o caixa (falhou ou não terminou) — para "tentar de novo".
    // codigo = o código guardado antes de lançar (null em recebimento antigo). Recebimento que está
    // sendo desfeito (tem estorno em andamento) não entra: ele aparece em estornosPendentes().
    function recebimentosSemCaixa() {
      const out = [];
      for (const [cobId, lista] of Object.entries(st.baixas)) {
        for (const b of (lista || [])) if (b.tipo === 'pagamento' && b.sentido === 'entrada' && !b.estorno && (b.caixa === 'erro' || b.caixa === 'pendente')) out.push({ tipo: 'baixa', cobId, id: b.id, nome: nomeCob(cobId), valor: b.valor, conta: b.conta, caixa: b.caixa, codigo: b.codigo || null, erro: b.caixaErro || null });
      }
      for (const a of st.avulsos) if (a.tipo === 'entrada' && !a.estorno && (a.caixa === 'erro' || a.caixa === 'pendente')) out.push({ tipo: 'avulso', id: a.id, nome: a.descricao, valor: a.valor, conta: a.conta, caixa: a.caixa, codigo: a.codigo || null, erro: a.caixaErro || null });
      return out;
    }
    // ---------- desfazer recebimento (estorno no caixa) com gravação antecipada ----------
    // O app guarda o código do estorno aqui (status 'pendente') e salva ANTES de lançar o estorno;
    // se falhar, marca 'erro' (tentar de novo usa o MESMO código). O recebimento continua contando
    // normalmente até o estorno ser confirmado (aí o app chama removerBaixa / rmAvulso).
    function gravarEstorno(obj, d) {
      const x = d || {};
      const codigo = String(x.codigo || '').trim();
      if (!codigo) return { erro: 'Código do estorno vazio.' };
      const status = x.status || 'pendente';
      if (status !== 'pendente' && status !== 'erro') return { erro: 'Situação do estorno inválida.' };
      if (!obj.codigo) return { erro: 'Esse recebimento não tem código do caixa; não há o que estornar.' };
      if (obj.estorno && obj.estorno.codigo && obj.estorno.codigo !== codigo) {
        return { erro: 'Esse recebimento já está sendo desfeito. Use "tentar de novo".', codigo: obj.estorno.codigo };
      }
      if (!obj.estorno && travada()) return erroTravada();
      obj.estorno = { codigo, status };
      if (status === 'erro') obj.estorno.erro = String(x.erro || 'O estorno não terminou.');
      return { ok: true, estorno: clone(obj.estorno) };
    }
    function marcarEstorno(cobId, baixaId, dados) {
      const b = (st.baixas[cobId] || []).find(x => mesmoId(x.id, baixaId));
      if (!b) return { erro: 'Recebimento não encontrado.' };
      if (b.sentido !== 'entrada' || b.tipo !== 'pagamento') return { erro: 'Só dá para estornar um recebimento.' };
      return gravarEstorno(b, dados);
    }
    function marcarEstornoAvulso(id, dados) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a) return { erro: 'Lançamento avulso não encontrado.' };
      if (a.tipo !== 'entrada') return { erro: 'Só dá para estornar uma entrada.' };
      return gravarEstorno(a, dados);
    }
    // Estornos que ainda não terminaram (codigo = o do recebimento original; estorno.codigo = o do estorno)
    function estornosPendentes() {
      const out = [];
      for (const [cobId, lista] of Object.entries(st.baixas)) {
        for (const b of (lista || [])) if (b && b.estorno && b.sentido === 'entrada') out.push({ tipo: 'baixa', cobId, id: b.id, nome: nomeCob(cobId), valor: b.valor, conta: b.conta, codigo: b.codigo || null, estorno: clone(b.estorno) });
      }
      for (const a of st.avulsos) if (a && a.estorno && a.tipo === 'entrada') out.push({ tipo: 'avulso', id: a.id, nome: a.descricao, valor: a.valor, conta: a.conta, codigo: a.codigo || null, estorno: clone(a.estorno) });
      return out;
    }

    // ---------- pagamento aprovado que foi desfeito no Financeiro ----------
    // Códigos dos pagamentos aprovados desta semana (o app confere se ainda estão no caixa)
    function codigosAprovadosDaSemana() {
      const out = new Set();
      for (const lista of Object.values(st.baixas)) for (const b of (lista || [])) if (b && b.sentido === 'saida' && b.codigo && b.aprovadoEm) out.add(b.codigo);
      for (const a of st.avulsos) if (a && a.tipo === 'saida' && a.pago === true && a.codigo) out.add(a.codigo);
      return [...out];
    }
    // O lançamento do pagamento sumiu do caixa (apagado no Financeiro): a baixa da cobrança sai e o
    // avulso volta para "em aberto". Semana fechada: não mexe (o app só avisa).
    function reverterAprovacao(codigo, motivo) {
      const k = String(codigo || '').trim();
      if (!k) return { ok: true, revertido: false };
      let achado = null;
      for (const [cobId, lista] of Object.entries(st.baixas)) {
        const b = (lista || []).find(x => x && x.codigo === k && x.sentido === 'saida' && x.aprovadoEm);
        if (b) { achado = { tipo: 'cobranca', cobId, item: b }; break; }
      }
      if (!achado) {
        const a = st.avulsos.find(x => x && x.tipo === 'saida' && x.pago === true && x.codigo === k);
        if (a) achado = { tipo: 'avulso', item: a };
      }
      if (!achado) return { ok: true, revertido: false };
      const it = achado.item;
      // avulso criado pela aprovação de uma cobrança que já tinha saído das prestações (lancarBaixaAprovada)
      const daCobranca = achado.tipo === 'avulso' && it.origem === 'cobranca';
      const info = achado.tipo === 'cobranca'
        ? { tipo: 'cobranca', cobId: achado.cobId, id: it.id, nome: nomeCob(achado.cobId), valor: it.valor, codigo: k }
        : { tipo: 'avulso', id: it.id, nome: daCobranca && it.cobId ? nomeCob(it.cobId) : it.descricao, valor: it.valor, codigo: k };
      if (travada()) return Object.assign({ ok: true, revertido: false, fechada: true }, info);
      if (achado.tipo === 'cobranca') {
        st.baixas[achado.cobId] = (st.baixas[achado.cobId] || []).filter(x => x !== it);
      } else if (daCobranca) {
        // desfaz tudo o que a aprovação fez: o avulso sai e o saldo guardado do gerente volta a ser o de antes
        st.avulsos = st.avulsos.filter(x => x !== it);
        info.removido = true;
        const aj = it.ajusteSaldo, g = aj && aj.gid ? gerente(aj.gid) : null;
        if (g && Number.isFinite(Number(aj.valor))) {
          g.saldoInicial = (g.saldoInicial || 0) - Number(aj.valor);
          info.saldoDevolvido = { gid: g.id, valor: Number(aj.valor), saldo: g.saldoInicial };
        }
      } else {
        it.pago = false; it.codigo = null; it.obs = OBS_DESFEITO;
        delete it.aprovadoEm; delete it.aprovadoPor; delete it.aprovadoAguardando; delete it.erro;
        if (motivo !== undefined && motivo !== null && String(motivo).trim()) it.motivoDesfeito = String(motivo).trim();
      }
      return Object.assign({ ok: true, revertido: true }, info);
    }
    // Resultado do lançamento de um recebimento no caixa: { codigo, status:'ok'|'erro'|'pendente', transactionId, erro }
    function gravarCaixa(obj, d) {
      const x = d || {};
      const status = x.status || (x.erro ? 'erro' : 'ok');
      if (!['ok', 'erro', 'pendente'].includes(status)) return { erro: 'Situação do caixa inválida.' };
      if (x.codigo !== undefined && x.codigo !== null && String(x.codigo).trim()) obj.codigo = String(x.codigo).trim();
      if (x.transactionId !== undefined && x.transactionId !== null) obj.transactionId = x.transactionId;
      obj.caixa = status;
      if (status === 'erro') obj.caixaErro = String(x.erro || 'Não foi para o caixa.'); else delete obj.caixaErro;
      return { ok: true };
    }
    function marcarCaixa(cobId, baixaId, dados) {
      const b = (st.baixas[cobId] || []).find(x => mesmoId(x.id, baixaId));
      if (!b) return { erro: 'Recebimento não encontrado.' };
      return gravarCaixa(b, dados);
    }
    function marcarCaixaAvulso(id, dados) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a) return { erro: 'Lançamento avulso não encontrado.' };
      return gravarCaixa(a, dados);
    }

    // ---------- fechamento ----------
    // Entrada avulsa: já recebida (vai direto para o caixa). Saída (pagamento): pago = false (em aberto,
    // não enviado) | 'pendente' (enviado, aguardando o Financeiro) | 'recusado' | true (aprovado).
    // data (opcional, só na entrada): a data do recebimento (ver dataRecebimento); pagamento não tem data aqui
    // (a data dele é a da aprovação no Financeiro)
    function addAvulso(tipo, descricao, texto, conta, enviar, data) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (!String(descricao || '').trim()) return { erro: 'Informe a descrição.' };
      if (Number.isNaN(v) || v <= 0) return { erro: 'Informe um valor maior que zero.' };
      const saida = tipo === 'saida', envia = saida && enviar === true;
      if ((!saida || envia) && !conta) return { erro: 'Escolha a conta.' };
      const dr = saida || data === undefined ? null : dataRecebimento(data);
      if (dr && dr.erro) return dr;
      const a = saida
        ? { id: ++st.seq, tipo: 'saida', descricao: String(descricao).trim(), valor: v, conta: envia ? conta : '', pago: envia ? 'pendente' : false, codigo: null, criadoEm: agoraIso() }
        : { id: ++st.seq, tipo: 'entrada', descricao: String(descricao).trim(), valor: v, conta, pago: true, codigo: null, caixa: 'pendente', criadoEm: agoraIso() };
      if (dr) a.data = dr.data;
      st.avulsos.push(a);
      return { ok: true, avulso: clone(a) };
    }
    // Corrige descrição e valor de um pagamento avulso EM ABERTO (ainda não foi ao Financeiro).
    // Enviado / aguardando / recusado / aprovado: não muda aqui (cancele o envio antes).
    function editarAvulso(id, descricao, texto) {
      if (travada()) return erroTravada();
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a || a.tipo !== 'saida') return { erro: 'Pagamento não encontrado.' };
      if (a.pago === true || a.aprovadoAguardando) return { erro: 'Esse pagamento já foi aprovado no Financeiro.' };
      if (a.pago !== false || a.codigo) return { erro: 'Esse pagamento já foi enviado ao Financeiro. Cancele o envio antes de editar.' };
      const v = lerValor(texto);
      if (!String(descricao || '').trim()) return { erro: 'Informe a descrição.' };
      if (Number.isNaN(v) || v <= 0) return { erro: 'Informe um valor maior que zero.' };
      a.descricao = String(descricao).trim(); a.valor = v;
      return { ok: true, avulso: clone(a) };
    }
    // Conta de costume (só sugestão: a folha abre com ela marcada e dá para trocar).
    // cobId = cobrança (gerente ou rede) ou null = avulsos. sentido = 'entrada' | 'saida'.
    function lembrarConta(cobId, sentido, conta) {
      if (travada()) return erroTravada();
      if (!conta || (sentido !== 'entrada' && sentido !== 'saida')) return { ok: false };
      const alvo = cobId ? (st.contaDe[cobId] = st.contaDe[cobId] || {}) : st.contaAvulso;
      alvo[sentido] = String(conta);
      return { ok: true };
    }
    // A conta lembrada, só se ela ainda existir em Contas (senão null)
    function contaLembrada(cobId, sentido) {
      const m = cobId ? st.contaDe[cobId] : st.contaAvulso, c = m && m[sentido];
      return c && st.contas.includes(c) ? c : null;
    }
    // "Enviar para aprovação" (também reenvia um recusado — isso vale mesmo com a semana fechada,
    // como o reenvio das cobranças: não muda nada da semana até o Financeiro aprovar)
    function pagarAvulso(id, conta) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (travada() && !(a && a.pago === 'recusado')) return erroTravada();
      if (!a || a.tipo !== 'saida') return { erro: 'Pagamento não encontrado.' };
      if (a.pago === true || a.aprovadoAguardando) return { erro: 'Esse pagamento já foi aprovado no Financeiro.' };
      if (a.pago === 'pendente') return { erro: 'Esse pagamento já está aguardando aprovação no Financeiro.' };
      if (!conta) return { erro: 'Escolha a conta que vai pagar.' };
      a.pago = 'pendente'; a.conta = conta; a.codigo = null; delete a.erro; delete a.obs;
      return { ok: true, avulso: clone(a) };
    }
    // Volta para "em aberto" (o app cancela no Financeiro antes). Devolve como estava (com o código).
    function desfazerPagamentoAvulso(id) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a || a.tipo !== 'saida') return { erro: 'Pagamento não encontrado.' };
      if (a.pago === true || a.aprovadoAguardando) return { erro: 'Esse pagamento já foi aprovado no Financeiro.' };
      if (a.pago !== 'pendente' && a.pago !== 'recusado') return { erro: 'Esse pagamento ainda não foi enviado.' };
      const antes = clone(a);
      a.pago = false; a.conta = ''; a.codigo = null; delete a.erro; delete a.obs;
      return { ok: true, avulso: antes };
    }
    function definirCodigoAvulso(id, codigo) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a) return { erro: 'Lançamento avulso não encontrado.' };
      if (!String(codigo || '').trim()) return { erro: 'Código do pagamento vazio.' };
      a.codigo = String(codigo).trim();
      if (a.tipo === 'saida' && a.pago === 'recusado') { a.pago = 'pendente'; delete a.obs; }
      delete a.erro;
      return { ok: true };
    }
    function marcarErroAvulso(id, msg) {
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a) return { erro: 'Lançamento avulso não encontrado.' };
      a.erro = String(msg || 'Não foi para o Financeiro.');
      return { ok: true };
    }
    function setDevendoBsx(texto) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v) || v < 0) return { erro: 'Informe o valor sem sinal (ex.: 1.500,00).' };
      st.devendoBsx = v;
      return { ok: true };
    }
    function rmAvulso(id) {
      if (travada()) return erroTravada();
      const a = st.avulsos.find(x => mesmoId(x.id, id));
      if (!a) return { ok: true, avulso: null };
      if (a.tipo === 'saida' && (a.pago === true || a.aprovadoAguardando)) return { erro: 'Esse pagamento já foi aprovado no Financeiro; não dá para remover aqui.' };
      st.avulsos = st.avulsos.filter(x => x !== a);
      return { ok: true, avulso: clone(a) };
    }
    function setNegativoAnterior(texto) {
      if (travada()) return erroTravada();
      const v = lerValor(texto);
      if (Number.isNaN(v) || v < 0) return { erro: 'Negativo guardado: informe o valor sem sinal (ex.: 5.822,16).' };
      st.negativoAnterior = v;
      return { ok: true };
    }
    // Caixa: só o que entrou/saiu de verdade. Adiantamento já lançado antes não entra de novo.
    function movimentos(calc) {
      const entradas = [], saidas = [];
      for (const c of calc.cobs) for (const b of (st.baixas[c.id] || [])) {
        if (b.tipo === 'adiantamento') continue;
        (sentidoDe(b, c.total) === 'entrada' ? entradas : saidas).push({ descricao: c.nome, valor: b.valor, conta: b.conta });
      }
      for (const a of st.avulsos) {
        if (a.tipo === 'saida' && a.pago !== true) continue;           // pagamento não aprovado no Financeiro não saiu do caixa
        (a.tipo === 'entrada' ? entradas : saidas).push({ descricao: a.descricao, valor: a.valor, conta: a.conta, avulso: a.id });
      }
      return { entradas, saidas };
    }
    function resumoFechamento(calc) {
      const m = movimentos(calc);
      return Object.assign(M.fecharSemana({ entradas: m.entradas, saidas: m.saidas, negativoAnterior: st.negativoAnterior, socios: st.socios }), { listaEntradas: m.entradas, listaSaidas: m.saidas });
    }
    const SIT = { pago: 'PAGO', parcial: 'PG PARCIAL', em_aberto: 'EM ABERTO', zerado: 'PAGO' };
    function relRecebimentos(calc) {
      const linhas = calc.cobs.filter(c => c.total > 0).map(c => {
        const bs = st.baixas[c.id] || [];
        const sinal = b => (sentidoDe(b, c.total) === 'saida' ? -b.valor : b.valor);
        const adiantamento = bs.filter(b => b.tipo === 'adiantamento').reduce((t, b) => t + sinal(b), 0);
        const pago = bs.filter(b => b.tipo !== 'adiantamento').reduce((t, b) => t + sinal(b), 0);
        return { id: c.id, nome: c.nome, valor: c.total, situacao: SIT[c.baixa.status], resta: c.baixa.resta, adiantamento, pago };
      });
      const soma = k => linhas.reduce((t, l) => t + l[k], 0);
      return { linhas, total: { valor: soma('valor'), resta: soma('resta'), adiantamento: soma('adiantamento'), pago: soma('pago') } };
    }
    function relPagamentos(calc) {
      const linhas = [];
      for (const c of calc.cobs.filter(x => x.total < 0)) {
        const bs = (st.baixas[c.id] || []);
        const saidas = bs.filter(b => b.tipo !== 'adiantamento' && sentidoDe(b, c.total) === 'saida');
        const contas = [...new Set(saidas.filter(b => b.conta).map(b => b.conta))];
        let valor = -c.total, pago, resta;
        const quitada = c.baixa.status === 'pago' || c.baixa.status === 'zerado';
        // quitada: mostra o que de fato saiu (pagamento bruto ou a mais); se saiu menos (diferença ≤ R$1 perdoada) mostra o valor da prestação
        if (quitada) { pago = Math.max(valor, saidas.reduce((t, b) => t + b.valor, 0)); valor = pago; resta = 0; }
        else { pago = saidas.reduce((t, b) => t + b.valor, 0); resta = Math.max(0, -c.baixa.resta); valor = pago + resta; }  // se o gerente já tinha mandado algo, a empresa devolve junto
        // enviado e ainda não aprovado no Financeiro: continua dentro de EM ABERTO, marcado como AGUARDANDO
        const pend = pendenteDe(c.id), aguardando = quitada ? 0 : Math.min(pend, resta);
        const linha = { id: c.id, tipo: 'cobranca', nome: c.nome, valor, situacao: SIT[c.baixa.status], pagoPor: contas.join(' + '), pago, resta, aguardando };
        if (!quitada && pend > 0) linha.situacao = 'AGUARDANDO';
        else if (!quitada && recusadoDe(c.id) > 0) linha.obs = (pendDe(c.id).find(p => p.status === 'recusado' && p.obs) || {}).obs || 'recusado no Financeiro';
        linhas.push(linha);
      }
      for (const a of st.avulsos.filter(x => x.tipo === 'saida')) {
        const aprovado = a.pago === true, aguardando = a.pago === 'pendente';
        const linha = { id: a.id, tipo: 'avulso', nome: a.descricao, valor: a.valor, situacao: aprovado ? 'PAGO' : (aguardando ? 'AGUARDANDO' : 'EM ABERTO'), pagoPor: aprovado ? a.conta : '', pago: aprovado ? a.valor : 0, resta: aprovado ? 0 : a.valor, aguardando: aguardando ? a.valor : 0 };
        if (a.pago === 'recusado') linha.obs = a.obs || 'recusado no Financeiro';
        else if (a.pago === false && a.obs) linha.obs = a.obs;
        linhas.push(linha);
      }
      const soma = k => linhas.reduce((t, l) => t + l[k], 0);
      return { linhas, total: { total: soma('valor'), emAberto: soma('resta'), pago: soma('pago'), aguardando: soma('aguardando') } };
    }
    function relFechamento(calc) {
      const f = resumoFechamento(calc);
      const entradas = [], saidas = [];
      for (const c of calc.cobs) {
        const bs = (st.baixas[c.id] || []).filter(b => b.tipo !== 'adiantamento');
        const ent = bs.filter(b => sentidoDe(b, c.total) === 'entrada'), sai = bs.filter(b => sentidoDe(b, c.total) === 'saida');
        // Entradas: só o que foi recebido de fato (cada recebimento lançado entra na hora; quem não pagou não aparece)
        ent.forEach(b => entradas.push({ nome: c.nome, valor: b.valor, conta: b.conta || '' }));
        sai.forEach(b => saidas.push({ conta: b.conta || '', nome: c.nome, valor: b.valor }));
      }
      for (const a of st.avulsos) {
        if (a.tipo === 'entrada') entradas.push({ nome: a.descricao, valor: a.valor, conta: a.conta || '' });
        else if (a.pago === true) saidas.push({ conta: a.conta || '', nome: a.descricao, valor: a.valor });
      }
      const contas = st.contas.slice();
      for (const x of entradas.concat(saidas)) if (x.valor && x.conta && !contas.includes(x.conta)) contas.push(x.conta);
      const saldos = contas.map(nome => {
        const rec = entradas.filter(x => x.conta === nome).reduce((t, x) => t + x.valor, 0);
        const pag = saidas.filter(x => x.conta === nome).reduce((t, x) => t + x.valor, 0);
        return { nome, recebimentos: rec, pagamentos: pag, total: rec - pag };
      });
      const divisao = f.saldoReal > 0 && !f.erro ? f.divisao : st.socios.map(s => ({ nome: s.nome, pct: s.pct, valor: 0 }));
      return {
        entradas, totalEntradas: f.entradas, saidas, totalSaidas: f.saidas,
        saldoTotal: f.saldoSemana, negativoAnterior: f.negativoAnterior, saldoReal: f.saldoReal,
        divisao, saldos, negativoNovo: f.negativoNovo, devendoBsx: st.devendoBsx || 0, erro: f.erro,
      };
    }
    // Imagens de uma cobrança, como chaves "id|visao" (ver infoImagem). Rede Lucas: Lucas (dele) ·
    // JV com o % do Lucas · cobrança da rede · JV (para ele). Individual: só a do gerente.
    function imagensCob(cob) {
      if (cob.tipo !== 'rede') return [cob.id + '|gerente'];
      const resp = cob.responsavel, outros = cob.gerencias.filter(x => x !== resp), k = [];
      if (cob.gerencias.includes(resp)) k.push(resp + '|gerente');
      for (const m of outros) if (((gerente(m) || {}).rede || {}).pct > 0) k.push(m + '|empresa');
      k.push(cob.id + '|rede');
      for (const m of outros) k.push(m + '|gerente');
      return k;
    }
    function pendencias(calc) {
      const p = [];
      if (!st.pdf) p.push('Importe o PDF da semana.');
      else if (st.pdfInfo && !st.pdfInfo.confere) p.push(`O PDF não fecha com as prestações (diferença ${brl(st.pdfInfo.diferenca)}).`);
      const naoEnviadas = calc.cobs.filter(c => c.total !== 0 && imagensCob(c).some(k => envioImg(calc, k) !== 'ok')).length;
      if (naoEnviadas) p.push(`${naoEnviadas} prestação(ões) ainda não enviada(s).`);
      const abertas = calc.cobs.filter(c => c.total !== 0 && c.baixa.status !== 'pago').length;
      if (abertas) p.push(`${abertas} cobrança(s) em aberto — vão como "Semana passada" para a próxima.`);
      const and = pagamentosEmAndamento();
      const ag = and.filter(x => x.status === 'pendente'), rc = and.filter(x => x.status === 'recusado');
      if (ag.length) p.push(`${ag.length} pagamento(s) aguardando aprovação no Financeiro (${brl(ag.reduce((t, x) => t + x.valor, 0))}).`);
      if (rc.length) p.push(`${rc.length} pagamento(s) recusado(s) no Financeiro: cancele ou envie de novo.`);
      return p;
    }
    function fecharSemana() {
      if (travada()) return { erro: 'A semana já está fechada.' };
      if (!st.pdf) return { erro: 'Importe o PDF antes de fechar a semana.' };
      const calc = calcular();
      const f = resumoFechamento(calc);
      if (f.erro) return { erro: f.erro };
      // vales: só de gerentes que entraram no cálculo desta semana
      const valesDebitados = [];
      for (const gid of Object.keys(calc.res)) {
        for (const [vid, ap] of Object.entries(lanc(gid).valesAplicados || {})) {
          const v = st.vales.find(x => x.id === vid);
          if (!v || !ap) continue;
          const antes = v.saldo, depois = Math.max(0, antes - ap);
          const descontadoAntes = !!v.descontado, quitadoAntes = !!v.quitado;
          v.saldo = depois; v.descontado = true; if (!depois) v.quitado = true;
          v.log.push(`Desconto na semana ${rotuloSemana()}: ${brl(ap)} (saldo ${num(antes)} → ${num(depois)})`);
          valesDebitados.push({ valeId: vid, gerenteId: gid, valor: ap, saldoAntes: antes, saldoDepois: depois, descontadoAntes, quitadoAntes });
        }
      }
      // o que vai para a próxima semana
      const semanaPassada = {}, dividas = {};
      for (const c of calc.cobs) {
        if (c.baixa.carregarProxima) {
          const alvo = c.tipo === 'rede' ? (c.gerencias.includes(c.responsavel) ? c.responsavel : c.gerencias[0]) : c.id;
          semanaPassada[alvo] = (semanaPassada[alvo] || 0) + c.baixa.carregarProxima;
        }
        if (c.sociedadeCfg) dividas[c.id] = c.dividaAtual;
      }
      st.fechada = { em: new Date().toISOString(), ativos: Object.keys(calc.res), valesDebitados, proxima: { semanaPassada, dividas, negativoAnterior: f.negativoNovo }, resumo: { saldoReal: f.saldoReal, divisao: f.divisao } };
      const andamento = pagamentosEmAndamento();
      return { ok: true, f, aviso: avisoPagamentos(andamento), pendentes: andamento };
    }
    function reabrirSemana() {
      if (!st.fechada) return { erro: 'A semana não está fechada.' };
      for (const d of st.fechada.valesDebitados.slice().reverse()) {
        const v = st.vales.find(x => x.id === d.valeId);
        if (!v) continue;
        const antes = v.saldo;
        v.saldo = Math.min(v.valor, v.saldo + d.valor); v.quitado = d.quitadoAntes !== undefined ? d.quitadoAntes && v.saldo === 0 : v.saldo === 0;
        if (d.descontadoAntes !== undefined) v.descontado = d.descontadoAntes;
        v.log.push(`Semana ${rotuloSemana()} reaberta: desconto de ${brl(d.valor)} devolvido (saldo ${num(antes)} → ${num(v.saldo)})`);
      }
      st.fechada = null;
      const aplicados = aplicarAprovacoesGuardadas();
      return { ok: true, aplicados };
    }

    // ---------- vales ----------
    // parcela (opcional): quanto o gerente paga por semana. Só sugere o desconto na prestação (chip "usar"):
    // nada é descontado sem o usuário tocar.
    const lerParcela = t => (String(t ?? '').trim() === '' ? 0 : lerValor(t));
    function criarVale(gerenteId, cod, texto, obs, periodo, parcela) {
      const v = lerValor(texto);
      if (!gerente(gerenteId)) return { erro: 'Escolha o gerente.' };
      if (!String(cod || '').trim()) return { erro: 'Informe o código do vale.' };
      if (Number.isNaN(v) || v <= 0) return { erro: 'O valor do vale precisa ser maior que zero.' };
      const p = lerParcela(parcela);
      if (Number.isNaN(p) || p < 0) return { erro: 'Parcela por semana: informe um valor positivo (ou deixe vazio).' };
      const vale = { id: 'v' + (++st.seq), gerenteId, cod: String(cod).trim(), valor: v, saldo: v, obs: String(obs || '').trim(), periodo: String(periodo || '').trim(), quitado: false, log: [`Vale criado com ${brl(v)}${p ? ` · parcela ${num(p)} por semana` : ''}`] };
      if (p) vale.parcela = p;
      st.vales.push(vale);
      return { ok: true };
    }
    // Código, "Como vai pagar", período e parcela: textos fora do cálculo, editáveis mesmo depois de desconto
    // (cada mudança vai para o histórico do vale). O gerente e o valor não mudam aqui.
    function editarDadosVale(id, dados) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v) return { erro: 'Vale não encontrado.' };
      const d = dados || {}, novo = {};
      if (d.cod !== undefined) { novo.cod = String(d.cod ?? '').trim(); if (!novo.cod) return { erro: 'Informe o código do vale.' }; }
      if (d.obs !== undefined) novo.obs = String(d.obs ?? '').trim();
      if (d.periodo !== undefined) novo.periodo = String(d.periodo ?? '').trim();
      if (d.parcela !== undefined) {
        novo.parcela = lerParcela(d.parcela);
        if (Number.isNaN(novo.parcela) || novo.parcela < 0) return { erro: 'Parcela por semana: informe um valor positivo (ou deixe vazio).' };
      }
      const txt = s => (s ? `"${s}"` : '—'), mud = [];
      if (novo.cod !== undefined && novo.cod !== v.cod) mud.push(`código ${v.cod} → ${novo.cod}`);
      if (novo.obs !== undefined && novo.obs !== (v.obs || '')) mud.push(`como vai pagar ${txt(v.obs)} → ${txt(novo.obs)}`);
      if (novo.periodo !== undefined && novo.periodo !== (v.periodo || '')) mud.push(`período ${txt(v.periodo)} → ${txt(novo.periodo)}`);
      if (novo.parcela !== undefined && novo.parcela !== (v.parcela || 0)) mud.push(`parcela por semana ${v.parcela ? num(v.parcela) : '—'} → ${novo.parcela ? num(novo.parcela) : '—'}`);
      if (!mud.length) return { ok: true, mudou: 0 };
      if (novo.cod !== undefined) v.cod = novo.cod;
      if (novo.obs !== undefined) v.obs = novo.obs;
      if (novo.periodo !== undefined) v.periodo = novo.periodo;
      if (novo.parcela !== undefined) { if (novo.parcela) v.parcela = novo.parcela; else delete v.parcela; }
      (v.log = v.log || []).push(`Dados editados na semana ${rotuloSemana()}: ${mud.join('; ')}`);
      return { ok: true, mudou: mud.length };
    }
    const valeTeveDesconto = v => v.saldo !== v.valor || v.descontado || v.quitado;
    const descontoAgendado = id => Object.entries(st.lanc).filter(([, l]) => l.valesAplicados && l.valesAplicados[id]).map(([gid, l]) => ({ gid, valor: l.valesAplicados[id] }));
    function quitarVale(id) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v || v.quitado) return { erro: 'Vale não encontrado ou já quitado.' };
      v.log.push(`Quitado manualmente (saldo ${num(v.saldo)} → 0,00)`);
      v.saldoAntesQuitar = v.saldo; v.quitadoManual = true;
      v.saldo = 0; v.quitado = true;
      for (const l of Object.values(st.lanc)) if (l.valesAplicados && l.valesAplicados[id]) delete l.valesAplicados[id];
      return { ok: true };
    }
    function desfazerQuitacao(id) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v || !v.quitadoManual) return { erro: 'Este vale não foi quitado manualmente.' };
      v.saldo = v.saldoAntesQuitar; v.quitado = false; delete v.quitadoManual; delete v.saldoAntesQuitar;
      v.log.push(`Quitação desfeita (saldo volta a ${num(v.saldo)})`);
      return { ok: true };
    }
    function corrigirVale(id, texto, obs) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v) return { erro: 'Vale não encontrado.' };
      if (valeTeveDesconto(v)) return { erro: 'Este vale já teve desconto baixado; não dá para mudar o valor. Quite e crie outro, se precisar.' };
      const val = lerValor(texto);
      if (Number.isNaN(val) || val <= 0) return { erro: 'O valor do vale precisa ser maior que zero.' };
      for (const a of descontoAgendado(id)) if (a.valor > val) return { erro: `Já há desconto de ${brl(a.valor)} marcado nesta semana; diminua o desconto antes.` };
      v.log.push(`Valor corrigido: ${num(v.valor)} → ${num(val)}`);
      v.valor = val; v.saldo = val;
      if (obs !== undefined) v.obs = String(obs).trim();
      return { ok: true };
    }
    // Vale que JÁ teve desconto, digitado errado (ex.: 1.000 em vez de 10.000): o que já foi pago fica
    // (pago = valor − saldo) e o saldo novo = valor novo − pago. Nada é descontado aqui (sem parcela automática).
    // contaCorrecaoVale só confere e calcula (a frase da folha usa); corrigirValorVale grava.
    function contaCorrecaoVale(id, texto) {
      const v = st.vales.find(x => x.id === id);
      if (!v) return { erro: 'Vale não encontrado.' };
      if (v.quitado) return { erro: 'Este vale já está quitado; não dá para corrigir o valor.' };
      const val = lerValor(texto), pago = v.valor - v.saldo;
      if (Number.isNaN(val) || val <= 0) return { erro: 'O valor do vale precisa ser maior que zero.', pago };
      const saldo = val - pago;
      if (saldo < 0) return { erro: `O valor novo não pode ser menor que o já pago (${brl(pago)}).`, pago };
      const agendado = descontoAgendado(id).reduce((t, a) => t + a.valor, 0);
      if (saldo < agendado) return { erro: `Já há desconto de ${brl(agendado)} marcado nesta semana e o saldo novo seria ${brl(saldo)}. Diminua o desconto antes.`, pago };
      return { ok: true, pago, valorAntes: v.valor, valorNovo: val, saldoAntes: v.saldo, saldoNovo: saldo, agendado };
    }
    function corrigirValorVale(id, texto, motivo) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v) return { erro: 'Vale não encontrado.' };
      if (!v.quitado && !valeTeveDesconto(v)) return { erro: 'Este vale ainda não teve desconto: use "Corrigir valor".' };
      const c = contaCorrecaoVale(id, texto);
      if (c.erro) return c;
      const m = String(motivo ?? '').trim();
      if (!m) return { erro: 'Escreva o motivo da correção.' };
      if (c.valorNovo === v.valor) return { ok: true, mudou: 0 };
      v.valor = c.valorNovo; v.saldo = c.saldoNovo;
      (v.log = v.log || []).push(`Valor corrigido na semana ${rotuloSemana()}: valor ${num(c.valorAntes)} → ${num(c.valorNovo)}; saldo ${num(c.saldoAntes)} → ${num(c.saldoNovo)}. Motivo: ${m}`);
      // saldo zerado: como no fechamento da semana quando o desconto zera o saldo (vai para Quitados)
      if (!c.saldoNovo) { v.quitado = true; v.log.push('Saldo zerou com a correção: vale quitado'); }
      return Object.assign({ ok: true, mudou: 1, motivo: m, quitou: !c.saldoNovo }, c);
    }
    function excluirVale(id) {
      if (travada()) return erroTravada();
      const v = st.vales.find(x => x.id === id);
      if (!v) return { erro: 'Vale não encontrado.' };
      if (valeTeveDesconto(v)) return { erro: 'Este vale já teve desconto baixado; não dá para excluir. Use Quitar.' };
      for (const l of Object.values(st.lanc)) if (l.valesAplicados) delete l.valesAplicados[id];
      st.vales = st.vales.filter(x => x.id !== id);
      return { ok: true };
    }

    // ---------- cadastro (com as regras que protegem a semana) ----------
    const erroFechadaCad = () => ({ erro: 'Semana fechada. Para mudar o cadastro, comece a próxima semana (ou reabra esta).' });
    // Teve algo nesta semana? (PDF com movimento, recebimento, envio ou ajuste lançado)
    function temMovimento(gid) {
      const g = gerente(gid); if (!g) return false;
      const l = st.lanc[gid] || {};
      if (l.adiantamento || l.credito || (l.avulsas || []).length || Object.values(l.valesAplicados || {}).some(Boolean)) return true;
      const rd = redeDe(gid);
      if (Object.keys(st.enviadas).some(k => st.enviadas[k] && (k.split('|')[0] === gid || (rd && rd.responsavel === gid && k === rd.id + '|rede')))) return true;
      if (st.pdf && g.ativo !== false && loginsDoGerente(g).some(x => x.liquido || x.producao)) return true;
      const r = redeDe(gid), cobId = r ? r.id : gid;
      return !!(st.baixas[cobId] || []).length || (st.pendentes[cobId] || []).some(p => p.status === 'pendente');
    }
    // sai da prestação na próxima semana? (mesma regra do novaSemana: o responsável da rede só sai junto com os outros)
    const saindoOuInativo = g => !!g && (g.ativo === false || !!g.inativarNaProxima);
    function saiNaProxima(gOuId) {
      const g = typeof gOuId === 'string' ? gerente(gOuId) : gOuId;
      if (!g || g.ativo === false || !g.inativarNaProxima) return false;
      const rr = redeDe(g.id);
      return !(rr && rr.responsavel === g.id && rr.gerencias.some(x => x !== g.id && !saindoOuInativo(gerente(x))));
    }
    function salvarGerente(gIn, { redeId = '', redePct = 0, divida } = {}) {
      if (travada()) return erroFechadaCad();
      const g = clone(gIn);
      if (!String(g.nome || '').trim()) return { erro: 'Informe o nome.' };
      g.nome = String(g.nome).trim();
      if (g.loginsPdf && !g.loginsPdf.length) return { erro: 'Escolha pelo menos um login do bloco ou desmarque "usar só alguns logins".' };
      if ((g.logins || []).some(l => !String(l.login).trim())) return { erro: 'Há login sem nome.' };
      if ((g.despesas || []).some(d => !String(d.nome).trim() || !(d.valor > 0) || (d.freq !== 'semanal' && !(d.dias || []).length))) return { erro: 'Despesa fixa incompleta: descrição, valor e dia do mês.' };
      const antigo = g.id ? gerente(g.id) : null;
      if (!g.id) g.id = g.nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') + '-' + (++st.seq);
      const redeAntiga = antigo ? redeDe(antigo.id) : null;
      const mudaRede = (redeAntiga ? redeAntiga.id : '') !== (redeId || '');
      const desativa = !!antigo && antigo.ativo !== false && g.ativo === false;
      if (antigo && (mudaRede || desativa) && temMovimento(antigo.id)) {
        return { erro: `${antigo.nome} já tem movimento nesta semana (PDF, recebimento, envio ou ajuste). ${desativa ? 'Desativar' : 'Mudar de rede'} só a partir da próxima semana: feche esta e comece a próxima.` };
      }
      if (redeAntiga && redeAntiga.responsavel === g.id && (mudaRede || desativa) && redeAntiga.gerencias.some(x => x !== g.id && (gerente(x) || {}).ativo !== false)) {
        return { erro: `${g.nome} é o responsável da ${redeAntiga.nome}. Troque o responsável da rede em Cadastro › Configurações antes.` };
      }
      const redeAlvo = mudaRede && redeId ? st.redes.find(r => r.id === redeId) : null;
      const respAlvo = redeAlvo && redeAlvo.responsavel && redeAlvo.responsavel !== g.id ? gerente(redeAlvo.responsavel) : null;
      if (respAlvo && saindoOuInativo(respAlvo) && !saindoOuInativo(g)) {
        return { erro: `${respAlvo.nome}, responsável da ${redeAlvo.nome}, ${respAlvo.ativo === false ? 'está inativo' : 'sai na próxima semana'}. Troque o responsável da rede antes de colocar ${g.nome} nela.` };
      }
      let aviso = null;
      if (desativa) {
        g.saldoInicial = semanaPassadaDe(antigo);
        delete st.spAuto[g.id]; delete lanc(g.id).semanaPassada;
        aviso = `${g.nome} desativado. Fica guardado o saldo ${brl(g.saldoInicial)}.`;
      }
      if (mudaRede) {   // só mexe na composição quando ele realmente sai/entra numa rede
        for (const r of st.redes) r.gerencias = r.gerencias.filter(id => id !== g.id);
        if (redeAntiga && redeAntiga.responsavel === g.id) redeAntiga.responsavel = redeAntiga.gerencias[0] || '';
      }
      const novaRede = redeId ? st.redes.find(r => r.id === redeId) : null;
      if (novaRede) {
        if (!novaRede.gerencias.includes(g.id)) novaRede.gerencias.push(g.id);
        if (!novaRede.responsavel || !novaRede.gerencias.includes(novaRede.responsavel)) novaRede.responsavel = g.id;
        g.rede = novaRede.responsavel === g.id ? { id: novaRede.id, responsavelDaRede: true } : (redePct ? { id: novaRede.id, pct: redePct } : { id: novaRede.id });
      } else delete g.rede;
      if (g.sociedade) st.dividas[g.id] = divida || 0;
      const i = st.gerentes.findIndex(x => x.id === g.id);
      if (i >= 0) st.gerentes[i] = g; else st.gerentes.push(g);
      if (st.pdf) analisarPdf();
      return { ok: true, id: g.id, aviso };
    }
    function salvarRede(rIn, divida) {
      if (travada()) return erroFechadaCad();
      const r = clone(rIn);
      if (!String(r.nome || '').trim()) return { erro: 'Informe o nome da rede.' };
      if (!r.responsavel || !gerente(r.responsavel)) return { erro: 'Escolha o responsável da rede.' };
      if (saindoOuInativo(gerente(r.responsavel)) && (r.gerencias || []).some(x => x !== r.responsavel && !saindoOuInativo(gerente(x)))) {
        const rg = gerente(r.responsavel);
        return { erro: `${rg.nome} ${rg.ativo === false ? 'está inativo' : 'sai na próxima semana'}: escolha um responsável que continue.` };
      }
      const outra = st.redes.find(x => x.id !== r.id && x.gerencias.includes(r.responsavel));
      if (outra) return { erro: `${gerente(r.responsavel).nome} já é da ${outra.nome}. Tire ele de lá na ficha dele primeiro.` };
      if (!r.gerencias.includes(r.responsavel)) {
        if (temMovimento(r.responsavel)) return { erro: `${gerente(r.responsavel).nome} já tem movimento nesta semana; ele só pode entrar numa rede a partir da próxima semana.` };
        r.gerencias.unshift(r.responsavel);
      }
      for (const id of r.gerencias) {
        const g = gerente(id); if (!g) continue;
        if (id === r.responsavel) g.rede = { id: r.id, responsavelDaRede: true };
        else g.rede = Object.assign({ id: r.id }, g.rede && g.rede.id === r.id && g.rede.pct ? { pct: g.rede.pct } : {});
      }
      if (r.sociedade) { const d = typeof divida === 'number' ? divida : lerValor(divida); if (Number.isNaN(d) || d < 0) return { erro: 'Dívida guardada: informe um valor positivo.' }; st.dividas[r.id] = d; }
      else delete st.dividas[r.id];
      const i = st.redes.findIndex(x => x.id === r.id);
      if (i >= 0) st.redes[i] = r; else st.redes.push(r);
      if (st.pdf) analisarPdf();
      return { ok: true };
    }
    // Rede criada por engano: só sai vazia (ou só com o responsável, sem movimento), sem dívida e sem
    // dinheiro lançado na cobrança dela. O responsável volta a ter prestação individual.
    // '' = pode excluir; senão, o que falta
    function motivoNaoExcluirRede(id) {
      if (travada()) return erroFechadaCad().erro;
      const r = st.redes.find(x => x.id === id);
      if (!r) return 'Rede não encontrada.';
      const outros = r.gerencias.filter(x => x !== r.responsavel);
      if (outros.length) return `A ${r.nome} ainda tem ${outros.length === 1 ? 'o membro' : 'os membros'} ${outros.map(x => (gerente(x) || {}).nome || x).join(', ')}. Tire cada um na ficha dele (seção Rede) antes de excluir.`;
      const resp = r.gerencias.includes(r.responsavel) ? gerente(r.responsavel) : null;
      if (resp && temMovimento(resp.id)) return `${resp.nome} (responsável) já tem movimento nesta semana: a rede só pode ser excluída a partir da próxima semana.`;
      if (st.dividas[id]) return `A ${r.nome} tem dívida guardada de ${brl(st.dividas[id])}. Zere a dívida antes de excluir.`;
      if ((st.baixas[id] || []).length || (st.pendentes[id] || []).length) return `A ${r.nome} tem recebimento ou pagamento lançado. Não dá para excluir.`;
      return '';
    }
    function excluirRede(id) {
      const motivo = motivoNaoExcluirRede(id);
      if (motivo) return { erro: motivo };
      const r = st.redes.find(x => x.id === id);
      const resp = r.gerencias.includes(r.responsavel) ? gerente(r.responsavel) : null;
      st.redes = st.redes.filter(x => x.id !== id);
      for (const g of st.gerentes) if (g.rede && g.rede.id === id) delete g.rede;
      delete st.dividas[id]; delete st.enviadas[id + '|rede'];
      if (st.pdf) analisarPdf();
      return { ok: true, aviso: `${r.nome} excluída.${resp ? ` ${resp.nome} volta a ter prestação individual.` : ''}` };
    }
    // Tabela nova (id 'tab-…') entra aqui também. O nome é obrigatório.
    function salvarTabela(t) {
      if (travada()) return erroFechadaCad();
      if (!t || !String(t.nome || '').trim()) return { erro: 'Informe o nome da tabela.' };
      const i = st.tabelas.findIndex(x => x.id === t.id);
      if (i < 0 && !/^tab-/.test(String(t.id || ''))) return { erro: 'Tabela não encontrada.' };
      const trocouNome = i < 0 || up(st.tabelas[i].nome) !== up(t.nome);
      if (trocouNome && st.tabelas.some(x => x.id !== t.id && up(x.nome) === up(t.nome))) return { erro: 'Já existe uma tabela com esse nome.' };
      const nova = Object.assign(clone(t), { nome: String(t.nome).trim(), faixas: clone(t.faixas || []).sort((a, b) => a.min - b.min) });
      if (i >= 0) st.tabelas[i] = nova; else st.tabelas.push(nova);
      return { ok: true };
    }
    // logins (de qualquer gerente, inativos incluídos) que usam a tabela como "Ajuda por faixa"
    function quemUsaTabela(id) {
      const out = [];
      for (const g of st.gerentes) for (const l of (g.logins || [])) if (l && l.tabelaAjudaId === id) out.push({ gerenteId: g.id, gerente: g.nome, login: l.login });
      return out;
    }
    function excluirTabela(id) {
      if (travada()) return erroFechadaCad();
      if (id === 'escalonado') return { erro: 'A tabela do escalonado não pode ser excluída.' };
      const t = st.tabelas.find(x => x.id === id);
      if (!t) return { erro: 'Tabela não encontrada.' };
      const uso = quemUsaTabela(id);
      if (uso.length) return { erro: `A tabela ${t.nome} é usada por: ${uso.map(u => `${u.gerente} (${u.login})`).join(', ')}. Troque a "Ajuda por faixa" desses logins antes.` };
      st.tabelas = st.tabelas.filter(x => x.id !== id);
      return { ok: true, aviso: `Tabela ${t.nome} excluída.` };
    }
    function setSocioPct(i, texto) {
      if (travada()) return erroFechadaCad();
      const p = lerPct(texto);
      if (Number.isNaN(p)) return { erro: 'Percentual inválido (0 a 100).' };
      st.socios[i].pct = p;
      return { ok: true };
    }
    // Sócios: a soma precisa dar 100% para fechar a semana (o fechamento continua barrando).
    // As semanas encerradas ficam como estavam (guardadas em fut_semanas).
    const nomeSocioRepetido = (nome, menos) => st.socios.some((s, j) => j !== menos && up(s.nome) === up(nome));
    function addSocio(nome, pctTexto) {
      if (travada()) return erroFechadaCad();
      const n = String(nome ?? '').trim();
      if (!n) return { erro: 'Informe o nome do sócio.' };
      if (nomeSocioRepetido(n, -1)) return { erro: 'Já existe um sócio com esse nome.' };
      const p = String(pctTexto ?? '').trim() === '' ? 0 : lerPct(pctTexto);
      if (Number.isNaN(p)) return { erro: 'Percentual inválido (0 a 100).' };
      st.socios.push({ nome: n, pct: p });
      return { ok: true };
    }
    function renomearSocio(i, nome) {
      if (travada()) return erroFechadaCad();
      const s = st.socios[i]; if (!s) return { erro: 'Sócio não encontrado.' };
      const n = String(nome ?? '').trim();
      if (!n) return { erro: 'Informe o nome do sócio.' };
      if (nomeSocioRepetido(n, i)) return { erro: 'Já existe um sócio com esse nome.' };
      s.nome = n;
      return { ok: true };
    }
    function removerSocio(i) {
      if (travada()) return erroFechadaCad();
      const s = st.socios[i]; if (!s) return { erro: 'Sócio não encontrado.' };
      st.socios.splice(i, 1);
      return { ok: true };
    }
    // Contas: o nome também está nos lançamentos (e no Financeiro, "Futebol (ENTRADA) · conta").
    // Renomear só mexe na lista; com lançamento usando o nome, não renomeia.
    function usoConta(nome) {
      let n = 0;
      for (const l of Object.values(st.baixas)) n += (l || []).filter(b => b && b.conta === nome).length;
      for (const l of Object.values(st.pendentes)) n += (l || []).filter(p => p && p.conta === nome).length;
      n += st.avulsos.filter(a => a && a.conta === nome).length;
      return n;
    }
    function renomearConta(antigo, novoTxt) {
      if (travada()) return erroFechadaCad();
      const i = st.contas.indexOf(antigo);
      if (i < 0) return { erro: 'Conta não encontrada.' };
      const novo = String(novoTxt ?? '').trim();
      if (!novo) return { erro: 'Digite o nome da conta.' };
      if (novo === antigo) return { ok: true, igual: true };
      if (st.contas.some((c, j) => j !== i && up(c) === up(novo))) return { erro: 'Essa conta já existe.' };
      const n = usoConta(antigo);
      if (n) return { erro: `A conta ${antigo} tem ${n} lançamento(s) nesta semana. Renomeie depois de começar a próxima semana.` };
      st.contas[i] = novo;
      // conta lembrada (S5): { entrada, saida } por cobrança (st.contaDe) e nos avulsos (st.contaAvulso);
      // a forma antiga, só o nome em texto, continua aceita. Sem isso a folha abriria em outra conta.
      const troca = m => { if (m && typeof m === 'object') for (const s of ['entrada', 'saida']) if (m[s] === antigo) m[s] = novo; };
      if (st.contaDe && typeof st.contaDe === 'object') for (const k of Object.keys(st.contaDe)) { if (st.contaDe[k] === antigo) st.contaDe[k] = novo; else troca(st.contaDe[k]); }
      troca(st.contaAvulso);
      // sugestões "pagos na semana passada" do "+ Pagamento"
      for (const a of st.avulsosAnteriores || []) if (a && a.conta === antigo) a.conta = novo;
      return { ok: true, nome: novo, aviso: `Conta renomeada: ${antigo} → ${novo}.` };
    }

    // ---------- inativar / reativar ----------
    function inativarGerente(gid) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid);
      if (!g || g.ativo === false) return { erro: 'Gerente não encontrado ou já inativo.' };
      const r = redeDe(gid), ehResp = !!r && r.responsavel === gid;
      const outros = ehResp ? r.gerencias.filter(x => x !== gid).map(gerente).filter(x => x && x.ativo !== false) : [];
      if (outros.some(x => !x.inativarNaProxima)) {
        return { erro: `${g.nome} é o responsável da ${r.nome}. Troque o responsável da rede (Cadastro › Configurações) ou inative os outros gerentes da rede antes.` };
      }
      // responsável sai junto com quem ainda está nesta semana (senão a rede ficaria sem responsável)
      const saiJunto = outros.length > 0;
      if (temMovimento(gid) || saiJunto) {
        g.inativarNaProxima = true;
        return { ok: true, agendado: true, aviso: saiJunto && !temMovimento(gid)
          ? `${g.nome} sai a partir da próxima semana, junto com ${outros.map(x => x.nome).join(', ')} (a rede continua com ele nesta semana).`
          : `${g.nome} já tem movimento nesta semana: continua nesta prestação e sai a partir da próxima semana.` };
      }
      g.saldoInicial = semanaPassadaDe(g);
      g.ativo = false; delete g.inativarNaProxima;
      delete st.spAuto[gid]; delete lanc(gid).semanaPassada;
      if (st.pdf) analisarPdf();
      return { ok: true, saldo: g.saldoInicial, aviso: `${g.nome} inativado: saiu das prestações e dos relatórios. Fica guardado o saldo ${brl(g.saldoInicial)}.` };
    }
    function cancelarInativacao(gid) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid); if (!g) return { erro: 'Gerente não encontrado.' };
      const r = redeDe(gid), resp = r && r.responsavel !== gid ? gerente(r.responsavel) : null;
      if (resp && resp.inativarNaProxima) return { erro: `${resp.nome} (responsável da ${r.nome}) sai na próxima semana. Cancele a saída dele primeiro.` };
      delete g.inativarNaProxima;
      return { ok: true };
    }
    function reativarGerente(gid) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid);
      if (!g || g.ativo !== false) return { erro: 'Gerente não encontrado ou já ativo.' };
      const r = redeDe(gid), resp = r && r.responsavel !== gid ? gerente(r.responsavel) : null;
      if (resp && (resp.ativo === false || resp.inativarNaProxima)) {
        return { erro: `${resp.nome}, responsável da ${r.nome}, ${resp.ativo === false ? 'está inativo' : 'sai na próxima semana'}. Reative ele primeiro ou troque o responsável da rede (Cadastro › Configurações).` };
      }
      g.ativo = true;
      if (st.pdf) analisarPdf();
      return { ok: true, aviso: `${g.nome} reativado. Volta com Semana passada ${brl(semanaPassadaAuto(g))}.` };
    }
    // Saldo guardado do inativo (o que entra como Semana passada se ele voltar): mesma regra da
    // Semana passada editável. Aceita sinal (negativo = a favor do gerente). conferido: tira o "(a conferir)".
    function setSaldoGuardado(gid, texto, conferido) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid);
      if (!g) return { erro: 'Gerente não encontrado.' };
      if (g.ativo !== false) return { erro: 'Só dá para corrigir o saldo guardado de gerente inativo. Para gerente ativo, use a Semana passada na prestação.' };
      const v = lerValor(texto);
      if (Number.isNaN(v)) return { erro: 'Valor inválido. Ex.: 773,48 ou -120,00' };
      const de = g.saldoInicial || 0, aConferirAntes = !!g.saldoAConfirmar;
      g.saldoInicial = v;
      // o guardado é o que vale se ele voltar (inativo normalmente nem tem semana passada automática)
      delete st.spAuto[gid]; if (st.lanc[gid]) delete st.lanc[gid].semanaPassada;
      if (conferido === true) delete g.saldoAConfirmar;
      else if (conferido === false) g.saldoAConfirmar = true;
      return { ok: true, de, para: v, conferidoAntes: !aConferirAntes, conferido: !g.saldoAConfirmar, mudou: de !== v || aConferirAntes !== !!g.saldoAConfirmar };
    }
    // ---------- vendedor novo no PDF ----------
    function ignorarBloco(bloco) {
      const k = up(bloco);
      if (!st.blocosIgnorados.includes(k)) st.blocosIgnorados.push(k);
      if (st.pdf) analisarPdf();
      return { ok: true };
    }
    function desfazerIgnorar(bloco) {
      st.blocosIgnorados = st.blocosIgnorados.filter(x => x !== up(bloco));
      if (st.pdf) analisarPdf();
      return { ok: true };
    }
    function vincularBloco(bloco, gid) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid); if (!g) return { erro: 'Escolha o gerente.' };
      if (g.ativo === false) return { erro: `${g.nome} está inativo. Reative no cadastro dele para essa venda entrar na prestação.` };
      if (st.gerentes.some(x => fontesDe(x).some(f => up(f.bloco) === up(bloco)))) return { erro: 'Esse nome do PDF já está ligado a um gerente.' };
      if (!g.blocoPdf) g.blocoPdf = bloco;
      else g.extrasPdf = (g.extrasPdf || []).concat([{ bloco, logins: null }]);
      st.blocosIgnorados = st.blocosIgnorados.filter(x => x !== up(bloco));
      if (st.pdf) analisarPdf();
      return { ok: true, aviso: `${bloco} agora entra na prestação de ${g.nome}.` };
    }
    // Desfaz o "Juntar": tira o bloco do gerente (bloco extra ou o "Nome no PDF") e confere o PDF de novo.
    // desfazer = o que saiu, para voltar exatamente como estava (religarBloco).
    function desvincularBloco(gid, bloco) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid); if (!g) return { erro: 'Gerente não encontrado.' };
      const k = up(bloco);
      const i = (g.extrasPdf || []).findIndex(x => up(x.bloco) === k);
      let desfazer;
      if (i >= 0) {
        const x = g.extrasPdf[i];
        desfazer = { bloco: x.bloco, logins: x.logins ? clone(x.logins) : null, extra: true, pos: i };
        g.extrasPdf.splice(i, 1);
        if (!g.extrasPdf.length) delete g.extrasPdf;
      } else if (g.blocoPdf && up(g.blocoPdf) === k) {
        desfazer = { bloco: g.blocoPdf, logins: g.loginsPdf ? clone(g.loginsPdf) : null, extra: false };
        g.blocoPdf = ''; delete g.loginsPdf;
      } else return { erro: `${g.nome} não usa o bloco ${bloco} do PDF.` };
      if (st.pdf) analisarPdf();
      return { ok: true, desfazer, aviso: `${desfazer.bloco} saiu da prestação de ${g.nome}.` };
    }
    function religarBloco(gid, d) {
      if (travada()) return erroFechadaCad();
      const g = gerente(gid);
      if (!g || !d || !d.bloco) return { erro: 'Não deu para desfazer.' };
      const k = up(d.bloco);
      if (fontesDe(g).some(f => up(f.bloco) === k)) return { ok: true };
      // bloco inteiro (todos os logins) que outro gerente já usa: mesma trava do "Juntar"
      if (!d.logins && st.gerentes.some(x => x.id !== g.id && fontesDe(x).some(f => up(f.bloco) === k))) return { erro: 'Esse nome do PDF já está ligado a outro gerente.' };
      if (d.extra) {
        const l = (g.extrasPdf || []).slice();
        l.splice(Math.min(Number.isInteger(d.pos) ? d.pos : l.length, l.length), 0, { bloco: d.bloco, logins: d.logins ? clone(d.logins) : null });
        g.extrasPdf = l;
      } else {
        if (g.blocoPdf) return { erro: `${g.nome} já tem outro Nome no PDF (${g.blocoPdf}). Ajuste na ficha dele.` };
        g.blocoPdf = d.bloco; if (d.logins) g.loginsPdf = clone(d.logins);
      }
      st.blocosIgnorados = st.blocosIgnorados.filter(x => x !== k);
      if (st.pdf) analisarPdf();
      return { ok: true, aviso: `${d.bloco} voltou para a prestação de ${g.nome}.` };
    }

    // ---------- semana seguinte ----------
    // Começa a semana seguinte. Devolve { ok, arquivo, aplicados }: arquivo = semana encerrada inteira
    // (relatórios + estado de antes) para guardar em fut_semanas; st.historico fica só com o resumo.
    function novaSemana() {
      if (!st.fechada) return { erro: 'Feche a semana atual primeiro.' };
      const f = st.fechada, calcFech = calcular();
      const relatorios = clone({ recebimentos: relRecebimentos(calcFech), pagamentos: relPagamentos(calcFech), fechamento: relFechamento(calcFech) });
      const arquivo = { uid: 'futsem-' + st.semana.ini, ini: st.semana.ini, fim: st.semana.fim, rotulo: rotuloSemana(), fechada: clone(f), relatorios, estado: exportar() };
      st.historico = (st.historico || []).concat([{ uid: arquivo.uid, ini: arquivo.ini, fim: arquivo.fim, rotulo: arquivo.rotulo, saldoReal: relatorios.fechamento.saldoReal }]).slice(-60);
      // marca do PDF da semana encerrada (gerado em + TOTAL BANCA): o PDF da semana nova é comparado com ela
      st.pdfAnterior = st.totalBanca ? { ini: arquivo.ini, rotulo: arquivo.rotulo, gerado: String((st.pdfMeta || {}).gerado || ''),
        totalBanca: { producao: st.totalBanca.producao, liquido: st.totalBanca.liquido } } : null;
      // pagamentos avulsos pagos (aprovados) da semana encerrada: viram sugestão no "+ Pagamento" da semana nova
      // (pagamento de cobrança que entrou como avulso — origem 'cobranca' — não é avulso de repetir)
      const pagos = [];
      for (const a of st.avulsos) {
        if (a.tipo !== 'saida' || a.pago !== true || !(a.valor > 0) || a.origem === 'cobranca') continue;
        if (!pagos.some(x => x.descricao === a.descricao && x.valor === a.valor)) pagos.push({ descricao: a.descricao, valor: a.valor, conta: a.conta || '' });
      }
      st.avulsosAnteriores = pagos.slice(0, 12);
      const ini = somarDias(st.semana.ini, 7);
      st.semana = { ini, fim: somarDias(ini, 6), uid: 'futsem-' + ini };
      const sp = {};
      for (const id of f.ativos || []) sp[id] = f.proxima.semanaPassada[id] || 0;
      st.spAuto = sp;                       // inativos continuam com o saldo guardado
      st.negativoAnterior = f.proxima.negativoAnterior;
      Object.assign(st.dividas, f.proxima.dividas);
      // inativação agendada: sai a partir desta semana nova, guardando o saldo que passou
      for (const g of st.gerentes) {
        if (!saiNaProxima(g)) continue;
        g.ativo = false; g.saldoInicial = sp[g.id] || 0; delete sp[g.id]; delete g.inativarNaProxima;
      }
      st.lanc = {}; st.baixas = {}; st.enviadas = {};
      // pagamento avulso não aprovado continua (em aberto, aguardando ou recusado)
      st.avulsos = st.avulsos.filter(a => a.tipo === 'saida' && a.pago !== true);
      st.pdf = null; st.pdfInfo = null; st.totalBanca = null; st.pdfMeta = null; st.fechada = null; st.pdfCorrecoes = {};
      // st.pendentes continua (chave = cobrança, que não muda de uma semana para outra);
      // aprovação que chegou com a semana fechada entra agora, na semana nova
      const aplicados = aplicarAprovacoesGuardadas();
      return { ok: true, arquivo, aplicados };
    }

    // Datas da semana: só dá para trocar enquanto não entrou dinheiro (recebimento, pagamento ou avulso enviado)
    function semanaTemDinheiro() {
      const algum = o => Object.values(o || {}).some(l => Array.isArray(l) && l.length > 0);
      return algum(st.baixas) || algum(st.pendentes) || (st.avulsos || []).some(a => a.codigo || a.caixa || a.pago === true || a.pago === 'pendente');
    }
    function trocarSemana(diaIso) {
      if (travada()) return erroTravada();
      if (!dataValida(diaIso)) return { erro: 'Escolha um dia da semana da prestação.' };
      if (semanaTemDinheiro()) return { erro: 'Já tem dinheiro lançado nesta semana. Não dá mais para mudar as datas.' };
      const nova = semanaDe(diaIso);
      if ((st.historico || []).some(h => h && h.ini >= nova.ini)) return { erro: 'Essa semana (ou uma depois dela) já foi encerrada. Escolha uma semana depois da última encerrada.' };
      st.semana = nova;
      return { ok: true };
    }

    // ---------- imagem e mensagem ----------
    function rotuloSemana() {
      const f = s => s.split('-').reverse().slice(0, 2).join('/');
      return `${f(st.semana.ini)} a ${f(st.semana.fim)}/${st.semana.fim.slice(0, 4)}`;
    }
    // Prestação da REDE (cobrança): quanto cada gerência manda e o total (com a sociedade, se houver)
    function infoImagemRede(calc, redeId, geradoEm) {
      const { res } = calc;
      const r = st.redes.find(x => x.id === redeId), cob = calc.cobs.find(c => c.id === redeId);
      if (!r || !cob) return null;
      const soc = cob.sociedadeCfg && cob.sociedade;
      const ordem = cob.gerencias.filter(x => x !== r.responsavel).concat(cob.gerencias.filter(x => x === r.responsavel));
      // com sociedade os acréscimos entram depois da divisão, então a linha de cada gerência é o resultado sem eles
      const linhas = ordem.map(gid => ({ nome: gerente(gid).nome, valor: soc ? res[gid].totalEmpresa - res[gid].totalAcrescimos : res[gid].totalEmpresa }));
      const info = { tipo: 'rede', titulo: r.nome, empresa: 'BETPLAY', periodo: rotuloSemana(), geradoEm: geradoEm || '',
        responsavel: (gerente(r.responsavel) || {}).nome || '', linhas, totalRede: linhas.reduce((t, l) => t + l.valor, 0), total: cob.total };
      if (soc) {
        const s = cob.sociedade, L = [];
        if (s.parteEmpresa !== undefined) {
          L.push([`Parte da empresa (${100 - cob.sociedadeCfg.pct}%)`, brl(s.parteEmpresa)]);
          L.push([`Parte do sócio (${cob.sociedadeCfg.pct}%)`, brl(s.parteSocio)]);
          if (s.dividaAbatida) L.push(['Dívida abatida da parte do sócio', '+ ' + brl(s.dividaAbatida), '#b45309']);
        } else {
          L.push(['Empresa manda o valor inteiro', brl(s.enviado)]);
          L.push([`Dívida guardada (${cob.sociedadeCfg.pct}% de ${brl(s.baseDivida)})`, brl(s.dividaNova), '#b45309']);
        }
        if (cob.dividaAtual) L.push(['Dívida que continua guardada', brl(cob.dividaAtual), '#b45309']);
        info.sociedade = { pct: cob.sociedadeCfg.pct, linhas: L };
        info.acrescimos = ordem.flatMap(gid => res[gid].acrescimos.filter(a => a.valor).map(a => ({ nome: `${a.nome} · ${gerente(gid).nome}`, valor: a.valor })));
        if (s.dividaNova) info.observacao = `Semana negativa: ${brl(s.dividaNova)} ficam guardados como dívida da sociedade.`;
      }
      return info;
    }
    // id = gerente; visao 'gerente' (o que vai para ele), 'empresa' (com o % do responsável da rede)
    // ou 'rede' (id = rede: a cobrança da rede)
    function infoImagem(calc, id, visao, geradoEm) {
      if (visao === 'rede') return infoImagemRede(calc, id, geradoEm);
      const { res } = calc;
      const g = gerente(id), r = res[id];
      if (!g || !r) return null;
      const cob = cobrancaDe(calc, id);
      const rede = redeDe(id);
      const ehFilho = !!(g.rede && g.rede.pct > 0);
      const visaoEmpresa = ehFilho && visao === 'empresa';
      const ded = r.deducoes.filter(d => (d.valor && (visaoEmpresa || !d.soEmpresa)) || (d.tipo === 'corretor' && d.base));
      const info = {
        titulo: g.nome, empresa: 'BETPLAY', periodo: rotuloSemana(), geradoEm: geradoEm || '',
        resultados: r.resultados, totalSites: r.liquido,
        acrescimos: r.acrescimos, totalAcrescimos: r.totalAcrescimos,
        deducoes: ded.map(d => ({ nome: d.nome, base: d.base, valor: d.valor })),
        totalDeducoes: visaoEmpresa ? r.totalDeducoesEmpresa : r.totalDeducoesGerente,
        total: ehFilho ? (visaoEmpresa ? r.totalEmpresa : r.totalImagemGerente) : (cob.tipo === 'rede' ? r.totalEmpresa : cob.total),
      };
      // bloco da sociedade só na imagem da cobrança individual (na rede ele vai na imagem da rede)
      const ehDonoDaCobranca = cob.tipo === 'individual';
      const socCfg = cob.sociedadeCfg;
      if (socCfg && cob.sociedade && ehDonoDaCobranca) {
        const s = cob.sociedade, L = [];
        if (s.parteEmpresa !== undefined) {
          L.push([cob.tipo === 'rede' ? 'Total da rede (antes da divisão)' : 'Líquido − despesas', brl(s.resultado)]);
          L.push([`Parte da empresa (${100 - socCfg.pct}%)`, brl(s.parteEmpresa)]);
          L.push([`Parte do sócio (${socCfg.pct}%)`, brl(s.parteSocio)]);
          if (s.dividaAbatida) L.push(['Dívida abatida da parte do sócio', '+ ' + brl(s.dividaAbatida), '#b45309']);
          const acr = cob.gerencias.reduce((t, gid) => t + res[gid].totalAcrescimos, 0);
          if (acr) L.push(['Acréscimos (depois da divisão)', brl(acr)]);
        } else {
          L.push(['Resultado da semana', brl(s.resultado), '#b91c1c']);
          L.push(['Empresa manda o valor inteiro', brl(s.enviado)]);
          L.push([`Dívida guardada (${socCfg.pct}% de ${brl(s.baseDivida)})`, brl(s.dividaNova), '#b45309']);
        }
        if (cob.dividaAtual) L.push(['Dívida que continua guardada', brl(cob.dividaAtual), '#b45309']);
        info.sociedade = { pct: socCfg.pct, linhas: L };
        info.total = cob.total;
        if (s.dividaNova) info.observacao = `Semana negativa: ${brl(s.dividaNova)} ficam guardados como dívida da sociedade.`;
      }
      return info;
    }
    // {nome} (quem recebe) e {semana} na mensagem; {falta} e {semana} no lembrete. Sem variáveis o texto fica igual.
    function trocarVars(modelo, vars) {
      const v = vars || {};
      return String(modelo ?? '').replace(/\{(nome|semana|falta)\}/g, (x, k) => (v[k] !== undefined && v[k] !== null ? String(v[k]) : x));
    }
    function mensagemWhatsApp(vars) { return vars ? trocarVars(st.mensagemModelo, { nome: vars.nome, semana: vars.semana }) : st.mensagemModelo; }
    function lembreteWhatsApp(vars) {
      const m = typeof st.lembreteModelo === 'string' && st.lembreteModelo.trim() ? st.lembreteModelo : LEMBRETE_PADRAO;
      return trocarVars(m, vars);
    }

    function exportar() { return clone(st); }
    // estado salvo com correções: a conferência do PDF é refeita com as que valem (pode ter sido gravada por uma versão antiga)
    if (st.pdf && (corGravadas || Object.keys(st.pdfCorrecoes).length)) analisarPdf();

    return {
      st, util: { clone, esc, num, brl, lerValor, lerPct, up, linhasDeTexto, chaveNome }, PLANOS,
      gerente, ativos, redeDe, lanc, travada, fontesDe, loginsDoGerente, cfgMotor, previewGerente,
      somarCampo, zerarCampo, voltarAutomatico, semanaPassadaAuto,
      importarPdf, analisarPdf, loginPdf, correcoesPdf, corrigirLoginPdf, voltarLoginLido, simularCorrecaoPdf, dadosSemana, calcular, cobrancaDe, semanaPassadaDe, valesDaSemana,
      setCampo, setDivida, aplicarVale, alternarDespesa, addDespesaAvulsa, rmDespesaAvulsa, marcarEnviada,
      addDespesasAvulsas, despesaJaLancada, qualJaLancada, acharGerentePlanilha, lerPlanilhaDespesas,
      registrarBaixa, dataRecebimento, removerBaixa, imagensCob, assinaturaImg, envioImg, saiNaProxima, addAvulso, rmAvulso, setNegativoAnterior, movimentos, resumoFechamento, pendencias,
      fecharSemana, reabrirSemana, criarVale, quitarVale, infoImagem, mensagemWhatsApp, lembreteWhatsApp, rotuloSemana,
      situacaoCob, temMovimento, salvarGerente, salvarRede, salvarTabela, setSocioPct, novaSemana,
      desfazerQuitacao, corrigirVale, excluirVale, valeTeveDesconto, descontoAgendado, contaCorrecaoVale, corrigirValorVale,
      pagarAvulso, desfazerPagamentoAvulso, setDevendoBsx, relRecebimentos, relPagamentos, relFechamento,
      inativarGerente, cancelarInativacao, reativarGerente, ignorarBloco, desfazerIgnorar, vincularBloco,
      // sistema real: estado salvo, aprovação no Financeiro, caixa
      exportar, pendenteDe, recusadoDe, pendentesDe, pagamentosEmAndamento, codigosPagamento, recebimentosSemCaixa,
      definirCodigoPendente, marcarErroPendente, reenviarPendente, aprovarPagamento, recusarPagamento, removerPendente,
      definirCodigoAvulso, marcarErroAvulso, marcarCaixa, marcarCaixaAvulso, semanaTemDinheiro, trocarSemana,
      // gravação antecipada do estorno, pagamento desfeito no Financeiro
      marcarEstorno, marcarEstornoAvulso, estornosPendentes, reverterAprovacao, codigosAprovadosDaSemana,
      // corrigir o que já foi lançado e conta de costume
      editarDespesaAvulsa, setDespesaValor, voltarDespesaCadastro, editarAvulso, lembrarConta, contaLembrada,
      // corrigir o cadastro depois (vales, contas, tabelas, sócios, redes, blocos do PDF, saldo do inativo)
      editarDadosVale, desvincularBloco, religarBloco, setSaldoGuardado, motivoNaoExcluirRede, excluirRede, quemUsaTabela, excluirTabela,
      addSocio, renomearSocio, removerSocio, usoConta, renomearConta,
    };
  }

  const api = { criar, lerValor, lerPct, semanaDe, codigosAtivos, estadoVazio };
  if (NODE) module.exports = api;
  if (!NODE || typeof window !== 'undefined') root.FutebolNucleo = api;
})(typeof window !== 'undefined' ? window : globalThis);
