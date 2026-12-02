/* Roda na raiz: npx tsx src/utils/meuFunil.teste.ts */
import { montarMeuFunil, passoDoCartao, resumoDoFunil, type LinhaDoFunil } from './meuFunil';

let falhas = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };
const L = (x: Partial<LinhaDoFunil>): LinhaDoFunil => ({ dealId: '1', clientId: 'c1', negocio: 'Lugar', etapaId: '1395880469', mrr: null, proximoPasso: null, ...x });
const HOJE = '2026-12-02';
const nada = new Set<string>();
const sem1 = new Set<string>(['1']); // a fila diz: o negócio 1 está sem passo

ok(passoDoCartao(L({}), HOJE, sem1).estado === 'sem' && passoDoCartao(L({}), HOJE, sem1).passo === 'Sem próximo passo', 'a fila diz sem passo e não há tarefa: sem próximo passo');
ok(passoDoCartao(L({}), HOJE, nada).estado === 'ok' && passoDoCartao(L({}), HOJE, nada).passo === 'próximo passo marcado', 'sem tarefa, mas a fila vê passo (plano do dia, próxima atividade): não cobra');
ok(passoDoCartao(L({ proximoPasso: '2026-11-10T15:00:00Z' }), HOJE, nada).estado === 'ok', 'tarefa velha esquecida com follow-up que a fila vê: não pinta de vermelho');
ok(passoDoCartao(L({ proximoPasso: '2026-12-01T15:00:00Z' }), HOJE, sem1).passo === 'passo vencido há 1 dia', 'tarefa de ontem: vencido há 1 dia');
ok(passoDoCartao(L({ proximoPasso: '2026-11-25T15:00:00Z' }), HOJE, sem1).passo === 'passo vencido há 7 dias', 'tarefa de 25/11: vencido há 7 dias');
ok(passoDoCartao(L({ proximoPasso: '2026-12-02T15:00:00Z' }), HOJE, nada).passo === 'próximo passo hoje', 'tarefa de hoje');
ok(passoDoCartao(L({ proximoPasso: '2026-12-03T12:00:00Z' }), HOJE, nada).passo === 'próximo passo amanhã', 'tarefa de amanhã');
ok(passoDoCartao(L({ proximoPasso: '2026-12-04T12:00:00Z' }), HOJE, nada).passo === 'próximo passo sex 04/12', 'tarefa de sexta: o dia da semana e a data');
ok(passoDoCartao(L({ proximoPasso: '2026-12-03T01:30:00Z' }), HOJE, nada).passo === 'próximo passo hoje', '22h30 de Brasília ainda é hoje (o dia é o de Brasília)');
ok(passoDoCartao(L({ proximoPasso: '2026-12-04T12:00:00Z' }), HOJE, new Set(['1'])).estado === 'sem', 'a fila diz que está sem passo: vale a fila');
ok(passoDoCartao(L({ etapaId: '1395880473' }), HOJE, nada).estado === 'ok' && passoDoCartao(L({ etapaId: '1395880473' }), HOJE, nada).passo === 'esperando o pagamento', 'Ag. Pagamento sem tarefa não cobra passo');

const carteira = [
  L({ dealId: 'a', negocio: 'Zebra', etapaId: '1395880472', proximoPasso: '2026-12-04T12:00:00Z', mrr: 400 }),
  L({ dealId: 'b', negocio: 'Alfa', etapaId: '1395880472', mrr: 300 }),
  L({ dealId: 'c', negocio: 'Beta', etapaId: '1395880469', proximoPasso: '2026-11-30T12:00:00Z' }),
  L({ dealId: 'd', negocio: 'Gama', etapaId: '1398311191', proximoPasso: '2026-12-31T12:00:00Z' }),
  L({ dealId: 'e', negocio: 'Ganho', etapaId: '1396006162' }),
];
const F = montarMeuFunil(carteira, HOJE, new Set(['b', 'c']));
ok(F.grupos.map((g) => g.rotulo).join() === 'Prospecção,Negociação', 'os grupos seguem a ordem do funil e só aparece etapa com negócio');
ok(F.grupos[1].cartoes.map((c) => c.negocio).join() === 'Alfa,Zebra' && F.grupos[1].semPasso === 1, 'em cada etapa, quem está sem passo vem primeiro, e o cabeçalho conta');
ok(F.grupos[0].semPasso === 1 && F.grupos[0].cartoes[0].estado === 'vencido', 'passo vencido conta como "sem próximo passo" no cabeçalho');
ok(F.abertos === 3 && F.semPasso === 2, 'o total: 3 abertos, 2 sem passo (Reciclagem e Ganho ficam fora)');
ok(F.reciclagem.length === 1 && F.reciclagem[0].passo === 'volta em 31/12', 'a Reciclagem fica à parte, com a data de volta');
ok(resumoDoFunil(12, 5) === '12 negócios abertos · 5 sem próximo passo' && resumoDoFunil(1, 0) === '1 negócio aberto · todos com próximo passo' && resumoDoFunil(0, 0) === 'nenhum negócio aberto', 'a linha de resumo');
ok(montarMeuFunil([], HOJE, nada).grupos.length === 0, 'carteira vazia: nenhum grupo');

if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nmeu funil no celular: tudo certo');
