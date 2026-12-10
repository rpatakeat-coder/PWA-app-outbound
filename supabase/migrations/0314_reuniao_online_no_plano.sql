-- 0314 · REUNIÃO ONLINE NO PLANO (10/12/26)
--
-- Julyan: "como vai pro planejamento deles? caso seja reunião online" e "o processo é visita, esse resolvi sem ir
-- tem que ser metrificado; se eu perceber que tem muito isso vou tirar, o foco é a rua".
--
-- A reunião online entra no plano como item do dia (acao = 'online', na grade e na parada do app), mas NÃO é
-- porta: não conta na meta de visitas, não tem Cheguei e tem o próprio desfecho:
--   · feito_online  → "Fiz a reunião" (nota obrigatória, vai para Fora da rua como reunião online);
--   · nao_aconteceu → "Não aconteceu" (remarcar ou cancelou).
-- O "Resolvi sem ir" continua sendo só da VISITA planejada, e o plano do executivo passa a devolver a taxa dele
-- (resolvidos sobre visitas + resolvidos), que é o número que o gestor olha para decidir se trava a opção.

-- 1. a lista fechada de ações ganha 'online'
alter table public.field_route_stops drop constraint if exists field_route_stops_acao_valida;
alter table public.field_route_stops add constraint field_route_stops_acao_valida
  check (acao is null or acao = any (array['prosp', 'follow', 'reuniao', 'demo', 'ligar', 'cobrar', 'rel', 'online']));
alter table public.client_meetings drop constraint if exists client_meetings_acao_valida;
alter table public.client_meetings add constraint client_meetings_acao_valida
  check (acao is null or acao = any (array['prosp', 'follow', 'reuniao', 'demo', 'ligar', 'cobrar', 'rel', 'online']));

-- 2. o propósito da grade: reunião online avança o funil
create or replace function public.plano_proposito(p_acao text, p_conta_alvo boolean)
 returns text
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
  select case p_acao when 'prosp' then case when p_conta_alvo then 'nova' else 'rua' end when 'follow' then 'follow' when 'ligar' then 'follow' when 'reuniao' then 'funil' when 'demo' then 'funil' when 'online' then 'funil' when 'cobrar' then 'cobrar' when 'rel' then 'relac' end
$function$;

-- 3. a grade leva o 'online' para a parada do app (igual à 0175, com 'online' na lista)
create or replace function public.plano_para_rota(p_owner text, p_segunda date)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_seller uuid;
  v_grade jsonb;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_dia date;
  v_slots jsonb;
  r record;
  t record;
  v_sid text;
  v_cli uuid;
  v_route uuid;
  v_hora text;
  v_quem text;
  v_acao text;
  v_quando timestamptz;
  v_ids text[];
  v_clis uuid[];
  v_n integer := 0;
