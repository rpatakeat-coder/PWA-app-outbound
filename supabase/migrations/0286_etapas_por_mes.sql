-- DECISOR E NEGOCIAÇÃO DE MÊS FECHADO (01/12/2026, Julyan: "preciso ter uma visualização do funil do mês
-- passado, pra ter o histórico e das vendas também").
--
-- A aba Funil do Cockpit mostrava "não medido" em Decisor e Negociação de qualquer mês fechado, porque o
-- robô do HubSpot só manda a data de entrada na etapa para o mês que está correndo. O espelho dos negócios
-- (espelho_negocios.props) guarda essas datas para todo negócio: hs_v2_date_entered_<etapa>.
-- Conferido em 01/12/2026 contra a busca do HubSpot, para novembro: Decisor 134 = 134, Negociação 107 = 107.
--
-- Devolve { "AAAA-MM": { "<dono>": [decisor, negociacao] } } dos últimos p_meses (o mês em Brasília).
-- O gestor lê o time; quem não é gestor lê só a própria linha. Só leitura.
-- O espelho existe desde 27/09/2026: mês anterior a outubro/2026 não tem cobertura inteira.
create or replace function public.etapas_por_mes(p_meses integer default 4)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_meses int := least(greatest(coalesce(p_meses, 4), 1), 12);
  v_ini timestamptz;
  v_gestor boolean := coalesce((select public.eh_gestor_cockpit()), false);
  v_eu text := (select public.meu_owner_hubspot());
begin
  if not v_gestor and v_eu is null then return '{}'::jsonb; end if;
  v_ini := ((date_trunc('month', v_hoje) - make_interval(months => v_meses - 1))::date)::timestamp at time zone 'America/Sao_Paulo';
  return coalesce((
    with base as (
      select e.owner_id, e.props
        from public.espelho_negocios e
       where e.pipeline = '916011864' and e.owner_id is not null
         and coalesce(e.props->>'dealname', '') !~* 'teste'
         and (v_gestor or e.owner_id = v_eu)
    ), ent as (
      select b.owner_id, 0 as k, b.props->>'hs_v2_date_entered_1395880470' as t from base b
      union all
      select b.owner_id, 1 as k, b.props->>'hs_v2_date_entered_1395880472' as t from base b
    ), dat as (
      select owner_id, k, (t::timestamptz) as em from ent where t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    ), por as (
      select to_char(date_trunc('month', em at time zone 'America/Sao_Paulo'), 'YYYY-MM') as mes, owner_id,
             count(*) filter (where k = 0) as decisor, count(*) filter (where k = 1) as negociacao
        from dat where em >= v_ini
       group by 1, 2
    ), mes as (
      select p.mes, jsonb_object_agg(p.owner_id, jsonb_build_array(p.decisor, p.negociacao)) as donos from por p group by p.mes
    )
    select jsonb_object_agg(m.mes, m.donos) from mes m
  ), '{}'::jsonb);
end;
$function$;

-- no Supabase, função nova nasce executável por anon: fecha e libera só para quem tem login
revoke all on function public.etapas_por_mes(integer) from public, anon;
grant execute on function public.etapas_por_mes(integer) to authenticated;
