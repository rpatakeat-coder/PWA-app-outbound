-- 0290 · A VISITA FORA DO PLANO NÃO É PLANO (02/12/26).
--
-- O PROBLEMA, MEDIDO. Desde a 0150 o "Cheguei" num lugar que não estava no plano cria a parada na
-- rota e espelha na grade do Planejamento, marcada {fora:true, feito:true}. itens_do_plano lia essa
-- faixa como qualquer outra, e tudo o que conta "plano" passou a tratar o improviso como parada
-- planejada e cumprida. Em 01/12/26: 84 paradas "planejadas" e 43 "do plano feitas", quando o
-- plano de verdade tinha 42 paradas e 11 feitas; as outras 37 visitas nasceram na porta.
-- O Julyan, 02/12: "as visitas que não estavam no planejamento, mas viraram visitas, por que no
-- mapa não fica tão explícito?".
--
-- O QUE MUDA, E SÓ ISSO: itens_do_plano deixa de devolver a faixa marcada fora:true. A assinatura
-- não muda. Quem lê o plano por ela (rotas_da_semana, planejamento_do_time, dossie_de_campo,
-- medias_do_time_v4, meu_plano_sem_lugar) volta a ver só o que foi planejado, e a visita continua
-- inteira em visitas_com_prova: conta como visita, no placar e no bônus, e aparece como "fora do
-- plano" (o Cockpit já tinha essa conta; ela é que estava recebendo zero).
-- Com bloco de Prospecção de rua no dia, o Cockpit continua contando essas visitas dentro do
-- plano (regra de 15/10/26): a conta é dele, sobre o "fora" que agora chega certo.
--
-- A grade, a rota do app e os gatilhos não mudam.
do $$
declare
  v_def text;
  v_novo text;
begin
  v_def := pg_get_functiondef('public.itens_do_plano(date, text[])'::regprocedure);
  if position('0290' in v_def) > 0 then return; end if;
  v_novo := replace(v_def,
    $a$and coalesce(it.id, '') <> '' and left(it.id, 2) <> '__'$a$,
    $b$and coalesce(it.id, '') <> '' and left(it.id, 2) <> '__'
      /* 0290: a faixa que entrou pelo Cheguei (fora:true) é visita, não é plano */
      and not (jsonb_typeof(s.x) = 'object' and coalesce(s.x->>'fora', '') = 'true')$b$);
  if v_novo = v_def then raise exception '0290: âncora de itens_do_plano não encontrada'; end if;
  execute v_novo;
end $$;
