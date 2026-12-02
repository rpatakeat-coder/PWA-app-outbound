-- 0293 · PROSPECÇÃO · A CONTA QUE JÁ É CLIENTE ATIVO SAI DA MUNIÇÃO (02/12/26)
--
-- Por quê: ao montar o Território "perto de quem já é cliente" (0292) apareceram contas de prospecção que SÃO um
-- cliente ativo (Mandacaru Gastrobar, Cabana da Orla, Seu Quinto Botequim...). Julyan, 02/12/26: "se já são ativos,
-- pode tirar né". O executivo recebia como conta-alvo um restaurante que já usa a Takeat.
--
-- O que faz: marca 38 contas como 'sem_fit' (o mesmo estado do "Sem fit" manual, motor_inativo nulo). São dado, não
-- regra: a lista foi conferida a olho, uma a uma, contra o cliente ativo a até 150 m (mesmo nome, nome que começa
-- igual ou mesma primeira palavra não genérica). Conta no mesmo prédio com OUTRO nome ficou (é vizinho, não cliente).
--
-- O que acontece por gatilho (municao_sincronizar_pino): o pino de CONTA-ALVO da conta (sem negócio) é dispensado do
-- mapa; o pino do CLIENTE de verdade (com negócio) não é tocado. Medido antes: 38 pinos ligados, 16 de conta-alvo.
-- updated_at NÃO muda de propósito: a tela de munição conta 'sem_fit' recente como consumo da praça.
-- Ficou de fora: a conta em 'na_rota' (La Cuchilla Restaurante), que está na rota de alguém hoje.
--
-- Para desfazer: voltar o status ('pendente' para a primeira da lista, 'atribuido' para as outras) e, nos pinos de
-- conta-alvo ligados, conta_alvo_dismissed = false.
update public.leads_prospeccao
   set status = 'sem_fit'
 where status in ('pendente', 'atribuido')
   and id in (
  '0225c9b0-bb39-4397-933b-5d554cc237e5', -- era 'pendente'
  '87dba070-9b84-4a69-90b8-307c5ccdd03b','c65860a7-1d65-4d20-ae57-e807449a6767','467e2765-abc6-4125-815c-adc35b938b5f',
  'cc49904e-c0c8-4620-b80d-9e5385b04d82','3279e721-a042-46df-ac43-812dafcfa9a5','5b225e35-9395-431b-9626-098e408ab9aa',
  '310979d6-dd9b-4d85-acd8-c494a38e3a89','3bda4f9b-e05a-444f-bb01-c64ce2aeafa9','c996e850-4188-4f26-8b62-48c757585cff',
  '5fb9dc58-1335-459d-b2be-97afa3be0640','e5901f6d-5760-4f22-84a3-54eeb3abe6c4','be0c70a2-dc8e-4334-98e2-4026b2b22a0c',
  'd9d58ec7-99d8-47a8-bf6e-cde3b7fc4dae','f9aed4b8-b3b9-401c-b5cc-c896883b1c94','37143176-32cf-4d94-9274-111aa11a625c',
  'c9e1022e-4ad4-4add-8f7e-331e9fc673a9','bad7fc9b-dc1e-4928-8ebc-bb9fbfe0d53d','552044c4-aa2c-48ab-85ae-7bfac250ca0e',
  '41b5de3f-c2df-462d-9226-2d5844a95f9c','d9166c8e-8dbd-4879-91cb-c07c38f210ab','79f57754-4372-45c8-abc6-4c60bbe5acad',
  '548abe54-3688-4e4c-80e8-a75d3285a9f4','2b017286-9cef-4ca6-8927-fef1c54f7402','276494b1-f553-4f63-bf3f-d1f5664ea091',
  '892bbbb4-df31-4ba7-ad75-71e32e1a805f','121991e0-6197-4d8d-b0f5-d7f50c181c09','4610684c-8300-44f5-a286-273e7b6b3b52',
  '5660e4dc-276e-4ddf-a019-336e1ebe7bf8','1494388f-201d-4695-beaa-2e916a7fb0ee','8a70af01-a7b3-4559-9185-ee4a06b6aff0',
  '5abf96f9-c369-44c2-91e6-267732135049','fef897a4-b2fb-4de5-981c-c37e78f227ed','7a2a0518-02ab-4965-9399-2749b3ced114',
  'b283f5b0-6687-4c83-876d-2fef1f7948ea','a1b96035-d8bd-4c01-a36a-a3063bc0102f','9d5c77bc-01f3-4d7e-b041-ffc93b08c33d',
  '3ba1615f-052e-402a-b748-0c9c5464d9a5');
-- a leitura do Território é refeita na próxima abertura
delete from public.territorio_resumo_cache where praca = 'ref';
