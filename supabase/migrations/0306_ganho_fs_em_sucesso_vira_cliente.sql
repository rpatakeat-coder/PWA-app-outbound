-- 0306 (07/12/26, ok do Julyan: "Sim, vira Cliente")
-- A venda do Field (pino ganho_fs) vale até o fim do onboarding. Quando o negócio do
-- restaurante chega ao pipeline Sucesso, o pino passa a "cliente". Antes nunca passava:
-- 12 restaurantes em Saudável/Engajamento/Risco/Acompanhamento 90D seguiam "Ganho - Field
-- Sales". Os que ainda estão no Onboarding continuam ganho_fs e mudam sozinhos depois.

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
  -- 0306: venda do Field que chegou ao Sucesso vira cliente
  if (v_de in ('cliente', 'churn') and v_de <> v_para)
     or (v_de = 'lead' and v_para = 'cliente')
     or (v_de = 'ganho_fs' and v_para = 'churn')
     or (v_de = 'ganho_fs' and v_para = 'cliente' and new.pipeline = 'Sucesso') then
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

-- Acerto de hoje: relê (sem mudar dado) os negócios vivos em Sucesso cujo pino é ganho_fs
update public.clientes_takeat t set situacao = t.situacao
  from public.clients c
 where c.id = t.client_id and c.status = 'ganho_fs'
   and t.pipeline = 'Sucesso' and t.situacao in ('ativo', 'em_risco');
