(function(){
  'use strict';
  
  // ============================================
  // PROTEÇÃO CONTRA MÚLTIPLO CARREGAMENTO
  // ============================================
  if (window.__GERENTES_LOADED__) {
    console.warn('[Gerentes] Já carregado, ignorando...');
    return;
  }
  window.__GERENTES_LOADED__ = true;
  
  let __saving = false;
  let __savingTimeout = null;
  let __submitting = false;
  let __lastRenderTime = 0;
  let __editSeq = 0;          // ✅ cada EDITAR/Limpar/salvar invalida a busca de edição anterior
  let __editLoading = false;  // ✅ true enquanto busca no banco o gerente clicado em EDITAR
  const EDIT_TIMEOUT_MS = 15000; // ✅ limite da busca do EDITAR; passou disso = falha (avisa e libera o Salvar)

  const uidFn = (typeof window.uid === 'function')
    ? window.uid
    : function() { return 'g_'+Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4); };

  // ============================================
  // NORMALIZAÇÃO - lê linha do banco (snake_case) ou window.gerentes (camelCase)
  // (booleanos com ?? para respeitar false explícito)
  // ============================================
  function norm(g) {
    g = g || {};
    return {
      nome: g.nome ?? '',
      numero: g.numero ?? '',
      comissao: Number(g.comissao) || 0,
      comissao2: Number(g.comissao2) || 0,
      endereco: g.endereco ?? '',
      telefone: g.telefone ?? '',
      email: g.email ?? '',
      obs: g.obs || g.observacoes || '',
      baseCalculo: g.base_calculo || g.baseCalculo || 'COLETAS_MENOS_DESPESAS',
      porRota: !!(g.comissao_por_rota_positiva ?? g.comissaoPorRotaPositiva),
      temSegunda: !!(g.tem_segunda_comissao ?? g.temSegundaComissao),
      temSaldo: !!(g.tem_saldo_acumulado ?? g.temSaldoAcumulado),
      mensal: !!g.mensal
    };
  }

  // ✅ Enquanto carrega a edição, o Salvar fica bloqueado (ver onSubmit)
  function setCarregando(form, on) {
    __editLoading = !!on;
    const btn = form && form.querySelector('#btnSalvarGerente');
    if (btn && !__saving) btn.disabled = !!on;
  }

  // ✅ Volta o formulário para "novo gerente" e cancela busca de EDITAR pendente
  function limparEdicao(form) {
    __editSeq++;
    setCarregando(form, false);
    form.reset();
    form.removeAttribute('data-editing-uid');
    delete form.dataset.editingUid;
    delete form.dataset.baseOriginal;
    form.querySelectorAll('select[name="comissao"] option[data-extra]').forEach(function(o) { o.remove(); });
    const div2Com = document.getElementById('segundaComissaoDiv');
    if (div2Com) div2Com.style.display = 'none';
  }

  // ============================================
  // LEITURA - Usa window.gerentes (já carregado pelo supabase-init.js)
  // ============================================
  async function read() {
    try {
      // Primeiro tenta usar window.gerentes (carregado pelo loader)
      if (window.gerentes?.length > 0) {
        console.log('[Gerentes] ✅ Usando window.gerentes:', window.gerentes.length);
        return window.gerentes;
      }
      
      // Fallback para API
      if (window.SupabaseAPI?.gerentes) {
        console.log('[Gerentes] 🔄 Buscando do Supabase...');
        const arr = await window.SupabaseAPI.gerentes.getAll();
        console.log('[Gerentes] ✅ Carregados:', arr?.length || 0);
        return Array.isArray(arr) ? arr : [];
      }
      
      console.warn('[Gerentes] ⚠️ Nenhuma fonte de dados disponível');
      return [];
    } catch (error) {
      console.error('[Gerentes] ❌ Erro ao carregar:', error);
      return [];
    }
  }
  
  // ============================================
  // SUBMIT - Apenas Supabase
  // ============================================
  async function onSubmit(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    
    if (__saving || __submitting) {
      console.warn('[Gerentes] ⚠️ Já está salvando, aguarde...');
      return false;
    }

    // ✅ Dados do gerente clicado em EDITAR ainda não chegaram do banco
    if (__editLoading) {
      window.showNotification('Aguarde: carregando os dados do gerente...', 'info');
      return false;
    }
    
    __submitting = true;
    const form = e.currentTarget;
    const btn = form.querySelector('#btnSalvarGerente');
    
    __saving = true;
    if (btn) btn.disabled = true;
    
    try {
      const fd = new FormData(form);
      const uidEditing = (form.dataset.editingUid || '').trim();
      
      const nome = String(fd.get('nome')||'').trim();
      const numero = String(fd.get('numero')||'').trim();
      
      if (!nome) throw new Error('Informe o nome do gerente.');
      if (!numero) throw new Error('Informe o número do gerente.');
      
      const temSegundaComissao = !!fd.get('temSegundaComissao');
      const comissao2Value = Number(fd.get('comissao2') || 0);
      
      if (temSegundaComissao && !comissao2Value) {
        throw new Error('Informe o valor da 2ª comissão.');
      }
      
      const comissaoPorRotaPositiva = !!fd.get('comissaoPorRotaPositiva');
      
      // ✅ NOVO: Saldo acumulado para gerentes 50%
      const temSaldoAcumulado = !!fd.get('temSaldoAcumulado');
      // ✅ NOVO: Periodicidade da prestação (padrão semanal)
      const mensal = !!fd.get('mensal');

      let baseCalculo = comissaoPorRotaPositiva ? 'COLETAS' : String(fd.get('baseCalculo') || 'COLETAS_MENOS_DESPESAS').toUpperCase().replace(/-/g, '_');
      // ✅ Edição: se a base na tela equivale à original (o cálculo só testa 'COLETAS'), regrava a ORIGINAL
      // (não troca COLETAS_MENOS_DESPESAS por COLETAS_DESPESAS só por abrir e salvar)
      const baseOriginal = form.dataset.baseOriginal || '';
      if (uidEditing && baseOriginal && (baseCalculo === 'COLETAS') === (baseOriginal.toUpperCase() === 'COLETAS')) {
        baseCalculo = baseOriginal;
      }

      const g = {
        nome,
        comissao: Number(fd.get('comissao')||0) || 0,
        numero,
        endereco: String(fd.get('endereco')||'').trim(),
        telefone: String(fd.get('telefone')||'').trim(),
        email: String(fd.get('email')||'').trim(),
        obs: String(fd.get('obs')||'').trim(),
        observacoes: String(fd.get('obs')||'').trim(),
        base_calculo: baseCalculo,
        comissao_por_rota_positiva: comissaoPorRotaPositiva,
        tem_segunda_comissao: temSegundaComissao,
        comissao2: temSegundaComissao ? comissao2Value : 0,
        tem_saldo_acumulado: temSaldoAcumulado,
        mensal: mensal,
        ativo: true
      };
      
      console.log('[Gerentes] Salvando:', uidEditing ? 'EDIÇÃO' : 'NOVO');
      
      if (uidEditing) {
        await window.SupabaseAPI.gerentes.updateByUid(uidEditing, g);
      } else {
        g.uid = uidFn();
        await window.SupabaseAPI.gerentes.create(g);
      }
      
      limparEdicao(form);
      
      // ✅ Atualiza window.gerentes já (senão tabela e outras telas ficam até 30 s com dado velho)
      try { await window.recarregarGerentes?.(); } catch (_) {}
      __lastRenderTime = 0; // força o render mesmo se houve outro há menos de 500 ms
      await render();
      
      window.showNotification('Gerente salvo com sucesso!', 'success');
      
      if (typeof window.AuditLog !== 'undefined') {
        window.AuditLog.log(uidEditing ? 'gerente_editado' : 'gerente_criado', {
          id: g.uid,
          nome: g.nome,
          numero: g.numero
        });
      }
      
    } catch (error) {
      console.error('[Gerentes] ❌ Erro ao salvar:', error);
      window.showNotification(error.message || 'Erro ao salvar', 'error');
    } finally {
      __savingTimeout = setTimeout(function() {
        __saving = false;
        __submitting = false;
        if (btn) btn.disabled = false;
        __savingTimeout = null;
      }, 500);
    }
  }
  
  // ============================================
  // RENDER
  // ============================================
  async function render() {
    // Evita render duplicado muito rápido
    const now = Date.now();
    if (now - __lastRenderTime < 500) {
      return;
    }
    __lastRenderTime = now;
    
    console.log('[Gerentes] 🔄 Renderizando...');
    let arr = [];
  
    try {
      arr = await read();
    } catch (e) {
      console.error('[Gerentes] Erro ao renderizar:', e);
      arr = [];
    }
  
    if (!Array.isArray(arr)) {
      console.warn('[Gerentes] Resposta não é array:', arr);
      arr = [];
    }
  
    arr.sort(function(a,b) {
      return String(a.nome||'').localeCompare(String(b.nome||''));
    });
  
    const tb = document.getElementById('tbodyGerentes');
    if (tb){
      tb.innerHTML = arr.length ? arr.map(function(g) {
        const n = norm(g); // ✅ aceita snake_case (banco) e camelCase (window.gerentes)
        const com = n.comissao.toFixed(0);
        const com2 = n.temSegunda ? (' + ' + n.comissao2.toFixed(0) + '%') : '';
        return '<tr data-context="gerentes" data-uid="' + g.uid + '">' +
          '<td>' + esc(n.nome) + '</td>' +
          '<td>' + esc(n.numero) + '</td>' +
          '<td>' + esc(n.endereco) + '</td>' +
          '<td>' + esc(n.telefone) + '</td>' +
          '<td>' + esc(n.email) + '</td>' +
          '<td>' + com + '%' + com2 + '</td>' +
          '<td>' + esc(n.obs) + '</td>' +
          '<td class="tv-right">' +
            '<button type="button" class="btn btn-gerente-edit" data-edit-gerente="' + g.uid + '">EDITAR</button> ' +
            '<button type="button" class="btn danger btn-gerente-del" data-del-gerente="' + g.uid + '">EXCLUIR</button>' +
          '</td>' +
        '</tr>';
      }).join('') : '<tr><td colspan="8">Nenhum gerente cadastrado.</td></tr>';
      
      console.log('[Gerentes] ✅ Tabela atualizada com', arr.length, 'registros');
    }
  
    const dl = document.getElementById('listGerentes');
    if (dl){
      dl.innerHTML = arr.map(function(g) { 
        return '<option value="' + esc(g.nome) + '"></option>'; 
      }).join('');
    }
    
    console.log('[Gerentes] ✅ Render concluído');
  }

  function esc(s) {
    const map = {
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
      "'": '&#39;', '/': '&#x2F;', '`': '&#x60;', '=': '&#x3D;'
    };
    return String(s ?? '').replace(/[&<>"'`=\/]/g, function(m) { return map[m]; });
  }

  if (typeof window.showNotification !== 'function') {
    window.showNotification = function(message, type) {
      type = type || 'info';
      const notification = document.createElement('div');
      notification.className = 'notification notification-' + type;
      notification.textContent = message;
      notification.style.cssText = 
        'position: fixed; top: 20px; right: 20px; padding: 12px 20px;' +
        'background: ' + (type === 'success' ? '#4caf50' : type === 'error' ? '#f44336' : '#2196f3') + ';' +
        'color: white; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);' +
        'z-index: 10000; animation: slideIn 0.3s ease;';
      document.body.appendChild(notification);
      setTimeout(function() {
        notification.style.animation = 'slideOut 0.3s ease';
        setTimeout(function() { notification.remove(); }, 300);
      }, 3000);
    };
  }

  // ============================================
  // CLICK NA TABELA
  // ============================================
  async function onTableClick(e){
    const target = e.target;
    
    const btnDel  = target.closest('[data-del-gerente]');
    const btnEdit = target.closest('[data-edit-gerente]');
    
    if (!btnDel && !btnEdit) return;
    
    const tbody = target.closest('#tbodyGerentes');
    if (!tbody) return;
    
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const uid = (btnDel||btnEdit).getAttribute('data-del-gerente') || 
                (btnEdit||btnDel).getAttribute('data-edit-gerente');
    if (!uid) return;
    
    console.log('[Gerentes] Ação:', btnDel ? 'EXCLUIR' : 'EDITAR', 'UID:', uid);
    
    // ✅ EDITAR: preenche só com a linha completa e atual do banco (nunca do cache window.gerentes)
    if (!btnDel) {
      await abrirEdicao(uid);
      return;
    }
    
    const arr = await read();
    const g   = arr.find(function(x) { return x.uid === uid; });
    
    if (!g) {
      alert('Gerente não encontrado.');
      return;
    }

    if (btnDel){
      if (!confirm('Excluir o gerente "' + g.nome + '"?')) return;
      
      try {
        await window.SupabaseAPI.gerentes.deleteByUid(uid);
        await render();
        window.showNotification('Gerente excluído!', 'success');
        
        if (typeof window.AuditLog !== 'undefined') {
          window.AuditLog.log('gerente_excluido', {
            id: uid,
            nome: g.nome
          });
        }
      } catch (error) {
        console.error('[Gerentes] Erro ao excluir:', error);
        window.showNotification('Erro ao excluir', 'error');
      }
      
      return;
    }
  }

  // ============================================
  // EDIÇÃO - busca a linha completa e atual no banco
  // ============================================
  async function buscarGerenteBanco(uid) {
    const api = window.SupabaseAPI?.gerentes;
    if (!api) return null;
    try {
      let row = await api.getByUid(uid);
      if (!row) {
        const arr = await api.getAll();
        row = (Array.isArray(arr) ? arr : []).find(function(x) { return String(x.uid || x.id) === String(uid); }) || null;
      }
      return row || null;
    } catch (error) {
      console.error('[Gerentes] Erro ao buscar gerente para editar:', error);
      return null;
    }
  }

  async function abrirEdicao(uid) {
    const f = document.getElementById('formGerente');
    if (!f) return;

    // ✅ Só o último clique vale; Limpar/salvar também invalidam (ver limparEdicao)
    const seq = ++__editSeq;
    setCarregando(f, true);
    // ✅ Banco que não responde (rede travada) conta como falha: senão o Salvar fica bloqueado sem aviso
    const row = await Promise.race([
      buscarGerenteBanco(uid),
      new Promise(function(r) { setTimeout(function() { r(null); }, EDIT_TIMEOUT_MS); })
    ]);
    if (seq !== __editSeq) return;
    setCarregando(f, false);

    if (!row) {
      window.showNotification('Não consegui carregar os dados completos do gerente. Tente de novo.', 'error');
      return;
    }

    preencherEdicao(f, row);
    f.dataset.editingUid = uid;

    f.scrollIntoView({ behavior:'smooth', block:'center' });
    
    const firstInput = f.querySelector('input[name="nome"]');
    if (firstInput) {
      setTimeout(function() { firstInput.focus(); }, 300);
    }
  }

  function preencherEdicao(f, row) {
    const g = norm(row);

    const setVal = function(name, val) {
      const el = f.querySelector('[name="' + name + '"]');
      if (el) el.value = val || '';
    };

    setVal('nome', g.nome);
    setVal('numero', g.numero);
    setVal('endereco', g.endereco);
    setVal('telefone', g.telefone);
    setVal('email', g.email);
    setVal('obs', g.obs);

    // ✅ Comissão fora da lista (ex.: 35%): cria a opção para não salvar 0
    const comEl = f.querySelector('[name="comissao"]');
    if (comEl) {
      comEl.querySelectorAll('option[data-extra]').forEach(function(o) { o.remove(); });
      const v = String(g.comissao);
      const existe = Array.prototype.some.call(comEl.options, function(o) { return o.value === v; });
      if (!existe) {
        const op = document.createElement('option');
        op.value = v;
        op.textContent = v + '%';
        op.setAttribute('data-extra', '1');
        const depois = Array.prototype.find.call(comEl.options, function(o) { return Number(o.value) > g.comissao; });
        comEl.insertBefore(op, depois || null);
      }
      comEl.value = v;
    }

    // ✅ Base de cálculo: o select só tem 'coletas' e 'coletas-despesas'; guarda o valor original
    const baseCalcEl = f.querySelector('[name="baseCalculo"]');
    if (baseCalcEl) {
      baseCalcEl.value = String(g.baseCalculo).toUpperCase() === 'COLETAS' ? 'coletas' : 'coletas-despesas';
    }
    f.dataset.baseOriginal = String(g.baseCalculo);

    const rotaPosEl = f.querySelector('[name="comissaoPorRotaPositiva"]');
    if (rotaPosEl) rotaPosEl.checked = g.porRota;

    const tem2ComEl = f.querySelector('[name="temSegundaComissao"]');
    if (tem2ComEl) tem2ComEl.checked = g.temSegunda;

    const com2El = f.querySelector('[name="comissao2"]');
    if (com2El) com2El.value = String(g.comissao2);
    
    // ✅ Mostrar div da 2ª comissão se estiver marcado
    const div2Com = document.getElementById('segundaComissaoDiv');
    if (div2Com) div2Com.style.display = g.temSegunda ? 'block' : 'none';

    // ✅ NOVO: Carregar checkbox de saldo acumulado
    const temSaldoEl = f.querySelector('[name="temSaldoAcumulado"]');
    if (temSaldoEl) temSaldoEl.checked = g.temSaldo;

    // ✅ NOVO: Carregar checkbox de prestação mensal
    const mensalEl = f.querySelector('[name="mensal"]');
    if (mensalEl) mensalEl.checked = g.mensal;
  }

  // ============================================
  // INICIALIZAÇÃO
  // ============================================
  function init(){
    // ✅ core.js (defer, carregado depois) declara um renderGerentes global que desenha a
    // tabela antiga do localStorage (botões que duplicam gerente). Aqui (DOMContentLoaded,
    // depois dos scripts defer) garante que o render global é o deste módulo.
    window.renderGerentes = render;

    const form = document.getElementById('formGerente');
    if (form && !form.__wired_gerentes){
      form.__wired_gerentes = true;
      form.addEventListener('submit', onSubmit);
      console.log('[Gerentes] ✅ Submit registrado');
    }

    const tb = document.getElementById('tbodyGerentes');
    if (tb && !tb.__wired_gerentes){
      tb.__wired_gerentes = true;
      tb.addEventListener('click', onTableClick, true);
      console.log('[Gerentes] ✅ Click registrado');
    }

    document.addEventListener('empresa:change', render);
    
    // ✅ Escuta evento do gerente-loader.js
    document.addEventListener('gerentes:loaded', render);
    
    // ✅ Intercepta cliques em links para página de gerentes
    document.addEventListener('click', function(e) {
      const link = e.target.closest('a[href="#gerentes"], [onclick*="gerentes"], [data-page="gerentes"]');
      if (link) {
        setTimeout(render, 150);
      }
    });

    // ✅ Verificação periódica (a cada 2 segundos) - para quando navegar via showPage
    setInterval(function() {
      const tb = document.getElementById('tbodyGerentes');
      // Se tabela existe, está visível, e tem poucos registros
      if (tb && tb.offsetParent !== null) {
        const rows = tb.querySelectorAll('tr[data-uid]').length;
        const temDados = window.gerentes?.length > 0;
        
        // Se tem dados mas tabela vazia ou desatualizada
        if (temDados && rows === 0) {
          const now = Date.now();
          // Evita re-render muito frequente
          if (now - __lastRenderTime > 1000) {
            console.log('[Gerentes] 🔄 Auto-render: tabela vazia mas tem dados');
            __lastRenderTime = now;
            render();
          }
        }
      }
    }, 2000);

    // ✅ Renderiza agora se tiver dados
    setTimeout(function() {
      if (window.gerentes?.length > 0 || window.SupabaseAPI?.gerentes) {
        render();
      }
    }, 500);
  }
  
  // ✅ Expõe render globalmente para ser chamado pelo nav.js
  window.renderGerentes = render;

  const btnLimpar = document.getElementById('btnLimparGerente');
  if (btnLimpar && !btnLimpar.__wired) {
    btnLimpar.__wired = true;
    btnLimpar.addEventListener('click', function() {
      const form = document.getElementById('formGerente');
      if (form) {
        limparEdicao(form); // ✅ também cancela EDITAR pendente, base original e 2ª comissão
        window.showNotification('Formulário limpo', 'info');
      }
    });
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init);
  else
    init();
    
  console.log('[Gerentes] ✅ Módulo carregado!');
})();