-- 0296 · Território, a semana de cada pessoa: as portas ganham ponto no mapa, e uma leitura serve vários bairros
--
-- A tela nova do Território (cockpit, 02/12/26) mostra, para cada pessoa, os dois bairros da semana e as duas portas
-- mais próximas de cliente nosso. Ao clicar num bairro, o mapa aproxima e desenha cada porta com o cliente ao lado.
-- Para isso faltavam duas coisas:
--   · o PONTO de cada porta e o do cliente de referência (a lista só trazia nome, endereço e metros);
--   · UMA leitura para os bairros da tela (eram até 20 chamadas a territorio_referencias_lista, uma por bairro).
--
-- O que muda:
--   · _territorio_ref_calc(): o MESMO cálculo da 0292 (mesmas regras, mesma ordem, mesmas contas); cada item passa a
--     levar la/lo (a porta) e rla/rlo (o cliente mais perto), com 5 casas (1 metro). Nada mais muda.
--   · territorio_referencias_varias(p_ks text[]): devolve as listas de até 40 bairros de uma vez, do que já está
--     guardado (territorio_resumo_cache, chave 'ref'). Só leitura; só o gestor.
--
-- LEVE: nenhuma tabela nova, nenhum índice, nenhum cron. O guardado cresce quatro números por porta (cerca de 800
-- portas). A linha guardada é recalculada aqui uma vez, para os itens já saírem com o ponto.
-- Como desfazer: reaplicar a 0292 (o cálculo sem os pontos) e apagar territorio_referencias_varias.

create or replace function public._territorio_ref_calc()
 returns jsonb language sql stable security definer set search_path = public, pg_temp as
