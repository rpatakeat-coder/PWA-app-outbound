-- 0313 · O DESFECHO NÃO APAGA UM CHEGUEI (10/12/26)
--
-- Auditoria do check do plano (0312): a desfecho_da_parada lia a parada e depois gravava só por id. Um Cheguei
-- que chegasse entre a leitura e a gravação (fila offline do app) virava "resolvido". Agora a gravação só pega
-- parada ainda 'planned'; se nada mudou, diz se já tem check-in ou se já tinha desfecho.

create or replace function public.desfecho_da_parada(p_stop uuid, p_desfecho text, p_nota text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare st record; v_seller uuid; v_nome text; v_nota text; v_n int;
begin
  if auth.uid() is null then return jsonb_build_object('erro', 'sem sessão'); end if;
  if p_desfecho not in ('resolvido', 'fechado', 'sem_tempo', 'outro_dia', 'nao_vale') then
    return jsonb_build_object('erro', 'desfecho inválido');
  end if;
  select s.* into st from public.field_route_stops s where s.id = p_stop;
  if st.id is null then return jsonb_build_object('erro', 'parada não encontrada'); end if;
  select r.seller_id into v_seller from public.field_routes r where r.id = st.route_id;
  if v_seller is distinct from auth.uid() then return jsonb_build_object('erro', 'só quem tem a parada no plano dá o desfecho'); end if;
  if st.status = 'done' then return jsonb_build_object('erro', 'essa já tem check-in'); end if;
  if st.status = 'removed' then return jsonb_build_object('ok', true, 'ja', true); end if;
  v_nota := nullif(left(btrim(coalesce(p_nota, '')), 500), '');
  if p_desfecho = 'resolvido' and (v_nota is null or length(v_nota) < 3) then
    return jsonb_build_object('erro', 'conte em uma linha como resolveu');
  end if;

  update public.field_route_stops
     set status = 'removed', motivo_remocao = p_desfecho,
         notes = case when p_desfecho = 'resolvido' then v_nota else notes end,
         updated_at = now()
   where id = p_stop and status = 'planned';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return case when (select status from public.field_route_stops where id = p_stop) = 'done'
      then jsonb_build_object('erro', 'essa já tem check-in') else jsonb_build_object('ok', true, 'ja', true) end;
  end if;

  if p_desfecho = 'resolvido' then
    select coalesce(nullif(btrim(c.empresa), ''), nullif(btrim(c.nome), ''), 'restaurante') into v_nome from public.clients c where c.id = st.client_id;
    insert into public.atividades_fora_da_rua (feito_por, tipo, restaurante, client_id, nota, acao_id)
    values (auth.uid(), 'contato', left(coalesce(v_nome, 'restaurante'), 120), st.client_id, v_nota, 'parada:' || p_stop::text)
    on conflict (acao_id) do nothing;
  end if;
  return jsonb_build_object('ok', true);
end;
$function$;
revoke all on function public.desfecho_da_parada(uuid, text, text) from public, anon;
grant execute on function public.desfecho_da_parada(uuid, text, text) to authenticated;
