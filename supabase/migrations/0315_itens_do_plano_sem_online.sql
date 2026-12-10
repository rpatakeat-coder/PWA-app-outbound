-- 0315 · A REUNIÃO ONLINE NÃO É PORTA EM NENHUMA CONTA (10/12/26)
--
-- itens_do_plano é a fonte das visitas planejadas do gestor (rotas_da_semana, planejamento do time, médias,
-- dossiê de campo, reciclagem). A reunião online (0314) fica no plano do executivo, mas não é visita: sai daqui
-- e é contada à parte em plano_do_executivo. Mesmo corpo da 0284, com o filtro no fim.
create or replace function public.itens_do_plano(p_segunda date, p_donos text[])
 returns table(owner_id text, dia date, vaga integer, item_id text, proposito text, hora text, client_id uuid, nome text, lat numeric, lng numeric, acao text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with base as (
    select ps.owner_id, p_segunda + (d.i - 1)::int as dia, s.j::int as vaga, it.id, it.p, it.hora, it.a,
      coalesce(c1.id, c2.id) as cl_id, coalesce(c1.nome, c2.nome) as cl_nome, coalesce(c1.empresa, c2.empresa) as cl_empresa,
      coalesce(c1.latitude, c2.latitude) as cl_lat, coalesce(c1.longitude, c2.longitude) as cl_lng,
      coalesce(c1.status, c2.status) as cl_status, en.dealstage as etapa,
      lp.nome as lp_nome, lp.lat as lp_lat, lp.lng as lp_lng, en.props->>'dealname' as dealname
    from public.planos_semanais ps
    cross join lateral jsonb_array_elements(case when jsonb_typeof(ps.grade) = 'array' then ps.grade else '[]'::jsonb end) with ordinality d(v, i)
    cross join lateral jsonb_array_elements(case when jsonb_typeof(d.v) = 'array' then d.v else '[]'::jsonb end) with ordinality s(x, j)
    cross join lateral (
      select case when jsonb_typeof(s.x) = 'string' then s.x #>> '{}' else s.x->>'id' end as id,
             case when jsonb_typeof(s.x) = 'object' then s.x->>'p' end as p,
             case when jsonb_typeof(s.x) = 'object' then s.x->>'hora' end as hora,
             case when jsonb_typeof(s.x) = 'object' then s.x->>'a' end as a
    ) it
    cross join lateral (
      select case when left(it.id, 2) in ('c-', 'r-') then substr(it.id, 3) end as hs,
             case when left(it.id, 2) = 'n-' and substr(it.id, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then substr(it.id, 3)::uuid end as lpid
    ) k
    left join public.clients c1 on c1.id_hubspot = k.hs and not coalesce(c1.is_archived, false)
    left join public.clients c2 on c2.lead_prospeccao_id = k.lpid and not coalesce(c2.is_archived, false)
    left join public.leads_prospeccao lp on lp.id = k.lpid
    left join public.espelho_negocios en on en.deal_id = k.hs
    where ps.data_segunda = p_segunda and ps.owner_id = any(p_donos) and d.i <= 5 and jsonb_typeof(s.x) in ('object', 'string') and coalesce(it.id, '') <> '' and left(it.id, 2) <> '__'
      /* 0290: a faixa que entrou pelo Cheguei (fora:true) é visita, não é plano */
      and not (jsonb_typeof(s.x) = 'object' and coalesce(s.x->>'fora', '') = 'true')
  ),
  achados as materialized (
    select distinct b.owner_id, coalesce(b.dealname, b.lp_nome) as nm,
      public.plano_cliente_por_nome(b.owner_id, coalesce(b.dealname, b.lp_nome)) as cid
    from base b where b.cl_id is null and coalesce(b.dealname, b.lp_nome) is not null
  ),
  saida as (
  select b.owner_id, b.dia, b.vaga, b.id, b.p, coalesce(nullif(st.horario_fixo, ''), b.hora) as hora, coalesce(b.cl_id, cn.id) as cid,
    coalesce(nullif(btrim(b.cl_empresa), ''), nullif(btrim(b.cl_nome), ''), b.lp_nome, b.dealname,
             nullif(btrim(cn.empresa), ''), nullif(btrim(cn.nome), ''), 'sem nome') as nome,
    coalesce(b.cl_lat, b.lp_lat, cn.latitude) as lat, coalesce(b.cl_lng, b.lp_lng, cn.longitude) as lng,
    /* ex-cliente, Reciclagem (1398311191) e Perdido (1396006164): a prospecção se chama reativação */
    case when coalesce(st.acao, b.a) = 'prosp' and (coalesce(b.cl_status, cn.status) = 'churn' or b.etapa in ('1398311191', '1396006164'))
         then 'reativ' else coalesce(st.acao, b.a) end as acao
  from base b
  left join achados a on b.cl_id is null and a.owner_id = b.owner_id and a.nm = coalesce(b.dealname, b.lp_nome)
  left join public.clients cn on cn.id = a.cid
  /* a parada do app do mesmo dono, dia e cliente (0284): a ação e a hora fixa dela valem mais que as da grade */
  left join lateral (
    select s.acao, s.horario_fixo
    from public.profiles pf
    join public.field_routes r on r.seller_id = pf.id and r.route_date = b.dia
    join public.field_route_stops s on s.route_id = r.id and s.client_id = coalesce(b.cl_id, cn.id) and s.status in ('planned', 'done')
    where pf.id_hubspot = b.owner_id
    limit 1
  ) st on true
  )
  select z.owner_id, z.dia, z.vaga, z.id, z.p, z.hora, z.cid, z.nome, z.lat, z.lng, z.acao
  from saida z
  /* 0315: a reunião online não é porta */
  where coalesce(z.acao, '') <> 'online';
$function$;
