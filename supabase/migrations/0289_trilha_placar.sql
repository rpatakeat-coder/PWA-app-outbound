-- Placar da turma na trilha de entrada (01/12/2026): o novato vê os pontos dos colegas.
-- Devolve só nome e totais (pontos, etapas, marcos) de quem tem linha em trilha_progresso;
-- a resposta de cada pergunta e as marcas do líder continuam só com a pessoa e o gestor.
create or replace function public.trilha_placar()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return jsonb_build_object('erro', 'sem sessão');
  end if;
  if not exists (select 1 from public.equipe_cockpit e where e.profile_id = auth.uid() and e.ativo) then
    return jsonb_build_object('erro', 'fora da equipe');
  end if;
  return jsonb_build_object('turma', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'nome', coalesce(e.nome, p.full_name),
             'eu', t.pessoa = auth.uid(),
             'pontos', (select coalesce(sum(case when jsonb_typeof(v.value -> 'pts') = 'number' then (v.value ->> 'pts')::numeric else 0 end), 0)
                          from jsonb_each(t.feitas) v)
                       + 100 * (select count(*) from jsonb_object_keys(t.marcos)),
             'etapas', (select count(*) from jsonb_object_keys(t.feitas)),
             'marcos', (select count(*) from jsonb_object_keys(t.marcos)))), '[]'::jsonb)
      from public.trilha_progresso t
      join public.profiles p on p.id = t.pessoa
      left join public.equipe_cockpit e on e.profile_id = t.pessoa
     where jsonb_typeof(t.feitas) = 'object' and jsonb_typeof(t.marcos) = 'object'));
end;
$function$;
revoke all on function public.trilha_placar() from public, anon;
grant execute on function public.trilha_placar() to authenticated, service_role;
