-- 0305 (auditoria de 07/12/26, ok do Julyan: "quero tudo perfeito")
--
-- 1) Pino ganho_fs de restaurante que cancelou ficava "Ganho - Field Sales" para sempre.
--    O gatilho pino_segue_situacao só trocava cliente/churn (e lead → cliente). Caso real:
--    Guté Padaria e Confeitaria (negócio de Sucesso em Churn, última comanda 20/10) seguia
--    como ganho no mapa. Agora ganho_fs → churn quando o negócio vira ex e não há outro
--    negócio vivo no mesmo pino (a regra da 0276 continua valendo). ganho_fs → cliente
--    NÃO muda aqui: segue como estava.
--
-- 2) O clientes-sync não apagava negócio que sumiu do HubSpot (apagado ou mudado de
--    pipeline): a linha ficava "ativo" para sempre. Caso real: Padella Pizza e Pasta
--    (68925307904), apagado no HubSpot em 03/12. Agora, ao fechar cada rodada sem erro,
--    sai da tabela o negócio que a rodada não releu. Trava: só apaga se a rodada leu pelo
--    menos 98% da tabela e se forem no máximo 50 linhas — rodada pela metade não apaga nada.
--    A foto diária (clientes_takeat_dia) fica, é histórico.

create or replace function public.pino_segue_situacao()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_para text; v_de text; v_emp text;
begin
  if new.client_id is null or new.situacao not in ('ativo', 'em_risco', 'ex') then return new; end if;
  v_para := case when new.situacao = 'ex' then 'churn' else 'cliente' end;
  -- 0276: o negócio vivo do mesmo restaurante vence o antigo em Churn
  if v_para = 'churn' and exists (
       select 1 from public.clientes_takeat o
        where o.client_id = new.client_id and o.deal_id <> new.deal_id
          and o.situacao in ('ativo', 'em_risco')) then
    v_para := 'cliente';
  end if;
  select status, trim(coalesce(empresa, nome)) into v_de, v_emp from public.clients where id = new.client_id;
  -- 0189: lead ligado a um cliente ATIVO da Takeat vira cliente (o restaurante já é cliente)
  -- 0305: venda do Field (ganho_fs) que cancelou vira churn
  if (v_de in ('cliente', 'churn') and v_de <> v_para)
     or (v_de = 'lead' and v_para = 'cliente')
     or (v_de = 'ganho_fs' and v_para = 'churn') then
    update public.clients set status = v_para where id = new.client_id;
    insert into public.clientes_takeat_status_log (client_id, deal_id, de, para) values (new.client_id, new.deal_id, v_de, v_para);
  end if;
  if new.nome is not null and v_emp is not null and length(new.nome) > length(v_emp)
     and lower(right(trim(new.nome), length(v_emp) + 3)) = lower(' - ' || v_emp) then
    update public.clients
       set empresa = trim(new.nome),
           nome = case when trim(nome) = v_emp then trim(new.nome) else nome end
     where id = new.client_id;
  end if;
  return new;
end;
$function$;

create or replace function public.clientes_takeat_tira_sumidos()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_total integer; v_sumidos integer;
begin
  if new.erro is not null or coalesce(new.negocios, 0) = 0 then return new; end if;
  select count(*), count(*) filter (where sincronizado_em < new.rodou_em - interval '1 hour')
    into v_total, v_sumidos from public.clientes_takeat;
  if v_sumidos = 0 or v_sumidos > 50 or new.negocios < v_total * 0.98 then return new; end if;
  delete from public.clientes_takeat where sincronizado_em < new.rodou_em - interval '1 hour';
  return new;
end;
$function$;

revoke all on function public.clientes_takeat_tira_sumidos() from public, anon, authenticated;

drop trigger if exists clientes_takeat_tira_sumidos on public.clientes_takeat_rodadas;
create trigger clientes_takeat_tira_sumidos
  after insert on public.clientes_takeat_rodadas
  for each row execute function public.clientes_takeat_tira_sumidos();

-- Acerto dos dois casos de hoje
delete from public.clientes_takeat where deal_id = '68925307904';   -- Padella, apagado no HubSpot
update public.clientes_takeat set situacao = situacao where deal_id = '65762926121';  -- Guté → churn
