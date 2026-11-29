-- 0281 — Trilha de entrada: tira o que ninguem le (auditoria de 29/11/26, Julyan: "quero nada morto").
-- trilha_ler devolvia gestor, lidoEm, eu.atualizadoEm, time[].pessoa e time[].criadoEm; a tela so usa
-- eu.feitas, eu.marcos e, do time, ownerId, nome, feitas, marcos e atualizadoEm. A coluna criado_em so
-- existia para o criadoEm. Tabela com 0 linhas no momento da mudanca.
create or replace function public.trilha_ler()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return jsonb_build_object('erro', 'sem sessão');
  end if;
  return jsonb_build_object(
    'eu', (select jsonb_build_object('feitas', t.feitas, 'marcos', t.marcos)
             from public.trilha_progresso t where t.pessoa = auth.uid()),
    'time', case when coalesce((select public.eh_gestor_cockpit()), false) then (
      select coalesce(jsonb_agg(jsonb_build_object(
               'ownerId', p.id_hubspot, 'nome', coalesce(e.nome, p.full_name),
               'feitas', t.feitas, 'marcos', t.marcos, 'atualizadoEm', t.atualizado_em)
             order by coalesce(e.nome, p.full_name)), '[]'::jsonb)
        from public.trilha_progresso t
        join public.profiles p on p.id = t.pessoa
        left join public.equipe_cockpit e on e.profile_id = t.pessoa) end);
end;
$function$;

alter table public.trilha_progresso drop column if exists criado_em;

revoke all on function public.trilha_ler() from anon, public;
grant execute on function public.trilha_ler() to authenticated;
