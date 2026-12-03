-- 03/12/26 (Julyan: "Pode mudar"). Aplicada em produção pelo MCP em 03/12/26 13h30.
-- Quem não está na planilha de metas (sem linha no robô, como o gestor) ganhava meta 8 por padrão no app
-- (Hoje e Meu dinheiro) e na Minha conversão do Cockpit, enquanto o Hoje do Cockpit dizia "sem meta".
-- Agora: sem linha no robô = sem meta (0), a mesma regra do Cockpit (repForaDoTimeCosturar).
-- Idempotente: só troca o trecho se ele ainda estiver na forma antiga.
do $$
declare d text;
  velho text := 'v_meta := coalesce(nullif(v_rep->>''metaMensal'', '''')::int, case when v_novato then 3 else 8 end);';
  novo text := 'v_meta := case when v_rep is null then 0 else coalesce(nullif(v_rep->>''metaMensal'', '''')::int, case when v_novato then 3 else 8 end) end; /* 03/12/26: fora da planilha = sem meta */';
begin
  d := pg_get_functiondef('public._desenvolvimento_de'::regproc);
  if position(novo in d) > 0 then return; end if;
  if position(velho in d) = 0 then raise exception 'trecho da meta não encontrado'; end if;
  execute replace(d, velho, novo);
end $$;
