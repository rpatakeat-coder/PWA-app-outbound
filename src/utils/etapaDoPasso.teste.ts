// Teste de "o passo marcado leva o negócio à etapa". Roda: npx tsx src/utils/etapaDoPasso.teste.ts
import { degrausAte, etapaDoPasso, exigidosNaSubida } from './etapaDoPasso';
import { ETAPA } from './fichaDeRua';

let falhas = 0;
const ok = (c: unknown, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };

// Demo marcada: sobe até Demo/Proposta de qualquer degrau abaixo
for (const e of [ETAPA.prospeccao, ETAPA.visita, ETAPA.decisor]) {
  ok(etapaDoPasso({ acao: 'demo', etapa: e, status: 'lead', temNegocio: true }).alvo === ETAPA.demo, `Demo marcada em ${e} → Demo/Proposta`);
}
ok(etapaDoPasso({ acao: 'demo', etapa: ETAPA.demo, status: 'lead', temNegocio: true }).alvo === null, 'já em Demo/Proposta: nada a subir');
ok(etapaDoPasso({ acao: 'demo', etapa: ETAPA.negociacao, status: 'lead', temNegocio: true }).alvo === null, 'além da Demo: o passo não faz o negócio voltar');
ok(etapaDoPasso({ acao: 'follow', etapa: ETAPA.visita, status: 'lead', temNegocio: true }).alvo === null, 'follow-up não muda a etapa');
ok(etapaDoPasso({ acao: 'reuniao', etapa: ETAPA.visita, status: 'lead', temNegocio: true }).alvo === null, 'reunião não é Demo');
ok(etapaDoPasso({ acao: 'demo', etapa: null, status: 'lead', temNegocio: true }).alvo === null, 'etapa desconhecida: não adivinha');
ok(etapaDoPasso({ acao: 'demo', etapa: null, status: 'lead', temNegocio: false }).alvo === null, 'sem negócio e sem criar: nada');
ok(etapaDoPasso({ acao: 'demo', etapa: null, status: 'lead', temNegocio: false, negocioNovo: true }).alvo === ETAPA.demo, 'negócio que nasce agora em Prospecção sobe para a Demo');

// Reciclagem e Perdido voltam para Prospecção com qualquer passo
const rec = etapaDoPasso({ acao: 'prosp', etapa: ETAPA.reciclagem, status: 'lead', temNegocio: true });
ok(rec.voltaParaProspeccao && rec.alvo === null && !rec.semCrm, 'Reciclagem + visita → volta para Prospecção');
ok(etapaDoPasso({ acao: 'ligar', etapa: ETAPA.perdido, status: 'lead', temNegocio: true }).voltaParaProspeccao, 'Perdido + ligar → volta para Prospecção');
const recDemo = etapaDoPasso({ acao: 'demo', etapa: ETAPA.reciclagem, status: 'lead', temNegocio: true });
ok(recDemo.voltaParaProspeccao && recDemo.alvo === ETAPA.demo, 'Reciclagem + Demo → volta e sobe até a Demo');
ok(!etapaDoPasso({ acao: 'prosp', etapa: ETAPA.visita, status: 'lead', temNegocio: true }).voltaParaProspeccao, 'negócio aberto não volta');

// ex-cliente: o negócio novo nasce em Prospecção (não é "volta")
const ex = etapaDoPasso({ acao: 'prosp', etapa: null, status: 'churn', temNegocio: true, negocioNovo: true });
ok(!ex.voltaParaProspeccao && !ex.semCrm && ex.alvo === null, 'ex-cliente: negócio novo, sem volta e sem pulo');
ok(etapaDoPasso({ acao: 'demo', etapa: null, status: 'churn', temNegocio: true, negocioNovo: true }).alvo === ETAPA.demo, 'ex-cliente com Demo marcada sobe até a Demo');

// cliente ativo: nada vai ao HubSpot
const cli = etapaDoPasso({ acao: 'rel', etapa: null, status: 'cliente', temNegocio: true });
ok(cli.semCrm && !cli.voltaParaProspeccao && cli.alvo === null, 'cliente ativo sem etapa do Field: fica só no app');
ok(etapaDoPasso({ acao: 'demo', etapa: null, status: 'cliente', temNegocio: true }).semCrm, 'cliente ativo com Demo: também fica só no app');
ok(!etapaDoPasso({ acao: 'follow', etapa: ETAPA.negociacao, status: 'cliente', temNegocio: true }).semCrm, 'cliente com etapa do Field segue o funil');
ok(!etapaDoPasso({ acao: 'follow', etapa: null, status: 'ganho_fs', temNegocio: true }).semCrm, 'ganho do Field não é cliente de outro pipeline');
ok(etapaDoPasso({ acao: 'prosp', etapa: null, status: 'churn', temNegocio: true }).semCrm, 'ex-cliente cujo negócio do Field não nasceu: fica só no app, sem recusa');
ok(!etapaDoPasso({ acao: 'prosp', etapa: ETAPA.visita, status: 'churn', temNegocio: true }).semCrm, 'ex-cliente já no funil do Field segue o funil');

// a subida
ok(degrausAte(ETAPA.prospeccao, ETAPA.demo).join() === [ETAPA.visita, ETAPA.decisor, ETAPA.demo].join(), 'Prospecção → Demo: três degraus, em ordem');
ok(degrausAte(ETAPA.decisor, ETAPA.demo).join() === ETAPA.demo, 'Decisor → Demo: um degrau');
ok(degrausAte(ETAPA.visita, ETAPA.perdido).join() === ETAPA.perdido, 'Perdido é lateral: um movimento só');
ok(degrausAte(null, ETAPA.demo).join() === ETAPA.demo, 'sem etapa lida: só o destino (o servidor decide)');
ok(degrausAte(ETAPA.negociacao, ETAPA.demo).join() === ETAPA.demo, 'para trás não vira escada');

const tudo = exigidosNaSubida([ETAPA.visita, ETAPA.decisor, ETAPA.demo], {});
ok(tudo.join() === 'celular,gargalo_operacional,nome_do_sistema,valor_de_mrr,plano_apresentado,data_da_reuniao', 'negócio vazio: pede tudo, na ordem da subida');
const parte = exigidosNaSubida([ETAPA.visita, ETAPA.decisor, ETAPA.demo], { celular: '27999990000', nome_do_sistema: '.', valor_de_mrr: '449' });
ok(parte.join() === 'gargalo_operacional,nome_do_sistema,plano_apresentado,data_da_reuniao', 'só o que falta; "." no sistema conta como vazio');
ok(exigidosNaSubida([ETAPA.demo, ETAPA.negociacao], {}).join() === 'valor_de_mrr,plano_apresentado,data_da_reuniao', 'campo pedido por dois degraus aparece uma vez');
ok(exigidosNaSubida([ETAPA.perdido], { motivo_do_perdido: 'Preço' }).join() === 'motivo_do_perdido', 'motivo do perdido sempre se pergunta');

console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTODOS PASSARAM');
if (falhas) process.exit(1);
