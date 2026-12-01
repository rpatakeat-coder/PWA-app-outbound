-- 0287: os dois alertas do Supabase que têm correção sem risco (aplicada em 01/12/2026).
-- 1) visitas_relacionamento_select reavaliava auth.uid() e as funções de papel a cada linha.
alter policy visitas_relacionamento_select on public.visitas_relacionamento
  using ((pessoa = (select auth.uid())) or (select public.is_field_admin()) or (select public.eh_gestor_cockpit()));
-- 2) gatilho sem search_path fixo.
alter function public.tg_parada_sai_sem_cadeado() set search_path = public, pg_temp;
