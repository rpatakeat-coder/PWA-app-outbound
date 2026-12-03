// Teste da mensagem das 18h (quentes sem próximo passo no grupo do Field Sales).
//
// Rode com:  node scripts/testar-avisos-sem-passo.cjs
//
// Protege: só quente vai para o grupo (Decisor em diante); negócio com tarefa futura ou no
// Planejamento não é cobrado; "ZZ TESTE" não vai ao grupo; o placar de ontem → hoje conta quem
// resolveu e não zera quando a rota roda de novo no mesmo dia.
const { montarMensagens } = require('../api/avisos-sem-passo.js');

let falhas = 0;
const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };

const hoje = '2026-10-16';
const time = { '1': { nome: 'Ana Lima', primeiro: 'Ana' }, '2': { nome: 'Bia Rocha', primeiro: 'Bia' } };
const neg = (id, ownerId, name, temp, extra) => Object.assign({ id, ownerId, name, temp, dias: 3, tarefas: [] }, extra || {});
const funilLeads = {
  '1395880472': [
    neg('10', '1', 'Cantina Sol', 82, { mrr: 400, dias: 9, tarefas: [{ timestamp: '2026-10-13T12:00:00Z' }, { timestamp: '2026-10-08T12:00:00Z' }] }), // quente, passo venceu 13/10
    neg('11', '2', 'Bar do Porto', 75, { tarefas: [{ timestamp: '2026-10-20T12:00:00Z' }] }), // quente, COM passo
    neg('12', '2', 'Pizza Norte', 64),                                                        // Negociação, nunca teve passo
  ],
  '1395880471': [neg('20', '2', 'Café Azul', 71, { mrr: 300 })],                              // quente em Demo
  '1395880470': [neg('30', '1', 'Lanche Bom', 50), neg('31', '2', 'Grill Leste', 30)],             // Decisor: quente pela etapa
  '1396005401': [neg('40', '1', 'Padaria Sul', 40, { tarefas: [{ timestamp: '2026-10-14T21:00:00Z' }] }), neg('41', '1', 'ZZ TESTE grupo', 90), neg('42', '2', 'Bar Novo', 30)],
};
const planos = [{ data_segunda: '2026-10-12', grade: [null, null, null, null, [{ id: 'c-30' }], null, null] }];

const [m] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje });
const t = m ? m.texto : '';
console.log('\n' + t + '\n');

ok(/^🌇 \*Fecho do dia · 16\/10\*/.test(t), 'o título é o fecho do dia, com a data');
ok(/^🔥 \*4 quentes sem próximo passo · R\$ 700\/mês na mesa\*$/m.test(t), 'conta 4 quentes (Cantina Sol, Pizza Norte, Café Azul, Grill Leste) e soma o MRR na mesa');
ok(!/Padaria Sul|Bar Novo/.test(t), 'Visita não vai mais para a mensagem');
ok(!/Bar do Porto/.test(t), 'quente com tarefa futura não é cobrado');
ok(!/Lanche Bom/.test(t), 'negócio no Planejamento de hoje em diante não é cobrado');
ok(!/ZZ TESTE/.test(t), 'teste não vai ao grupo');
ok(t.indexOf('*Bia (3)*') > -1 && t.indexOf('*Bia (3)*') < t.indexOf('*Ana (1)*'), 'um bloco por pessoa, de quem tem mais para quem tem menos');
ok(/\*Ana \(1\)\*\n• Cantina Sol · Negociação R\$ 400 · venceu 13\/10/.test(t), 'a linha diz etapa, MRR e a data mais recente que venceu (13/10, não 08/10)');
ok(t.indexOf('Pizza Norte') < t.indexOf('Café Azul') && t.indexOf('Café Azul') < t.indexOf('Grill Leste'), 'dentro do bloco: Negociação, Demo, Decisor');
ok(/• Pizza Norte · Negociação$/m.test(t), 'quem nunca teve passo não leva "venceu"');
ok(/fieldtakeat\.vercel\.app/.test(t), 'o rodapé leva o endereço do app');
ok(!/eram/.test(t), 'sem lista de ontem não há placar');
ok(m.estado && m.estado.dia === hoje && m.estado.porDono['2'].length === 3, 'devolve a lista de hoje para gravar');

// o placar: ontem a Ana tinha 2 (um saiu) e a Bia 3 (os mesmos)
{
  const ontem = { dia: '2026-10-15', porDono: { '1': ['10', '99'], '2': ['12', '20', '31'] } };
  const [m2] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje, ontem });
  ok(/^Ontem eram 5 → hoje 4\. Resolveram: Ana 1 ✅$/m.test(m2.texto), 'o placar conta quem saiu da lista desde ontem');
  // rodou de novo no mesmo dia: a base continua a de ontem
  const [m3] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje, ontem: m2.estado });
  ok(/^Ontem eram 5 → hoje 4\. Resolveram: Ana 1 ✅$/m.test(m3.texto), 'rodar de novo no mesmo dia não zera o placar');
  const [m4] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje, ontem: { dia: '2026-10-15', porDono: { '2': ['12', '20', '31'] } } });
  ok(/Ninguém resolveu nenhum\./.test(m4.texto), 'ninguém resolveu: o placar diz isso');
}

