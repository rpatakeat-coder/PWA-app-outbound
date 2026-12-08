-- 0309 (08/12/26): o faturamento do mês de cada cliente e ex-cliente, com o mês escrito.
--
-- Pedido do Julyan: "o faturamento mensal de cada cliente, sempre colocando o último mês
-- de referência, nos clientes e ex-clientes". O número já vinha (faturamento_a do negócio
-- = faturamento_mes1), mas sem o mês. Medido em 08/12:
--   - o sistema da Takeat só troca o faturamento_a nos dias 1 e 2 de cada mês (7.599
--     trocas desde 27/09, nenhuma em outro dia): o número é o do mês ANTERIOR à troca;
--   - quem sai (ex) ou para de usar congela: o número fica o do mês antes da saída. Escrever
--     "nov/26" num ex-cliente de 2024 seria mentira.
-- Então o mês de referência = o mês anterior ao da última troca do número.
--   - todo dia: se o número mudou nesta rodada, a referência vira o mês passado;
--   - quem não tem referência (congelado antes de 27/09, negócio novo) recebe a data da
--     última troca pelo histórico da propriedade no HubSpot (clientes-sync, faturamento_ref);
--   - o resto, aqui mesmo, pela foto diária (clientes_takeat_dia).
-- O pino recebe hs_faturamento e hs_faturamento_ref no 2º passo (o negócio que vence, 0304).
--
-- Troca sobre a definição viva, como na 0277: cada ponto casa exatamente uma vez, senão
-- aborta sem mudar nada.

alter table public.clientes_takeat add column if not exists faturamento_ref date;
comment on column public.clientes_takeat.faturamento_ref is
  '1º dia do mês a que faturamento_mes1 se refere (o mês anterior à última troca do número). 0309.';
alter table public.clients add column if not exists hs_faturamento numeric;
alter table public.clients add column if not exists hs_faturamento_ref date;
comment on column public.clients.hs_faturamento is 'Faturamento do restaurante no mês hs_faturamento_ref (faturamento_a do negócio que vence, clientes-sync). 0309.';
comment on column public.clients.hs_faturamento_ref is '1º dia do mês de hs_faturamento. 0309.';

do $migr$
declare
  v_def text;
  v_novo text;
  trocas text[][] := array[
    array[E'plano text, assinatura text, mrr numeric)\n    where x.deal_id',
          E'plano text, assinatura text, mrr numeric, faturamento_ref date)\n    where x.deal_id'],
    array[E'churn_setor, plano, assinatura, mrr)\n    select q.deal_id',
          E'churn_setor, plano, assinatura, mrr, faturamento_ref)\n    select q.deal_id'],
    array[E'q.churn_setor, q.plano, q.assinatura, q.mrr\n    from q',
          E'q.churn_setor, q.plano, q.assinatura, q.mrr,\n      case when q.faturamento_mes1 is not null then q.faturamento_ref end\n    from q'],
    array[E'plano = excluded.plano, assinatura = excluded.assinatura, mrr = excluded.mrr\n    returning 1',
          E'plano = excluded.plano, assinatura = excluded.assinatura, mrr = excluded.mrr,\n'
       || E'      faturamento_ref = case\n'
       || E'        when excluded.faturamento_mes1 is null then null\n'
       || E'        when t.faturamento_mes1 is distinct from excluded.faturamento_mes1\n'
       || E'          then (date_trunc(''month'', now() at time zone ''America/Sao_Paulo'') - interval ''1 month'')::date\n'
       || E'        else coalesce(t.faturamento_ref, excluded.faturamento_ref) end\n'
       || E'    returning 1'],
    array[E'hs_assinatura = v.assinatura,\n      hs_uso_sincronizado_em = now()',
          E'hs_assinatura = v.assinatura,\n      hs_faturamento = v.faturamento_mes1,\n      hs_faturamento_ref = v.faturamento_ref,\n      hs_uso_sincronizado_em = now()'],
    array[E'or c.hs_assinatura is distinct from v.assinatura)\n    returning 1',
          E'or c.hs_assinatura is distinct from v.assinatura\n        or c.hs_faturamento is distinct from v.faturamento_mes1\n        or c.hs_faturamento_ref is distinct from v.faturamento_ref)\n    returning 1']
  ];
  i int;
  n int;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p
   where p.oid = 'public.gravar_clientes_takeat(jsonb)'::regprocedure;
  if strpos(v_def, 'faturamento_ref date') > 0 then
    raise notice '0309: gravar_clientes_takeat já grava faturamento_ref; nada a fazer';
    return;
  end if;
  insert into arquivo.copias (origem, conteudo) values ('gravar_clientes_takeat antes da 0309', to_jsonb(v_def));
  v_novo := v_def;
  for i in 1 .. array_length(trocas, 1) loop
    n := (length(v_novo) - length(replace(v_novo, trocas[i][1], ''))) / length(trocas[i][1]);
    if n <> 1 then
      raise exception '0309: o ponto % casou % vezes (esperado 1); nada mudou', i, n;
    end if;
    v_novo := replace(v_novo, trocas[i][1], trocas[i][2]);
  end loop;
  execute v_novo;
end
$migr$;

revoke all on function public.gravar_clientes_takeat(jsonb) from public, anon, authenticated;

-- Referência de quem teve o número trocado desde 27/09 (a foto diária guarda a troca).
with h as (
  select deal_id, dia, faturamento_mes1,
         lag(faturamento_mes1) over (partition by deal_id order by dia) as ant,
         row_number() over (partition by deal_id order by dia) as n
    from public.clientes_takeat_dia
), ult as (
  select deal_id, max(dia) as dia from h
   where n > 1 and faturamento_mes1 is distinct from ant
   group by deal_id
)
update public.clientes_takeat t
   set faturamento_ref = (date_trunc('month', ult.dia) - interval '1 month')::date
  from ult
 where t.deal_id = ult.deal_id and t.faturamento_mes1 is not null and t.faturamento_ref is null;
