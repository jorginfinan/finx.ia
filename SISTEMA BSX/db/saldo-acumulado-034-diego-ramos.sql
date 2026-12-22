-- ============================================================
-- SALDO ACUMULADO (JB) — 034 DIEGO RAMOS = R$ 24.454,37 (novo acordo)
-- ============================================================
-- O saldo acumulado é o valor que o gerente precisa cobrir com os
-- resultados das próximas prestações antes de voltar a receber comissão.
--
-- O script:
--   1) acha o 034 DIEGO RAMOS nas empresas do JB (precisa achar 1 só)
--   2) confere se ele está marcado como "saldo acumulado" no cadastro
--   3) se ele NÃO tem saldo hoje (ou tem 0): grava R$ 24.454,37
--      se ele JÁ tem saldo: PARA sem gravar nada e mostra o valor atual,
--      para decidir se soma ou substitui
--   4) mostra no final o saldo gravado e as prestações abertas dele
--
-- Roda dentro de BEGIN/COMMIT: se algo falhar, nada é salvo.
-- ============================================================

BEGIN;

DO $$
DECLARE
  v_saldo_novo  numeric := 24454.37;
  v_qtd         int;
  v_lista       text;
  v_g           record;
  v_existing_id uuid;
  v_saldo_antes numeric;
BEGIN
  -- 1) Acha o gerente (só empresas do JB e gerentes ativos)
  SELECT count(*),
         string_agg(coalesce(g.numero::text, '') || ' ' || g.nome || ' (' || e.nome || ')', ', ')
    INTO v_qtd, v_lista
    FROM public.gerentes g
    JOIN public.empresas e ON e.id = g.empresa_id
   WHERE coalesce(e.ramo, 'JB') = 'JB'
     AND coalesce(g.ativo, true)
     AND g.nome ILIKE '%diego%'
     AND (g.nome ILIKE '%ramos%' OR ltrim(g.numero::text, '0') = '34' OR g.nome ILIKE '%034%');

  IF v_qtd = 0 THEN
    RAISE EXCEPTION 'Nenhum gerente 034 DIEGO RAMOS encontrado no JB. Nada foi gravado.';
  END IF;
  IF v_qtd > 1 THEN
    RAISE EXCEPTION 'Achei % gerentes parecidos: %. Nada foi gravado. Me mande essa lista.', v_qtd, v_lista;
  END IF;

  SELECT g.id, g.numero, g.nome, g.tem_saldo_acumulado, g.empresa_id, e.nome AS empresa
    INTO v_g
    FROM public.gerentes g
    JOIN public.empresas e ON e.id = g.empresa_id
   WHERE coalesce(e.ramo, 'JB') = 'JB'
     AND coalesce(g.ativo, true)
     AND g.nome ILIKE '%diego%'
     AND (g.nome ILIKE '%ramos%' OR ltrim(g.numero::text, '0') = '34' OR g.nome ILIKE '%034%');

  -- 2) Conferências do cadastro
  IF upper(v_g.empresa) = 'EMANUEL' THEN
    RAISE EXCEPTION 'O gerente % é da EMANUEL, que não usa saldo acumulado. Nada foi gravado.', v_g.nome;
  END IF;
  IF NOT coalesce(v_g.tem_saldo_acumulado, false) THEN
    RAISE EXCEPTION 'O gerente % (%) não está marcado como "saldo acumulado" no cadastro. Marque no cadastro do gerente e rode de novo. Nada foi gravado.', v_g.nome, v_g.empresa;
  END IF;

  -- 3) Saldo que ele tem hoje
  SELECT id, saldo
    INTO v_existing_id, v_saldo_antes
    FROM public.saldo_acumulado
   WHERE gerente_id = v_g.id
     AND empresa_id = v_g.empresa_id
   LIMIT 1;

  IF coalesce(v_saldo_antes, 0) = v_saldo_novo THEN
    RAISE NOTICE 'O saldo de % já é R$ 24.454,37. Nada mudou.', v_g.nome;
    RETURN;
  END IF;

  IF coalesce(v_saldo_antes, 0) <> 0 THEN
    RAISE EXCEPTION 'O gerente % (%) JÁ tem saldo acumulado de R$ %. Nada foi gravado. Me diga se o novo acordo SOMA (ficaria R$ %) ou SUBSTITUI (fica R$ 24.454,37).',
      v_g.nome, v_g.empresa,
      to_char(v_saldo_antes, 'FM999G999G990D00'),
      to_char(v_saldo_antes + v_saldo_novo, 'FM999G999G990D00');
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.saldo_acumulado
       SET saldo = v_saldo_novo
     WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.saldo_acumulado (gerente_id, empresa_id, saldo, created_at)
    VALUES (v_g.id, v_g.empresa_id, v_saldo_novo, now());
  END IF;
END $$;

COMMIT;

-- 4) Conferência: deve aparecer 24454.37 em saldo_acumulado
SELECT g.numero,
       g.nome,
       e.nome AS empresa,
       g.tem_saldo_acumulado,
       sa.saldo AS saldo_acumulado,
       (SELECT count(*)
          FROM public.prestacoes p
         WHERE p.empresa_id = g.empresa_id
           AND p.gerente_id::text IN (g.uid::text, g.id::text)
           AND coalesce(p.fechada, false) = false) AS prestacoes_abertas
  FROM public.gerentes g
  JOIN public.empresas e ON e.id = g.empresa_id
  LEFT JOIN public.saldo_acumulado sa
         ON sa.gerente_id = g.id AND sa.empresa_id = g.empresa_id
 WHERE coalesce(e.ramo, 'JB') = 'JB'
   AND coalesce(g.ativo, true)
   AND g.nome ILIKE '%diego%'
   AND (g.nome ILIKE '%ramos%' OR ltrim(g.numero::text, '0') = '34' OR g.nome ILIKE '%034%');

-- ============================================================
-- Depois de rodar:
--   1) No sistema: Ctrl+Shift+R
--   2) Se "prestacoes_abertas" for maior que 0: abra a prestação aberta
--      do Diego e SALVE de novo antes de fechar. Ela foi calculada com o
--      saldo antigo e, se fechar sem salvar, o fechamento grava o saldo
--      antigo por cima dos R$ 24.454,37.
--   3) Na próxima prestação do Diego deve aparecer R$ 24.454,37 como
--      saldo acumulado anterior.
-- ============================================================
