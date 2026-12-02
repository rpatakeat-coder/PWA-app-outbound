// Teste da ficha de rua (regras do servidor espelhadas + bloco DESFECHO_VISITA).
//
// Rode com:  npx tsx src/utils/fichaDeRua.teste.ts
//
// Protege o que custa caro errar: sugerir uma etapa que o servidor recusa
// (pular fase, Ganho), mandar "decisor_alcancado: nao", salvar sem o que é
// obrigatório, e pedir o nome do lugar para "Bar do Zé".
import {
  opcoesAgora, HORARIOS, ondeFalta, dataDaVolta,
  ETAPA, FICHA_VAZIA, COMO_FOI, ID_FECHOU_DE_VEZ, TEXTO_FECHOU_DE_VEZ, avisosDeRegra, ehFechouDeVez, etapaSugerida, faltandoParaEtapa, montarPropriedades, movimentoPermitido, notaDaVisita,
  pareceNomeDePessoa, proximoPassoDaFicha, rotuloSalvar, faltaNoProximo, proximoDiaUtil, type Ficha,
  degrausDaFicha, escadaAte, horaLivre, valorValido, normalizarCelular,
  GARGALO_OUTRA, HORARIO_OUTRO, MOTIVOS_PERDIDO, dorDaFicha, horarioDaFicha, horarioParaHubspot, pedeHorarioDoDono, papelDaFicha, papelParaHubspot, rotuloDoHorario, rotuloDoMotivo, tipoDaFicha,
} from './fichaDeRua';
import { MOTIVOS_SEM_INTERESSE } from './registroDaFila';

let falhas = 0;
const ok = (c: boolean, m: string) => {
  console.log((c ? 'OK    ' : 'FALHA ') + m);
  if (!c) falhas++;
};
const F = (x: Partial<Ficha>): Ficha => ({ ...FICHA_VAZIA, ...x });
const BACKLOG = '1396007427';

// regras do servidor
ok(!movimentoPermitido(ETAPA.prospeccao, ETAPA.decisor).ok, 'Prospecção → Decisor pula fase: recusado');
ok(movimentoPermitido(ETAPA.prospeccao, ETAPA.visita).ok, 'Prospecção → Visita: aceito');
ok(movimentoPermitido(ETAPA.negociacao, ETAPA.visita).ok, 'voltar é permitido');
ok(movimentoPermitido(ETAPA.prospeccao, ETAPA.perdido).ok && movimentoPermitido(ETAPA.reciclagem, ETAPA.demo).ok, 'Perdido/Reciclagem isentos nos dois sentidos');
ok(!movimentoPermitido(ETAPA.pagamento, ETAPA.ganho).ok, 'Ganho nunca é destino (só ASAAS)');
ok(!movimentoPermitido(BACKLOG, ETAPA.visita).ok && movimentoPermitido(BACKLOG, ETAPA.prospeccao).ok, 'de Backlog só dá para ir a Prospecção');

// sugestão
ok(etapaSugerida({ atual: ETAPA.prospeccao, comoFoi: 'decisor_ausente', proximo: 'voltar7', primeiraVisita: true }) === ETAPA.visita, '1ª visita em Prospecção sugere Visita');
ok(etapaSugerida({ atual: ETAPA.visita, comoFoi: 'falou_com_decisor', proximo: 'reuniao', primeiraVisita: false }) === ETAPA.decisor, 'decisor + reunião em Visita sugere Conversa com Decisor');
ok(etapaSugerida({ atual: ETAPA.prospeccao, comoFoi: 'falou_com_decisor', proximo: 'reuniao', primeiraVisita: true }) === ETAPA.visita, 'decisor + reunião em Prospecção sobe só um degrau (Visita), não pula');
ok(etapaSugerida({ atual: null, comoFoi: 'decisor_ausente', proximo: 'voltar_horario', primeiraVisita: true }) === null, 'etapa desconhecida: não sugere mover (chutava Prospecção e pedia origem sem campo)');
ok(etapaSugerida({ atual: null, comoFoi: 'sem_interesse', proximo: 'sem_interesse', primeiraVisita: true }) === ETAPA.perdido, 'etapa desconhecida + sem interesse: Perdido continua valendo');
ok(etapaSugerida({ atual: ETAPA.negociacao, comoFoi: 'sem_interesse', proximo: 'sem_interesse', primeiraVisita: false }) === ETAPA.perdido, 'Sem interesse sugere Perdido de qualquer etapa');
ok(etapaSugerida({ atual: ETAPA.visita, comoFoi: 'decisor_ausente', proximo: 'ligar_amanha', primeiraVisita: false }) === null, 'Ligar amanhã mantém a etapa');
ok(etapaSugerida({ atual: ETAPA.demo, comoFoi: 'falou_com_decisor', proximo: 'reuniao', primeiraVisita: false }) === null, 'já além de Decisor: não sugere voltar');
ok(etapaSugerida({ atual: BACKLOG, comoFoi: 'decisor_ausente', proximo: 'voltar7', primeiraVisita: true }) === ETAPA.prospeccao, 'Backlog na 1ª visita: sugere Prospecção (o degrau possível)');

