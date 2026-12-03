// npx tsx src/utils/saidaDeLateral.teste.ts
// De Reciclagem e de Perdido o negócio só volta para o começo: a regra da rota antiga do app (hubspot-sync),
// conferida par a par contra a da cockpit-api, e a amarração nos dois lugares que a usam.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recusaDeSaidaDaLateral, saidasDaLateral } from '../../supabase/functions/_compartilhado/saidaDeLateral';
import { APP_STAGE_IDS, FUNNEL_STAGE_IDS, LOST_STAGE_ID, VISITA_STAGE_ID } from '../constants/stages';

let falhas = 0;
const ok = (nome: string, veio: unknown, esperado: unknown) => {
  const a = JSON.stringify(veio), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU ${nome}\n  veio:     ${a}\n  esperado: ${b}`); } else console.log(`ok ${nome}`);
};

const PROSP = '1395880469', VISITA = '1396005401', DECISOR = '1395880470', DEMO = '1395880471', NEGOC = '1395880472',
  PAGTO = '1395880473', GANHO = '1396006162', ONB = '1396006163', PERDIDO = '1396006164', RECIC = '1398311191';
const NOME: Record<string, string> = { [PROSP]: 'Prospecção', [VISITA]: 'Visita', [DECISOR]: 'Decisor', [DEMO]: 'Demo', [NEGOC]: 'Negociação',
  [PAGTO]: 'Ag. Pagamento', [GANHO]: 'Ganho', [ONB]: 'Onboarding', [PERDIDO]: 'Perdido', [RECIC]: 'Reciclagem' };
const TODAS = Object.keys(NOME);
const ADIANTE = [DECISOR, DEMO, NEGOC, PAGTO, GANHO, ONB];

/* ── a regra ── */
[PROSP, VISITA, PERDIDO].forEach((p) => ok(`Reciclagem → ${NOME[p]} passa`, recusaDeSaidaDaLateral(RECIC, p), null));
[PROSP, VISITA, RECIC].forEach((p) => ok(`Perdido → ${NOME[p]} passa`, recusaDeSaidaDaLateral(PERDIDO, p), null));
ADIANTE.forEach((p) => {
  ok(`Reciclagem → ${NOME[p]} é recusado`, recusaDeSaidaDaLateral(RECIC, p)?.error, 'Da Reciclagem o negócio volta para Prospecção ou Visita');
  ok(`Perdido → ${NOME[p]} é recusado`, recusaDeSaidaDaLateral(PERDIDO, p)?.error, 'Do Perdido o negócio volta para Prospecção, Visita ou Reciclagem');
});
ok('a recusa diz o que fazer depois', recusaDeSaidaDaLateral(RECIC, PAGTO)?.detail, 'De lá ele avança etapa por etapa.');
ok('mesma etapa não é recusa (o PATCH repetido é inofensivo)', [recusaDeSaidaDaLateral(RECIC, RECIC), recusaDeSaidaDaLateral(PERDIDO, PERDIDO)], [null, null]);
ok('etapa lida vazia não trava: leitura que falha não segura o check-in', [recusaDeSaidaDaLateral('', DEMO), recusaDeSaidaDaLateral(null, DEMO), recusaDeSaidaDaLateral(undefined, PAGTO)], [null, null, null]);
[PROSP, VISITA, DECISOR, DEMO, NEGOC, PAGTO, GANHO, ONB].forEach((d) =>
  ok(`de ${NOME[d]} esta regra não opina`, TODAS.map((p) => recusaDeSaidaDaLateral(d, p)).every((r) => r === null), true));
ok('número e texto dão no mesmo', recusaDeSaidaDaLateral(1398311191 as unknown as string, 1395880471 as unknown as string) !== null, true);
ok('o check-in (só pede Visita) passa das duas laterais', [recusaDeSaidaDaLateral(RECIC, VISITA_STAGE_ID), recusaDeSaidaDaLateral(PERDIDO, VISITA_STAGE_ID)], [null, null]);

/* ── a outra rota: a cockpit-api tem de dizer o mesmo, par a par ── */
const raiz = join(__dirname, '..', '..');
const cockpit = readFileSync(join(raiz, 'supabase/functions/cockpit-api/cockpit.js'), 'utf8').split('\r\n').join('\n');
const pedaco = (comeco: string) => { const i = cockpit.indexOf(comeco); if (i < 0) throw new Error(`não achei ${comeco}`); return cockpit.slice(i, cockpit.indexOf('\n}\n', i) + 3); };
const linha = (nome: string) => { const m = cockpit.match(new RegExp(`^const ${nome} = .*$`, 'm')); if (!m) throw new Error(`não achei ${nome}`); return m[0]; };
const validar = new Function(`${linha('ETAPA_RECICLAGEM')}\n${linha('ETAPA_PERDIDO')}\n${linha('SAIDAS_DA_RECICLAGEM')}\nconst ETAPAS_ABERTAS = [];\n${pedaco('function validarMovimentoEtapa(')}\nreturn validarMovimentoEtapa;`)() as (d: unknown, p: string) => string | null;
[RECIC, PERDIDO].forEach((de) => TODAS.filter((p) => p !== de).forEach((p) => {
  const aqui = recusaDeSaidaDaLateral(de, p), la = validar({ properties: { dealstage: de } }, p);
  ok(`as duas rotas concordam: ${NOME[de]} → ${NOME[p]}`, aqui === null, la === null);
  if (aqui && la) ok(`e dizem a mesma frase: ${NOME[de]} → ${NOME[p]}`, `${aqui.error}. ${aqui.detail}`, la);
}));

/* ── a amarração na rota antiga ── */
const edge = readFileSync(join(raiz, 'supabase/functions/hubspot-sync/index.ts'), 'utf8').split('\r\n').join('\n');
const handler = edge.slice(edge.indexOf('async function handleChangeStage('), edge.indexOf('async function reconcileStageChange(') > 0 ? edge.indexOf('async function reconcileStageChange(') : undefined);
const iBloco = handler.indexOf("if (atual.ok && trimOrNull(p.pipeline) === CREATE_PIN_PIPELINE_ID && etapaDeAgora !== stageId) {");
const iRecusa = handler.indexOf('const recusa = recusaDeSaidaDaLateral(etapaDeAgora, stageId);\n    if (recusa) return json(409, recusa);');
const iPatch = handler.indexOf("await hsFetch(token, 'PATCH'");
ok('a rota importa a regra', edge.includes("import { recusaDeSaidaDaLateral } from '../_compartilhado/saidaDeLateral.ts';"), true);
ok('a recusa sai com 409, dentro do bloco do Field Sales e antes de gravar', iBloco >= 0 && iRecusa > iBloco && iPatch > iRecusa, true);
ok('só a ação change_stage escreve a etapa nesta rota', (edge.match(/dealstage: stageId/g) ?? []).length === 2 && !/QUALIFICACAO_PERMITIDA = new Set\(\[[^\]]*dealstage/.test(edge), true);
ok('quem reabre continua levando: a troca de dono segue depois da trava', handler.indexOf('novoDono = eu') > iRecusa, true);

/* ── o modal antigo não oferece o que a rota recusa ── */
const modal = readFileSync(join(raiz, 'src/screens/ChangeStageModal.tsx'), 'utf8').split('\r\n').join('\n');
ok('o modal filtra os destinos pela mesma lista', modal.includes('const saidasPermitidas = saidasDaLateral(currentStageId);') && modal.includes('&& (!saidasPermitidas || saidasPermitidas.includes(id)),'), true);
const destinos = (atual: string | null) => {
  const idx = atual ? FUNNEL_STAGE_IDS.indexOf(atual) : -1, teto = FUNNEL_STAGE_IDS.indexOf(DEMO);
  const funil = idx >= teto ? [FUNNEL_STAGE_IDS[idx + 1]].filter(Boolean) : FUNNEL_STAGE_IDS.slice(Math.max(idx + 1, 0), teto + 1);
  const saidas = saidasDaLateral(atual);
  return [...funil, LOST_STAGE_ID].filter((id) => !!id && APP_STAGE_IDS.includes(id) && id !== atual && (!saidas || saidas.includes(id)));
};
ok('modal: da Reciclagem, só Prospecção, Visita e Perdido', destinos(RECIC), [PROSP, VISITA, PERDIDO]);
ok('modal: do Perdido, só Prospecção e Visita', destinos(PERDIDO), [PROSP, VISITA]);
ok('modal: lead sem etapa segue como era', destinos(null), [PROSP, VISITA, DECISOR, DEMO, PERDIDO]);
ok('modal: de Visita segue como era', destinos(VISITA), [DECISOR, DEMO, PERDIDO]);
[RECIC, PERDIDO].forEach((de) => ok(`modal: nada do que oferece de ${NOME[de]} é recusado`, destinos(de).every((p) => recusaDeSaidaDaLateral(de, p) === null), true));

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nsaída de Reciclagem e Perdido na rota antiga: tudo certo');
