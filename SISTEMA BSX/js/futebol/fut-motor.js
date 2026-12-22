/* =====================================================================
   MOTOR DE CÁLCULO — PRESTAÇÃO FUTEBOL (js/futebol/fut-motor.js)
   Cópia do motor aprovado na prévia (mesma lógica). Global: window.FutebolMotor
   Funções puras. Valores de entrada e saída em CENTAVOS (inteiros).
   Internamente usa micro-unidades (1 centavo = 10.000) para poder
   reproduzir a planilha, que não arredonda as linhas.

   arredondamento:
     'planilha' → linhas guardadas sem arredondar; só o total é
                  arredondado (igual ao Excel de hoje)
     'linha'    → cada linha é arredondada no centavo e o total é a soma
                  das linhas (a imagem fecha certinho)
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && root.FutebolMotor) return;   // já carregado

  const U = 10000;                                   // micro-unidades por centavo
  const deCent = c => Math.round(Number(c) || 0) * U;
  const paraCent = v => (v < 0 ? -1 : 1) * Math.round(Math.abs(v) / U); // meio para longe do zero
  const pctDe = (v, p) => Math.round(v * Number(p || 0) / 100);

  // Tabela oficial do escalonado (Opção 5). Produção = venda bruta (Entradas do PDF).
  // Confirmado: produção >= 5.000,00 entra na faixa; 4.999,00 paga 15%.
  const TABELA_ESCALONADO = [
    { min: 500000, valor: 20000 }, { min: 750000, valor: 25000 }, { min: 1000000, valor: 30000 },
    { min: 1500000, valor: 35000 }, { min: 2000000, valor: 42500 }, { min: 3000000, valor: 47500 },
    { min: 4000000, valor: 52500 }, { min: 5000000, valor: 57500 }, { min: 6000000, valor: 62500 },
    { min: 7000000, valor: 67500 }, { min: 8000000, valor: 82500 },
  ];

  // Faixa: maior "min" que a produção alcança (>=). Sem faixa → 0.
  function valorFaixa(tabela, producaoCent) {
    let v = 0;
    for (const f of (tabela || [])) if (producaoCent >= f.min) v = f.valor;
    return v;
  }

  // Dia do mês cai dentro da semana [ini, fim]? (datas 'AAAA-MM-DD'; dia > fim do mês → último dia)
  function diaNaSemana(dia, ini, fim) {
    const d0 = new Date(ini + 'T12:00:00'), d1 = new Date(fim + 'T12:00:00');
    for (let d = new Date(d0); d <= d1; d.setDate(d.getDate() + 1)) {
      const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      if (d.getDate() === Math.min(dia, ultimo)) return true;
    }
    return false;
  }

  // Despesas do cadastro que entram nesta semana (semanais sempre; mensais no dia).
  function despesasDaSemana(cfg, semana) {
    return (cfg.despesas || []).filter(d => {
      if (d.ativa === false) return false;
      if (d.freq === 'semanal') return true;
      if (d.freq === 'mensal') return (d.dias || []).some(dia => diaNaSemana(dia, semana.ini, semana.fim));
      return false;
    }).map(d => ({ nome: d.nome, valor: d.valor, abateBase: d.abateBase !== false, origem: 'recorrente' }));
  }

  /* ---------------------------------------------------------------
     calcularGerencia(cfg, dados, opts)
     cfg   = cadastro do gerente (ver prévia)
     dados = { semana:{ini,fim}, logins:[{login, producao, liquido}],
               acrescimos:[{tipo, nome, valor}], despesas:[{nome, valor, abateBase}] }
     opts  = { arredondamento: 'planilha' | 'linha' }
     Retorna linhas e totais. Valores em centavos.
     --------------------------------------------------------------- */
  function calcularGerencia(cfg, dados, opts) {
    const modo = (opts && opts.arredondamento) || 'planilha';
    const arred = v => (modo === 'linha' ? paraCent(v) * U : v);
    const res = { gerente: cfg.nome, avisos: [], resultados: [], acrescimos: [], deducoes: [] };

    // 1. Resultados (um ou mais logins do PDF)
    let liquido = 0, producao = 0;
    const mapaLogin = {};
    (cfg.logins || []).forEach(l => { mapaLogin[String(l.login).toUpperCase()] = l; });
    for (const lg of (dados.logins || [])) {
      liquido += deCent(lg.liquido);
      producao += deCent(lg.producao || 0);
      // Só avisa quando o gerente tem corretores cadastrados e o login teve movimento
      // (gerente sem corretores: todos os logins do bloco são dele).
      const temMov = Math.round(lg.liquido || 0) !== 0 || Math.round(lg.producao || 0) !== 0;
      if ((cfg.logins || []).some(c => c.pct > 0) && temMov && !mapaLogin[String(lg.login).toUpperCase()]) res.avisos.push(`Login ${lg.login} teve movimento e não está no cadastro (sem comissão de corretor).`);
    }
    res.resultados.push({ nome: cfg.site || 'betplaymais', producao: paraCent(producao), valor: paraCent(liquido) });

    // 2. Comissão dos corretores (login com %; resultado negativo → 0)
    let somaCorretores = 0;
    for (const lg of (dados.logins || [])) {
      const c = mapaLogin[String(lg.login).toUpperCase()];
      if (!c) continue;
      const base = deCent(lg.liquido);
      if (c.pct > 0) {
        const v = base > 0 ? arred(pctDe(base, c.pct)) : 0;
        somaCorretores += v;
        res.deducoes.push({ tipo: 'corretor', nome: `Resultado ${c.apelido || c.login} - ${c.pct}%`, base: paraCent(base), valor: v });
      }
      if (c.tabelaAjuda) {                     // ajuda do cambista por faixa de produção
        const aj = deCent(valorFaixa(c.tabelaAjuda, Math.round(lg.producao || 0)));
        if (aj) res.deducoes.push({ tipo: 'despesa', nome: `Ajuda de custo ${c.apelido || c.login}`, valor: aj, abateBase: c.ajudaAbateBase !== false });
      }
    }

    // 3. Ajuda fixa, escalonado e despesas da semana
    const sup = cfg.supervisor || {};
    let pctSup = Number(sup.pct || 0), faixa = null;
    if (sup.ajudaFixa) res.deducoes.push({ tipo: 'despesa', nome: 'Ajuda de custo', valor: deCent(sup.ajudaFixa), abateBase: true });
    if (sup.escalonado) {
      const aj = valorFaixa(sup.tabela || TABELA_ESCALONADO, paraCent(producao));
      faixa = aj;
      pctSup = aj > 0 ? Number(sup.pctComFaixa ?? 5) : Number(sup.pctSemFaixa ?? 15);
      if (aj > 0) res.deducoes.push({ tipo: 'despesa', nome: 'Ajuda de custo (escalonado)', valor: deCent(aj), abateBase: true });
    }
    for (const d of (dados.despesas || [])) {
      if (!d.valor) continue;
      res.deducoes.push({ tipo: 'despesa', nome: d.nome, valor: deCent(d.valor), abateBase: d.abateBase !== false });
    }

    // 4. Comissão do supervisor (base <= 0 → sem comissão)
    const somaDespBase = res.deducoes.filter(x => x.tipo === 'despesa' && x.abateBase).reduce((s, x) => s + x.valor, 0);
    const base = sup.base === 'liquido' ? liquido : liquido - somaCorretores - somaDespBase;
    let comissao = 0;
    if (pctSup > 0) {
      comissao = base > 0 ? arred(pctDe(base, pctSup)) : 0;
      const rotulo = sup.escalonado ? `Comissão ${pctSup}% (${faixa ? 'escalonado' : 'produção abaixo de 5 mil'})` : `Comissão ${pctSup}%`;
      res.deducoes.unshift({ tipo: 'comissao', nome: rotulo + (sup.base === 'liquido' ? ' (valor líquido)' : ''), base: paraCent(base), valor: comissao });
    }

    // 5. Comissão do responsável da rede (só para a empresa; some da imagem do gerente)
    let comissaoRede = 0;
    if (cfg.rede && cfg.rede.pct > 0) {
      const baseRede = liquido - somaCorretores - comissao;   // ajudas/despesas não descontam
      comissaoRede = baseRede > 0 ? arred(pctDe(baseRede, cfg.rede.pct)) : 0;
      res.deducoes.splice(pctSup > 0 ? 1 : 0, 0, { tipo: 'rede', soEmpresa: true, nome: `Comissão ${cfg.rede.responsavel} ${cfg.rede.pct}%`, base: paraCent(baseRede), valor: comissaoRede });
    }

    // 6. Acréscimos da gerência (adiantamento, semana passada, crédito, vale…)
    for (const a of (dados.acrescimos || [])) {
      if (!a.valor) continue;
      res.acrescimos.push({ tipo: a.tipo, nome: a.nome, valor: deCent(a.valor) });
    }

    const totAcr = res.acrescimos.reduce((s, x) => s + x.valor, 0);
    const totDedGerente = res.deducoes.filter(x => !x.soEmpresa).reduce((s, x) => s + x.valor, 0);
    const resultadoGerente = liquido - totDedGerente;          // sem acréscimos
    const resultadoEmpresa = resultadoGerente - comissaoRede;

    // Saída em centavos
    const out = x => Object.assign({}, x, { valor: paraCent(x.valor) });
    return {
      gerente: cfg.nome, avisos: res.avisos,
      producao: paraCent(producao), liquido: paraCent(liquido),
      pctSupervisor: pctSup, faixaEscalonado: faixa,
      baseComissao: paraCent(base), comissao: paraCent(comissao), comissaoRede: paraCent(comissaoRede),
      resultados: res.resultados, acrescimos: res.acrescimos.map(out), deducoes: res.deducoes.map(out),
      totalAcrescimos: paraCent(totAcr),
      totalDeducoesGerente: paraCent(totDedGerente),
      totalDeducoesEmpresa: paraCent(totDedGerente + comissaoRede),
      // micro-valores para a cobrança (não arredondados no modo planilha)
      _resultadoGerente: resultadoGerente, _resultadoEmpresa: resultadoEmpresa, _acrescimos: totAcr,
      resultadoGerente: paraCent(resultadoGerente), resultadoEmpresa: paraCent(resultadoEmpresa),
      totalImagemGerente: paraCent(resultadoGerente + totAcr),   // o que vai na imagem do gerente
      totalEmpresa: paraCent(resultadoEmpresa + totAcr),         // o que vale para a empresa
    };
  }

  /* ---------------------------------------------------------------
     calcularCobranca(cob, gerencias, opts)
     Junta uma ou mais gerências numa cobrança (gerente individual ou rede).
     cob = { nome, sociedade:{pct, dividaSobre:'enviado'|'resultado'} | null,
             acrescimos:[{tipo,nome,valor}], dividaAnterior }
     Sociedade: resultado positivo → empresa fica com (100 − pct)% e a dívida
     sai da parte do sócio; negativo → empresa manda o negativo inteiro e
     guarda pct% como dívida. Acréscimos entram depois da divisão.
     --------------------------------------------------------------- */
  function calcularCobranca(cob, gerencias, opts) {
    const modo = (opts && opts.arredondamento) || 'planilha';
    const arred = v => (modo === 'linha' ? paraCent(v) * U : v);
    const resultado = gerencias.reduce((s, g) => s + g._resultadoEmpresa, 0);
    const acrGer = gerencias.reduce((s, g) => s + g._acrescimos, 0);
    const acrCob = (cob.acrescimos || []).reduce((s, a) => s + deCent(a.valor), 0);
    const adiantamentos = gerencias.reduce((s, g) => s + g.acrescimos.filter(a => a.tipo === 'adiantamento').reduce((t, a) => t + deCent(a.valor), 0), 0)
      + (cob.acrescimos || []).filter(a => a.tipo === 'adiantamento').reduce((t, a) => t + deCent(a.valor), 0);
    const linhas = gerencias.map(g => ({ nome: g.gerente, valor: g.totalEmpresa }));
    const divida0 = deCent(cob.dividaAnterior || 0);
    let total, divida = divida0, detalhe = null;

    if (cob.sociedade && cob.sociedade.pct > 0) {
      const p = Number(cob.sociedade.pct);
      if (resultado >= 0) {
        const parteEmpresa = arred(pctDe(resultado, 100 - p));
        const parteSocio = resultado - parteEmpresa;
        const abate = Math.min(divida0, Math.max(0, parteSocio));
        divida = divida0 - abate;
        total = parteEmpresa + abate + acrGer + acrCob;
        detalhe = { resultado: paraCent(resultado), parteEmpresa: paraCent(parteEmpresa), parteSocio: paraCent(parteSocio), dividaAbatida: paraCent(abate) };
      } else {
        total = resultado + acrGer + acrCob;                      // empresa manda o negativo inteiro
        const enviado = Math.max(0, -total);
        // A dívida é só sobre o prejuízo DESTA semana. Semana passada, crédito e vale
        // não entram (já foram contados na semana deles). 'enviado': prejuízo menos o
        // adiantamento que o sócio já recebeu; 'resultado': prejuízo inteiro.
        const prejuizo = Math.max(0, -resultado);
        const baseDivida = cob.sociedade.dividaSobre === 'resultado'
          ? prejuizo
          : Math.max(0, prejuizo - Math.max(0, adiantamentos));
        const nova = arred(pctDe(baseDivida, p));
        divida = divida0 + nova;
        detalhe = { resultado: paraCent(resultado), enviado: paraCent(enviado), baseDivida: paraCent(baseDivida), dividaNova: paraCent(nova) };
      }
    } else {
      total = resultado + acrGer + acrCob;
    }
    return {
      nome: cob.nome, linhas, acrescimos: (cob.acrescimos || []).filter(a => a.valor),
      total: paraCent(total), dividaAnterior: paraCent(divida0), dividaAtual: paraCent(divida), sociedade: detalhe,
      situacao: paraCent(total) > 0 ? 'a_receber' : (paraCent(total) < 0 ? 'a_pagar' : 'zerado'),
    };
  }

  /* ---------------------------------------------------------------
     Baixa de recebimento/pagamento: resta = valor − adiantamento − pago.
     |resta| <= R$ 1,00 → PAGO (diferença perdoada, não vai para a próxima).
     --------------------------------------------------------------- */
  function situacaoBaixa(valorCent, baixas) {
    const pago = (baixas || []).reduce((s, b) => s + Math.round(b.valor || 0), 0);
    const sinal = valorCent < 0 ? -1 : 1;
    const restaAbs = Math.abs(valorCent) - pago;            // negativo = pagou a mais
    const resta = sinal * restaAbs;
    const status = restaAbs <= 100 ? 'pago' : (pago > 0 ? 'parcial' : 'em_aberto');
    // O que vai para "Semana passada": em aberto/parcial, ou pagamento a mais acima de R$ 1 (vira crédito)
    const carregar = Math.abs(restaAbs) <= 100 ? 0 : resta;
    return { pago, resta, status, carregarProxima: carregar };
  }

  /* ---------------------------------------------------------------
     Fechamento da semana: entradas recebidas − saídas pagas − negativo
     acumulado. Só divide entre os sócios se o saldo real for positivo;
     se negativo, guarda para descontar nas semanas seguintes.
     --------------------------------------------------------------- */
  function fecharSemana({ entradas, saidas, negativoAnterior, socios }) {
    const ent = (entradas || []).reduce((s, x) => s + Math.round(x.valor || 0), 0);
    const sai = (saidas || []).reduce((s, x) => s + Math.round(x.valor || 0), 0);
    const saldoSemana = ent - sai;
    const saldoReal = saldoSemana - Math.round(negativoAnterior || 0);
    const porConta = {};
    for (const x of (entradas || [])) porConta[x.conta || '—'] = (porConta[x.conta || '—'] || 0) + Math.round(x.valor || 0);
    for (const x of (saidas || [])) porConta[x.conta || '—'] = (porConta[x.conta || '—'] || 0) - Math.round(x.valor || 0);
    let divisao = [], negativoNovo = 0, erro = null;
    const somaPct = (socios || []).reduce((t, s) => t + Number(s.pct || 0), 0);
    if (saldoReal > 0 && Math.abs(somaPct - 100) > 1e-9) {
      erro = `Os percentuais dos sócios somam ${somaPct}%, precisa ser 100%.`;
    } else if (saldoReal > 0) {
      // maiores restos: ninguém recebe negativo e a soma fecha no centavo
      const brutos = (socios || []).map(s => saldoReal * Number(s.pct) / 100);
      const base = brutos.map(Math.floor);
      let sobra = saldoReal - base.reduce((t, v) => t + v, 0);
      const ordem = brutos.map((b, i) => [b - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
      for (let k = 0; sobra > 0 && ordem.length; k = (k + 1) % ordem.length, sobra--) base[ordem[k][1]]++;
      divisao = (socios || []).map((s, i) => ({ nome: s.nome, pct: s.pct, valor: base[i] }));
    } else {
      negativoNovo = -saldoReal;
    }
    return { entradas: ent, saidas: sai, saldoSemana, negativoAnterior: Math.round(negativoAnterior || 0), saldoReal, divisao, negativoNovo, porConta, erro };
  }

  const api = { calcularGerencia, calcularCobranca, situacaoBaixa, fecharSemana, despesasDaSemana, valorFaixa, diaNaSemana, TABELA_ESCALONADO };
  if (NODE) module.exports = api;
  if (!NODE || typeof window !== 'undefined') root.FutebolMotor = api;
})(typeof window !== 'undefined' ? window : globalThis);
