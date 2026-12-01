-- 0288: o que o time busca no Tira-dúvida e como responde a situação da semana (aplicada em 01/12/2026).
create table if not exists public.conhecimento_eventos (
  id bigint generated always as identity primary key,
  pessoa uuid not null default auth.uid() references auth.users(id) on delete cascade,
  quando timestamptz not null default now(),
  tipo text not null check (tipo in ('busca', 'cartao', 'situacao')),
  termo text check (termo is null or char_length(termo) <= 80),
  achou boolean,
  cartao text check (cartao is null or char_length(cartao) <= 80),
  semana date,
  acertou boolean,
  opcao smallint
);
create index if not exists conhecimento_eventos_tipo_quando on public.conhecimento_eventos (tipo, quando desc);
create index if not exists conhecimento_eventos_pessoa on public.conhecimento_eventos (pessoa);
-- uma resposta por pessoa e por semana na situação da semana
create unique index if not exists conhecimento_eventos_situacao_unica on public.conhecimento_eventos (pessoa, semana) where tipo = 'situacao';
alter table public.conhecimento_eventos enable row level security;
revoke all on public.conhecimento_eventos from anon, public;
grant select, insert on public.conhecimento_eventos to authenticated;
create policy conhecimento_eventos_insert on public.conhecimento_eventos for insert to authenticated
  with check (pessoa = (select auth.uid()));
create policy conhecimento_eventos_select on public.conhecimento_eventos for select to authenticated
  using (pessoa = (select auth.uid()) or (select public.eh_gestor_cockpit()));
