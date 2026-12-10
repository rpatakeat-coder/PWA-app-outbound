-- 0311 · O QUE O EXECUTIVO FAZ FORA DA RUA (10/12/26)
--
-- Julyan: "hoje a gente só consegue metrificar por visita... só que eles recebem indicação, fazem
-- reunião online e etc" e "nunca sendo o foco.. eles não podem perder a rua, mas tem que ter essa
-- contagem também".
--
-- Um registro por coisa feita fora da rua: reunião online, indicação recebida ou contato que fez o
-- negócio andar (WhatsApp ou ligação). Não conta visita, não mexe no placar, na meta nem no bônus:
-- é uma contagem à parte, que o gestor vê na página da pessoa. Escrita só pela
-- registrar_fora_da_rua (quem fez é sempre auth.uid()); leitura só pela fora_da_rua_do_executivo.

create table if not exists public.atividades_fora_da_rua (
  id uuid primary key default gen_random_uuid(),
  feito_por uuid not null references public.profiles(id),
  tipo text not null check (tipo in ('reuniao_online', 'indicacao', 'contato')),
  restaurante text not null check (length(btrim(restaurante)) between 2 and 120),
  client_id uuid references public.clients(id) on delete set null,
  telefone text,
  nota text check (nota is null or length(nota) <= 500),
  acao_id text unique,
  feito_em timestamptz not null default now()
);
create index if not exists atividades_fora_da_rua_pessoa on public.atividades_fora_da_rua (feito_por, feito_em desc);
alter table public.atividades_fora_da_rua enable row level security;
revoke all on public.atividades_fora_da_rua from anon, authenticated;

create or replace function public.registrar_fora_da_rua(
  p_tipo text, p_restaurante text, p_client_id uuid default null, p_telefone text default null,
  p_nota text default null, p_acao_id text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_id uuid;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  if p_tipo not in ('reuniao_online', 'indicacao', 'contato') then return jsonb_build_object('erro', 'tipo inválido'); end if;
  if length(btrim(coalesce(p_restaurante, ''))) < 2 then return jsonb_build_object('erro', 'diga o restaurante'); end if;
  insert into public.atividades_fora_da_rua (feito_por, tipo, restaurante, client_id, telefone, nota, acao_id)
  values (auth.uid(), p_tipo, left(btrim(p_restaurante), 120), p_client_id,
          nullif(regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'), ''),
          nullif(left(btrim(coalesce(p_nota, '')), 500), ''), p_acao_id)
  on conflict (acao_id) do nothing
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$function$;
revoke all on function public.registrar_fora_da_rua(text, text, uuid, text, text, text) from public, anon;
grant execute on function public.registrar_fora_da_rua(text, text, uuid, text, text, text) to authenticated;

create or replace function public.fora_da_rua_do_executivo(p_owner text, p_dias integer default 30)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_pessoa uuid; v_desde timestamptz; v jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  select p.id into v_pessoa from public.profiles p where p.id_hubspot = p_owner limit 1;
  if v_pessoa is null then return jsonb_build_object('erro', 'pessoa sem cadastro no app'); end if;
  if not (public.is_field_admin() or public.eh_gestor_cockpit() or v_pessoa = auth.uid()) then
    return jsonb_build_object('erro', 'só o gestor vê');
  end if;
  v_desde := greatest(now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 90))), timestamptz '2026-12-10 03:00:00+00');
  select jsonb_build_object(
    'desde', v_desde,
    'total', count(*),
    'reuniao_online', count(*) filter (where tipo = 'reuniao_online'),
    'indicacao', count(*) filter (where tipo = 'indicacao'),
    'contato', count(*) filter (where tipo = 'contato'),
    'lista', coalesce(jsonb_agg(jsonb_build_object('tipo', tipo, 'restaurante', restaurante, 'telefone', telefone, 'nota', nota, 'em', feito_em)
               order by feito_em desc), '[]'::jsonb)
  ) into v
  from public.atividades_fora_da_rua where feito_por = v_pessoa and feito_em >= v_desde;
  return v;
end;
$function$;
revoke all on function public.fora_da_rua_do_executivo(text, integer) from public, anon;
grant execute on function public.fora_da_rua_do_executivo(text, integer) to authenticated;
