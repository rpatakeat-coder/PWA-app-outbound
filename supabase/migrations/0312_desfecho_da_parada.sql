-- 0312 · O CHECK DO PLANO: TODA PARADA TERMINA COM UM DESFECHO (10/12/26)
--
-- Julyan: "precisamos de conseguir dar o check nas tarefas planejadas e elas irem sumir do plano, tanto
-- no app e no cockpit" e "faça o recomendado, eu quero perfeito... contar com o que estão fazendo".
-- Medido antes: nos 14 dias até 09/12, 475 paradas passaram do dia ainda 'planned' (363 feitas). Quem
-- resolvia por telefone, ou desistia, não tinha como fechar: o item ficava "para trás" para sempre.
--
-- Três saídas para cada item do plano:
--   1. Fui lá      → o Cheguei de sempre (client_visits). Nada muda aqui: só ele prova visita.
--   2. Resolvi sem ir → desfecho 'resolvido': a parada sai do plano com a nota e entra na contagem
--                       "fora da rua" (atividades_fora_da_rua, tipo contato). NÃO conta visita.
--   3. Não vou fazer  → os motivos que já existiam (0265): fechado, sem_tempo, outro_dia, nao_vale.
--
-- Tudo grava em field_route_stops (status 'removed' + motivo_remocao), a mesma linha que o app e o
-- Cockpit já leem. O espelho rota_para_plano tira o item da grade do Cockpit quando o dia é hoje ou
-- adiante; dia passado fica na grade e o Cockpit mostra o desfecho no lugar de "ficou para trás".
-- Só o dono da rota dá o desfecho.

create or replace function public.desfecho_da_parada(p_stop uuid, p_desfecho text, p_nota text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare st record; v_seller uuid; v_nome text; v_nota text;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  if p_desfecho not in ('resolvido', 'fechado', 'sem_tempo', 'outro_dia', 'nao_vale') then
    return jsonb_build_object('erro', 'desfecho inválido');
  end if;
  select s.* into st from public.field_route_stops s where s.id = p_stop;
  if st.id is null then return jsonb_build_object('erro', 'parada não encontrada'); end if;
  select r.seller_id into v_seller from public.field_routes r where r.id = st.route_id;
  if v_seller is distinct from auth.uid() then return jsonb_build_object('erro', 'só quem tem a parada no plano dá o desfecho'); end if;
  if st.status = 'done' then return jsonb_build_object('erro', 'essa já tem check-in'); end if;
  if st.status = 'removed' then return jsonb_build_object('ok', true, 'ja', true); end if;
  v_nota := nullif(left(btrim(coalesce(p_nota, '')), 500), '');
  if p_desfecho = 'resolvido' and (v_nota is null or length(v_nota) < 3) then
    return jsonb_build_object('erro', 'conte em uma linha como resolveu');
  end if;

  update public.field_route_stops
     set status = 'removed', motivo_remocao = p_desfecho,
         notes = case when p_desfecho = 'resolvido' then v_nota else notes end,
         updated_at = now()
   where id = p_stop;

  if p_desfecho = 'resolvido' then
    select coalesce(nullif(btrim(c.empresa), ''), nullif(btrim(c.nome), ''), 'restaurante') into v_nome from public.clients c where c.id = st.client_id;
    insert into public.atividades_fora_da_rua (feito_por, tipo, restaurante, client_id, nota, acao_id)
    values (auth.uid(), 'contato', left(coalesce(v_nome, 'restaurante'), 120), st.client_id, v_nota, 'parada:' || p_stop::text)
    on conflict (acao_id) do nothing;
  end if;
  return jsonb_build_object('ok', true);
end;
$function$;
revoke all on function public.desfecho_da_parada(uuid, text, text) from public, anon;
grant execute on function public.desfecho_da_parada(uuid, text, text) to authenticated;

-- O PLANO DE UM EXECUTIVO, PARA O GESTOR: o que cada item do plano virou. Dias fechados (antes de hoje)
-- e hoje à parte, porque hoje ainda corre. Base = paradas do plano (a visita fora do plano, a parada que
-- já nasceu 'done' pelo Cheguei, fica de fora, como na 0290).
create or replace function public.plano_do_executivo(p_owner text, p_dias integer default 7)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_pessoa uuid; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_de date; v jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  select p.id into v_pessoa from public.profiles p where p.id_hubspot = p_owner limit 1;
  if v_pessoa is null then return jsonb_build_object('erro', 'pessoa sem cadastro no app'); end if;
  if not (public.is_field_admin() or public.eh_gestor_cockpit() or v_pessoa = auth.uid()) then
    return jsonb_build_object('erro', 'só o gestor vê');
  end if;
  v_de := v_hoje - greatest(1, least(coalesce(p_dias, 7), 31));
  with s as (
    select r.route_date as dia, s.status, s.motivo_remocao as m,
           coalesce(nullif(btrim(c.empresa), ''), c.nome) as nome, s.notes
      from public.field_routes r
      join public.field_route_stops s on s.route_id = r.id
      left join public.clients c on c.id = s.client_id
     where r.seller_id = v_pessoa and r.route_date between v_de and v_hoje
       and not (s.status = 'done' and s.mandatory_reason is null and s.created_at = s.updated_at)
       and coalesce(s.motivo_remocao, '') not in ('desfeito', 'cockpit')
  )
  select jsonb_build_object(
    'de', v_de, 'ate', v_hoje,
    'fechados', jsonb_build_object(
      'itens', count(*) filter (where dia < v_hoje and not (status = 'removed' and m = 'outro_dia')),
      'visita', count(*) filter (where dia < v_hoje and status = 'done'),
      'resolvido', count(*) filter (where dia < v_hoje and status = 'removed' and m = 'resolvido'),
      'nao_vai', count(*) filter (where dia < v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada')),
      'remarcou', count(*) filter (where dia < v_hoje and status = 'removed' and m = 'outro_dia'),
      'sem_desfecho', count(*) filter (where dia < v_hoje and (status = 'planned' or (status = 'removed' and m is null))),
      'motivos', coalesce((select jsonb_object_agg(m2, n) from (select m as m2, count(*) n from s where dia < v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada') group by m) z), '{}'::jsonb)),
    'hoje', jsonb_build_object(
      'itens', count(*) filter (where dia = v_hoje and not (status = 'removed' and m = 'outro_dia')),
      'visita', count(*) filter (where dia = v_hoje and status = 'done'),
      'resolvido', count(*) filter (where dia = v_hoje and status = 'removed' and m = 'resolvido'),
      'nao_vai', count(*) filter (where dia = v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada')),
      'aberto', count(*) filter (where dia = v_hoje and status = 'planned')),
    'resolvidos', coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nome', nome, 'nota', notes) order by dia desc)
                    filter (where status = 'removed' and m = 'resolvido'), '[]'::jsonb),
    'sem_desfecho_lista', coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nome', nome) order by dia desc)
                    filter (where dia < v_hoje and (status = 'planned' or (status = 'removed' and m is null))), '[]'::jsonb)
  ) into v from s;
  return v;
end;
$function$;
revoke all on function public.plano_do_executivo(text, integer) from public, anon;
grant execute on function public.plano_do_executivo(text, integer) to authenticated;