// campos obrigatórios
ok(faltandoParaEtapa(ETAPA.decisor, { celular: '27999', gargalo_operacional: 'Fila', nome_do_sistema: '' }).join() === 'nome_do_sistema', 'Decisor exige o sistema que falta');
ok(faltandoParaEtapa(ETAPA.visita, {}).length === 0, 'Visita não exige nada');
ok(faltandoParaEtapa(ETAPA.prospeccao, {}).join() === 'origem_do_lead', 'Prospecção exige origem_do_lead');

/* TODA VISITA SAI COM PRÓXIMO PASSO (29/10/26, Julyan depois de ver uma ficha salvar em branco:
   "TODA VISITA TEM QUE TER UM PRÓXIMO PASSO"). O Salvar trava enquanto falta — e trava SEM
   tocar no Cheguei: o check-in é outro botão, acontece antes, e a visita já está contada e
   provada quando esta ficha abre. O que a trava protege é a saída do lead.
   14/10/26 segue valendo: o que a ETAPA pede nunca travou a visita — vira aviso. */
ok(!rotuloSalvar(F({})).pode && rotuloSalvar(F({})).texto === 'Escolha como foi', 'ficha vazia não salva, e o botão diz o que falta');
ok(!rotuloSalvar(F({ comoFoi: 'decisor_ausente' })).pode, 'só o como foi: ainda falta o próximo passo');
ok(rotuloSalvar(F({ comoFoi: 'decisor_ausente' })).texto === 'Escolha o próximo passo', 'e o botão pede exatamente ele');
ok(!rotuloSalvar(F({ proximo: 'ligar_amanha' })).pode, 'só o próximo passo: ainda falta como foi');
ok(rotuloSalvar(F({ comoFoi: 'decisor_ausente', proximo: 'voltar7' })).texto === 'Falta o dia da volta', 'meio próximo passo: o botão nomeia o que falta');
const inteira = rotuloSalvar(F({ comoFoi: 'falou_com_decisor', proximo: 'voltar7', dataVolta: '2026-09-29' }));
ok(inteira.pode && inteira.completa && inteira.texto === 'Salvar', 'ficha inteira: o botão volta a dizer só "Salvar"');
ok(!rotuloSalvar(F({ comoFoi: 'decisor_ausente', proximo: 'reuniao' })).completa, 'reunião sem dia não conta como completa');
ok(faltaNoProximo(F({ comoFoi: 'sem_interesse', proximo: 'sem_interesse' })) === 'o motivo', 'sem interesse ainda pede o motivo — virou checagem própria, não sumiu');
ok(faltaNoProximo(F({ proximo: 'reuniao', diasReuniao: 0 })) === 'a hora da reunião', 'reunião hoje ainda pede a hora');
ok(faltaNoProximo(F({})) === null, 'sem próximo passo escolhido, não falta nada nele');

// próximo passo e nota
const hoje = '2026-09-25'; // sexta
ok(proximoPassoDaFicha(F({ proximo: 'ligar_amanha' }), hoje)?.data === '2026-09-28', 'Ligar amanhã numa sexta cai na segunda');
ok(proximoPassoDaFicha(F({ proximo: 'sem_interesse' }), hoje) === null, 'Sem interesse não cria tarefa (vira Perdido)');
const nota = notaDaVisita(F({ comoFoi: 'decisor_ausente', proximo: 'voltar7', dataVolta: '2026-10-02', dor: 'Fila', sistema: 'Consumer' }), { cliente: 'Bar do Zé', ocorridoEm: '2026-09-25T15:00:00Z', hoje });
ok(nota.startsWith('DESFECHO_VISITA v1\n'), 'nota começa com a linha do contrato');
ok(/\ndecisor_alcancado: \n/.test(nota), 'decisor ausente: decisor_alcancado VAZIO, nunca "nao"');
ok(/\nproximo_passo: visita \| 2026-10-02 \| Voltar para nova visita\n/.test(nota), 'proximo_passo no formato canal | data | ação');
ok(/\ndor: Fila\n/.test(nota) && /sistema: Consumer/.test(nota), 'dor e sistema vão no bloco');
ok(/\ndecisor_alcancado: sim\n/.test(notaDaVisita(F({ comoFoi: 'falou_com_decisor', proximo: 'reuniao', diasReuniao: 1 }), { cliente: 'x', ocorridoEm: 'x', hoje })), 'falou com quem decide: "sim"');

