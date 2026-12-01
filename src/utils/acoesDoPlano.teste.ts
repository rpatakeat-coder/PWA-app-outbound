// Teste do plano único. Roda: npx tsx src/utils/acoesDoPlano.teste.ts
import { ACOES, LIMITE_DO_DIA, acaoDoProposito, acaoSugerida, ehReativacao, rotuloDaAcao, rotuloDaParada, casarCompromisso, diaComEspaco, diaSugerido, nomeNormalizado, propositoDaAcao } from './acoesDoPlano';
import { ETAPA } from './fichaDeRua';

let falhas = 0;
const ok = (c: unknown, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };

ok(ACOES.length === 7 && ACOES.filter((a) => !a.ehParada).map((a) => a.id).join() === 'ligar', '7 chips; só Ligar não é parada de rua');
ok(propositoDaAcao('prosp', true) === 'Prospecção de conta nova' && propositoDaAcao('prosp', false) === 'Prospecção de rua', 'prospecção: conta nova em conta-alvo, rua no resto');
ok(propositoDaAcao('demo', false) === 'Avançar o funil' && propositoDaAcao('cobrar', false) === 'Cobrar pagamento', 'Demo avança o funil; Cobrar é Cobrar pagamento');
ok(acaoDoProposito('nova') === 'prosp' && acaoDoProposito('relac') === 'rel' && acaoDoProposito(null) === null, 'faixa do Cockpit sem chip: o chip sai do propósito');

ok(acaoSugerida({ etapa: null, tipoPino: 'alvo', cliente: false }).id === 'prosp', 'conta-alvo → prospecção');
// reativação (30/11/26): ex-cliente, Reciclagem e Perdido não são "conta-alvo" nem "prospecção"
ok(acaoSugerida({ etapa: null, tipoPino: 'ex', cliente: false }).motivo === 'Ex-cliente → Visita de reativação', 'ex-cliente → reativação');
ok(acaoSugerida({ etapa: ETAPA.reciclagem, tipoPino: 'lead', cliente: false }).motivo === 'Reciclagem → Visita de reativação', 'Reciclagem → reativação');
ok(acaoSugerida({ etapa: ETAPA.prospeccao, tipoPino: 'ex', cliente: false }).motivo === 'Ex-cliente → Visita de reativação', 'ex-cliente recém-entrado no funil continua reativação');
ok(acaoSugerida({ etapa: ETAPA.decisor, tipoPino: 'ex', cliente: false }).id === 'demo', 'ex-cliente que já está em Decisor segue a etapa');
ok(acaoSugerida({ etapa: ETAPA.perdido, tipoPino: 'lead', cliente: false }).id === 'prosp', 'Perdido → reativação, guardada como prosp');
ok(acaoSugerida({ etapa: null, tipoPino: 'lead', cliente: false }).motivo === 'Ainda sem negócio → Visita de prospecção', 'lead sem negócio não é chamado de conta-alvo');
ok(ehReativacao({ etapa: null, tipoPino: 'ex' }) && ehReativacao({ etapa: null, tipoPino: null, status: 'churn' }) && !ehReativacao({ etapa: ETAPA.visita, tipoPino: 'lead' }), 'quem é lead de reativação');
ok(rotuloDaAcao('prosp', true) === 'Visita de reativação' && rotuloDaAcao('prosp', false) === 'Visita de prospecção', 'o nome do chip muda só na prospecção');
ok(rotuloDaAcao('demo', true) === 'Demo' && rotuloDaAcao('xx', true) === null, 'os outros chips não mudam');
// o nome da parada no Hoje e na Agenda (01/12/26): a mesma regra do Planejamento do Cockpit
ok(rotuloDaParada({ acao: 'prosp', status: 'churn' }) === 'Visita de reativação', 'ex-cliente com prospecção marcada é reativação');
ok(rotuloDaParada({ acao: 'prosp', status: 'lead', etapaRotulo: 'Reciclagem' }) === 'Visita de reativação' && rotuloDaParada({ acao: 'prosp', status: 'lead', etapaRotulo: 'Perdido' }) === 'Visita de reativação', 'Reciclagem e Perdido também');
ok(rotuloDaParada({ acao: 'prosp', status: 'lead', etapaRotulo: 'Prospecção' }) === 'Visita de prospecção', 'lead novo continua prospecção');
ok(rotuloDaParada({ acao: 'rel', status: 'cliente' }) === 'Visita de relacionamento' && rotuloDaParada({ acao: null, status: 'cliente' }) === 'Visita de relacionamento' && rotuloDaParada({ acao: undefined, status: 'ganho_fs' }) === 'Visita de relacionamento', 'cliente é relacionamento, com ou sem ação marcada');
ok(rotuloDaParada({ acao: null, status: 'churn' }) === 'Visita de reativação', 'ex-cliente sem ação marcada é reativação');
ok(rotuloDaParada({ acao: 'prosp', status: 'cliente' }) === 'Visita de prospecção', 'ação marcada num cliente vale como foi marcada');
ok(rotuloDaParada({ acao: 'follow', status: 'lead' }) === 'Follow-up' && rotuloDaParada({ acao: 'demo', status: 'churn' }) === 'Demo', 'as outras ações não mudam de nome');
ok(rotuloDaParada({ acao: null, status: 'lead', etapaRotulo: 'Visita' }) === null, 'lead comum sem ação: quem chama decide');
ok(acaoSugerida({ etapa: ETAPA.visita, tipoPino: null, cliente: false }).id === 'follow', 'Visita → follow-up');
ok(acaoSugerida({ etapa: ETAPA.demo, tipoPino: null, cliente: false }).motivo === 'Demo/Proposta → Demo', 'Demo/Proposta → Demo, com o motivo');
ok(acaoSugerida({ etapa: ETAPA.pagamento, tipoPino: null, cliente: false }).id === 'cobrar', 'Ag. Pagamento → cobrar');
ok(acaoSugerida({ etapa: ETAPA.negociacao, tipoPino: 'cliente', cliente: true }).id === 'rel', 'cliente → relacionamento');

