-- 0308 · A GARANTIA DE NOVATO NA COMISSÃO (07/12/26, Julyan, com o print da planilha de novembro)
-- A folha de comissão do Cockpit (aba Pessoas › Comissão) paga o maior entre a tabela de faixas e a garantia
-- de novato do mês. A garantia é remuneração de cada pessoa: NÃO mora em repositório (os dois são públicos).
-- Mora em cockpit_config, chave 'comissao_garantias', formato { "AAAA-MM": { "<owner_id do HubSpot>": valor } }.
-- cockpit_config tem RLS ligado e nenhuma política: só esta função (security definer) lê.
--   · gestor do Cockpit (eh_gestor_cockpit) ou admin do Field: recebe tudo;
--   · executivo: recebe só a linha dele, em cada mês;
--   · anon: sem acesso.
-- Os valores entram por fora deste arquivo (insert na chave), nunca no git.

create or replace function public.comissao_garantias()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_tudo jsonb;
  v_eu text;
begin
  if auth.uid() is null then
    return '{}'::jsonb;
  end if;
  select c.conteudo into v_tudo from public.cockpit_config c where c.chave = 'comissao_garantias';
  v_tudo := coalesce(v_tudo, '{}'::jsonb);
  if (select public.eh_gestor_cockpit()) then
    return v_tudo;
  end if;
  select p.id_hubspot::text into v_eu from public.profiles p where p.id = auth.uid();
  if v_eu is null then
    return '{}'::jsonb;
  end if;
  return coalesce((
    select jsonb_object_agg(m.key, jsonb_build_object(v_eu, m.value -> v_eu))
      from jsonb_each(v_tudo) m
     where m.value ? v_eu
  ), '{}'::jsonb);
end $$;

revoke all on function public.comissao_garantias() from public;
revoke all on function public.comissao_garantias() from anon;
grant execute on function public.comissao_garantias() to authenticated;
