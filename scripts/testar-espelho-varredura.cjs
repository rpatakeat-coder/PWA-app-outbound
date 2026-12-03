// A varredura do espelho, sem rede: o que diverge do HubSpot e de onde a próxima rodada parte.
// Roda: node scripts/testar-espelho-varredura.cjs
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const dir = path.join(__dirname, '..', 'supabase', 'functions', '_compartilhado');
const fonte = fs.readFileSync(path.join(dir, 'espelhoVarredura.ts'), 'utf8');
const js = ts.transpileModule(fonte, { compilerOptions: { target: 'es2022', module: 'commonjs' } }).outputText;
const m = { exports: {} };
new Function('module', 'exports', js)(m, m.exports);
const V = m.exports;

let falhas = 0;
function confere(nome, ok, detalhe) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || !detalhe ? '' : ' → ' + detalhe));
}
const L = (id, dono, etapa) => ({ deal_id: String(id), owner_id: dono, dealstage: etapa });
const H = (id, dono, etapa) => ({ id: String(id), properties: { hubspot_owner_id: dono, dealstage: etapa } });

let d = V.divergentes([L(1, '10', 'A'), L(2, '10', 'A'), L(3, '10', 'A'), L(4, null, 'A'), L(5, '10', 'A')],
  [H(1, '10', 'A'), H(2, '20', 'A'), H(3, '10', 'B'), H(4, '', 'A') /* o 5 não veio: apagado */]);
confere('diverge quem mudou de dono ou de etapa; igual, sem dono dos dois lados e apagado no HubSpot ficam', d.join() === '2,3', d.join());
d = V.divergentes([L(1, '10', 'A')], [{ id: 1, properties: { hubspot_owner_id: 10, dealstage: 'A' } }]);
confere('número e texto com o mesmo valor não divergem', d.length === 0, d.join());

const cem = Array.from({ length: 100 }, (_, i) => L(1000 + i, '10', 'A'));
const hsIgual = cem.map((l) => H(l.deal_id, '10', 'A'));
let p = V.planejarVarredura(cem, hsIgual, 25, null);
confere('lote cheio sem divergência: nada a reler, o cursor vai para a última linha', p.espelhar.length === 0 && p.cursor === '1099' && p.divergentes === 0, JSON.stringify(p));
p = V.planejarVarredura(cem.slice(0, 40), hsIgual, 25, '999');
confere('lote incompleto: chegou ao fim, a próxima recomeça do início', p.cursor === null, JSON.stringify(p));
p = V.planejarVarredura([], [], 25, '1099');
confere('lote vazio: recomeça do início', p.cursor === null && p.espelhar.length === 0);

const hs30 = cem.map((l, i) => H(l.deal_id, i >= 10 && i < 40 ? '20' : '10', 'A')); // 30 divergentes: 1010..1039
p = V.planejarVarredura(cem, hs30, 25, '999');
confere('30 divergentes e 25 vagas: relê os 25 primeiros', p.espelhar.length === 25 && p.espelhar[0] === '1010' && p.espelhar[24] === '1034' && p.divergentes === 30, p.espelhar.join());
confere('e a próxima rodada recomeça no 26º (cursor na linha anterior a ele), sem pular nenhum', p.cursor === '1034', p.cursor);
p = V.planejarVarredura(cem, cem.map((l, i) => H(l.deal_id, i === 0 ? '20' : '10', 'A')), 0, '999');
confere('sem vaga e o primeiro do lote diverge: o cursor não anda', p.espelhar.length === 0 && p.cursor === '999', JSON.stringify(p));
p = V.planejarVarredura(cem, hs30, 3.9, null);
confere('vagas quebradas ou negativas não estouram', p.espelhar.length === 3 && V.planejarVarredura(cem, hs30, -4, 'x').espelhar.length === 0);

/* a ligação no espelho periódico: usa só as vagas que sobraram do teto e não derruba a rodada */
const esp = fs.readFileSync(path.join(dir, 'espelho.ts'), 'utf8');
confere('a varredura roda com as vagas que sobraram do teto da rodada', /varrerEspelho\(token, svc, TETO_DA_RODADA - ids\.length\)/.test(esp) && /const TETO_DA_RODADA = 25;/.test(esp));
confere('falha da varredura não falha a rodada', /catch \(e\) \{ console\.warn\('\[espelho\] varredura'/.test(esp));
confere('o lote pede só dono e etapa ao HubSpot', /properties: \['hubspot_owner_id', 'dealstage'\], inputs:/.test(esp));
confere('o espelho transpila', !ts.transpileModule(esp, { compilerOptions: { target: 'es2022', module: 'esnext' }, reportDiagnostics: true }).diagnostics.length);

console.log(falhas ? '\n' + falhas + ' FALHA(S)' : '\nvarredura do espelho: tudo certo');
process.exit(falhas ? 1 : 0);
