-- 0310 · Cliente fora de território segue quem vendeu (decisão do Julyan, 09/12/26)
--
-- O Rodrigo vendeu as duas lojas da SA EXPRESS. A de Vitória já era dele pelo território.
-- A de Cachoeiro de Itapemirim ficava sem executivo: a cidade não tem dono, e
-- dono_do_territorio devolve nulo. Pergunta ao Julyan: "Cachoeiro do Rodrigo, cliente
-- segue quem vendeu ou deixar?". Resposta: "Cliente segue quem vendeu".
--
-- A regra: o território manda. Só quando ele não dá ninguém, o cliente fica com o
-- executivo ATIVO do time que ganhou o negócio no Field Sales. O pino `ganho_fs` tem o
-- mesmo nome e fica na mesma cidade (nome e cidade normalizados, casamento exato).
-- Medido em 09/12: 3 clientes ganham dono. SA EXPRESS (Cachoeiro) vai ao Rodrigo; Di Florença
-- (São Bernardo) e Tominaga Sushi Bar (São Caetano) vão ao Sérgio. Nenhum cliente que já
-- tinha dono pelo território muda.

create or replace function public.vendedor_do_cliente(p_nome text, p_cidade text)
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select c.vendedor_id_hubspot
    from public.clients c
    join public.profiles p on p.id_hubspot = c.vendedor_id_hubspot
    join public.equipe_cockpit e on e.profile_id = p.id
   where c.status = 'ganho_fs'
     and e.ativo and not coalesce(e.so_acesso, false)
     and public.lugar_normalizado(coalesce(c.empresa, c.nome)) = public.lugar_normalizado(p_nome)
     and public.lugar_normalizado(c.cidade) = public.lugar_normalizado(p_cidade)
   group by 1
   order by max(c.won_at) desc nulls last
   limit 1
$$;

revoke all on function public.vendedor_do_cliente(text, text) from public, anon;

create or replace function public.cliente_ganha_dono()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.executivo_owner_id := coalesce(
    public.dono_do_territorio(new.cidade, new.bairro),
    public.vendedor_do_cliente(new.nome, new.cidade));
  return new;
end;
$$;

-- Recalcula só quem está sem dono hoje (o gatilho roda a regra nova).
update public.clientes_takeat set executivo_owner_id = executivo_owner_id
 where executivo_owner_id is null
   and public.vendedor_do_cliente(nome, cidade) is not null;