// nome de pessoa
ok(pareceNomeDePessoa('Amanda') && pareceNomeDePessoa('FRANCISCO'), 'Amanda / FRANCISCO parecem pessoa');
ok(!pareceNomeDePessoa('Bar do Zé') && !pareceNomeDePessoa('Avelí') && !pareceNomeDePessoa('Marcos Bar'), 'nome de lugar não pede correção');

// folha "Mudar etapa": propriedades no formato do servidor
const demo = montarPropriedades(ETAPA.demo, { plano_apresentado: 'Pro', valor_de_mrr: '249,90', data_da_reuniao: '2026-09-30' }, {});
ok(demo.propriedades.valor_de_mrr === '249.9' && demo.propriedades.data_da_reuniao === String(Date.UTC(2026, 8, 30)) && !Object.keys(demo.erros).length,
  'Demo: MRR com vírgula vira número e a data vira meia-noite UTC em ms (igual ao Cockpit)');
ok(montarPropriedades(ETAPA.demo, { plano_apresentado: 'Plano X', valor_de_mrr: '0', data_da_reuniao: '30/09' }, {}).erros.plano_apresentado === 'Escolha uma das opções.',
  'picklist fora da lista é recusada no app');
ok(Object.keys(montarPropriedades(ETAPA.demo, { plano_apresentado: 'Pro', valor_de_mrr: '0', data_da_reuniao: '30/09' }, {}).erros).length === 2, 'MRR 0 e data mal escrita são recusados');
ok(!Object.keys(montarPropriedades(ETAPA.decisor, {}, { celular: '+5527999', gargalo_operacional: 'Fila', nome_do_sistema: 'Saipos' }).erros).length,
  'o que o negócio já tem não é pedido de novo');
ok(montarPropriedades(ETAPA.perdido, { motivo_do_perdido: 'Outros' }, {}).erros.observacao__desqualificado !== undefined, 'Perdido por "Outros" pede o texto');
ok(!Object.keys(montarPropriedades(ETAPA.perdido, { motivo_do_perdido: 'Preço' }, {}).erros).length, 'Perdido por "Preço" não pede texto');

// ---- v4.1: "E agora?" depende do "Como foi?" ----
ok(opcoesAgora('decisor_ausente')[0].proximo === 'voltar_horario', 'quem decide não estava: primeira opção é voltar no horário do dono');
/* 02/12/26 (pacote do design, 2ª leva) */
{
  const fech = opcoesAgora('estabelecimento_fechado');
  ok(fech.filter((o) => o.proximo === 'sem_interesse').length === 1 && fech[fech.length - 1].id === ID_FECHOU_DE_VEZ && fech[fech.length - 1].rotulo === 'Fechou de vez', 'estava fechado: a única saída para Perdido é "Fechou de vez", por último');
  ok(!opcoesAgora('estabelecimento_fechado', ETAPA.ganho).some((o) => o.id === ID_FECHOU_DE_VEZ), 'cliente ganho: "Fechou de vez" não aparece (não leva negócio ganho a Perdido)');
  ok(COMO_FOI.find((c) => c.id === 'sem_interesse')?.rotulo === 'Me barraram' && COMO_FOI.every((c) => !!c.sub), '"Me barraram" é o nome do desfecho sem_interesse, e toda resposta tem a linha de baixo');
  const barr = opcoesAgora('sem_interesse');
  ok(barr[0].rotulo === 'Tentar de novo em outro horário' && barr[0].proximo === 'voltar7' && barr.some((o) => o.rotulo === 'Deixar para depois' && o.proximo === 'reciclagem'), 'me barraram: tentar de novo (volta com dia) ou deixar para depois (Reciclagem)');
  ok(ehFechouDeVez(F({ comoFoi: 'estabelecimento_fechado', proximo: 'sem_interesse' })) && !ehFechouDeVez(F({ comoFoi: 'sem_interesse', proximo: 'sem_interesse' })), 'fechou de vez = estava fechado + perdido');
  const ctx = { jaFalou: false, decisorConhecido: false };
  ok(avisosDeRegra(F({ comoFoi: 'decisor_ausente', proximo: 'sem_interesse' }), ctx).length === 1 && /ainda não falou com quem decide/.test(avisosDeRegra(F({ comoFoi: 'decisor_ausente', proximo: 'sem_interesse' }), ctx)[0]), 'perdido sem ter falado com quem decide: avisa');
  ok(avisosDeRegra(F({ comoFoi: 'decisor_ausente', proximo: 'sem_interesse' }), { jaFalou: true, decisorConhecido: false }).length === 0, 'já falou com quem decide numa visita anterior: sem aviso');
  ok(avisosDeRegra(F({ comoFoi: 'estabelecimento_fechado', proximo: 'sem_interesse' }), ctx).length === 0, 'fechou de vez é a exceção: sem aviso');
  ok(avisosDeRegra(F({ comoFoi: 'falou_com_decisor', proximo: 'voltar7' }), ctx).length === 1 && /nome de quem decide/.test(avisosDeRegra(F({ comoFoi: 'falou_com_decisor', proximo: 'voltar7' }), ctx)[0]), 'falou com quem decide sem dizer o nome: avisa');
  ok(avisosDeRegra(F({ comoFoi: 'falou_com_decisor', decisor: 'Carlos' }), ctx).length === 0 && avisosDeRegra(F({ comoFoi: 'falou_com_decisor' }), { jaFalou: false, decisorConhecido: true }).length === 0, 'com o nome na ficha ou no negócio: sem aviso');
  ok(rotuloSalvar(F({ comoFoi: 'decisor_ausente', proximo: 'sem_interesse', motivoPerdido: 'Preço' })).pode && rotuloSalvar(F({ comoFoi: 'estabelecimento_fechado', proximo: 'sem_interesse', motivoPerdido: 'Outros', motivoTexto: TEXTO_FECHOU_DE_VEZ })).pode, 'os avisos não travam: a ficha salva; "Fechou de vez" já vem com o motivo e o texto');
}
ok(opcoesAgora('falou_com_decisor').filter((o) => o.proximo === 'reuniao').map((o) => o.dias).join() === '0,1,3,5', 'falou com quem decide: reunião hoje e em 1, 3 e 5 dias úteis');
ok(opcoesAgora(null).length === 0, 'sem desfecho: nenhuma opção');
{
  const p = proximoPassoDaFicha({ ...FICHA_VAZIA, comoFoi: 'decisor_ausente', proximo: 'voltar_horario', horario: '14h30_17h30', dataVolta: '2026-09-29' }, '2026-09-25');
  ok(!!p && p.tipo === 'visita' && p.texto.includes('14h30–17h30') && p.data === '2026-09-29', 'voltar no horário do dono: visita no dia que o executivo escolheu, com o horário');
  ok(HORARIOS.filter((h) => h.hs).length === 4 && HORARIOS.length === 5, 'quatro faixas de horário + "Outro horário"');
}

