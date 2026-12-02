-- 0297 · O histórico de etapa aceita o ex-cliente em reativação e a venda fechada (02/12/26)
--
-- SINTOMA (medido em 02/12/26, registro do banco): seis recusas no dia em client_stage_changes, com
-- "Mudança de etapa não se aplica a registro com status churn / ganho_fs". Ninguém ficou travado: a etapa
-- entrou no HubSpot. O que se perdia era a LINHA DO HISTÓRICO do cartão, e calada (o app só escreve no
-- console). Oito ex-clientes em Prospecção mexidos no dia estavam com o histórico vazio.
--
-- CAUSA: a trava guard_stage_change_only_for_lead (0047, agosto) nasceu para um caso só: o check-in num
-- CLIENTE empurrava o negócio dele de volta para "Visita". Ela recusa toda mudança de etapa de quem não é
-- 'lead'. Desde então dois caminhos legítimos passaram a mexer na etapa de quem não é lead:
--   · o EX-CLIENTE EM REATIVAÇÃO (30/11/26): status 'churn' com negócio reaberto, que volta a andar no funil;
--   · a VENDA FECHADA (status 'ganho_fs') seguindo para "Enviado Onboarding".
-- Os dois gravam pelo app (ficha, App.tsx aplicarEtapaNoLead) e pelo Cockpit (quadro do Meu funil).
--
-- O QUE MUDA: a trava passa a aceitar 'churn' e 'ganho_fs', MENOS quando a linha é a do movimento automático
-- do check-in (sub_values.origem = 'check_in_visita'), que é exatamente o defeito de agosto e segue recusado.
-- Cliente ativo ('cliente') e qualquer outro status seguem recusados, como antes. Lead segue aceito.
--
-- QUEM LÊ ESTA TABELA (conferido antes de aplicar): o histórico do cartão no app; gestor_nomes_dos_clientes
-- (só nomes); _calc_gestor_v4_leituras (só leads da base de prospecção); sincronizar_pontos (a data em que o
-- negócio entrou em Demo). Já existem 151 linhas de 'ganho_fs' e 28 de 'cliente' na tabela, de quando esses
-- registros eram lead: nenhuma leitura passa a ver um tipo de linha que não via. Em sincronizar_pontos, o
-- negócio de reativação passa a ter a data de entrada em Demo, como qualquer outro (a regra não muda).
--
-- Só a função da trava; nenhuma tabela, coluna, política ou dado. O gatilho é o mesmo.
-- Como desfazer: reaplicar a função da 0047 (recusa tudo que não é 'lead').

create or replace function public.guard_stage_change_only_for_lead()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  select status into v_status from public.clients where id = new.client_id;

  -- registro inexistente: deixa passar (a FK cuida disso)
  if v_status is null or v_status = 'lead' then
    return new;
  end if;

  -- ex-cliente em reativação e venda fechada: o negócio anda no funil e o histórico registra.
  -- O movimento automático do check-in continua fora: visita em quem não é lead é pós-venda.
  if v_status in ('churn', 'ganho_fs') and coalesce(new.sub_values ->> 'origem', '') <> 'check_in_visita' then
    return new;
  end if;

  raise exception
    'Mudança de etapa não se aplica a registro com status "%" — etapa de funil só existe para lead, ex-cliente em reativação e venda fechada. Visita em cliente é pós-venda e não move o deal no HubSpot.',
    v_status
    using errcode = 'P0001';
end;
$$;
