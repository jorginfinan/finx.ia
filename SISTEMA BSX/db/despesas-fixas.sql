-- ============================================================
-- DESPESAS FIXAS DO JB (salário por quinzena/dezena, aluguel toda semana, 4% da venda bruta...)
-- Execute no Supabase (Supabase → SQL Editor → cole tudo → Run).
-- Pode rodar mais de uma vez (tudo é IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS).
-- ============================================================
-- O que é:
--   Cada linha desta tabela é uma despesa que se repete para um gerente.
--   Ela entra sozinha na prestação de contas quando o dia dela cai no período da prestação:
--     periodicidade = 'semanal'  -> toda prestação (toda semana);
--     periodicidade = 'quinzena' -> dias 15 e 30 do mês;
--     periodicidade = 'dezena'   -> dias 10, 20 e 30 do mês.
--   (Em fevereiro o "dia 30" vira o último dia do mês. Em mês de 31 dias continua dia 30.)
--   tipo = 'fixo'       -> o valor é sempre o mesmo (coluna valor, em REAIS: 500.00 = R$ 500,00);
--   tipo = 'percentual' -> o valor é um % da venda bruta da semana, que o usuário digita na prestação
--                          (coluna percentual: 4 = 4%).
--   Excluir uma despesa fixa NÃO apaga a linha: só marca ativo = false
--   (ela deixa de entrar nas próximas prestações; as prestações já salvas não mudam).
--
-- Antes desta tabela as despesas fixas ficavam só no navegador (localStorage 'despesas_fixas').
-- Na primeira vez que cada aparelho abrir a prestação, o sistema traz essas despesas para cá
-- (mantendo o mesmo código 'df_...').
-- Enquanto este arquivo não for rodado, o sistema continua funcionando e guarda as despesas fixas
-- só no aparelho, com um aviso na tela.
-- NÃO altera nenhuma tabela que já existe.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.despesas_fixas (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uid            text NOT NULL,                       -- código 'df_...' (o mesmo do localStorage antigo)
  empresa_id     uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  gerente_uid    text NOT NULL,                       -- o gerente escolhido na prestação (gerentes.uid)
  gerente_nome   text,                                -- nome do gerente quando a despesa foi gravada
  ficha          text NOT NULL DEFAULT '',
  descricao      text NOT NULL DEFAULT '',
  tipo           text NOT NULL DEFAULT 'fixo'
                 CHECK (tipo IN ('fixo', 'percentual')),
  valor          numeric(12,2) NOT NULL DEFAULT 0,    -- usado quando tipo = 'fixo' (em reais)
  percentual     numeric(6,3),                        -- usado quando tipo = 'percentual' (4 = 4%)
  periodicidade  text NOT NULL DEFAULT 'semanal'
                 CHECK (periodicidade IN ('semanal', 'quinzena', 'dezena')),
  ativo          boolean NOT NULL DEFAULT true,       -- excluir = ativo false (a linha fica guardada)
  created_by     text,
  updated_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT despesas_fixas_empresa_uid_unique UNIQUE (empresa_id, uid)
);

-- Busca rápida das despesas fixas ativas de um gerente
CREATE INDEX IF NOT EXISTS despesas_fixas_empresa_gerente_idx
  ON public.despesas_fixas (empresa_id, gerente_uid)
  WHERE ativo;

-- updated_at automático (função própria desta tabela; não mexe na função dos outros módulos)
CREATE OR REPLACE FUNCTION public.tg_despesas_fixas_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS despesas_fixas_set_updated_at ON public.despesas_fixas;
CREATE TRIGGER despesas_fixas_set_updated_at BEFORE UPDATE ON public.despesas_fixas
  FOR EACH ROW EXECUTE FUNCTION public.tg_despesas_fixas_updated_at();

-- RLS no mesmo padrão dos demais módulos do sistema
-- (o sistema usa a chave pública e filtra a empresa no navegador)
ALTER TABLE public.despesas_fixas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS despesas_fixas_all ON public.despesas_fixas;
CREATE POLICY despesas_fixas_all ON public.despesas_fixas FOR ALL USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- Conferência: deve aparecer 1 linha (despesas_fixas) com gatilhos = 1 e rls_ligado = true.
-- ============================================================
SELECT c.relname AS tabela,
       (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal) AS gatilhos,
       c.relrowsecurity AS rls_ligado
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname = 'despesas_fixas';

-- ============================================================
-- Ajuda (linhas comentadas: tire o "--" só da que for usar)
-- ============================================================
-- Ver as despesas fixas ativas de cada gerente:
-- SELECT e.nome AS empresa, d.gerente_nome, d.descricao, d.ficha, d.tipo, d.valor, d.percentual, d.periodicidade
--   FROM despesas_fixas d JOIN empresas e ON e.id = d.empresa_id
--  WHERE d.ativo ORDER BY e.nome, d.gerente_nome, d.descricao;
--
-- Trazer de volta uma despesa fixa excluída (troque o código):
-- UPDATE despesas_fixas SET ativo = true WHERE uid = 'df_xxxxxxxx';