begin
  select p.id into v_seller from public.profiles p where p.id_hubspot = p_owner limit 1;
  if v_seller is null then return 0; end if;
  select grade into v_grade from public.planos_semanais where owner_id = p_owner and data_segunda = p_segunda;

  for d in 0..4 loop
    v_dia := p_segunda + d;
    continue when v_dia < v_hoje;
    v_slots := case when jsonb_typeof(v_grade) = 'array' and jsonb_typeof(v_grade -> d) = 'array' then v_grade -> d else '[]'::jsonb end;
    v_ids := array[]::text[];
    v_clis := array[]::uuid[];

    for r in select e.value as slot, e.ordinality as ord from jsonb_array_elements(v_slots) with ordinality e loop
      v_sid := nullif(case jsonb_typeof(r.slot) when 'object' then r.slot ->> 'id' when 'string' then r.slot #>> '{}' end, '');
      continue when v_sid is null or v_sid like '\_\_%';
      v_ids := v_ids || v_sid;
      v_cli := public.plano_resolver_slot(v_sid, p_owner);
      if v_cli is not null then v_clis := v_clis || v_cli; end if;
      continue when v_cli is null;

      v_hora := case when jsonb_typeof(r.slot) = 'object' then r.slot ->> 'hora' end;
      v_quem := case when jsonb_typeof(r.slot) = 'object' and (r.slot ->> 'quem') in ('executivo', 'gestor')
                     then r.slot ->> 'quem' end;
      v_acao := case when jsonb_typeof(r.slot) = 'object'
                      and (r.slot ->> 'a') in ('prosp', 'follow', 'reuniao', 'demo', 'ligar', 'cobrar', 'rel', 'online')
                     then r.slot ->> 'a' end;
      v_quando := case when v_hora ~ '^[0-9]{1,2}:[0-9]{2}$'
                       then ((v_dia::text || ' ' || v_hora)::timestamp at time zone 'America/Sao_Paulo') end;

      if exists (select 1 from public.plano_rota_sincronizado s
                 where s.owner_id = p_owner and s.dia = v_dia and s.slot_id = v_sid) then
        if v_acao is not null or v_quando is not null then
          update public.field_route_stops st
          set acao = case when v_acao = 'online' or st.acao = 'online' then coalesce(v_acao, st.acao) else coalesce(st.acao, v_acao) end,
              planned_at = coalesce(v_quando, st.planned_at),
              updated_at = now()
          from public.field_routes ro
          where ro.id = st.route_id and ro.seller_id = v_seller and ro.route_date = v_dia
            and st.client_id = v_cli and st.status = 'planned'
            and ((st.acao is null and v_acao is not null)
              or ((v_acao = 'online') <> (coalesce(st.acao, '') = 'online') and v_acao is not null)
              or (v_quando is not null and st.planned_at is distinct from v_quando));
        end if;
        continue;
      end if;

      insert into public.field_routes (seller_id, route_date, title, status, source, created_by)
      values (v_seller, v_dia, 'Plano do Cockpit', 'planned', 'manual', v_seller)
      on conflict (seller_id, route_date) do nothing;
      select id into v_route from public.field_routes where seller_id = v_seller and route_date = v_dia;

      insert into public.field_route_stops (route_id, client_id, position, planned_at, status, mandatory_reason, posto_por, acao)
      values (v_route, v_cli, r.ord, v_quando, 'planned', 'plano_cockpit', v_quem, v_acao)
      on conflict (route_id, client_id) do update
        set status = case when field_route_stops.status = 'removed' then 'planned' else field_route_stops.status end,
            planned_at = coalesce(excluded.planned_at, field_route_stops.planned_at),
            posto_por = coalesce(excluded.posto_por, field_route_stops.posto_por),
            -- a reunião online troca de lugar com a visita: quem pôs por último manda
            acao = case when excluded.acao = 'online' or field_route_stops.acao = 'online'
                        then coalesce(excluded.acao, field_route_stops.acao)
                        else coalesce(field_route_stops.acao, excluded.acao) end,
            motivo_remocao = case when field_route_stops.status = 'removed' then null else field_route_stops.motivo_remocao end,
            updated_at = now();

      insert into public.plano_rota_sincronizado (owner_id, dia, slot_id, client_id, route_id)
      values (p_owner, v_dia, v_sid, v_cli, v_route)
      on conflict (owner_id, dia, slot_id) do nothing;
      v_n := v_n + 1;
    end loop;

    for t in select * from public.plano_rota_sincronizado s
             where s.owner_id = p_owner and s.dia = v_dia and not (s.slot_id = any (v_ids)) loop
      if not (t.client_id = any (v_clis)) then
        update public.field_route_stops
        set status = 'removed', updated_at = now()
        where route_id = t.route_id and client_id = t.client_id and status = 'planned';
      end if;
      delete from public.plano_rota_sincronizado
      where owner_id = t.owner_id and dia = t.dia and slot_id = t.slot_id;
    end loop;
  end loop;
  return v_n;
end;
$function$;

-- 4. o desfecho: a visita tem os dela; a reunião online, os dela
create or replace function public.desfecho_da_parada(p_stop uuid, p_desfecho text, p_nota text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare st record; v_seller uuid; v_nome text; v_nota text; v_n int; v_online boolean;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  if p_desfecho not in ('resolvido', 'fechado', 'sem_tempo', 'outro_dia', 'nao_vale', 'feito_online', 'nao_aconteceu') then
    return jsonb_build_object('erro', 'desfecho inválido');
  end if;
  select s.* into st from public.field_route_stops s where s.id = p_stop;
  if st.id is null then return jsonb_build_object('erro', 'parada não encontrada'); end if;
  select r.seller_id into v_seller from public.field_routes r where r.id = st.route_id;
  if v_seller is distinct from auth.uid() then return jsonb_build_object('erro', 'só quem tem a parada no plano dá o desfecho'); end if;
  if st.status = 'done' then return jsonb_build_object('erro', 'essa já tem check-in'); end if;
  if st.status = 'removed' then return jsonb_build_object('ok', true, 'ja', true); end if;
  v_online := coalesce(st.acao, '') = 'online';
  if v_online and p_desfecho not in ('feito_online', 'nao_aconteceu') then
    return jsonb_build_object('erro', 'reunião online: fiz a reunião ou não aconteceu');
  end if;
  if not v_online and p_desfecho in ('feito_online', 'nao_aconteceu') then
    return jsonb_build_object('erro', 'isso é visita: fui lá, resolvi sem ir ou não vou fazer');
  end if;
  v_nota := nullif(left(btrim(coalesce(p_nota, '')), 500), '');
  if p_desfecho in ('resolvido', 'feito_online') and (v_nota is null or length(v_nota) < 3) then
    return jsonb_build_object('erro', case when p_desfecho = 'feito_online' then 'conte em uma linha como foi a reunião' else 'conte em uma linha como resolveu' end);
  end if;

  update public.field_route_stops
     set status = 'removed', motivo_remocao = p_desfecho,
         notes = case when p_desfecho in ('resolvido', 'feito_online') then v_nota else notes end,
         updated_at = now()
   where id = p_stop and status = 'planned';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return case when (select status from public.field_route_stops where id = p_stop) = 'done'
      then jsonb_build_object('erro', 'essa já tem check-in') else jsonb_build_object('ok', true, 'ja', true) end;
  end if;

  if p_desfecho in ('resolvido', 'feito_online') then
    select coalesce(nullif(btrim(c.empresa), ''), nullif(btrim(c.nome), ''), 'restaurante') into v_nome from public.clients c where c.id = st.client_id;
    insert into public.atividades_fora_da_rua (feito_por, tipo, restaurante, client_id, nota, acao_id)
    values (auth.uid(), case when p_desfecho = 'feito_online' then 'reuniao_online' else 'contato' end,
            left(coalesce(v_nome, 'restaurante'), 120), st.client_id, v_nota, 'parada:' || p_stop::text)
    on conflict (acao_id) do nothing;
  end if;
  return jsonb_build_object('ok', true);
end;
$function$;
revoke all on function public.desfecho_da_parada(uuid, text, text) from public, anon;
grant execute on function public.desfecho_da_parada(uuid, text, text) to authenticated;

-- 5. o plano do executivo, para o gestor: visita e reunião online em contas separadas, e a taxa do "sem ir"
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
  with s0 as (
    select r.route_date as dia, s.status, s.motivo_remocao as m,
           coalesce(nullif(btrim(c.empresa), ''), c.nome) as nome, s.notes,
           coalesce(s.acao, '') = 'online' as online
      from public.field_routes r
      join public.field_route_stops s on s.route_id = r.id
      left join public.clients c on c.id = s.client_id
     where r.seller_id = v_pessoa and r.route_date between v_de and v_hoje
       and not (s.status = 'done' and s.mandatory_reason is null and s.created_at = s.updated_at)
       and coalesce(s.motivo_remocao, '') not in ('desfeito', 'cockpit')
  ), s as (select * from s0 where not online), o as (select * from s0 where online)
  select jsonb_build_object(
    'de', v_de, 'ate', v_hoje,
    'fechados', (select jsonb_build_object(
      'itens', count(*) filter (where dia < v_hoje and not (status = 'removed' and m = 'outro_dia')),
      'visita', count(*) filter (where dia < v_hoje and status = 'done'),
      'resolvido', count(*) filter (where dia < v_hoje and status = 'removed' and m = 'resolvido'),
      'nao_vai', count(*) filter (where dia < v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada')),
      'remarcou', count(*) filter (where dia < v_hoje and status = 'removed' and m = 'outro_dia'),
      'sem_desfecho', count(*) filter (where dia < v_hoje and (status = 'planned' or (status = 'removed' and m is null))),
      'motivos', coalesce((select jsonb_object_agg(m2, n) from (select m as m2, count(*) n from s where dia < v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada') group by m) z), '{}'::jsonb)) from s),
    'hoje', (select jsonb_build_object(
      'itens', count(*) filter (where dia = v_hoje and not (status = 'removed' and m = 'outro_dia')),
      'visita', count(*) filter (where dia = v_hoje and status = 'done'),
      'resolvido', count(*) filter (where dia = v_hoje and status = 'removed' and m = 'resolvido'),
      'nao_vai', count(*) filter (where dia = v_hoje and status = 'removed' and m in ('fechado', 'sem_tempo', 'nao_vale', 'perdido', 'descartada')),
      'aberto', count(*) filter (where dia = v_hoje and status = 'planned')) from s),
    /* "Resolvi sem ir" sobre o que virou contato com o lead (visita + resolvido), no período inteiro */
    'sem_ir', (select jsonb_build_object(
      'resolvido', count(*) filter (where status = 'removed' and m = 'resolvido'),
      'visita', count(*) filter (where status = 'done'),
      'taxa', case when count(*) filter (where status = 'done' or (status = 'removed' and m = 'resolvido')) = 0 then null
                   else round(100.0 * count(*) filter (where status = 'removed' and m = 'resolvido')
                              / count(*) filter (where status = 'done' or (status = 'removed' and m = 'resolvido'))) end) from s),
    'online', (select jsonb_build_object(
      'itens', count(*) filter (where not (status = 'removed' and m = 'outro_dia')),
      'feitas', count(*) filter (where status = 'removed' and m = 'feito_online'),
      'nao_aconteceu', count(*) filter (where status = 'removed' and m = 'nao_aconteceu'),
      'aberto_hoje', count(*) filter (where dia = v_hoje and status = 'planned'),
      'sem_desfecho', count(*) filter (where dia < v_hoje and (status = 'planned' or (status = 'removed' and m is null)))) from o),
    'resolvidos', (select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nome', nome, 'nota', notes) order by dia desc)
                    filter (where status = 'removed' and m = 'resolvido'), '[]'::jsonb) from s),
    'online_lista', (select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nome', nome, 'nota', notes, 'm', m) order by dia desc)
                    filter (where status = 'removed' and m in ('feito_online', 'nao_aconteceu')), '[]'::jsonb) from o),
    'sem_desfecho_lista', (select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'nome', nome, 'online', online) order by dia desc)
                    filter (where dia < v_hoje and (status = 'planned' or (status = 'removed' and m is null))), '[]'::jsonb) from s0)
  ) into v;
  return v;
end;
$function$;
revoke all on function public.plano_do_executivo(text, integer) from public, anon;
grant execute on function public.plano_do_executivo(text, integer) to authenticated;