// ---- horário: os valores do app são os que a hubspot-sync aceita ----
{
  // eslint-free: o teste roda com o cwd na raiz do repositório
  const fs = require('fs');
  const edge = fs.readFileSync('supabase/functions/hubspot-sync/index.ts', 'utf8');
  const i = edge.indexOf('HORARIOS_DECISOR = new Set([');
  const trecho = i >= 0 ? edge.slice(i, edge.indexOf('])', i)) : '';
  const aceitos = (trecho.match(/'([^']*)'/g) ?? []).map((x: string) => x.slice(1, -1));
  ok(aceitos.length === 4 && HORARIOS.filter((h) => h.hs).every((h) => aceitos.includes(h.hs as string)), 'os 4 horários do app são os valores aceitos pela hubspot-sync');
  ok(HORARIOS.filter((h) => !h.hs).map((h) => h.valor).join() === HORARIO_OUTRO, 'só o "Outro horário" fica sem valor do HubSpot');
}

// ---- 14/10/26: listas únicas e os "Outro"/"Outra" que nunca vão ao enum ----
{
  ok(MOTIVOS_PERDIDO.map((m) => m.valor).join('|') === 'Preço|Funcionalidade|Não quer mudar de sistema|Sem retorno|Reembolso|Outros', 'motivos: a lista única, na ordem');
  ok(rotuloDoMotivo('Reembolso') === 'Estorno', 'Reembolso aparece como Estorno');
  ok(MOTIVOS_SEM_INTERESSE.join('|') === MOTIVOS_PERDIDO.map((m) => m.valor).join('|'), 'a fila de Tarefas usa a mesma lista');
  const fs = require('fs');
  const stages = fs.readFileSync('src/constants/stages.ts', 'utf8');
  ok(stages.includes(`'${MOTIVOS_PERDIDO.map((m) => m.valor).join("', '")}'`), 'o fallback do modal antigo (stages.ts) tem a mesma lista');
  ok(stages.includes("'GoogleMaps', 'Familia', 'Eventos'") && !stages.includes("'Família'"), 'origem: Familia sem acento, o valor do servidor');

  ok(faltaNoProximo(F({ comoFoi: 'sem_interesse', proximo: 'sem_interesse', motivoPerdido: 'Funcionalidade', moverEtapa: false })) === 'o que pesou', 'Funcionalidade sem texto: pede o que pesou');
  ok(rotuloSalvar(F({ comoFoi: 'sem_interesse', proximo: 'sem_interesse', motivoPerdido: 'Preço', moverEtapa: false })).pode, 'Preço: o que pesou é opcional');

  const perdidoOpc = montarPropriedades(ETAPA.perdido, { motivo_do_perdido: 'Sem retorno', observacao__desqualificado: '  3 ligações, nada ' }, {});
  ok(perdidoOpc.propriedades.observacao__desqualificado === '3 ligações, nada' && !Object.keys(perdidoOpc.erros).length, 'o que pesou opcional vai quando escrito');
  ok(montarPropriedades(ETAPA.perdido, { motivo_do_perdido: 'Outros', observacao__desqualificado: 'x'.repeat(400) }, {}).propriedades.observacao__desqualificado.length === 300, 'o que pesou corta em 300');

  const dorOutra = montarPropriedades(ETAPA.decisor, { celular: '27999998888', nome_do_sistema: 'Saipos', gargalo_operacional: GARGALO_OUTRA, gargalo_outro: ' Delivery atrasa ' }, {});
  ok(!('gargalo_operacional' in dorOutra.propriedades) && dorOutra.gargaloOutro === 'Delivery atrasa' && !Object.keys(dorOutra.erros).length, 'dor "Outra": sai das propriedades e vai como gargaloOutro');
  ok(montarPropriedades(ETAPA.decisor, { celular: '27999998888', nome_do_sistema: 'Saipos', gargalo_operacional: GARGALO_OUTRA }, {}).erros.gargalo_operacional === 'Escreva qual é a dor.', 'dor "Outra" sem texto: pede a dor');
  ok(montarPropriedades(ETAPA.decisor, { celular: '27999998888', nome_do_sistema: 'Saipos', gargalo_operacional: 'Fila' }, {}).gargaloOutro === undefined, 'dor da lista: sem gargaloOutro');

  ok(papelParaHubspot('Sócio') === 'Dono' && papelParaHubspot('Gerente') === 'Gerente' && papelParaHubspot('Chef') === undefined && papelParaHubspot('Outro') === undefined, 'papel: Sócio vai como Dono; o resto não vai');
  ok(rotuloDoHorario('10h_11h30') === '10h–11h30' && rotuloDoHorario('Só sábado') === 'Só sábado' && rotuloDoHorario(HORARIO_OUTRO) === '', 'horário livre aparece como foi escrito');

  const livre = F({ comoFoi: 'decisor_ausente', proximo: 'voltar_horario', dataVolta: '2026-10-20', dorOutra: 'Delivery atrasa', horario: 'outro', horarioOutro: 'Só sábado de manhã',
    papel: 'Outro', papelOutro: 'Chef', decisor: 'Ana', tipo: 'Outro', tipoOutro: 'Food truck' });
  ok(dorDaFicha(livre) === 'Delivery atrasa' && horarioDaFicha(livre) === 'Só sábado de manhã' && papelDaFicha(livre) === 'Chef' && tipoDaFicha(livre) === 'Food truck', 'os "Outro" gravam o texto');
  const notaLivre = notaDaVisita(livre, { cliente: 'x', ocorridoEm: 'x', hoje });
  ok(/\ndor: Delivery atrasa\n/.test(notaLivre) && /\npapel: Chef\n/.test(notaLivre) && /dono costuma estar: Só sábado de manhã/.test(notaLivre) && /tipo: Food truck/.test(notaLivre), 'a nota leva os textos livres');
  ok(proximoPassoDaFicha(livre, hoje)?.texto === 'Voltar no horário do dono (Só sábado de manhã)', 'a volta usa o horário digitado');
  const notaPesou = notaDaVisita(F({ comoFoi: 'sem_interesse', proximo: 'sem_interesse', motivoPerdido: 'Funcionalidade', motivoTexto: 'sem KDS' }), { cliente: 'x', ocorridoEm: 'x', hoje });
  ok(/sem interesse: Funcionalidade \(sem KDS\)/.test(notaPesou), 'o que pesou vai na nota');
}

