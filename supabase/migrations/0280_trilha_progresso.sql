-- 0280 — Progresso da trilha de entrada do novato (Julyan, 28/11/26: "Sim, criar").
--
-- A trilha do Cockpit (13 etapas e 4 marcos da rua) guardava o progresso so no navegador: trocar
-- de aparelho recomecava, e o gestor nao via o avanco de ninguem. Uma linha por novato, lida e
-- escrita so pelas duas funcoes abaixo. Sem policy de proposito: ninguem chega na tabela direto.

create table if not exists public.trilha_progresso (
  pessoa uuid primary key references public.profiles(id) on delete cascade,
  feitas jsonb not null default '{}'::jsonb,
  marcos jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.trilha_progresso enable row level security;
revoke all on table public.trilha_progresso from anon, authenticated;

comment on table public.trilha_progresso is 'Trilha de entrada do novato no Cockpit: etapas feitas e marcos da rua batidos. Uma linha por pessoa.';
comment on column public.trilha_progresso.feitas is '{ etapa: { em, pts, acertos, perguntas } }';
comment on column public.trilha_progresso.marcos is '{ visita | semana | demo | cliente: quando foi batido }';

create or replace function public.trilha_ler()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  v_gestor boolean := coalesce((select public.eh_gestor_cockpit()), false);
begin
  if auth.uid() is null then
    return jsonb_build_object('erro', 'sem sessão');
  end if;
  return jsonb_build_object(
    'gestor', v_gestor,
    'eu', (select jsonb_build_object('feitas', t.feitas, 'marcos', t.marcos, 'atualizadoEm', t.atualizado_em)
             from public.trilha_progresso t where t.pessoa = auth.uid()),
    'time', case when v_gestor then (
      select coalesce(jsonb_agg(jsonb_build_object(
               'pessoa', t.pessoa, 'ownerId', p.id_hubspot, 'nome', coalesce(e.nome, p.full_name),
               'feitas', t.feitas, 'marcos', t.marcos, 'criadoEm', t.criado_em, 'atualizadoEm', t.atualizado_em)
             order by coalesce(e.nome, p.full_name)), '[]'::jsonb)
        from public.trilha_progresso t
        join public.profiles p on p.id = t.pessoa
        left join public.equipe_cockpit e on e.profile_id = t.pessoa) end,
    'lidoEm', now());
end;
$function$;

create or replace function public.trilha_gravar(p_feitas jsonb, p_marcos jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return jsonb_build_object('erro', 'sem sessão');
  end if;
  if p_feitas is null or p_marcos is null
     or jsonb_typeof(p_feitas) <> 'object' or jsonb_typeof(p_marcos) <> 'object'
     or pg_column_size(p_feitas) > 20000 or pg_column_size(p_marcos) > 4000 then
    return jsonb_build_object('erro', 'formato');
  end if;
  insert into public.trilha_progresso (pessoa, feitas, marcos)
  values (auth.uid(), p_feitas, p_marcos)
  on conflict (pessoa) do update
    set feitas = public.trilha_progresso.feitas || excluded.feitas,   -- etapa feita nao se desfaz
        marcos = excluded.marcos || public.trilha_progresso.marcos,   -- marco batido guarda a 1a data
        atualizado_em = now();
  return jsonb_build_object('ok', true);
end;
$function$;

revoke all on function public.trilha_ler() from anon, public;
revoke all on function public.trilha_gravar(jsonb, jsonb) from anon, public;
grant execute on function public.trilha_ler() to authenticated;
grant execute on function public.trilha_gravar(jsonb, jsonb) to authenticated;
