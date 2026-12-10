-- Faxina 10/12: função e tabelas sem uso (ok do Julyan).
-- analise_individual_mensal fica: tem 19 análises escritas.
drop function if exists public.combinado_fiz_minha_parte(uuid, integer, boolean);
drop table if exists public.modos_de_agir;
drop table if exists public.webhook_cooldown;