// ---- 03/10/26: a volta à porta tem o dia escolhido pelo executivo, não 7 dias fixos ----
{
  ok(!opcoesAgora('decisor_ausente').some((o) => /7 dias/.test(o.rotulo)), 'nenhuma opção promete "7 dias" fixo');
  for (const proximo of ['voltar7', 'voltar_horario', 'voltar_amanha'] as const) {
    ok(proximoPassoDaFicha(F({ comoFoi: 'decisor_ausente', proximo }), hoje) === null, proximo + ' sem dia escolhido não vira tarefa');
    ok(faltaNoProximo(F({ comoFoi: 'decisor_ausente', proximo, moverEtapa: false })) === 'o dia da volta', proximo + ' sem dia: ainda pede o dia da volta');
    ok(proximoPassoDaFicha(F({ comoFoi: 'decisor_ausente', proximo, dataVolta: '2026-09-30' }), hoje)?.data === '2026-09-30', proximo + ': a tarefa cai no dia escolhido');
  }
  ok(rotuloSalvar(F({ comoFoi: 'decisor_ausente', proximo: 'voltar7', dataVolta: '2026-09-29', moverEtapa: false })).pode, 'com o dia escolhido, salva');
  ok(proximoDiaUtil('2026-09-25', 2) === '2026-09-29', '"Em 2 dias" numa sexta cai na terça (pula o fim de semana)');
}

