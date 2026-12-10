-- 0317 (10/12/26): plano_do_executivo passa a contar a partir de 10/12/26, quando o check do plano nasceu.
-- Antes disso nenhum item tinha como receber desfecho, e os Lembretes do gestor mostravam 55 "sem desfecho".
-- Aplicado em produção trocando só a linha do v_de na função viva (o resto do corpo segue o da 0314):
--   v_de := greatest(v_hoje - greatest(1, least(coalesce(p_dias, 7), 31)), date '2026-12-10');
do $$ declare d text; begin
  d := pg_get_functiondef('public.plano_do_executivo'::regproc);
  if position('date ''2026-12-10''' in d) > 0 then return; end if;
  d := replace(d, 'v_de := v_hoje - greatest(1, least(coalesce(p_dias, 7), 31));',
               'v_de := greatest(v_hoje - greatest(1, least(coalesce(p_dias, 7), 31)), date ''2026-12-10''); /* 0317: o check do plano nasceu em 10/12/26 */');
  execute d;
end $$;
