-- 0300 · O recado da semana do Território: um por pessoa por semana, garantido pelo banco (02/12/26)
--
-- Até aqui a tela do gestor descobria "quem já recebeu o recado desta semana" procurando o texto "desta semana:" em
-- sugestoes_planos, e mandava pela mesma tabela. Dois defeitos (revisão independente de 02/12 e medição no banco):
--   · RECADO EM DOBRO: entre a pergunta e o envio havia uma janela; duas abas ou dois aparelhos clicando juntos
--     mandavam duas vezes para a mesma pessoa.
--   · MARCA AMBÍGUA: um recurso antigo grava "Põe Centro no plano desta semana: …" (dois em 13/10 para o Marco). Uma
--     mensagem dessas fazia a tela achar que a pessoa já tinha recebido o recado da semana, e ela ficava sem.
--
-- O que muda:
--   · recado_semana: uma linha por pessoa e semana (chave primária owner_id + semana). É o registro do envio; o texto
--     continua indo para sugestoes_planos, que é o que abre no app do executivo (e dispara o push, como sempre).
--   · enviar_recado_semana(p_owner, p_semana, p_texto, p_autor): grava a linha e o recado NA MESMA TRANSAÇÃO. Se a
--     linha já existe (outra aba, outro aparelho), não manda nada e devolve 'ja_recebeu'. Dois cliques juntos: o
--     banco deixa passar um só (a chave primária). Se o recado falha, a linha também não fica.
--   · recados_da_semana(p_semana): quem já recebeu nesta semana, e quando. Substitui a busca por texto.
--
-- Nenhum recado da semana foi enviado até hoje (medido: zero mensagens começando por "Oi … desta semana:"), então não
-- há histórico a copiar. Só o gestor chama; a tabela não tem política (só as duas funções a leem e gravam).
-- Como desfazer: apagar as duas funções e a tabela; a tela volta a precisar da versão anterior.

create table if not exists public.recado_semana (
  owner_id   text        not null,
  semana     date        not null,
  enviado_em timestamptz not null default now(),
  recado_id  uuid,
  autor      text,
  primary key (owner_id, semana)
);
alter table public.recado_semana enable row level security;
comment on table public.recado_semana is 'o recado da semana do Território: um por pessoa e semana (a chave primária impede o envio em dobro)';

create or replace function public.enviar_recado_semana(p_owner text, p_semana date, p_texto text, p_autor text)
 returns text language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_id uuid;
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor manda o recado da semana' using errcode = '42501'; end if;
  if coalesce(trim(p_owner), '') = '' or coalesce(trim(p_texto), '') = '' or p_semana is null then raise exception 'recado incompleto' using errcode = '22023'; end if;
  insert into public.recado_semana (owner_id, semana, autor) values (p_owner, p_semana, coalesce(nullif(trim(p_autor), ''), 'gestor'))
  on conflict (owner_id, semana) do nothing;
  if not found then return 'ja_recebeu'; end if;
  insert into public.sugestoes_planos (owner_id, texto, autor) values (p_owner, p_texto, coalesce(nullif(trim(p_autor), ''), 'gestor'))
  returning id into v_id;
  update public.recado_semana set recado_id = v_id where owner_id = p_owner and semana = p_semana;
  return 'enviado';
end;
$$;

create or replace function public.recados_da_semana(p_semana date)
 returns table (owner_id text, enviado_em timestamptz) language plpgsql stable security definer set search_path = public, pg_temp as
$$
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o recado da semana' using errcode = '42501'; end if;
  return query select r.owner_id, r.enviado_em from public.recado_semana r where r.semana = p_semana;
end;
$$;

-- recriar função no schema public devolve execute ao anon: revoga de public e anon, dá a quem está logado
revoke all on table public.recado_semana from public, anon, authenticated;
revoke all on function public.enviar_recado_semana(text, date, text, text) from public, anon;
revoke all on function public.recados_da_semana(date) from public, anon;
grant execute on function public.enviar_recado_semana(text, date, text, text) to authenticated;
grant execute on function public.recados_da_semana(date) to authenticated;
