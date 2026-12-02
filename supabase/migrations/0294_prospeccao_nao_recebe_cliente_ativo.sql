-- 0294 · PROSPECÇÃO · A CONTA QUE JÁ É CLIENTE ATIVO NÃO ENTRA COMO MUNIÇÃO (02/12/26)
--
-- Por quê: a 0293 tirou 38 contas que eram clientes ativos, mas nada impedia a próxima carga (Casa dos Dados, Google,
-- rua) de trazer outras. Julyan, 02/12/26, sobre a trava na entrada: "Pode pôr".
--
-- O que faz: um gatilho ANTES de inserir em leads_prospeccao. Se a conta nova bate com um cliente ativo a até 150 m,
-- ela entra como 'sem_fit' em vez de 'pendente'/'atribuido': fica registrada (o importador não quebra e não tenta
-- de novo), mas não vira munição nem pino. Nada é recusado e nada é apagado.
--
-- "Bate" é de propósito mais estreito que a limpeza à mão da 0293, porque aqui ninguém confere:
--   · o mesmo nome; ou
--   · um nome que começa com o outro inteiro (5 letras ou mais): "Seu Quinto Botequim" × "Seu Quinto"; ou
--   · as duas primeiras palavras iguais (7 letras ou mais somadas): "Santo Mar Restaurante" × "Santo Mar - Santana".
-- A primeira palavra sozinha NÃO basta ("Casa X" × "Casa Y" são restaurantes diferentes). Mesmo ponto com outro nome
-- também não: é o vizinho de prédio, conta boa.
-- Cliente ativo e o ponto dele: os mesmos da 0292 (clientes_takeat 'ativo'/'em_risco'; o pino exato do mapa quando há).
-- Ensaio de 02/12 (com a função no ar, antes do gatilho): das 2.276 contas vivas só acusa a La Cuchilla (que é
-- cliente e está em rota); das 38 tiradas à mão na 0293 pega 32. Inserção de ensaio desfeita: conta que é cliente
-- entrou sem_fit; vizinho de prédio com outro nome e mesmo nome a 2 km entraram pendente.
-- Só vale na entrada: quem reativar a conta à mão depois (Sem fit → Atribuído) não é barrado.

create or replace function public._prosp_nome_chave(p text)
 returns text language sql immutable set search_path = public, pg_temp as
$$ select trim(regexp_replace(regexp_replace(public._territorio_chave(coalesce(p, '')), '[^a-z0-9 ]', ' ', 'g'), '\s+', ' ', 'g')) $$;

create or replace function public.prospeccao_ja_e_cliente(p_nome text, p_lat double precision, p_lng double precision)
 returns boolean language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare kn text; r record; kc text;
begin
  if p_lat is null or p_lng is null then return false; end if;
  kn := public._prosp_nome_chave(p_nome);
  if length(kn) < 3 then return false; end if;
  -- primeiro a distância (poucos clientes sobram), só depois o nome: a versão que comparava o nome com os 3 mil
  -- clientes antes de filtrar estourou o tempo do banco no ensaio
  for r in
    select t.nome
      from public.clientes_takeat t
      left join public.clients c on c.id = t.client_id
     where t.situacao in ('ativo', 'em_risco')
       and coalesce(case when c.latitude is not null and not coalesce(c.geo_approximate, false) then c.latitude::double precision end, t.latitude::double precision)
           between p_lat - 0.0014 and p_lat + 0.0014
       and coalesce(case when c.latitude is not null and not coalesce(c.geo_approximate, false) then c.longitude::double precision end, t.longitude::double precision)
           between p_lng - 0.0015 and p_lng + 0.0015
  loop
    kc := public._prosp_nome_chave(r.nome);
    if kn = kc
       or (length(kn) >= 5 and length(kc) >= 5 and (kn like kc || ' %' or kc like kn || ' %'))
       or (split_part(kn, ' ', 2) <> '' and split_part(kc, ' ', 2) <> ''
           and length(split_part(kn, ' ', 1) || split_part(kn, ' ', 2)) >= 7
           and split_part(kn, ' ', 1) = split_part(kc, ' ', 1) and split_part(kn, ' ', 2) = split_part(kc, ' ', 2)) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

create or replace function public.tg_prospeccao_nao_recebe_cliente()
 returns trigger language plpgsql security definer set search_path = public, pg_temp as
$$
begin
  if new.status in ('pendente', 'atribuido') and new.lat is not null and new.lng is not null
     and public.prospeccao_ja_e_cliente(new.nome, new.lat::double precision, new.lng::double precision) then
    new.status := 'sem_fit';
  end if;
  return new;
exception when others then
  -- a trava nunca derruba a carga: se a conferência falhar, a conta entra como veio
  return new;
end;
$$;

drop trigger if exists prospeccao_nao_recebe_cliente on public.leads_prospeccao;
create trigger prospeccao_nao_recebe_cliente before insert on public.leads_prospeccao
  for each row execute function public.tg_prospeccao_nao_recebe_cliente();

revoke all on function public._prosp_nome_chave(text) from public, anon;
revoke all on function public.prospeccao_ja_e_cliente(text, double precision, double precision) from public, anon, authenticated;
revoke all on function public.tg_prospeccao_nao_recebe_cliente() from public, anon, authenticated;