const dias = ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12'];
// sem limite de visitas (16/10/26): 15, 26 ou 40 paradas, o dia nunca está cheio
ok(!Number.isFinite(LIMITE_DO_DIA), 'o dia não tem limite de paradas');
ok(diaComEspaco(dias, { '2026-10-09': 40, '2026-10-12': 0 }, '2026-10-09') === '2026-10-12', 'diaComEspaco só é chamado com o dia cheio, que não existe mais: devolve o vizinho');

ok(nomeNormalizado('Mada Restaurante e Lanches') === 'mada lanches' && nomeNormalizado('MADA lanches LTDA') === 'mada lanches', 'nome normalizado tira acento, caixa e "restaurante/ltda"');
const paradas = [
  { clientId: 'c-mada-cliente', dealId: null, nome: 'Mada Restaurante e lanches', bairro: 'Bom Fim' },
  { clientId: 'c-armazem', dealId: '777', nome: 'Armazém da Redenção', bairro: 'Farroupilha' },
  { clientId: 'c-purple', dealId: '888', nome: 'Purple Drinkeria', bairro: 'Cidade Baixa' },
];
ok(casarCompromisso({ clientId: 'c-mada-lead', dealId: null, nome: 'Mada Restaurante e Lanches', bairro: 'Bom Fim' }, paradas)?.motivo === 'nome', 'Mada: outro cadastro, casa pelo nome no mesmo bairro');
ok(casarCompromisso({ clientId: null, dealId: '777', nome: 'Armazém', bairro: null }, paradas)?.clientId === 'c-armazem', 'Armazém: casa pelo negócio');
ok(casarCompromisso({ clientId: 'c-purple', dealId: null, nome: 'outro nome', bairro: null }, paradas)?.motivo === 'cadastro', 'pelo cadastro quando o resto não casa');
ok(casarCompromisso({ clientId: 'c-x', dealId: '999', nome: 'Mada Restaurante', bairro: 'Centro' }, paradas) === null, 'mesmo nome em OUTRO bairro não casa');
ok(casarCompromisso({ clientId: 'c-x', dealId: null, nome: 'Pizzaria Lua Cheia', bairro: null }, paradas) === null, 'sem casamento: fica fora do plano');

// o dia sugerido: a rota que passa mais perto; senão o primeiro vazio; hoje só antes do meio-dia
const pontos = { '2026-10-08': [{ lat: -30.0346, lng: -51.2177 }], '2026-10-07': [] as Array<{ lat: number; lng: number }> };
const s1 = diaSugerido({ dias, hoje: '2026-10-06', horaBRT: 10, ponto: { lat: -30.0380, lng: -51.2177 }, contagem: { '2026-10-08': 5, '2026-10-09': 15 }, pontosDoDia: pontos });
ok(s1?.dia === '2026-10-08' && /a rota passa a 3[5-9]0 m/.test(s1.motivo), 'sugere quinta: a rota passa a ~380 m (' + (s1 && s1.motivo) + ')');
const s2 = diaSugerido({ dias, hoje: '2026-10-06', horaBRT: 15, ponto: null, contagem: { '2026-10-06': 2, '2026-10-08': 5 }, pontosDoDia: {} });
ok(s2?.dia === '2026-10-07' && s2.motivo === 'está vazio', 'sem ponto, depois do meio-dia: o primeiro dia vazio a partir de amanhã');
ok(diaSugerido({ dias: ['2026-10-09'], hoje: '2026-10-06', horaBRT: 9, ponto: null, contagem: { '2026-10-09': 26 }, pontosDoDia: {} })?.dia === '2026-10-09', 'dia com 26 paradas ainda é sugerível (sem limite)');

if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nplano único: tudo certo');
