// Teste dos avisos da fila (push). Roda: npx tsx src/utils/avisosDaFila.teste.ts
import { acaoDoAviso, avisoDoFecho, avisoFichaPendente, avisoVenda, montarAviso, motivoDoAviso, type ItemAviso, type ProximoAviso } from '../../supabase/functions/_compartilhado/avisosDaFila';
import { quenteEsfriando, secaoDoItem } from '../../supabase/functions/_compartilhado/filaDoDinheiro';

let falhas = 0;
const ok = (c: unknown, m: string) => { if (c) console.log('OK   ', m); else { falhas++; console.log('FALHA', m); } };
const dep = { secaoDoItem, quenteEsfriando };
const hoje = '2026-12-01';
const I = (x: Partial<ItemAviso>): ItemAviso => ({ dealId: '1', negocio: 'Summer', etapaId: '1396005401', venceu: true, prazo: '2026-11-30', motivo: 'venceu', grupo: 'agora', porque: 'Combinou retorno ontem e ainda não falou.', score: 10, verbo: 'Ligar', pessoa: null, presencial: false, ...x });

ok(acaoDoAviso({ verbo: 'Ligar', pessoa: null }) === 'Ligar', 'sem pessoa, o título não repete o nome do lugar');
ok(acaoDoAviso({ verbo: 'Ligar', pessoa: 'Marcos Silva' }) === 'Ligar para Marcos', 'com pessoa, vai o primeiro nome');
ok(motivoDoAviso(I({ porque: "Follow-up de hoje: Visita - D'gust Sorveteria", negocio: "D'gust Sorveteria" }), hoje) === 'Combinado para hoje', 'assunto cru que só repete o nome vira "Combinado para hoje"');
ok(motivoDoAviso(I({ porque: 'Follow-up de hoje: follow up para chamar pra demo' }), hoje) === 'Combinado para hoje: follow up para chamar pra demo', 'o combinado de verdade fica');
ok(/Parado há 56 dias\. Decida hoje/.test(motivoDoAviso(I({ prazo: '2026-10-06' }), hoje)), 'parado há mais de 30 dias pede decisão');

const fila = { hoje, itens: [
  I({ dealId: 'v', negocio: 'Grupo Tropicalia', verbo: 'Visitar', presencial: true, score: 99 }),
  I({ dealId: 'a', negocio: 'Summer', score: 50 }),
  I({ dealId: 'b', negocio: 'Kasarao', prazo: '2026-11-27', score: 40 }),
  I({ dealId: 'velho', negocio: 'Vasco', prazo: '2026-10-06', score: 90 }),
] };
const m12 = montarAviso('1230', fila, 0, new Set(), dep)!;
ok(m12.deal === 'a' && m12.aviso.titulo === 'Summer · Ligar', '12:30 é ligação: não manda a visita, e o título é "Summer · Ligar"');
ok(/Hora das ligações\. Combinou retorno ontem/.test(m12.aviso.texto) && /mais 1 ligação para hoje/.test(m12.aviso.texto), '12:30 conta só as ligações que cabem hoje (o de 56 dias fica fora da conta)');
const m17 = montarAviso('1730', fila, 0, new Set(['negocio:a']), dep)!;
ok(m17.deal === 'b', '17:30 não repete o negócio das 12:30');
ok(!/Visitar/.test(m17.aviso.titulo), '17:30 não manda visitar');
ok(!/77|negócios na fila/.test(m12.aviso.texto + m17.aviso.texto), 'não existe mais "mais N negócios na fila"');

const prox: ProximoAviso[] = [{ dealId: 'd', negocio: 'Sabor da Ilha', pessoa: 'Marcos Lima', presencial: true, assunto: 'Reunião', dia: '2026-12-02', hora: '10:00' }];
const mv = montarAviso('1730', { ...fila, proximos: prox }, 0, new Set(), dep, '2026-12-02')!;
ok(mv.aviso.titulo === 'Sabor da Ilha · amanhã às 10h' && /Confirme hoje com Marcos pelo WhatsApp/.test(mv.aviso.texto) && mv.aviso.acoes[0].acao === 'whatsapp', '17:30: a demonstração de amanhã vem primeiro, com o WhatsApp a um toque');
const ms = montarAviso('1730', { ...fila, proximos: prox }, 0, new Set(), dep, '2026-12-07');
ok(ms!.deal !== 'd', 'encontro que não é no próximo dia útil não vira véspera');

