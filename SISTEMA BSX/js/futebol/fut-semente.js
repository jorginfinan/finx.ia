/* =====================================================================
   PRESTAÇÃO FUTEBOL — CADASTRO INICIAL (js/futebol/fut-semente.js)
   Cadastro da planilha "PRESTAÇÃO DE CONTAS BETPLAY" usado só na primeira
   vez (botão "Começar com o cadastro da planilha"): gerentes, redes,
   tabelas, sócios, contas, dívidas guardadas, vales e mensagem.
   NÃO tem dados de semana (sem PDF, sem lançamentos, sem avulsos).
   Valores em centavos. Global: window.FutebolSemente
   Uso: FutebolNucleo.criar(null, FutebolMotor, { semente: FutebolSemente })
   ===================================================================== */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  if (!NODE && root.FutebolSemente) return;   // já carregado

  const c = v => Math.round(v * 100);

  // Tabela oficial do escalonado (Opção 5) — mesma do motor
  const ESCALONADO = [
    { min: 500000, valor: 20000 }, { min: 750000, valor: 25000 }, { min: 1000000, valor: 30000 },
    { min: 1500000, valor: 35000 }, { min: 2000000, valor: 42500 }, { min: 3000000, valor: 47500 },
    { min: 4000000, valor: 52500 }, { min: 5000000, valor: 57500 }, { min: 6000000, valor: 62500 },
    { min: 7000000, valor: 67500 }, { min: 8000000, valor: 82500 },
  ];

  const TABELAS = [
    { id: 'escalonado', nome: 'Escalonado (supervisor)', faixas: ESCALONADO },
    { id: 'abimael', nome: 'Ajuda Abimael (Lukas Sobral)', faixas: [{ min: 0, valor: c(80) }, { min: c(2000), valor: c(100) }, { min: c(3000), valor: c(120) }, { min: c(4000), valor: c(150) }] },
    { id: 'rael', nome: 'Ajuda cambistas Rael', faixas: [{ min: c(500), valor: c(50) }, { min: c(1000), valor: c(70) }, { min: c(2500), valor: c(150) }] },
  ];

  // Cadastro dos gerentes (como está na planilha)
  const GERENTES = [
    { id: 'eliezio', nome: 'ELIEZIO10', blocoPdf: 'SEM GERENTE', loginsPdf: ['Eliezio10'], plano: 'personalizado',
      supervisor: { pct: 25, base: 'liquido' }, logins: [] },
    { id: 'adriano', nome: 'ADRIANO GE', blocoPdf: 'ADRIANO GE', plano: 'opcao2', supervisor: { pct: 25, base: 'liquido' }, logins: [] },
    { id: 'cacula', nome: 'CAÇULA', blocoPdf: 'CAÇULA GE', plano: 'personalizado', supervisor: { pct: 20, base: 'liquido' }, logins: [] },
    { id: 'eduardo-sousa', nome: 'EDUARDO SOUSA', blocoPdf: 'EDUARDOSOUSA85', plano: 'opcao5',
      supervisor: { escalonado: true, pctComFaixa: 5, pctSemFaixa: 15, base: 'liquido_menos_despesas' },
      logins: [{ login: 'Gilneycastelo', pct: 10 }, { login: 'Neirtonfreitas', pct: 10 }, { login: 'Eduardosousa10', pct: 10 }] },
    { id: 'jv', nome: 'JOÃO VICTOR BARRA', blocoPdf: 'JOÃO VICTOR BARRA', plano: 'opcao3',
      supervisor: { pct: 20, base: 'liquido_menos_despesas' },
      rede: { id: 'rede-lucas', responsavel: 'Lucas Oyes', pct: 15 },
      logins: ['Geraldo', 'Fabiano Carvalho', 'Rogério Carvalho', 'JV MORAL', 'Hércules', 'Manin', 'José Miguel', 'Taís', 'TIRIRICA',
        'Galego RTN', 'Filho Sossego', 'Nalyson Calaça', 'M.Thiago', 'Marcos Miranda'].map(l => ({ login: l, pct: 5 })),
      despesas: [{ nome: 'Ajuda de custo cambistas (6 × R$ 100, conferir)', valor: c(600), freq: 'mensal', dias: [5], abateBase: false, ativa: false }] },
    { id: 'joel', nome: 'JOEL QUIXADA', blocoPdf: 'JOELSOARES02', plano: 'personalizado',
      supervisor: { pct: 15, ajudaFixa: c(150), base: 'liquido_menos_despesas' },
      logins: [{ login: 'Jhonattas', pct: 10 }, { login: 'Joelsoares', apelido: 'Joel Soares', pct: 10 }, { login: 'Valdemir', pct: 10 }] },
    { id: 'junior', nome: 'JUNIOR GE BETS', blocoPdf: 'JUNIOR GE BETS', plano: 'sociedade',
      supervisor: { pct: 0 }, sociedade: { pct: 50, dividaSobre: 'enviado' }, logins: [] },
    { id: 'kevim', nome: 'KEVIM GE', blocoPdf: 'KEVIM GE', plano: 'sociedade', ativo: false,
      supervisor: { pct: 0 }, sociedade: { pct: 50, dividaSobre: 'enviado' }, logins: [], saldoInicial: c(1504.60) },
    { id: 'lucas', nome: 'LUCAS OYES', blocoPdf: 'LUCAS OYES', plano: 'personalizado',
      supervisor: { pct: 30, base: 'liquido' }, rede: { id: 'rede-lucas', responsavelDaRede: true }, logins: [] },
    { id: 'lukas', nome: 'LUKAS ARAGÃO - SOBRAL', blocoPdf: 'LUKAS ARAGAO BETS', plano: 'personalizado',
      supervisor: { pct: 15, base: 'liquido' },
      logins: [{ login: 'Abimael.Sinha Sabóia', apelido: 'Abimael', pct: 0, tabelaAjudaId: 'abimael' }],
      despesas: [{ nome: 'Ajuda de custo semanal Lucas (gasolina)', valor: c(150), freq: 'semanal', abateBase: true },
        { nome: 'Internet Abimael', valor: c(80), freq: 'mensal', dias: [5], abateBase: true }] },
    { id: 'marcos-jr', nome: 'MARCOS JUNIOR', blocoPdf: 'MARCOS JUNIOR', plano: 'opcao3',
      supervisor: { pct: 20, base: 'liquido_menos_despesas' },
      logins: [{ login: 'TAMIRES BETS', pct: 10 }, { login: 'EDILSON ITAPIUNA', pct: 10 }, { login: 'JENNIFER', pct: 10 }] },
    { id: 'marcos05', nome: 'MARCOS05', blocoPdf: 'MARCOS05', plano: 'opcao1',
      supervisor: { pct: 15, base: 'liquido_menos_despesas' },
      logins: ['dieguim', 'ANDRESSA', 'Ernestobets', 'Ms Betplay +', 'Andre Alar', 'Paixao', 'Eliclaudio', 'Valmir', 'joao gleudes'].map(l => ({ login: l, pct: 10 })),
      despesas: [{ nome: 'Ajuda Tadeu', valor: c(200), freq: 'mensal', dias: [5], abateBase: true },
        { nome: 'Internet Tafarel', valor: c(290), freq: 'mensal', dias: [10], abateBase: true }] },
    { id: 'pablo', nome: 'PABLO', blocoPdf: 'PABLO ROBERTO', plano: 'personalizado', supervisor: { pct: 0 },
      extrasPdf: [{ bloco: 'SEM GERENTE', logins: ['Pablo Ge', 'HENRIQUE'] }],
      logins: [{ login: 'Pablo Ge', apelido: 'PABLO GE', pct: 10 }, { login: 'HENRIQUE', apelido: 'HENRIQUE BETS', pct: 10 }],
      despesas: [{ nome: 'Ajuda BiaBets', valor: c(150), freq: 'mensal', dias: [1], abateBase: true }] },
    { id: 'raul', nome: 'RL JOSE GE', blocoPdf: 'RL JOSE GE', plano: 'opcao3',
      supervisor: { pct: 20, base: 'liquido_menos_despesas' }, rede: { id: 'rede-raul' }, logins: [] },
    { id: 'romario', nome: 'ROMÁRIO SUPER (AMONTADA)', blocoPdf: 'ROMARIO SUPER', plano: 'opcao2', supervisor: { pct: 25, base: 'liquido' }, logins: [] },
    { id: 'ronaldo', nome: 'RONALDO GE', blocoPdf: 'RONALDO GE', plano: 'personalizado', supervisor: { pct: 20, base: 'liquido' }, logins: [] },
    { id: 'victor', nome: 'VICTOR SUPER CIDADE 2000', blocoPdf: 'VICTOR2000', plano: 'personalizado',
      supervisor: { pct: 5, ajudaFixa: c(200), base: 'liquido_menos_despesas' },
      logins: [{ login: 'victor03', apelido: 'Victor03', pct: 10 }],
      despesas: [{ nome: 'Aluguel Victor03', valor: c(535), freq: 'mensal', dias: [20], abateBase: false }] },
    { id: 'wsaraiva', nome: 'WSARAIVA', blocoPdf: 'WSARAIVA', plano: 'opcao5',
      supervisor: { escalonado: true, pctComFaixa: 5, pctSemFaixa: 15, base: 'liquido_menos_despesas' },
      logins: [{ login: 'NEGO BETS', apelido: 'NEGOBETS', pct: 10 }, { login: 'Marciel bets', apelido: 'MARCIEL BETS', pct: 10 }, { login: 'Saraiva', pct: 10 }],
      despesas: [{ nome: 'Ajuda Negobets', valor: 0, freq: 'mensal', dias: [30], abateBase: true }] },
    { id: 'xandy', nome: 'XANDY BETS', blocoPdf: 'XANDY BETS', plano: 'opcao1',
      supervisor: { pct: 15, base: 'liquido_menos_despesas' },
      logins: [{ login: 'CALDAO BETS', pct: 10 }, { login: 'MARCUS BETS', pct: 10 }, { login: 'JOSUEBETS', apelido: 'JOSUE BETS', pct: 10 }] },
    { id: 'naecio', nome: 'NAECIO BETS', blocoPdf: 'SEM GERENTE', loginsPdf: ['NAECIO BETS'], plano: 'opcao2',
      supervisor: { pct: 25, base: 'liquido' }, logins: [] },
    { id: 'lucas-sj', nome: 'LUCAS SÃO JOÃO (MERUOCA)', blocoPdf: '', plano: 'personalizado', ativo: false,
      supervisor: { pct: 0 }, logins: [], saldoInicial: c(773.48), saldoAConfirmar: true },
  ];

  // Inativos guardados (com o saldo que ficou), ainda sem cadastro completo: [id, nome, saldo]
  const INATIVOS_EXTRA = [
    ['bruno', 'BRUNO GERENTE', 75755], ['jeffin', 'JEFFIN BETS', 157133], ['matias', 'MATIAS10', 251241],
    ['rael', 'RAEL', 726159], ['eduardo-eiko', 'EDUARDO EIKO', 3710], ['fabio-para', 'FÁBIO PARÁ', 3222], ['ryan', 'RYAN PARÁ', 5900],
  ];

  // Redes / cobranças com mais de uma gerência
  const REDES = [
    { id: 'rede-lucas', nome: 'REDE LUCAS OYES (LUCAS CAMPO MAIOR)', responsavel: 'lucas', gerencias: ['jv', 'lucas'], sociedade: null },
    { id: 'rede-raul', nome: 'REDE RAUL', responsavel: 'raul', gerencias: ['raul'], sociedade: { pct: 50, dividaSobre: 'enviado' } },
  ];

  const SOCIOS = [{ nome: 'Ricardo', pct: 30 }, { nome: 'Laerte', pct: 30 }, { nome: 'Edgar', pct: 25 }, { nome: 'Pablo', pct: 15 }];
  const CONTAS = ['PIX Laerte', 'Edgar', 'Pablo', 'Erika (conta caixa)'];

  // Dívida guardada por cobrança (sociedades)
  const DIVIDAS = { junior: 0, 'rede-raul': 0 };

  // Vales reais (o vale de exemplo da prévia foi retirado)
  const VALES = [
    { id: 'v1', gerenteId: 'pablo', cod: 'PABLO', valor: 174487, saldo: 174487, obs: 'Dívida da planilha (aba Pablo)', periodo: '2026-12', quitado: false,
      log: ['Vale criado com R$ 1.744,87 (dívida que já estava na planilha)'] },
  ];

  const MENSAGEM_MODELO = 'Bom dia @, tudo bem?\nSegue sua prestação de contas.\nPor gentileza, verifique se está tudo certo.';

  // Números para a tela de primeira vez ("N gerentes, redes, tabelas, sócios")
  function resumo() {
    return {
      gerentes: GERENTES.filter(g => g.ativo !== false).length,
      inativos: GERENTES.filter(g => g.ativo === false).length + INATIVOS_EXTRA.length,
      redes: REDES.length, tabelas: TABELAS.length, socios: SOCIOS.length, contas: CONTAS.length, vales: VALES.length,
    };
  }

  const api = { GERENTES, REDES, TABELAS, SOCIOS, CONTAS, DIVIDAS, VALES, INATIVOS_EXTRA, MENSAGEM_MODELO, resumo };
  if (NODE) module.exports = api;
  if (!NODE || typeof window !== 'undefined') root.FutebolSemente = api;
})(typeof window !== 'undefined' ? window : globalThis);