// zerou: manda o parabéns com o placar; sem nada para cobrar e sem ontem, não manda
{
  const vazio = { '1395880472': [neg('11', '2', 'Bar do Porto', 75, { tarefas: [{ timestamp: '2026-10-20T12:00:00Z' }] })] };
  const [z] = montarMensagens({ funilLeads: vazio, time, planos, paradas: [], hoje, ontem: { dia: '2026-10-15', porDono: { '2': ['11'] } } });
  ok(z && /Nenhum quente sem próximo passo/.test(z.texto) && /Resolveram: Bia 1 ✅/.test(z.texto), 'zerou: manda o parabéns e o placar');
  ok(montarMensagens({ funilLeads: vazio, time, planos, paradas: [], hoje }).length === 0, 'nada a cobrar e sem ontem: não manda nada');
}

// 19/10/26: visita já FEITA hoje fica na grade (feito: true), mas não é próximo passo
{
  const p2 = [{ data_segunda: '2026-10-12', grade: [null, null, null, null, [{ id: 'c-30', feito: true, fora: true }], null, null] }];
  const [m2] = montarMensagens({ funilLeads, time, planos: p2, paradas: [], hoje });
  ok(/Lanche Bom/.test(m2 ? m2.texto : ''), 'visita feita hoje na grade não tira o negócio da lista');
}

// 01/12/26: o fecho que anima — abre com o dia do time e fecha com amanhã
{
  const dia = { portasPor: { '1': 4, '2': 9, '99': 7 }, demos: 3, vendasHoje: [{ o: '2', nome: 'Padella Pizza' }], vendasMes: 5, mesNome: 'dezembro', planoAmanha: 38, amanhaRotulo: 'Amanhã' };
  const [d] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje, dia });
  const x = d.texto;
  console.log('\n' + x + '\n');
  ok(/^Hoje o time bateu \*13 portas\* e fez \*3 demonstrações\*\. 👏$/m.test(x), 'abre com as portas e as demonstrações do time (quem não é do time não soma)');
  ok(/^🏆 Mais portas: \*Bia \(9\)\*, Ana \(4\)$/m.test(x), 'destaca quem bateu mais portas');
  ok(/^🎉 Venda do dia: \*Padella Pizza\* \(Bia\)$/m.test(x) && /^📈 Dezembro: 5 vendas do time$/m.test(x), 'a venda do dia e a conta do mês');
  ok(x.indexOf('Hoje o time') < x.indexOf('quentes sem próximo passo'), 'a conquista vem antes da cobrança');
  ok(/🚀 Amanhã: 38 visitas no plano do time\. Quem marca o passo hoje começa na frente\.$/.test(x), 'fecha com o plano de amanhã');
  const vazio = { '1395880472': [neg('11', '2', 'Bar do Porto', 75, { tarefas: [{ timestamp: '2026-10-20T12:00:00Z' }] })] };
  const [z] = montarMensagens({ funilLeads: vazio, time, planos, paradas: [], hoje, dia });
  ok(z && /Hoje o time bateu/.test(z.texto) && /Nenhum quente sem próximo passo\. Time redondo!/.test(z.texto) && /Bora!$/.test(z.texto), 'sem quente nenhum, o fecho do dia sai mesmo assim');
  const [s2] = montarMensagens({ funilLeads, time, planos, paradas: [], hoje, dia: { portasPor: {}, demos: 0, vendasHoje: [], vendasMes: 0, planoAmanha: 0 } });
  ok(!/Hoje o time/.test(s2.texto) && /quentes sem próximo passo/.test(s2.texto), 'dia sem nada para contar: sai só a parte dos quentes');
}

// O team leader que vende entra no time da mensagem (03/12/26): o Bruno bateu 6 portas e ficou de fora, porque a
// leitura da equipe era só papel 'rep'. A leitura é PostgREST; aqui se confere o filtro e que é ele que a leitura usa.
{
  const { FILTRO_DO_TIME } = require('../api/avisos-sem-passo.js');
  const fonte = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'avisos-sem-passo.js'), 'utf8');
  ok(FILTRO_DO_TIME === 'or=(papel.eq.rep,conta_no_time.is.true)&ativo=eq.true', 'o time é executivo ativo ou gestor ativo que conta no time');
  ok(fonte.includes("lerSupabase('equipe_cockpit?select=profile_id,nome&' + FILTRO_DO_TIME, chave)") && !fonte.includes('papel=eq.rep'), 'a leitura da equipe usa esse filtro, e não só rep');
  /* o filtro, aplicado como o PostgREST aplica */
  const passa = (e) => (e.papel === 'rep' || e.conta_no_time === true) && e.ativo === true;
  const equipe = [{ n: 'rep', papel: 'rep', conta_no_time: false, ativo: true }, { n: 'lider', papel: 'manager', conta_no_time: true, ativo: true },
    { n: 'gestor', papel: 'manager', conta_no_time: false, ativo: true }, { n: 'saiu', papel: 'rep', conta_no_time: false, ativo: false }, { n: 'lider que saiu', papel: 'manager', conta_no_time: true, ativo: false }];
  ok(equipe.filter(passa).map((e) => e.n).join() === 'rep,lider', 'entra o executivo e o team leader; gestor e quem saiu ficam fora');
  const [m] = montarMensagens({ funilLeads: [], time: { 1: { nome: 'Ana Reis', primeiro: 'Ana' }, 2: { nome: 'Bruno Martins', primeiro: 'Bruno' } }, planos: [], paradas: [], hoje: '2026-12-03',
    dia: { portasPor: { 1: 7, 2: 6, 9: 4 }, demos: 0, vendasHoje: [], vendasMes: 0, planoAmanha: 0 } });
  ok(m.texto.includes('bateu *13 portas*') && m.texto.includes('Mais portas: *Ana (7)*, Bruno (6)') && !m.texto.includes('(4)'),'com o team leader no time, as portas dele contam e ele é nomeado; quem não é do time segue fora');
}

if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\navisos das 18h: tudo certo');