const semPasso = { hoje, itens: [I({ dealId: 's', negocio: 'Café Águia', venceu: false, prazo: null, motivo: 'sem_passo', grupo: 'destravar', porque: '' })] };
const msp = montarAviso('1230', semPasso, 0, new Set(), dep)!;
ok(msp.aviso.titulo === 'Café Águia · Marcar o próximo passo', 'sem ligação pendente, o aviso pede o próximo passo de um negócio');
ok(montarAviso('1230', { hoje, itens: [] }, 0, new Set(), dep) === null, 'fila zerada: nada');
ok(montarAviso('0830', fila, 0, new Set(['quente:v', 'negocio:a', 'negocio:b', 'negocio:velho']), dep) === null, '08:30 com tudo já avisado: nada');
const m18 = montarAviso('1805', fila, 0, new Set(['negocio:a', 'negocio:b']), dep)!;
ok(m18.deal === 'velho' && /Parado há 56 dias/.test(m18.aviso.texto), '18:05 pega o que sobrou e diz que é decisão');
ok([m12, m17, mv, msp, m18].every((x) => x.aviso.titulo.length <= 64 && x.aviso.texto.length <= 150), 'títulos até 64 e textos até 150 caracteres');

ok(motivoDoAviso(I({ porque: 'Follow-up de hoje: LIGAR' }), hoje) === 'Combinado para hoje', 'texto que só repete o verbo (LIGAR) não vira combinado');
ok(motivoDoAviso(I({ porque: 'Follow-up de hoje: LEVAR A MAQUININHA' }), hoje) === 'Combinado para hoje: levar a maquininha', 'caixa alta vira minúscula');
const soVisita = { hoje, itens: [I({ dealId: 'v', negocio: 'Grupo Tropicalia', verbo: 'Visitar', presencial: true })] };
ok(montarAviso('1230', soVisita, 0, new Set(), dep)!.aviso.titulo === 'Grupo Tropicalia · Remarcar a visita', 'só visita atrasada: o aviso pede para remarcar');

// ── 2ª rodada: ficha pendente, venda e fecho ──
ok(avisoFichaPendente({ nome: 'Julyan Ristorant', hora: '10:21', clientId: 'c1' }).titulo === 'Julyan Ristorant · e agora?', 'ficha pendente: o lugar e a pergunta');
ok(/visita das 10:21 já contou/.test(avisoFichaPendente({ nome: 'X', hora: '10:21', clientId: 'c1' }).texto), 'ficha pendente: diz que a visita já contou');
const vd = { quem: 'Marco Filho', negocio: 'Mare Cozinha', negocioId: '9', pts: 200, nDoTime: 3, nMinhas: 2, mes: 12 };
ok(avisoVenda({ ...vd, minha: false }).titulo === 'Marco fechou Mare Cozinha' && /3ª venda do time em dezembro/.test(avisoVenda({ ...vd, minha: false }).texto), 'venda do colega: quem, onde e a conta do time no mês');
ok(avisoVenda({ ...vd, minha: true }).titulo === 'Venda confirmada: Mare Cozinha' && avisoVenda({ ...vd, minha: true }).texto.includes('+200 pts') && /sua 2ª venda de dezembro/.test(avisoVenda({ ...vd, minha: true }).texto), 'a própria venda: confirmação, pontos e a conta dela');
ok(avisoDoFecho({ portas: 6, pendentes: ['Bar do Zé'], sequencia: null }).titulo === 'Bar do Zé ficou sem próximo passo', 'fecho com 1 pendência: diz qual lugar');
ok(avisoDoFecho({ portas: 6, pendentes: ['A', 'B', 'C'], sequencia: null }).texto === 'A, B e mais 1. Feche o dia em 1 minuto.', 'fecho com 3 pendências: os dois primeiros e o resto');
ok(avisoDoFecho({ portas: 5, pendentes: [], sequencia: 19 }).texto === 'Feche o dia em 1 toque. Sequência de 19 dias: não quebre.', 'fecho sem pendência: a sequência em jogo');

console.log(falhas ? `\n${falhas} falha(s)` : '\navisos da fila: tudo certo');
if (falhas) process.exit(1);
