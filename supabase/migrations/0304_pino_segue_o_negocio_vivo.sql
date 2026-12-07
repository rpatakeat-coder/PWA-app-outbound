-- 0304: quando o mesmo restaurante tem dois negócios (um antigo em Churn e um novo
-- ativo), o pino do mapa mostrava os dados do antigo: o UPDATE ... FROM casava o pino
-- com os dois negócios da rodada e o Postgres ficava com qualquer um. Achado em
-- 07/12/26: Sunflower Brasilia e Fratello como "churn", Kokai Gran Park sem comanda,
-- Garapa Corbalan com a última comanda em 26/08, Recanto Burger com zero comandas.
--
-- Agora os pinos são gravados num segundo passo, depois do upsert, lendo a tabela
-- clientes_takeat já atualizada: para cada pino tocado pela rodada, vence o negócio
-- ativo, depois o em risco, depois o ex; entre iguais, a comanda mais recente.
-- Assim o resultado não depende de os dois negócios caírem no mesmo lote.
-- O status do pino (cliente/churn) continua com o gatilho pino_segue_situacao (0276).

create or replace function public.gravar_clientes_takeat(p_rows jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_pinos integer;
begin
  with d as (
    select * from jsonb_to_recordset(p_rows) as x(
      deal_id text, nome text, pipeline text, etapa_id text, etapa text, situacao text,
      dono_cs_owner_id text, ultima_comanda date, ultima_comanda_takeat date, ultima_comanda_integracoes date,
      comandas_total integer, faturamento_mes0 numeric, faturamento_mes1 numeric, faturamento_mes2 numeric,
      faturamento_mes3 numeric, variacao_bimestre numeric, cancelamento_pedido date, ultimo_caixa date,
      ultima_cobranca date, cnpj text, celular text, logradouro text, numero text, bairro text, cidade text,
      estado text, cep text, latitude double precision, longitude double precision, hs_modificado_em timestamptz,
      churn_motivo_macro text, churn_motivo_micro text, churn_motivo_texto text, churn_setor text,
      plano text, assinatura text, mrr numeric)
    where x.deal_id is not null
  ), q as (
    select d.*,
      (d.situacao in ('ativo', 'em_risco') and (
         (d.variacao_bimestre is not null and d.variacao_bimestre <= -0.20)
         or (d.ultima_comanda is not null and d.ultima_comanda <= (now() at time zone 'America/Sao_Paulo')::date - 5))) as em_queda,
      nullif(concat_ws(' · ',
        case when d.variacao_bimestre is not null and d.variacao_bimestre <= -0.20
             then 'faturamento ' || round(d.variacao_bimestre * 100)::text || '% no bimestre' end,
        case when d.ultima_comanda is not null and d.ultima_comanda <= (now() at time zone 'America/Sao_Paulo')::date - 5
             then 'sem comanda há ' || ((now() at time zone 'America/Sao_Paulo')::date - d.ultima_comanda)::text || ' dias' end), '') as motivo
    from d
  ), up as (
    insert into public.clientes_takeat as t (
      deal_id, nome, pipeline, etapa_id, etapa, situacao, dono_cs_owner_id, ultima_comanda, ultima_comanda_takeat,
      ultima_comanda_integracoes, comandas_total, faturamento_mes0, faturamento_mes1, faturamento_mes2, faturamento_mes3,
      variacao_bimestre, cancelamento_pedido, ultimo_caixa, ultima_cobranca, cnpj, celular, logradouro, numero, bairro,
      cidade, estado, cep, latitude, longitude, em_queda, motivo_queda, client_id, hs_modificado_em, sincronizado_em,
      churn_motivo_macro, churn_motivo_micro, churn_motivo_texto, churn_setor, plano, assinatura, mrr)
    select q.deal_id, q.nome, q.pipeline, q.etapa_id, q.etapa, q.situacao, q.dono_cs_owner_id, q.ultima_comanda,
      q.ultima_comanda_takeat, q.ultima_comanda_integracoes, q.comandas_total, q.faturamento_mes0, q.faturamento_mes1,
      q.faturamento_mes2, q.faturamento_mes3, q.variacao_bimestre, q.cancelamento_pedido, q.ultimo_caixa,
      q.ultima_cobranca, q.cnpj, q.celular, q.logradouro, q.numero, q.bairro, q.cidade, q.estado, q.cep,
      q.latitude, q.longitude, q.em_queda, q.motivo,
      (select coalesce(j.mantido, c.id) from public.clients c left join public.pinos_juntados j on j.removido = c.id where c.id_hubspot = q.deal_id order by c.is_archived nulls first limit 1),
      q.hs_modificado_em, now(),
      q.churn_motivo_macro, q.churn_motivo_micro, q.churn_motivo_texto, q.churn_setor, q.plano, q.assinatura, q.mrr
    from q
    on conflict (deal_id) do update set
      nome = excluded.nome, pipeline = excluded.pipeline, etapa_id = excluded.etapa_id, etapa = excluded.etapa,
      situacao = excluded.situacao, dono_cs_owner_id = excluded.dono_cs_owner_id, ultima_comanda = excluded.ultima_comanda,
      ultima_comanda_takeat = excluded.ultima_comanda_takeat, ultima_comanda_integracoes = excluded.ultima_comanda_integracoes,
      comandas_total = excluded.comandas_total, faturamento_mes0 = excluded.faturamento_mes0,
      faturamento_mes1 = excluded.faturamento_mes1, faturamento_mes2 = excluded.faturamento_mes2,
      faturamento_mes3 = excluded.faturamento_mes3, variacao_bimestre = excluded.variacao_bimestre,
      cancelamento_pedido = excluded.cancelamento_pedido, ultimo_caixa = excluded.ultimo_caixa,
      ultima_cobranca = excluded.ultima_cobranca, cnpj = excluded.cnpj, celular = excluded.celular,
      logradouro = excluded.logradouro, numero = excluded.numero, bairro = excluded.bairro, cidade = excluded.cidade,
      estado = excluded.estado, cep = excluded.cep, latitude = excluded.latitude, longitude = excluded.longitude,
      em_queda = excluded.em_queda, motivo_queda = excluded.motivo_queda, client_id = coalesce(excluded.client_id, t.client_id),
      hs_modificado_em = excluded.hs_modificado_em, sincronizado_em = now(),
      churn_motivo_macro = excluded.churn_motivo_macro, churn_motivo_micro = excluded.churn_motivo_micro,
      churn_motivo_texto = excluded.churn_motivo_texto, churn_setor = excluded.churn_setor,
      plano = excluded.plano, assinatura = excluded.assinatura, mrr = excluded.mrr
    returning 1
  ), foto as (
    insert into public.clientes_takeat_dia (deal_id, dia, situacao, ultima_comanda, comandas_total, faturamento_mes0, faturamento_mes1, variacao_bimestre)
    select q.deal_id, (now() at time zone 'America/Sao_Paulo')::date, q.situacao, q.ultima_comanda, q.comandas_total,
           q.faturamento_mes0, q.faturamento_mes1, q.variacao_bimestre
    from q
    on conflict (deal_id, dia) do update set situacao = excluded.situacao, ultima_comanda = excluded.ultima_comanda,
      comandas_total = excluded.comandas_total, faturamento_mes0 = excluded.faturamento_mes0,
      faturamento_mes1 = excluded.faturamento_mes1, variacao_bimestre = excluded.variacao_bimestre
    returning 1
  )
  select (select count(*) from up) + (select count(*) from foto) into v_pinos;

  -- 2º passo (0304): os pinos, já com a tabela atualizada
  with lote as (
    select x.deal_id from jsonb_to_recordset(p_rows) as x(deal_id text) where x.deal_id is not null
  ), tocados as (
    select c.id from public.clients c
     where c.id_hubspot in (select deal_id from lote)
        or c.id in (select t.client_id from public.clientes_takeat t where t.deal_id in (select deal_id from lote))
  ), cand as (
    select c.id as pino, t.*,
           row_number() over (partition by c.id
             order by case t.situacao when 'ativo' then 0 when 'em_risco' then 1 else 2 end,
                      t.ultima_comanda desc nulls last, t.hs_modificado_em desc nulls last, t.deal_id desc) as rk
      from public.clients c
      join public.clientes_takeat t on (t.client_id = c.id or t.deal_id = c.id_hubspot)
     where c.id in (select id from tocados)
  ), v as (
    select * from cand where rk = 1
  ), pinos as (
    update public.clients c set
      hs_ultima_comanda_em = v.ultima_comanda,
      hs_cancelamento_solicitado_em = v.cancelamento_pedido,
      hs_qtd_comandas = v.comandas_total,
      hs_etapa_uso = v.etapa,
      hs_situacao = case when v.situacao = 'ex' then 'churn' else 'ativo' end,
      hs_churn_motivo_macro = case when v.situacao = 'ex' then v.churn_motivo_macro end,
      hs_churn_motivo_micro = case when v.situacao = 'ex' then v.churn_motivo_micro end,
      hs_churn_motivo_texto = case when v.situacao = 'ex' then v.churn_motivo_texto end,
      hs_churn_setor = case when v.situacao = 'ex' then v.churn_setor end,
      hs_plano = v.plano,
      hs_assinatura = v.assinatura,
      hs_uso_sincronizado_em = now()
    from v
    where c.id = v.pino
      and (c.hs_ultima_comanda_em is distinct from v.ultima_comanda
        or c.hs_cancelamento_solicitado_em is distinct from v.cancelamento_pedido
        or c.hs_qtd_comandas is distinct from v.comandas_total
        or c.hs_etapa_uso is distinct from v.etapa
        or c.hs_situacao is distinct from (case when v.situacao = 'ex' then 'churn' else 'ativo' end)
        or c.hs_churn_motivo_macro is distinct from (case when v.situacao = 'ex' then v.churn_motivo_macro end)
        or c.hs_churn_motivo_micro is distinct from (case when v.situacao = 'ex' then v.churn_motivo_micro end)
        or c.hs_churn_motivo_texto is distinct from (case when v.situacao = 'ex' then v.churn_motivo_texto end)
        or c.hs_churn_setor is distinct from (case when v.situacao = 'ex' then v.churn_setor end)
        or c.hs_plano is distinct from v.plano
        or c.hs_assinatura is distinct from v.assinatura)
    returning 1
  )
  select count(*) into v_pinos from pinos;
  return v_pinos;
end;
$function$;

-- Acerto único (aplicado em 07/12/26, 10 pinos: os 5 acima e 5 ex-clientes com dois negócios
-- em Churn) — só os pinos que têm mais de um negócio, mesma regra do 2º passo.
with multi as (select client_id from public.clientes_takeat where client_id is not null group by 1 having count(*) > 1),
cand as (
  select c.id as pino, t.*,
         row_number() over (partition by c.id
           order by case t.situacao when 'ativo' then 0 when 'em_risco' then 1 else 2 end,
                    t.ultima_comanda desc nulls last, t.hs_modificado_em desc nulls last, t.deal_id desc) as rk
    from public.clients c
    join public.clientes_takeat t on t.client_id = c.id
   where c.id in (select client_id from multi)
), v as (select * from cand where rk = 1)
update public.clients c set
  hs_ultima_comanda_em = v.ultima_comanda,
  hs_cancelamento_solicitado_em = v.cancelamento_pedido,
  hs_qtd_comandas = v.comandas_total,
  hs_etapa_uso = v.etapa,
  hs_situacao = case when v.situacao = 'ex' then 'churn' else 'ativo' end,
  hs_churn_motivo_macro = case when v.situacao = 'ex' then v.churn_motivo_macro end,
  hs_churn_motivo_micro = case when v.situacao = 'ex' then v.churn_motivo_micro end,
  hs_churn_motivo_texto = case when v.situacao = 'ex' then v.churn_motivo_texto end,
  hs_churn_setor = case when v.situacao = 'ex' then v.churn_setor end,
  hs_plano = v.plano,
  hs_assinatura = v.assinatura,
  hs_uso_sincronizado_em = now()
from v
where c.id = v.pino
  and (c.hs_ultima_comanda_em::date is distinct from v.ultima_comanda
    or c.hs_cancelamento_solicitado_em is distinct from v.cancelamento_pedido
    or c.hs_qtd_comandas is distinct from v.comandas_total
    or c.hs_etapa_uso is distinct from v.etapa
    or c.hs_situacao is distinct from (case when v.situacao = 'ex' then 'churn' else 'ativo' end)
    or c.hs_plano is distinct from v.plano
    or c.hs_assinatura is distinct from v.assinatura);
