-- 0299 · Território: a leitura do mapa fica enxuta (02/12/26)
--
-- Medido em produção depois da 0298: territorio_mapa() devolvia 291 KB de texto a cada abertura da aba, porque cada
-- porta levava endereço, fonte, nota e telefone, que só a ficha do bairro mostra (e a ficha já lê a lista completa
-- dela, territorio_referencias_lista, quando abre). O nome do cliente também ia junto e o mapa não o usa (o nome que
-- aparece é o do cliente de referência da porta, que vem na própria porta). Revisto no mesmo dia: o nome do cliente
-- FICA (Julyan: "tem vários pontos verdes, mas não vejo o nome dos clientes"); o mapa o escreve ao aproximar.
--
-- O que muda: só territorio_mapa(). Cada porta passa a levar nome, dono, metros, cliente de referência e os dois
-- pontos; cada cliente, a praça, o ponto e o nome. O guardado, o cálculo e as outras leituras não mudam.
-- Só leitura; só o gestor. Como desfazer: reaplicar territorio_mapa() da 0298.

create or replace function public.territorio_mapa()
 returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare v jsonb;
begin
  if not coalesce(public.eh_gestor_cockpit(), false) then raise exception 'só o gestor lê o território' using errcode = '42501'; end if;
  v := public._territorio_ref_guardado();
  return jsonb_build_object(
    'lido_em', v -> 'lido_em',
    'clientes', coalesce((select jsonb_agg(jsonb_build_array(c -> 0, c -> 1, c -> 2, c -> 3)) from jsonb_array_elements(coalesce(v -> 'clientes', '[]'::jsonb)) c), '[]'::jsonb),
    'itens', coalesce((select jsonb_object_agg(e.key, (select coalesce(jsonb_agg(jsonb_build_object(
                         'nome', i -> 'nome', 'dono', i -> 'dono', 'm', i -> 'm', 'ref', i -> 'ref',
                         'la', i -> 'la', 'lo', i -> 'lo', 'rla', i -> 'rla', 'rlo', i -> 'rlo')), '[]'::jsonb)
                       from jsonb_array_elements(e.value) i))
                  from jsonb_each(coalesce(v -> 'itens', '{}'::jsonb)) e), '{}'::jsonb));
end;
$$;

-- recriar função no schema public devolve execute ao anon: revoga de public e anon, dá a quem está logado
revoke all on function public.territorio_mapa() from public, anon;
grant execute on function public.territorio_mapa() to authenticated;
