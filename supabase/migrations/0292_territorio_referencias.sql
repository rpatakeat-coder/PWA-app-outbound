-- 0292 · TERRITÓRIO · CONTAS PERTO DE QUEM JÁ É CLIENTE (02/12/26)
--
-- Por quê: Julyan, 02/12/26: "eu preciso de onde eles devam atacar e trabalhar, ao lado de referências nossas, as
-- sugestões de leads próximos, da Casa dos Dados, até do Google... por onde tem mais cliente, a Takeat é mais bem
-- vista e fica mais fácil pra eles venderem". Medido antes de escrever: 2.233 contas para prospectar com ponto no
-- mapa, 1.130 a até 500 m de um cliente ativo (ES 220 de 265).
--
-- O que entra (só leitura; nenhuma função existente muda):
--   · territorio_referencias()         — por bairro, quantas contas para prospectar ficam a até 200 m e a até 500 m
--                                         de um cliente ativo. Uma linha curta por bairro.
--   · territorio_referencias_lista(k)  — as contas de um bairro, da mais perto para a mais longe, com o cliente de
--                                         referência mais próximo. Só no clique.
--
-- As réguas:
--   · conta para prospectar = leads_prospeccao com status 'pendente' ou 'atribuido' e com ponto (ainda não virou
--                             negócio, não expirou, não está sem fit);
--   · referência            = clientes_takeat com situacao 'ativo' ou 'em_risco' (a mesma régua de cliente ativo
--                             do territorio_chao) e com ponto PRÓPRIO: a coordenada que se repete em 4 clientes ou
--                             mais é o centro da cidade no geocodificador, não um endereço, e fica de fora;
--   · a conta com a coordenada repetida em 4 contas ou mais também fica de fora, pelo mesmo motivo;
--   · a conta que É um cliente ativo (nome que começa igual ao de um cliente a até 150 m) fica de fora;
--   · a distância           = em linha reta, em metros, arredondada de 10 em 10;
--   · o bairro              = a MESMA chave do resumo e do chão ('praca|municipio|bairro'), pelas praças rj, sp e vv.
--
-- LEVE: o cálculo roda no máximo uma vez a cada 40 minutos e fica em territorio_resumo_cache (chave 'ref'), junto
-- com as listas; as duas funções públicas só leem o que está guardado. Não entra no cron: quem abre a aba paga o
-- cálculo uma vez (medido: a mesma junção por caixa de 500 m respondeu em menos de 1 s).
-- Tudo é security definer com checagem de gestor, como o resto do Território.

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
    select lp.*, n.ref, n.d
      from lp
      cross join lateral (
        select c.nome as ref,
               sqrt(power((c.la - lp.la) * 111320, 2) + power((c.lo - lp.lo) * 111320 * cos(radians(lp.la)), 2)) as d
          from cli c
         where c.la between lp.la - 0.0046 and lp.la + 0.0046 and c.lo between lp.lo - 0.0050 and lp.lo + 0.0050
         order by 2 limit 1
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
                     'dono', dono, 'm', (round(d / 10) * 10)::int, 'ref', ref) order by d, nome) as itens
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

create or replace function public._territorio_ref_guardado()
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  select c.conteudo into v from public.territorio_resumo_cache c where c.praca = 'ref' and c.gerado_em > now() - interval '40 minutes';
  if v is null then
    v := public._territorio_ref_calc();
    insert into public.territorio_resumo_cache (praca, conteudo, gerado_em) values ('ref', v, now())
    on conflict (praca) do update set conteudo = excluded.conteudo, gerado_em = excluded.gerado_em;
  end if;
  return v;
end;
$$;

create or replace function public.territorio_referencias()
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o território' using errcode = '42501'; end if;
  v := public._territorio_ref_guardado();
  return v - 'itens';
end;
$$;

create or replace function public.territorio_referencias_lista(p_k text)
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o território' using errcode = '42501'; end if;
  v := public._territorio_ref_guardado();
  return jsonb_build_object('lido_em', v -> 'lido_em', 'itens', coalesce(v -> 'itens' -> p_k, '[]'::jsonb));
end;
$$;

-- recriar função no schema public devolve execute ao anon: revoga de public e anon, dá a quem está logado
revoke all on function public._territorio_ref_calc() from public, anon, authenticated;
revoke all on function public._territorio_ref_guardado() from public, anon, authenticated;
revoke all on function public.territorio_referencias() from public, anon;
revoke all on function public.territorio_referencias_lista(text) from public, anon;
grant execute on function public.territorio_referencias() to authenticated;
grant execute on function public.territorio_referencias_lista(text) to authenticated;
