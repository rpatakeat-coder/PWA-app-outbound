// Arnês: roda handleChangeStage e handleUpdate da hubspot-sync com HubSpot e banco de mentira.
const fs = require('fs');
const ts = require((process.argv[2] || require('path').resolve(__dirname, '..')) + '/node_modules/typescript');
let src = fs.readFileSync((process.argv[2] || require('path').resolve(__dirname, '..')) + '/supabase/functions/hubspot-sync/index.ts', 'utf8');
src = src.split(/\r?\n/).filter(function (l) { return !/^import /.test(l); }).join('\n');
const js = ts.transpileModule(src, { compilerOptions: { target: 'es2022', module: 'esnext' } }).outputText;

const ME = 'uid-eu';
let cenario = {};
const chamadas = [];
function fakeFetch(url, init) {
  const u = String(url), m = (init && init.method) || 'GET';
  chamadas.push(m + ' ' + u.replace('https://api.hubapi.com', '').slice(0, 70) + (init && init.body ? ' ' + String(init.body).slice(0, 160) : ''));
  let corpo = {}, status = 200;
  if (m === 'GET' && /\/deals\/[^/?]+\?properties=dealstage,pipeline,hubspot_owner_id/.test(u)) {
    if (cenario.leituraFalha) { status = 500; corpo = { message: 'fora' }; } else corpo = { properties: cenario.deal };
  } else if (/associations\/contacts/.test(u)) corpo = { results: [{ toObjectId: '777' }] };
  else if (m === 'GET' && /\/deals\//.test(u)) corpo = { properties: cenario.deal };
  return Promise.resolve({ ok: status < 400, status: status, json: function () { return Promise.resolve(corpo); }, text: function () { return Promise.resolve(JSON.stringify(corpo)); }, headers: { get: function () { return null; } } });
}
function tabela(nome) {
  const q = { _f: {}, select: function () { return q; }, limit: function () { return q; },
    eq: function (k, v) { q._f[k] = v; return q; }, in: function (k, v) { q._f[k] = v; return q; },
    maybeSingle: function () { return Promise.resolve({ data: resposta(nome, q._f, true) }); },
    then: function (a, b) { return Promise.resolve({ data: resposta(nome, q._f, false) }).then(a, b); } };
  return q;
}
function resposta(nome, f, um) {
  if (nome === 'profiles') {
    if (f.id === ME) return um ? { id_hubspot: cenario.euOwner, role: 'user' } : [{ id_hubspot: cenario.euOwner }];
    if (f.id_hubspot) return (cenario.perfisDoDono || []).map(function (id) { return { id: id }; });
    return um ? null : [];
  }
  if (nome === 'equipe_cockpit') {
    if (f.profile_id === ME) return cenario.euPapel ? [{ papel: cenario.euPapel, conta_no_time: false }] : [];
    if (Array.isArray(f.profile_id)) return cenario.donoNoTime ? [{ papel: 'rep', conta_no_time: false }] : [];
    return [];
  }
  return um ? null : [];
}
const svc = { auth: { getUser: function () { return Promise.resolve({ data: { user: { id: ME } } }); } }, from: tabela, rpc: function () { return Promise.resolve({ data: null }); } };
const escopo = {
  Deno: { env: { get: function (k) { return k === 'HUBSPOT_TOKEN' ? 't' : 'x'; } }, serve: function () {} },
  EdgeRuntime: { waitUntil: function () {} },
  createClient: function () { return svc; },
  espelharDepois: function () {}, espelharNegocio: function () { return Promise.resolve(); },
  fetch: fakeFetch, console: { log: function () {}, warn: function () {}, error: function () {} },
  setTimeout: function () { return 0; }, Response: Response, Request: Request, Headers: Headers, URL: URL, crypto: globalThis.crypto
};
const nomes = Object.keys(escopo);
const mod = new Function(nomes.join(','), js + '\nreturn { handleChangeStage: handleChangeStage, handleUpdate: handleUpdate };').apply(null, nomes.map(function (k) { return escopo[k]; }));

const GANHO = '1396006162', ONB = '1396006163', VISITA = '1396005401', PROSP = '1395880469', PERDIDO = '1396006164', FIELD = '916011864';
const req = new Request('https://x/y', { method: 'POST', headers: { Authorization: 'Bearer jwt' } });
let falhas = 0;
async function caso(nome, c, destino, esperado, checa) {
  cenario = c; chamadas.length = 0;
  const r = await mod.handleChangeStage('t', { id_hubspot: '1', stage_id: destino }, req);
  const corpo = await r.json().catch(function () { return {}; });
  const patch = chamadas.filter(function (x) { return x.indexOf('PATCH') === 0; });
  const ok = r.status === esperado && (esperado === 200 ? patch.length === 1 : patch.length === 0) && (!checa || checa(patch, corpo));
  if (!ok) falhas++;
  console.log((ok ? 'ok   ' : 'FALHA ') + nome + ' → ' + r.status + (corpo.error ? ' · ' + corpo.error : '') + (patch[0] ? ' · ' + patch[0].slice(0, 110) : ''));
}
(async function () {
  const rep = { euOwner: '10', euPapel: 'rep' }, gestor = { euOwner: '99', euPapel: null };
  await caso('rep avança o próprio negócio', Object.assign({ deal: { pipeline: FIELD, dealstage: PROSP, hubspot_owner_id: '10' } }, rep), VISITA, 200);
  await caso('rep em negócio ABERTO de colega do time', Object.assign({ deal: { pipeline: FIELD, dealstage: PROSP, hubspot_owner_id: '20' }, perfisDoDono: ['p20'], donoNoTime: true }, rep), VISITA, 403);
  await caso('rep em negócio aberto de quem já saiu do time', Object.assign({ deal: { pipeline: FIELD, dealstage: PROSP, hubspot_owner_id: '30' }, perfisDoDono: ['p30'], donoNoTime: false }, rep), VISITA, 200);
  await caso('rep reabre Perdido de colega e leva', Object.assign({ deal: { pipeline: FIELD, dealstage: PERDIDO, hubspot_owner_id: '20' }, perfisDoDono: ['p20'], donoNoTime: true }, rep), VISITA, 200, function (p) { return /"hubspot_owner_id":"10"/.test(p[0]); });
  await caso('gestor move negócio de qualquer um', Object.assign({ deal: { pipeline: FIELD, dealstage: PROSP, hubspot_owner_id: '20' }, perfisDoDono: ['p20'], donoNoTime: true }, gestor), VISITA, 200, function (p) { return !/hubspot_owner_id/.test(p[0]); });
  await caso('ninguém manda para Ganho', Object.assign({ deal: { pipeline: FIELD, dealstage: '1395880473', hubspot_owner_id: '10' } }, rep), GANHO, 409);
  await caso('gestor também não manda para Ganho', Object.assign({ deal: { pipeline: FIELD, dealstage: '1395880472', hubspot_owner_id: '20' } }, gestor), GANHO, 409);
  await caso('cliente em Onboarding não volta para Visita', Object.assign({ deal: { pipeline: FIELD, dealstage: ONB, hubspot_owner_id: '10' } }, rep), VISITA, 409);
  await caso('Ganho não volta para Visita', Object.assign({ deal: { pipeline: FIELD, dealstage: GANHO, hubspot_owner_id: '10' } }, rep), VISITA, 409);
  await caso('Ganho segue para Onboarding', Object.assign({ deal: { pipeline: FIELD, dealstage: GANHO, hubspot_owner_id: '10' } }, rep), ONB, 200);
  await caso('negócio de outro funil não é travado', Object.assign({ deal: { pipeline: '87367429', dealstage: 'x', hubspot_owner_id: '20' }, perfisDoDono: ['p20'], donoNoTime: true }, rep), VISITA, 200);
  await caso('leitura do HubSpot falhou: o check-in não trava', Object.assign({ leituraFalha: true, deal: {} }, rep), VISITA, 200);

  // e-mail
  async function email(nome, e, deveIr) {
    cenario = { deal: { pipeline: FIELD, dealstage: PROSP } }; chamadas.length = 0;
    await mod.handleUpdate('t', { id_hubspot: '1', email: e, nome: 'Zé', cidade: 'Vitória', estado_uf: 'ES' });
    const pc = chamadas.filter(function (x) { return /^PATCH .*contacts\/777/.test(x); })[0] || '';
    const foi = /"email":/.test(pc), nomeFoi = /"firstname":"Zé"/.test(pc);
    const ok = foi === deveIr && nomeFoi;
    if (!ok) falhas++;
    console.log((ok ? 'ok   ' : 'FALHA ') + nome + ' → e-mail ' + (foi ? 'vai' : 'fica fora') + ', nome ' + (nomeFoi ? 'vai' : 'NÃO vai'));
  }
  await email('e-mail certo', 'ze@bar.com.br', true);
  await email('e-mail sem .com', 'klr_kamila@hotmail', false);
  await email('e-mail vazio (limpa, como antes)', '', true);
  console.log(falhas ? 'FALHOU: ' + falhas : 'TODOS PASSARAM');
  process.exit(falhas ? 1 : 0);
})();