// ── 14/10/26: "Apresentei agora", "Reunião hoje", degraus e valor de lixo ──
{
  const op = opcoesAgora('falou_com_decisor');
  ok(op[0].proximo === 'apresentei' && op[1].dias === 0, 'falou com quem decide: Apresentei agora e Reunião hoje vêm primeiro');
  ok(!opcoesAgora('decisor_ausente').some((o) => o.proximo === 'apresentei'), 'sem quem decide, não há "apresentei"');
  ok(faltaNoProximo(F({ comoFoi: 'falou_com_decisor', proximo: 'reuniao', diasReuniao: 0 })) === 'a hora da reunião', 'reunião hoje pede a hora');
  const rh = proximoPassoDaFicha(F({ comoFoi: 'falou_com_decisor', proximo: 'reuniao', diasReuniao: 0, horaReuniao: '15:00' }), hoje);
  ok(rh?.data === hoje && rh?.hora === '15:00' && rh?.tipo === 'reuniao', 'reunião hoje: tarefa de hoje, na hora escolhida');
  ok(rotuloSalvar(F({ comoFoi: 'falou_com_decisor', proximo: 'apresentei' })).pode, 'apresentei agora salva sem plano/MRR (a etapa é que espera)');
  ok(proximoPassoDaFicha(F({ comoFoi: 'falou_com_decisor', proximo: 'apresentei' }), hoje)?.texto === 'Retorno da proposta', 'apresentei: próximo passo é o retorno da proposta');
  ok(escadaAte(ETAPA.visita, ETAPA.demo).join() === [ETAPA.decisor, ETAPA.demo].join(), 'de Visita até Demo: Decisor e Demo, nessa ordem');
  ok(escadaAte(ETAPA.prospeccao, ETAPA.demo).length === 3, 'de Prospecção até Demo: três degraus');
  ok(escadaAte(ETAPA.negociacao, ETAPA.demo).length === 0 && escadaAte(null, ETAPA.demo).length === 0, 'já além, ou etapa desconhecida: nenhum degrau');
  ok(!valorValido('.') && !valorValido('VERIFICAR') && !valorValido('x') && valorValido('Saipos') && valorValido('449'), 'o "." e o "VERIFICAR" contam como vazio');
  const val = { celular: '27999990000', gargalo_operacional: 'Fila', nome_do_sistema: 'Saipos', plano_apresentado: 'Pro', valor_de_mrr: '449', motivo_do_perdido: '' };
  const tudo = degrausDaFicha({ degraus: [ETAPA.decisor, ETAPA.demo], valores: val, negocio: {}, digitado: new Set(['plano_apresentado', 'valor_de_mrr']), dorLivre: '', hoje });
  ok(tudo.vai.length === 2 && !tudo.paraEm, 'com tudo, sobe Decisor e Demo no mesmo toque');
  ok(tudo.vai[1].propriedades.data_da_reuniao === String(Date.UTC(2026, 8, 25)), 'a data da reunião é hoje (meia-noite UTC)');
  const semSis = degrausDaFicha({ degraus: [ETAPA.decisor, ETAPA.demo], valores: { ...val, nome_do_sistema: '.' }, negocio: { nome_do_sistema: '.' }, digitado: new Set(), dorLivre: '', hoje });
  ok(semSis.vai.length === 0 && semSis.paraEm === ETAPA.decisor && semSis.falta.join() === 'nome_do_sistema', 'sistema "." no negócio: para em Decisor e diz que falta o sistema');
  const jaTem = degrausDaFicha({ degraus: [ETAPA.decisor], valores: { ...val, celular: '2733334444' }, negocio: { celular: '27999990000', gargalo_operacional: 'Fila', nome_do_sistema: 'Saipos' }, digitado: new Set(), dorLivre: '', hoje });
  ok(jaTem.vai.length === 1 && !('celular' in jaTem.vai[0].propriedades), 'o celular do cadastro não sobrescreve o do negócio');
  const livre = degrausDaFicha({ degraus: [ETAPA.decisor], valores: { ...val, gargalo_operacional: '' }, negocio: {}, digitado: new Set(), dorLivre: 'Cozinha lenta', hoje });
  ok(livre.vai[0]?.gargaloOutro === 'Cozinha lenta', 'a dor escrita vale para Decisor (gargaloOutro)');
  const mrrRuim = degrausDaFicha({ degraus: [ETAPA.demo], valores: { ...val, valor_de_mrr: 'abc' }, negocio: {}, digitado: new Set(), dorLivre: '', hoje });
  ok(mrrRuim.paraEm === ETAPA.demo && mrrRuim.falta.join() === 'valor_de_mrr', 'MRR que não é número: não vai a Demo');
  ok(horaLivre('18h30') === '18:30' && horaLivre('940') === '09:40' && horaLivre('25') === null, 'a hora digitada vira HH:MM');
}

