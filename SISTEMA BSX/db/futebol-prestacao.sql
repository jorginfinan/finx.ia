-- ============================================================
-- PRESTAÇÃO FUTEBOL
-- Execute no Supabase ANTES de subir os arquivos
-- (Supabase → SQL Editor → cole tudo → Run).
-- Pode rodar mais de uma vez (tudo é IF NOT EXISTS / OR REPLACE).
-- ============================================================
-- Tabelas criadas:
--   fut_estado          -> a prestação atual do Futebol (um registro por empresa).
--                          "versao" impede que duas pessoas salvem uma por cima da outra.
--   fut_estado_versoes  -> cópias de segurança automáticas do fut_estado
--                          (no máximo uma por hora, guardadas por 45 dias).
--   fut_semanas         -> cada semana fechada (relatórios e a prestação daquela semana).
-- NÃO altera nenhuma tabela que já existe.
-- O caixa continua em lancamentos/pendencias com modalidade = 'FUTEBOL'
-- (a coluna modalidade já existe: db/video-game-schema.sql).
-- Dentro do JSON o dinheiro fica em CENTAVOS: 174487 = R$ 1.744,87.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.fut_estado (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL UNIQUE REFERENCES public.empresas(id) ON DELETE CASCADE,
  dados       jsonb NOT NULL DEFAULT '{}'::jsonb,
  versao      integer NOT NULL DEFAULT 1,
  updated_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- (o UNIQUE de empresa_id já cria o índice por empresa)

CREATE TABLE IF NOT EXISTS public.fut_estado_versoes (
  id          bigserial PRIMARY KEY,
  empresa_id  uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  versao      integer,
  dados       jsonb,
  updated_by  text,
  salvo_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fut_estado_versoes_empresa_idx
  ON public.fut_estado_versoes(empresa_id, salvo_em DESC);

CREATE TABLE IF NOT EXISTS public.fut_semanas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  uid         text NOT NULL,                       -- 'futsem-AAAA-MM-DD' (segunda-feira da semana)
  ini         date NOT NULL,
  fim         date NOT NULL,
  rotulo      text,
  dados       jsonb NOT NULL DEFAULT '{}'::jsonb,  -- relatórios + prestação daquela semana
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- 🔒 uid único POR EMPRESA (duas empresas de futebol podem ter a mesma semana)
  CONSTRAINT fut_semanas_empresa_uid_unique UNIQUE (empresa_id, uid),
  -- 🔒 uma semana guardada por data de início em cada empresa
  CONSTRAINT fut_semanas_empresa_ini_unique UNIQUE (empresa_id, ini)
);
-- (os dois UNIQUE começam por empresa_id e já servem de índice por empresa)

-- updated_at automático (mesma função dos módulos de peças, bobinas e video game)
CREATE OR REPLACE FUNCTION public.tg_set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS fut_estado_set_updated_at ON public.fut_estado;
CREATE TRIGGER fut_estado_set_updated_at BEFORE UPDATE ON public.fut_estado
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
DROP TRIGGER IF EXISTS fut_semanas_set_updated_at ON public.fut_semanas;
CREATE TRIGGER fut_semanas_set_updated_at BEFORE UPDATE ON public.fut_semanas
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- Cópia de segurança: a cada alteração do fut_estado guarda a versão ANTERIOR
-- se a última cópia daquela empresa tem mais de 1 hora (ou se ainda não tem nenhuma),
-- e apaga as cópias com mais de 45 dias.
-- Se a cópia falhar, só avisa: o salvamento da prestação nunca é bloqueado por ela.
CREATE OR REPLACE FUNCTION public.fut_estado_guardar_versao()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_ultima timestamptz;
BEGIN
  BEGIN
    SELECT max(salvo_em) INTO v_ultima
      FROM public.fut_estado_versoes
     WHERE empresa_id = OLD.empresa_id;

    IF v_ultima IS NULL OR v_ultima < now() - interval '1 hour' THEN
      INSERT INTO public.fut_estado_versoes (empresa_id, versao, dados, updated_by)
      VALUES (OLD.empresa_id, OLD.versao, OLD.dados, OLD.updated_by);
    END IF;

    DELETE FROM public.fut_estado_versoes
     WHERE empresa_id = OLD.empresa_id
       AND salvo_em < now() - interval '45 days';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fut_estado_guardar_versao: cópia de segurança não gravada (%)', SQLERRM;
  END;
  RETURN NULL;   -- gatilho AFTER: o valor de retorno é ignorado
END;
$$;
DROP TRIGGER IF EXISTS fut_estado_guardar_versao ON public.fut_estado;
CREATE TRIGGER fut_estado_guardar_versao AFTER UPDATE ON public.fut_estado
  FOR EACH ROW
  WHEN (OLD.dados IS DISTINCT FROM NEW.dados)
  EXECUTE FUNCTION public.fut_estado_guardar_versao();

-- RLS no mesmo padrão dos demais módulos do sistema
ALTER TABLE public.fut_estado         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fut_estado_versoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fut_semanas        ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fut_estado_all         ON public.fut_estado;
DROP POLICY IF EXISTS fut_estado_versoes_all ON public.fut_estado_versoes;
DROP POLICY IF EXISTS fut_semanas_all        ON public.fut_semanas;
CREATE POLICY fut_estado_all         ON public.fut_estado         FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY fut_estado_versoes_all ON public.fut_estado_versoes FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY fut_semanas_all        ON public.fut_semanas        FOR ALL USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- Conferência: devem aparecer as 3 tabelas, todas com rls_ligado = true, e
-- gatilhos: fut_estado = 2, fut_estado_versoes = 0, fut_semanas = 1.
-- ============================================================
SELECT c.relname AS tabela,
       (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal) AS gatilhos,
       c.relrowsecurity AS rls_ligado
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('fut_estado', 'fut_estado_versoes', 'fut_semanas')
 ORDER BY c.relname;

-- ============================================================
-- Ajuda (linhas comentadas: tire o "--" só da que for usar)
-- ============================================================
-- Ver o ramo de cada empresa:
-- SELECT nome, ramo FROM empresas;
--
-- ⚠️ Passar a BETPLAY para o ramo FUTEBOL: as páginas do JB (Prestações, Relatórios,
-- Fechamento e Vales do JB) SOMEM do menu dessa empresa. Os dados do JB continuam no banco.
-- UPDATE empresas SET ramo='FUTEBOL' WHERE upper(nome)='BETPLAY';
--
-- Ver as cópias de segurança da prestação do Futebol (mais nova primeiro):
-- SELECT v.id, v.versao, v.salvo_em, v.updated_by
--   FROM fut_estado_versoes v JOIN empresas e ON e.id = v.empresa_id
--  WHERE upper(e.nome) = 'BETPLAY' ORDER BY v.salvo_em DESC;
--
-- Voltar uma cópia (troque 123 pelo id escolhido acima; quem estiver com a tela aberta recarrega):
-- UPDATE fut_estado f SET dados = v.dados, versao = f.versao + 1, updated_by = 'restauracao'
--   FROM fut_estado_versoes v WHERE v.id = 123 AND f.empresa_id = v.empresa_id;