$$
  with cli_bruto as (
    -- o ponto do cliente é o do PINO do mapa (clients, ligado por client_id) quando ele não é aproximado; a
    -- coordenada de clientes_takeat é, em boa parte, o centro da cidade (medido: 71 contas perto no ES por ela,
    -- 291 pelo pino). Sem pino exato, vale a de clientes_takeat, e o filtro de centro abaixo tira o que for centro.
    select t.nome,
           coalesce(case when c.latitude is not null and not coalesce(c.geo_approximate, false) then c.latitude::double precision end, t.latitude::double precision) as la,
           coalesce(case when c.latitude is not null and not coalesce(c.geo_approximate, false) then c.longitude::double precision end, t.longitude::double precision) as lo
      from public.clientes_takeat t
      left join public.clients c on c.id = t.client_id
     where t.situacao in ('ativo', 'em_risco')
  ), centro_cli as (
    select round(la::numeric, 4) as la, round(lo::numeric, 4) as lo
      from cli_bruto where la is not null and la <> 0
     group by 1, 2 having count(*) >= 4
  ), cli as (
    select b.nome, b.la, b.lo
      from cli_bruto b
     where b.la is not null and b.la <> 0
       and not exists (select 1 from centro_cli c where c.la = round(b.la::numeric, 4) and c.lo = round(b.lo::numeric, 4))
  ), centro_lp as (
    select round(l.lat::numeric, 4) as la, round(l.lng::numeric, 4) as lo
      from public.leads_prospeccao l
     where l.status in ('pendente', 'atribuido') and l.lat is not null
     group by 1, 2 having count(*) >= 4
  ), lp as (
    select l.id, l.nome, l.endereco, l.fonte, l.nota, l.telefone, l.responsavel_owner_id as dono,
           l.lat::double precision as la, l.lng::double precision as lo,
           public._territorio_praca(l.cidade) as pk, public._territorio_chave(l.cidade) as km, public._territorio_chave(l.bairro) as kb
      from public.leads_prospeccao l
     where l.status in ('pendente', 'atribuido') and l.lat is not null and l.lat <> 0
       and not exists (select 1 from centro_lp c where c.la = round(l.lat::numeric, 4) and c.lo = round(l.lng::numeric, 4))
  ), perto as (
    select lp.*, n.ref, n.d, n.rla, n.rlo
      from lp
      cross join lateral (
        select c.nome as ref, c.la as rla, c.lo as rlo,
               sqrt(power((c.la - lp.la) * 111320, 2) + power((c.lo - lp.lo) * 111320 * cos(radians(lp.la)), 2)) as d
          from cli c
         where c.la between lp.la - 0.0046 and lp.la + 0.0046 and c.lo between lp.lo - 0.0050 and lp.lo + 0.0050
         order by 4 limit 1
      ) n
     where lp.pk in ('rj', 'sp', 'vv') and n.d <= 500
       -- a conta que É um cliente ativo fica de fora (medido em 02/12: Mandacaru Gastrobar, Cabana da Orla, "Seu Quinto
       -- Botequim" × "Seu Quinto"): a mesma primeira palavra não genérica, ou o nome que começa igual, com qualquer
       -- cliente a até 150 m. O vizinho no mesmo prédio com OUTRO nome fica: é conta boa (a base foi limpa na 0293).
       and not exists (select 1 from cli c2
                        where c2.la between lp.la - 0.0014 and lp.la + 0.0014 and c2.lo between lp.lo - 0.0015 and lp.lo + 0.0015
                          and ((length(split_part(public._territorio_chave(lp.nome), ' ', 1)) >= 4
                                and split_part(public._territorio_chave(lp.nome), ' ', 1) not in ('restaurante', 'churrascaria', 'pizzaria', 'lanchonete', 'hamburgueria', 'padaria', 'cafeteria', 'quiosque', 'cantina')
                                and split_part(public._territorio_chave(lp.nome), ' ', 1) = split_part(public._territorio_chave(c2.nome), ' ', 1))
                            or (length(public._territorio_chave(c2.nome)) >= 5 and length(public._territorio_chave(lp.nome)) >= 5
                                and (public._territorio_chave(lp.nome) like public._territorio_chave(c2.nome) || '%'
                                     or public._territorio_chave(c2.nome) like public._territorio_chave(lp.nome) || '%'))))
  ), g as (
    select pk || '|' || km || '|' || kb as k,
           count(*) filter (where d <= 200) as n200, count(*) as n500,
           jsonb_agg(jsonb_build_object('nome', nome, 'endereco', endereco, 'fonte', fonte, 'nota', nota, 'tel', telefone,
                     'dono', dono, 'm', (round(d / 10) * 10)::int, 'ref', ref,
                     'la', round(la::numeric, 5), 'lo', round(lo::numeric, 5), 'rla', round(rla::numeric, 5), 'rlo', round(rlo::numeric, 5)) order by d, nome) as itens
      from perto
     where kb <> ''
     group by 1
  )
  select jsonb_build_object(
    'lido_em', now(),
    'sem_bairro', (select count(*) from perto where kb = ''),
    'bairros', coalesce((select jsonb_agg(jsonb_build_array(k, n200, n500) order by n500 desc, k) from g), '[]'::jsonb),
    'itens', coalesce((select jsonb_object_agg(k, itens) from g), '{}'::jsonb))
$$;

create or replace function public.territorio_referencias_varias(p_ks text[])
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o território' using errcode = '42501'; end if;
  if p_ks is null or coalesce(array_length(p_ks, 1), 0) = 0 then return jsonb_build_object('itens', '{}'::jsonb); end if;
  if array_length(p_ks, 1) > 40 then raise exception 'no máximo 40 bairros por leitura' using errcode = '22023'; end if;
  v := public._territorio_ref_guardado();
  return jsonb_build_object('lido_em', v -> 'lido_em',
    'itens', coalesce((select jsonb_object_agg(k, coalesce(v -> 'itens' -> k, '[]'::jsonb)) from (select distinct unnest(p_ks) as k) s), '{}'::jsonb));
end;
$$;

-- recriar função no schema public devolve execute ao anon: revoga de public e anon, dá a quem está logado
revoke all on function public._territorio_ref_calc() from public, anon, authenticated;
revoke all on function public.territorio_referencias_varias(text[]) from public, anon;
grant execute on function public.territorio_referencias_varias(text[]) to authenticated;

-- o guardado é refeito agora, para as portas já saírem com o ponto (o cron de hora em hora faz o mesmo depois)
insert into public.territorio_resumo_cache (praca, conteudo, gerado_em) values ('ref', public._territorio_ref_calc(), now())
on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
