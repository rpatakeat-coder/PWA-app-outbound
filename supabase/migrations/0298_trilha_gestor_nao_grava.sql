-- 0298 · NA TRILHA, O GESTOR NÃO GRAVA PROGRESSO (02/12/26).
--
-- A trilha de entrada abriu para todos os executivos (Julyan, 02/12: "pode liberar a trilha pra
-- todos; os acessos masters não precisam de bloqueio, já os executivos sim, todos"). Até aqui só
-- o novato de janeiro gravava. Com a trilha no menu de todo executivo, o gestor que a percorre
-- pelo "Ver como executivo" gravaria progresso no próprio nome e apareceria no placar e na turma.
-- A tela não pode saber que é um gestor olhando (a guarda do Cockpit proíbe): quem sabe é o banco.
--
-- O QUE MUDA, E SÓ ISSO: trilha_gravar responde ok e não guarda nada quando quem chama é gestor
-- do Cockpit (eh_gestor_cockpit). A assinatura não muda. Aplicada em produção em 02/12/26.
do $$
declare
  v_def text;
  v_novo text;
begin
  v_def := pg_get_functiondef('public.trilha_gravar(jsonb, jsonb)'::regprocedure);
  if position('0293' in v_def) > 0 then return; end if;
  v_novo := replace(v_def,
    $a$    return jsonb_build_object('erro', 'sem sessão');
  end if;$a$,
    $b$    return jsonb_build_object('erro', 'sem sessão');
  end if;
  /* 0293: a trilha abriu para todos os executivos; o gestor que a percorre pelo "Ver como executivo" não
     entra no placar nem na turma: o banco responde ok e não guarda nada dele */
  if (select public.eh_gestor_cockpit()) then
    return jsonb_build_object('ok', true, 'gestor', true);
  end if;$b$);
  if v_novo = v_def then raise exception '0293: âncora de trilha_gravar não encontrada'; end if;
  execute v_novo;
end $$;
