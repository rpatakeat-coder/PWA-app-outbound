-- 0307 (07/12/26, ok do Julyan: "Sim, reativa os 48")
-- O Sérgio ganhou a rota Lapa/Barra Funda/Pompeia/Perdizes/Freguesia do Ó/Casa Verde e lá
-- quase todo recém-aberto já tinha expirado (90 dias sem visita). 46 deles voltaram para ele
-- (status 'atribuido', status_antes_de_expirar = 'reativado'; cópia em _bkp_sergio_07_12).
-- Sem esta trava, a expiração diária das 06h40 os apagaria de novo no dia seguinte.
-- Aplicada por replace sobre a definição viva: só ganha a linha abaixo no filtro.

do $$ declare d text; begin
  d := pg_get_functiondef('public.expirar_recem_abertos(boolean)'::regprocedure);
  if position('reativado' in d) > 0 then return; end if;
  d := replace(d, $x$and lp.fonte ilike '%casa dos dados%'$x$, $x$and lp.fonte ilike '%casa dos dados%'
     -- 07/12/26 (Julyan): lead reativado pelo gestor não expira de novo
     and coalesce(lp.status_antes_de_expirar, '') <> 'reativado'$x$);
  execute d;
end $$;
