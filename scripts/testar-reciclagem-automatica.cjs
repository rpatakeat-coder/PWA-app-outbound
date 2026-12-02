// A regra da Reciclagem automática, sem rede: quem vai, quem fica, o teto e o freio.
// Roda: node scripts/testar-reciclagem-automatica.cjs
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const fonte = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', '_compartilhado', 'reciclagemAutomatica.ts'), 'utf8');
const js = ts.transpileModule(fonte, { compilerOptions: { target: 'es2022', module: 'commonjs' } }).outputText;
const m = { exports: {} };
new Function('module', 'exports', js)(m, m.exports);
const R = m.exports;

let falhas = 0;
function confere(nome, ok, detalhe) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || !detalhe ? '' : ' → ' + detalhe));
}
const PROSP = '1395880469', VISITA = '1396005401', NEG = '1395880472', AGPG = '1395880473', GANHO = '1396006162';
const donos = { '10': 'Ana', '20': 'Beto' };
const cfg = R.lerConfig({ ligado: true });
const n = (id, etapaId, donoId, dias, travado, nome) => ({ id: String(id), nome: nome || 'Bar ' + id, etapaId, donoId, dias, travado: travado !== false });
const ids = (l) => l.map((x) => x.id).join(',');

let p = R.planejar([n(1, PROSP, '10', 16), n(2, PROSP, '10', 15), n(3, VISITA, '20', 24), n(4, NEG, '20', 40)], donos, cfg);
confere('passa de 15 dias úteis: vai; os mais antigos primeiro', ids(p.vao) === '4,3,1', ids(p.vao));
confere('exatamente 15 dias ainda não vai, e aparece como "a caminho"', ids(p.a_caminho) === '2', ids(p.a_caminho));

p = R.planejar([n(1, AGPG, '10', 30), n(2, GANHO, '10', 30), n(3, '1398311191', '10', 30)], donos, cfg);
confere('Ag. Pagamento, Ganho e a própria Reciclagem nunca entram', p.vao.length === 0 && p.a_caminho.length === 0, ids(p.vao));

p = R.planejar([n(1, PROSP, '99', 30), n(2, PROSP, null, 30), n(3, PROSP, '', 30)], donos, cfg);
confere('carteira de quem não é do time e negócio sem dono ficam de fora', p.vao.length === 0, ids(p.vao));

p = R.planejar([n(1, PROSP, '10', 30, false)], donos, cfg);
confere('com atividade marcada à frente (não travado) não vai, por mais antigo que seja', p.vao.length === 0, ids(p.vao));

p = R.planejar([Object.assign(n(1, PROSP, '10', 30), { noPlano: true }), n(2, PROSP, '10', 30)], donos, cfg);
confere('negócio que está no Planejamento de hoje em diante não vai', ids(p.vao) === '2', ids(p.vao));

p = R.planejar([n(1, PROSP, '10', 30, true, 'ZZ TESTE bar'), n(2, PROSP, '10', 30, true, 'Julyan teste'), n(3, PROSP, '10', 30, true, 'Testemunha Bar')], donos, cfg);
confere('negócio de teste não vai; nome que só contém "teste" no meio de palavra vai', ids(p.vao) === '3', ids(p.vao));

p = R.planejar([n(1, PROSP, '10', NaN)], donos, cfg);
confere('dias que não são número não movem ninguém', p.vao.length === 0, ids(p.vao));

const muitos = Array.from({ length: 55 }, (_, i) => n(100 + i, PROSP, '10', 16 + i));
p = R.planejar(muitos, donos, cfg);
confere('teto de 40 por rodada: vão os 40 mais antigos e 15 ficam para a próxima', p.vao.length === 40 && p.ficaram === 15 && p.vao[0].dias === 70 && !p.freio, p.vao.length + '/' + p.ficaram);

const demais = Array.from({ length: 121 }, (_, i) => n(1000 + i, PROSP, '10', 20));
p = R.planejar(demais, donos, cfg);
confere('mais de 120 de uma vez: freio, ninguém é movido', p.freio === true && p.vao.length === 0 && p.ficaram === 121, p.vao.length + '/' + p.freio);

confere('desligada por padrão', R.lerConfig(null).ligado === false && R.lerConfig({ ligado: 'true' }).ligado === false);
confere('limite digitado abaixo de 10 dias volta para 15', R.lerConfig({ dias: 2 }).dias === 15 && R.lerConfig({ dias: 0 }).dias === 15 && R.lerConfig({ dias: 20 }).dias === 20);
confere('a linha leva nome do dono e da etapa', (function () { const l = R.planejar([n(1, VISITA, '20', 18)], donos, cfg).vao[0]; return l.dono === 'Beto' && l.etapa === 'Visita' && l.dias === 18; })());
confere('a nota diz os dias, a etapa e o limite', /18 dias úteis.*em Visita.*limite é 15/.test(R.textoDaNota({ id: '1', nome: 'x', dono: 'Beto', etapa: 'Visita', dias: 18 }, 15)));

console.log(falhas ? 'FALHOU: ' + falhas : 'TODOS PASSARAM');
process.exit(falhas ? 1 : 0);
