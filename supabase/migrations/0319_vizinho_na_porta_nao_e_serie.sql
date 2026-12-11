-- 0319 · O VIZINHO DE RUA NA PORTA NÃO É "EM SÉRIE" (11/12/26)
--
-- Julyan: "ainda pede muita foto pq fala que o gps nao está perfeito".
-- Medido em checkin_tentativas (24 dias): 105 pedidos de "Foto da fachada" com GPS
-- de ±9 m; 104 eram a regra do check-in em série (outro lead, < 3 min, < 50 m). Os
-- dois restaurantes ficavam a 25–40 m um do outro: vizinhos de rua, galeria, praça
-- de alimentação. Em 26 vezes o executivo desistiu e a visita nem entrou.
--
-- Régua nova (a mesma do app, src/utils/checkinEmSerie.ts): NÃO é série quando a
-- pessoa está na porta deste restaurante (até 30 m do pino, GPS de até ±25 m) e o
-- pino dele fica a 15 m ou mais do pino do lead anterior. Lead criado no mesmo ponto
-- (pinos colados) e check-in longe da porta continuam série.
--
-- Só vale de 11/12/26 em diante: semana já paga no bônus não muda.
-- Mudança só no cálculo de em_serie; o resto da função é a definição em produção.

create or replace function public._visitas_com_prova(p_de date, p_ate date, p_pessoa uuid default null::uuid)
 returns table(visit_id uuid, client_id uuid, visited_by uuid, owner_id text, visited_at timestamp with time zone, dia date, declarada boolean, distancia_m numeric, limite_m integer, pino_movido_m numeric, serie boolean, foto_id uuid, foto_caminho text, provada boolean, motivo text, foto_distancia_m numeric)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with v as (
    select cv.*,
      (cv.visited_at at time zone 'America/Sao_Paulo')::date as dia_brt,
      lag(cv.client_id)      over w as ant_client,
      lag(cv.visited_at)     over w as ant_em,
      lag(cv.visited_at_lat) over w as ant_lat,
      lag(cv.visited_at_lon) over w as ant_lon
    from public.client_visits cv
    where cv.visited_at >= (p_de::timestamp at time zone 'America/Sao_Paulo') - interval '10 minutes'
      and cv.visited_at <  ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
      and (p_pessoa is null or cv.visited_by = p_pessoa)
    window w as (partition by cv.visited_by order by cv.visited_at)
  ), vp0 as (
    -- (0242) o pino da visita: o congelado no Cheguei quando existe, senão o de hoje
    select v.*,
      case when v.pino_lat is not null and v.pino_lng is not null then v.pino_lat else cl.latitude end as p_lat,
      case when v.pino_lat is not null and v.pino_lng is not null then v.pino_lng else cl.longitude end as p_lng,
      case when v.pino_lat is not null and v.pino_lng is not null then v.pino_aproximado else cl.geo_approximate end as p_aprox
    from v
    left join public.clients cl on cl.id = v.client_id
  ), vp as (
    -- (0319) o pino do lead anterior da mesma pessoa
    select vp0.*,
      lag(vp0.p_lat) over w2 as ant_p_lat,
      lag(vp0.p_lng) over w2 as ant_p_lng
    from vp0
    window w2 as (partition by vp0.visited_by order by vp0.visited_at)
  ), c as (
    select v.*,
      case when v.p_aprox is true then 500 else 200 end as limite,
      (v.ant_client is not null and v.ant_client <> v.client_id
        and v.visited_at - v.ant_em < interval '3 minutes'
        and v.visited_at_lat is not null and v.ant_lat is not null
        and 2 * 6371000 * asin(sqrt(
              power(sin(radians((v.visited_at_lat - v.ant_lat) / 2)), 2) +
              cos(radians(v.ant_lat)) * cos(radians(v.visited_at_lat)) *
              power(sin(radians((v.visited_at_lon - v.ant_lon) / 2)), 2))) < 50
        -- (0319) na porta deste e o pino é outro lugar: é o vizinho, não série
        and not (v.dia_brt >= date '2026-12-11'
          and v.distance_m is not null and v.distance_m <= 30
          and v.accuracy_m is not null and v.accuracy_m <= 25
          and v.p_lat is not null and v.ant_p_lat is not null
          and 2 * 6371000 * asin(sqrt(
                power(sin(radians((v.p_lat - v.ant_p_lat) / 2)), 2) +
                cos(radians(v.ant_p_lat)) * cos(radians(v.p_lat)) *
                power(sin(radians((v.p_lng - v.ant_p_lng) / 2)), 2))) >= 15)) as em_serie,
      f.id as f_id, f.caminho as f_caminho, f.lat as f_lat,
      case when f.lat is not null and f.lng is not null and v.p_lat is not null and v.p_lng is not null
           then 2 * 6371000 * asin(sqrt(
                  power(sin(radians((f.lat - v.p_lat) / 2)), 2) +
                  cos(radians(v.p_lat)) * cos(radians(f.lat)) *
                  power(sin(radians((f.lng - v.p_lng) / 2)), 2)))
      end as foto_dist,
      p.id_hubspot as dono,
      vv.visit_id as vv_id
    from vp v
    left join public.visitas_validadas vv on vv.visit_id = v.id
    left join public.profiles p on p.id = v.visited_by
    left join lateral (
      select fv.id, fv.caminho, fv.lat, fv.lng from public.fotos_visita fv
       where fv.client_id = v.client_id and fv.criado_por = v.visited_by
         and fv.criado_em >= v.visited_at - interval '30 minutes'
         and fv.criado_em <= v.visited_at + interval '2 hours'
       order by abs(extract(epoch from fv.criado_em - v.visited_at)) limit 1
    ) f on true
    where v.dia_brt between p_de and p_ate
  ), j as (
    select c.*,
      (c.f_id is not null and (
         c.dia_brt < date '2026-10-29'
         -- (0242 a) foto sem coordenada só prova sozinha até 02/11; foto com coordenada e pino sem, como era
         or (c.foto_dist is null and (c.dia_brt < date '2026-11-03' or c.f_lat is not null))
         or c.foto_dist <= c.limite)) as foto_vale,
      (not coalesce(c.declarada, false) and c.pino_corrigido_de_m is null and c.distance_m is not null
         and c.distance_m <= c.limite and not c.em_serie
         -- (0242 b) GPS com precisão pior que 100 m não prova
         and (c.accuracy_m is null or c.accuracy_m <= 100)) as gps_vale
    from c
  )
  select j.id, j.client_id, j.visited_by, j.dono, j.visited_at, j.dia_brt,
    coalesce(j.declarada, false), j.distance_m, j.limite, j.pino_corrigido_de_m, j.em_serie,
    j.f_id, j.f_caminho,
    (j.foto_vale or j.vv_id is not null or j.gps_vale) as provada,
    case
      when j.foto_vale and j.foto_dist is not null then 'foto a ' || round(j.foto_dist) || ' m do pino'
      when j.foto_vale then 'foto sem coordenada'
      when j.gps_vale then 'gps'
      when j.vv_id is not null then 'validada pelo gestor'
      when j.f_id is not null and j.foto_dist is null then 'foto sem coordenada (precisa da validação do gestor)'
      when j.f_id is not null and j.foto_dist is not null
        then 'foto a ' || round(j.foto_dist) || ' m do pino (limite ' || j.limite || ' m)'
      when j.em_serie then 'em serie (outro lead no mesmo ponto, < 3 min)'
      when j.pino_corrigido_de_m is not null then 'pino movido na hora (' || round(j.pino_corrigido_de_m) || ' m), sem foto'
      when not coalesce(j.declarada, false) and j.distance_m is not null and j.distance_m <= j.limite
           and j.accuracy_m > 100
        then 'GPS impreciso (± ' || round(j.accuracy_m) || ' m), sem foto'
      when coalesce(j.declarada, false) and j.distance_m is not null
        then 'declarada a ' || round(j.distance_m) || ' m do pino'
             || case when j.accuracy_m is not null then ' (GPS de ' || round(j.accuracy_m) || ' m)' else '' end
      when coalesce(j.declarada, false) then 'declarada sem GPS, sem foto'
      when j.distance_m is not null and j.distance_m > j.limite then 'a ' || round(j.distance_m) || ' m do pino (limite ' || j.limite || ' m), sem foto'
      else 'sem prova'
    end as motivo,
    j.foto_dist
  from j
  order by j.visited_at;
$function$;

revoke all on function public._visitas_com_prova(date, date, uuid) from public, anon, authenticated;
grant execute on function public._visitas_com_prova(date, date, uuid) to service_role;
