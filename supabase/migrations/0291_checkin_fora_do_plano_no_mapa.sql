-- 0291 · O CHECK-IN FORA DO PLANO NO MAPA DO HOJE (02/12/26).
--
-- Depois da 0290 o plano voltou a ser só o planejado, e a Rua · pessoa · dia passou a mostrar a
-- visita fora do plano com pino próprio. Faltava o mapa "A rua agora" do Hoje do gestor: ele
-- desenha as paradas do plano (mapa.plano) e o último check-in de cada pessoa, e a porta que a
-- pessoa abriu por conta própria não aparecia em lugar nenhum.
--
-- O QUE MUDA, E SÓ ISSO: cada check-in de mapa.checkins ganha a chave `fora` (true quando o lugar
-- não está no plano daquela pessoa naquele dia). Nenhum número muda; a assinatura não muda.
do $$
declare
  v_def text;
  v_novo text;
begin
  v_def := pg_get_functiondef('public._calc_planejamento_do_time(date, text[], date)'::regprocedure);
  if position('0291' in v_def) > 0 then return; end if;
  v_novo := replace(v_def,
    $a$'motivo', v.motivo, 'nome', coalesce(nullif(btrim(cl.empresa), ''), cl.nome)) order by v.visited_at)$a$,
    $b$'motivo', v.motivo, 'nome', coalesce(nullif(btrim(cl.empresa), ''), cl.nome),
          /* 0291: o lugar não está no plano desta pessoa neste dia */
          'fora', not exists (select 1 from itens i where i.owner_id = v.owner_id and i.dia = v.dia and i.client_id = v.client_id)) order by v.visited_at)$b$);
  if v_novo = v_def then raise exception '0291: âncora de _calc_planejamento_do_time não encontrada'; end if;
  execute v_novo;
end $$;