// ── 14/10/26: a visita de retorno fala da proposta ──
{
  ok(opcoesAgora('falou_com_decisor', ETAPA.demo).map((o) => o.proximo).join() === 'fechou,negociando,retorno,voltar7,reciclagem,sem_interesse', 'em Demo: Fechou, Negociando, Vai pensar, Voltar, Sem interesse agora, Não vai comprar');
  ok(opcoesAgora('falou_com_decisor', ETAPA.negociacao)[0].proximo === 'fechou' && !opcoesAgora('falou_com_decisor', ETAPA.negociacao).some((o) => o.proximo === 'apresentei'), 'em Negociação: Fechou primeiro, sem "Apresentei"');
  ok(opcoesAgora('falou_com_decisor', ETAPA.visita)[0].proximo === 'apresentei', 'em Visita: continua o "Apresentei agora"');
  ok(etapaSugerida({ atual: ETAPA.demo, comoFoi: 'falou_com_decisor', proximo: 'fechou', primeiraVisita: false }) === ETAPA.negociacao, 'Fechou em Demo sugere Negociação');
  ok(etapaSugerida({ atual: ETAPA.demo, comoFoi: 'falou_com_decisor', proximo: 'retorno', primeiraVisita: false }) === null, 'Vai pensar não mexe na etapa');
  ok(proximoPassoDaFicha(F({ comoFoi: 'falou_com_decisor', proximo: 'fechou' }), hoje)?.texto === 'Emitir a cobrança', 'Fechou: o passo é emitir a cobrança hoje');
  ok(faltaNoProximo(F({ comoFoi: 'falou_com_decisor', proximo: 'retorno' })) === 'o dia da volta', 'Vai pensar pede o dia do retorno');
  ok(proximoPassoDaFicha(F({ comoFoi: 'falou_com_decisor', proximo: 'negociando', dataVolta: '2026-09-29' }), hoje)?.texto === 'Retorno da negociação', 'Negociando: retorno no dia escolhido');
}

// ── 11/11/26: visita em negócio que já fechou (Ag. Pagamento) ──
{
  const op = opcoesAgora('falou_com_decisor', ETAPA.pagamento);
  ok(op[0].proximo === 'aguardando_pagamento', 'em Ag. Pagamento: "Fechou · esperando o pagamento" vem primeiro');
  ok(etapaSugerida({ atual: ETAPA.pagamento, comoFoi: 'falou_com_decisor', proximo: 'aguardando_pagamento', primeiraVisita: false }) === null, 'esperando o pagamento não mexe na etapa');
  ok(proximoPassoDaFicha(F({ comoFoi: 'falou_com_decisor', proximo: 'aguardando_pagamento' }), hoje) === null, 'esperando o pagamento não cria tarefa');
  ok(rotuloSalvar(F({ comoFoi: 'falou_com_decisor', proximo: 'aguardando_pagamento' })).pode, 'esperando o pagamento deixa salvar');
  const cli = opcoesAgora('falou_com_decisor', ETAPA.onboarding);
  ok(cli[0].proximo === 'ja_cliente' && !cli.some((o) => o.proximo === 'sem_interesse' || o.proximo === 'apresentei'), 'em Onboarding: "Já é cliente", sem "Sem interesse" nem "Apresentei"');
  ok(etapaSugerida({ atual: ETAPA.onboarding, comoFoi: 'falou_com_decisor', proximo: 'ja_cliente', primeiraVisita: false }) === null, 'já é cliente não mexe na etapa');
}

// Celular sem +55 (05/11/26): só DDD + número, 10 ou 11 dígitos
ok(normalizarCelular('+55 11 96899-4337').valor === '11968994337', '+55 com espaço e traço vira DDD + número');
ok(normalizarCelular('+55-27-32320000').valor === '2732320000', 'fixo com +55 vira 10 dígitos');
ok(normalizarCelular('(027) 99825-8518').valor === '27998258518', 'zero da frente sai');
ok(normalizarCelular('+55-027998476204').valor === '27998476204', '+55 e zero juntos saem');
ok(normalizarCelular('21987654321').valor === '21987654321', 'já certo fica igual');
ok(normalizarCelular('47964333').erro !== null, 'sem DDD é recusado');
ok(normalizarCelular('55219876543210').erro !== null, 'dígito a mais é recusado');
ok(montarPropriedades(ETAPA.decisor, { celular: '+55 21 98765-4321', gargalo_operacional: 'Fila', nome_do_sistema: 'Saipos' }, {}).propriedades.celular === '21987654321', 'a folha grava o celular sem +55');
ok(!!montarPropriedades(ETAPA.decisor, { celular: '9999', gargalo_operacional: 'Fila', nome_do_sistema: 'Saipos' }, {}).erros.celular, 'celular curto trava a folha com aviso');
// O horário do dono (13/11/26): a ficha pede quando quem decide não estava e o passo é voltar à porta
ok(pedeHorarioDoDono({ comoFoi: 'decisor_ausente', proximo: 'voltar_horario' }) && pedeHorarioDoDono({ comoFoi: 'decisor_ausente', proximo: 'voltar7' }), 'decisor ausente + voltar: pede o horário do dono');
ok(!pedeHorarioDoDono({ comoFoi: 'decisor_ausente', proximo: 'ligar_amanha' }) && !pedeHorarioDoDono({ comoFoi: 'decisor_ausente', proximo: 'sem_interesse' }) && !pedeHorarioDoDono({ comoFoi: 'decisor_ausente', proximo: null })
  && !pedeHorarioDoDono({ comoFoi: 'falou_com_decisor', proximo: 'voltar7' }) && !pedeHorarioDoDono({ comoFoi: 'estabelecimento_fechado', proximo: 'voltar_amanha' }), 'ligar, sem interesse, falou com o decisor ou casa fechada: não pede');
