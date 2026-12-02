-- 0301 · O recado da semana: a semana é a do servidor, não a da tela (02/12/26)
--
-- Revisão independente da 0300: enviar_recado_semana gravava a semana que a tela mandava (p_semana). Uma aba com a data
-- velha (aberta no domingo e usada na segunda) ou caída no "hoje" em vez da segunda-feira mandaria outra data; com outra
-- chave, a trava (owner_id + semana) não pegaria e a pessoa receberia o recado duas vezes.
--
-- O que muda: as duas funções ignoram a semana que vem da tela e usam a segunda-feira corrente em Brasília
-- (date_trunc('week', …) começa na segunda). O parâmetro fica, para a tela antiga e a nova chamarem igual.
-- enviar_recado_semana passa a devolver também a semana gravada ('enviado|AAAA-MM-DD' ou 'ja_recebeu|AAAA-MM-DD').
-- Como desfazer: reaplicar as duas funções da 0300.

create or replace function public._semana_brt()
 returns date language sql stable set search_path = public, pg_temp as
$$ select date_trunc('week', (now() at time zone 'America/Sao_Paulo'))::date $$;

create or replace function public.enviar_recado_semana(p_owner text, p_semana date, p_texto text, p_autor text)
 returns text language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_id uuid; v_sem date := public._semana_brt();
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor manda o recado da semana' using errcode = '42501'; end if;
  if coalesce(trim(p_owner), '') = '' or coalesce(trim(p_texto), '') = '' then raise exception 'recado incompleto' using errcode = '22023'; end if;
  insert into public.recado_semana (owner_id, semana, autor) values (p_owner, v_sem, coalesce(nullif(trim(p_autor), ''), 'gestor'))
  on conflict (owner_id, semana) do nothing;
  if not found then return 'ja_recebeu|' || v_sem; end if;
  insert into public.sugestoes_planos (owner_id, texto, autor) values (p_owner, p_texto, coalesce(nullif(trim(p_autor), ''), 'gestor'))
  returning id into v_id;
  update public.recado_semana set recado_id = v_id where owner_id = p_owner and semana = v_sem;
  return 'enviado|' || v_sem;
end;
$$;

create or replace function public.recados_da_semana(p_semana date)
 returns table (owner_id text, enviado_em timestamptz) language plpgsql stable security definer set search_path = public, pg_temp as
$$
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o recado da semana' using errcode = '42501'; end if;
  return query select r.owner_id, r.enviado_em from public.recado_semana r where r.semana = public._semana_brt();
end;
$$;

revoke all on function public._semana_brt() from public, anon;
revoke all on function public.enviar_recado_semana(text, date, text, text) from public, anon;
revoke all on function public.recados_da_semana(date) from public, anon;
grant execute on function public._semana_brt() to authenticated;
grant execute on function public.enviar_recado_semana(text, date, text, text) to authenticated;
grant execute on function public.recados_da_semana(date) to authenticated;
