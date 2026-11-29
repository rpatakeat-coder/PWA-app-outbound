-- 0282 — Trilha de entrada: o lider registra os tres role-plays do novato (Julyan, 29/11/26: "Sim, fechar").
-- A trilha mandava fazer tres simulacoes com o lider (o pitch, a descoberta da dor, uma objecao) e ninguem
-- registrava se aconteceram. Agora quem e gestor no Cockpit marca, e o novato ve na propria trilha.
alter table public.trilha_progresso add column if not exists lider jsonb not null default '{}'::jsonb;
comment on column public.trilha_progresso.lider is '{ roleplay: { pitch | dor | objecao: { em, por } } } · so o gestor escreve, por trilha_roleplay';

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
    'eu', (select jsonb_build_object('feitas', t.feitas, 'marcos', t.marcos, 'lider', t.lider)
             from public.trilha_progresso t where t.pessoa = auth.uid()),
    'time', case when coalesce((select public.eh_gestor_cockpit()), false) then (
      select coalesce(jsonb_agg(jsonb_build_object(
               'ownerId', p.id_hubspot, 'nome', coalesce(e.nome, p.full_name),
               'feitas', t.feitas, 'marcos', t.marcos, 'lider', t.lider, 'atualizadoEm', t.atualizado_em)
             order by coalesce(e.nome, p.full_name)), '[]'::jsonb)
        from public.trilha_progresso t
        join public.profiles p on p.id = t.pessoa
        left join public.equipe_cockpit e on e.profile_id = t.pessoa) end);
end;
$function$;

create or replace function public.trilha_roleplay(p_owner text, p_qual text, p_feito boolean)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_pessoa uuid;
  v_por text;
  v_rp jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('erro', 'sem sessão');
  end if;
  if not coalesce((select public.eh_gestor_cockpit()), false) then
    return jsonb_build_object('erro', 'só o gestor marca');
  end if;
  if p_qual is null or p_qual not in ('pitch', 'dor', 'objecao') or p_feito is null then
    return jsonb_build_object('erro', 'formato');
  end if;
  select p.id into v_pessoa from public.profiles p where p.id_hubspot::text = p_owner limit 1;
  if v_pessoa is null then
    return jsonb_build_object('erro', 'pessoa não encontrada');
  end if;
  select coalesce(e.nome, p.full_name) into v_por
    from public.profiles p left join public.equipe_cockpit e on e.profile_id = p.id where p.id = auth.uid();
  insert into public.trilha_progresso (pessoa) values (v_pessoa) on conflict (pessoa) do nothing;
  select coalesce(t.lider -> 'roleplay', '{}'::jsonb) into v_rp from public.trilha_progresso t where t.pessoa = v_pessoa;
  if p_feito then
    v_rp := v_rp || jsonb_build_object(p_qual, jsonb_build_object('em', now(), 'por', coalesce(v_por, '')));
  else
    v_rp := v_rp - p_qual;
  end if;
  -- o campo lider e montado inteiro: jsonb_set nao cria o nivel do meio
  update public.trilha_progresso t
     set lider = t.lider || jsonb_build_object('roleplay', v_rp)
   where t.pessoa = v_pessoa;
  return jsonb_build_object('ok', true, 'roleplay', v_rp);
end;
$function$;

revoke all on function public.trilha_ler() from anon, public;
revoke all on function public.trilha_roleplay(text, text, boolean) from anon, public;
grant execute on function public.trilha_ler() to authenticated;
grant execute on function public.trilha_roleplay(text, text, boolean) to authenticated;
