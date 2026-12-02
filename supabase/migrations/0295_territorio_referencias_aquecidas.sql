-- 0295 · TERRITÓRIO · AS CONTAS PERTO DE CLIENTE ENTRAM NO AQUECIMENTO (02/12/26)
--
-- Por quê: a leitura da 0292 era calculada por quem abria o Território (1,2 s medido) sempre que o guardado passava
-- de 40 minutos. O resto do Território abre pronto, aquecido pelo cron territorio-resumo-aquecer (de hora em hora,
-- minuto 51, das 10h às 20h de Brasília). Julyan, 02/12/26: "pode fazer os dois pra fechar o 10".
--
-- O que muda:
--   · territorio_resumo_aquecer() ganha uma linha: guarda também a chave 'ref'. O bloco tem tratamento próprio de
--     erro: se o cálculo das referências falhar, o resumo e o chão continuam aquecidos como sempre. O resto da
--     função é o da 0273, sem mudança.
--   · _territorio_ref_guardado() passa a valer por 70 minutos (eram 40): com o cron de hora em hora, o guardado
--     nunca vence em horário de rua. Fora desse horário, o primeiro que abrir paga o cálculo uma vez, como antes.
-- Custo: +1,2 s numa rodada que já leva cerca de 6 s, 11 vezes por dia. Nenhuma agenda nova.

create or replace function public.territorio_resumo_aquecer()
 returns integer language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_pr text; v_n integer := 0;
begin
  foreach v_pr in array array['todas', 'rj', 'sp', 'vv'] loop
    insert into public.territorio_resumo_cache (praca, conteudo, gerado_em)
    values (v_pr, public._territorio_resumo_calc(case when v_pr = 'todas' then null else v_pr end, false, null), now())
    on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
    v_n := v_n + 1;
  end loop;
  insert into public.territorio_resumo_cache (praca, conteudo, gerado_em) values ('chao', public._territorio_chao_calc(), now())
  on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
  v_n := v_n + 1;
  -- as contas perto de cliente (0292): se falhar, o que veio antes continua guardado
  begin
    insert into public.territorio_resumo_cache (praca, conteudo, gerado_em) values ('ref', public._territorio_ref_calc(), now())
    on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
    v_n := v_n + 1;
  exception when others then
    raise warning 'territorio_resumo_aquecer: referências não aquecidas (%)', sqlerrm;
  end;
  return v_n;
end;
$$;

create or replace function public._territorio_ref_guardado()
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  select c.conteudo into v from public.territorio_resumo_cache c where c.praca = 'ref' and c.gerado_em > now() - interval '70 minutes';
  if v is null then
    v := public._territorio_ref_calc();
    insert into public.territorio_resumo_cache (praca, conteudo, gerado_em) values ('ref', v, now())
    on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
  end if;
  return v;
end;
$$;

-- recriar função no schema public devolve execute ao anon
revoke all on function public.territorio_resumo_aquecer() from public, anon, authenticated;
revoke all on function public._territorio_ref_guardado() from public, anon, authenticated;