ok(horarioParaHubspot({ horario: '10h_11h30' }) === '10-11:30' && horarioParaHubspot({ horario: 'outro' }) === null && horarioParaHubspot({ horario: null }) === null, 'ao HubSpot só as 4 faixas; "Outro horário" e vazio não vão');
ok(rotuloSalvar({ ...FICHA_VAZIA, comoFoi: 'decisor_ausente', proximo: 'voltar_horario', dataVolta: '2026-11-16' }).pode, 'sem o horário do dono a ficha SALVA: é aviso, não trava');
if (falhas) {
  console.log(`\n${falhas} falha(s)`);
  process.exit(1);
}
console.log('\nficha de rua: tudo certo');

// ── 01/12/26: handoff App Field · Reciclagem, terceira visita, o botão que leva ao que falta ──
{
  const rec = F({ comoFoi: 'falou_com_decisor', proximo: 'reciclagem' });
  ok(etapaSugerida({ atual: ETAPA.visita, comoFoi: 'falou_com_decisor', proximo: 'reciclagem', primeiraVisita: false }) === ETAPA.reciclagem, 'Sem interesse agora vai para Reciclagem');
  ok(etapaSugerida({ atual: ETAPA.reciclagem, comoFoi: 'falou_com_decisor', proximo: 'reciclagem', primeiraVisita: false }) === null, 'já em Reciclagem: não move');
  ok(!rotuloSalvar(rec).pode && ondeFalta(rec) === 'volta', 'Reciclagem sem a volta não salva e o botão leva à volta');
  ok(ondeFalta({ ...rec, voltaReciclagem: 30 }) === 'motivo', 'com a volta, falta o motivo');
  const pronto = { ...rec, voltaReciclagem: 30, motivoReciclagem: 'Sem verba agora' };
  ok(rotuloSalvar(pronto).pode, 'volta e motivo: salva');
  const p = proximoPassoDaFicha(pronto, '2026-12-01');
  ok(!!p && p.data === '2026-12-31' && /Retomar contato/.test(p.texto), 'o próximo passo é Retomar contato na data de volta');
  ok(dataDaVolta('2026-12-04', 1) === '2026-12-07', 'volta que cai no sábado vai para segunda');
  ok(opcoesAgora('decisor_ausente', ETAPA.visita, true).map((o) => o.proximo).join() === 'ligar_amanha,reciclagem,voltar7', 'terceira visita sem quem decide: telefone, Reciclagem ou mais uma visita');
  ok(!opcoesAgora('falou_com_decisor', ETAPA.reciclagem).some((o) => o.proximo === 'reciclagem'), 'quem já está em Reciclagem não tem a saída Reciclagem');
  ok(ondeFalta(F({})) === 'comoFoi' && ondeFalta(F({ comoFoi: 'decisor_ausente' })) === 'agora', 'o que falta segue a ordem da tela');
  ok(ondeFalta(F({ comoFoi: 'decisor_ausente', proximo: 'voltar7' })) === 'dia', 'voltar sem o dia: falta o dia');
}
{
  ok(!opcoesAgora('decisor_ausente', ETAPA.pagamento).some((o) => o.proximo === 'reciclagem' || o.proximo === 'sem_interesse'), 'Ag. Pagamento: nem Reciclagem nem Perdido pela ficha');
  ok(!opcoesAgora('falou_com_decisor', ETAPA.pagamento).some((o) => o.proximo === 'reciclagem'), 'Ag. Pagamento com decisor: sem Reciclagem');
  ok(opcoesAgora('estabelecimento_fechado', ETAPA.visita, true)[0].proximo === 'voltar_amanha', 'estava fechado: a terceira visita não tira o Voltar amanhã');
  ok(dataDaVolta('2026-12-01', 30) === '2026-12-31', 'volta em 30 dias corridos');
  ok(dataDaVolta('2026-11-01', 1) === '2026-11-03', 'volta que cai em feriado (02/11) e fim de semana anda para o útil');
}
