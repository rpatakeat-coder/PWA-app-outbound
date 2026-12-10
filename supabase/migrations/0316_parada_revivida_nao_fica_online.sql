-- 0316 · A PARADA QUE VOLTA COMO VISITA DEIXA DE SER REUNIÃO ONLINE (10/12/26)
--
-- Revisão da 0314: a reunião que "não aconteceu" (removida) e depois voltava ao plano como visita no mesmo dia
-- mantinha acao = 'online' pelo coalesce do ON CONFLICT: não virava porta, não tinha Cheguei, não contava meta.
-- Agora, ao reviver uma parada removida, vale a ação da grade. O resto é o corpo da 0314.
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
            -- 0316: a parada que tinha saído do plano e volta como visita deixa de ser online
            acao = case when field_route_stops.status = 'removed' and field_route_stops.acao = 'online' and coalesce(excluded.acao, '') <> 'online' then excluded.acao
                        when excluded.acao = 'online' or field_route_stops.acao = 'online'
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
