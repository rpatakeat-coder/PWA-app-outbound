#!/usr/bin/env node
// Traz o Cockpit Field Sales (julyanrib/cockpit-unificado) para dentro do APP,
// servido em /gestao/cockpit/ com o mesmo login do mapa.
//
// A TELA NAO E REESCRITA. O que sai daqui e o public/index.html que o Cockpit
// publica hoje (o de origin/main, ja sem comentario e aprovado pelos guards do
// build dele), com duas trocas mecanicas e mais nada:
//
//   1. a configuracao do Supabase no DATA publico passa a ser a do APP. Com a
//      URL do APP, o supabase-js usa a chave de sessao sb-mxyjvijclhlxrlafqcrz-
//      auth-token, que e a mesma do mapa: quem entrou no mapa ja esta logado aqui;
//   2. uma camada no topo do <head> manda cada fetch('/api/<rota>') para a Edge
//      Function do APP que faz o mesmo papel. Rota que ainda nao foi trazida
//      responde 503 com o motivo em `erro` (o campo que a tela ja le) e NAO sai
//      do navegador: escrever no CRM por um caminho sem as quatro travas e pior
//      que nao escrever.
//
// Quando uma rota for portada, ela entra em ROTAS e o arquivo e gerado de novo.
// Quando o Cockpit mudar a tela, e so rodar de novo:
//
//   node scripts/importar-cockpit.cjs            (le ../cockpit-unificado, origin/main)
//
// O gerador morre em vez de gravar se qualquer troca nao casar exatamente uma
// vez: um HTML meio trocado apontaria para os dois bancos ao mesmo tempo.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const COCKPIT = path.resolve(raiz, '..', 'cockpit-unificado');
const REF = process.env.COCKPIT_REF || 'origin/main';
const DESTINO = path.join(raiz, 'gestao', 'public', 'cockpit');
const BANCO_DO_COCKPIT = 'xitmahwxncpdzopmdook';

// /api/<rota> do Cockpit -> Edge Function do APP. So entra aqui o que ja foi
// portado E conferido contra o original.
const ROTAS = {
  dados: 'cockpit-dados',
  // cockpit-api: o codigo das rotas do Cockpit, byte a byte (scripts/portar-cockpit-api.cjs)
  'negocio-acao': 'cockpit-api/negocio-acao',
  'criar-negocio': 'cockpit-api/criar-negocio',
  'desfazer-negocio': 'cockpit-api/desfazer-negocio',
  'criar-nota-negocio': 'cockpit-api/criar-nota-negocio',
  'criar-empresa-prospeccao': 'cockpit-api/criar-empresa-prospeccao',
  'restaurantes-proximos': 'cockpit-api/restaurantes-proximos',
  'novidades-mercado': 'cockpit-api/novidades-mercado',
  'importar-leads': 'cockpit-api/importar-leads',
  'buscar-leads': 'cockpit-api/buscar-leads',
  // área Inside em teste (11/12/26): só lê o HubSpot; a Edge recusa quem não está liberado
  inside: 'cockpit-inside',
};

function morrer(msg) {
  console.error('IMPORTACAO REPROVADA — ' + msg);
  process.exit(1);
}

// A URL e a chave anon do APP saem do mesmo arquivo que o app de campo usa: uma
// fonte so. A chave anon e publica por natureza (ja esta no bundle do mapa).
const cliente = fs.readFileSync(path.join(raiz, 'src', 'integrations', 'supabase', 'client.ts'), 'utf8');
const url = (cliente.match(/SUPABASE_URL\s*=\s*'([^']+)'/) || [])[1];
const anon = (cliente.match(/SUPABASE_ANON_KEY\s*=\s*'([^']+)'/) || [])[1];
if (!url || !anon) morrer('nao achei SUPABASE_URL/SUPABASE_ANON_KEY em src/integrations/supabase/client.ts');

const git = (args, opts) => execSync('git -C "' + COCKPIT + '" ' + args, Object.assign({ maxBuffer: 64 * 1024 * 1024 }, opts));
const commit = git('rev-parse --short ' + REF).toString().trim();
let html = git('show ' + REF + ':public/index.html').toString('utf8');

// TEMPLATE MAIS NOVO QUE O MONTADO (11/12/26): o #1238 entrou só com o template e a importação
// publicou o index.html antigo com a versão nova no versao.json — parecia no ar e não estava.
// O último commit que mexeu no template tem de estar dentro da história do último que mexeu no index.
{
  const ultimo = (arq) => git('log -1 --format=%H ' + REF + ' -- ' + arq).toString().trim();
  const tpl = ultimo('template/cockpit.template.html');
  const idx = ultimo('public/index.html');
  if (tpl && idx && tpl !== idx) {
    let ok = true;
    try { git('merge-base --is-ancestor ' + tpl + ' ' + idx, { stdio: 'ignore' }); } catch (e) { ok = false; }
    if (!ok) morrer('o template (' + tpl.slice(0, 8) + ') é mais novo que o public/index.html (' + idx.slice(0, 8) + '): rode o build no Cockpit e commite o index montado.');
  }
}

// ---- troca 1: o banco ----
const reBloco = /"supabase":\{"url":"[^"]*","anonKey":"[^"]*"\}/g;
const blocos = html.match(reBloco) || [];
if (blocos.length !== 1) morrer('esperava 1 bloco de configuracao do Supabase, achei ' + blocos.length);
html = html.replace(reBloco, JSON.stringify({ supabase: { url, anonKey: anon } }).slice(1, -1));
if (html.includes(BANCO_DO_COCKPIT)) morrer('o HTML ainda cita o banco do Cockpit depois da troca');

// ---- troca 2: as rotas ----
const camada = `<script>
/* Gerado por scripts/importar-cockpit.cjs a partir de cockpit-unificado@${commit}.
   As rotas /api/* do Cockpit viram Edge Functions do APP. */
(function () {
  /* Sem painel antigo desde 19/10/2026: #/acessos e #/desativar-acesso abrem a aba Acessos do proprio Cockpit. */
  var FN = ${JSON.stringify(url + '/functions/v1/')};
  var ROTAS = ${JSON.stringify(ROTAS)};
  var original = window.fetch.bind(window);
  window.fetch = function (entrada, init) {
    var alvo = typeof entrada === 'string' ? entrada : (entrada && entrada.url) || '';
    if (alvo.indexOf(location.origin) === 0) alvo = alvo.slice(location.origin.length);
    var m = /^\\/api\\/([a-z0-9-]+)(\\?.*)?$/.exec(alvo);
    if (!m) return original(entrada, init);
    var fn = ROTAS[m[1]];
    if (!fn) {
      return Promise.resolve(new Response(JSON.stringify({
        erro: 'Esta ação ainda não chegou ao APP (' + m[1] + '). Por enquanto, faça pelo Cockpit.'
      }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
    }
    if (typeof entrada !== 'string') {
      init = Object.assign({ method: entrada.method, headers: entrada.headers }, init || {});
    }
    /* forceFunctionRegion: a função roda em Oregon, ao lado do banco (auditoria de
       velocidade, 28/09/2026): em São Paulo cada leitura dela cruzava o continente. */
    var q = m[2] || '';
    return original(FN + fn + q + (q ? '&' : '?') + 'forceFunctionRegion=us-west-2', init);
  };
  /* VERSAO NOVA (09/10/2026): a aba do gestor fica aberta o dia inteiro e os dados se
     atualizam sozinhos, mas o CODIGO so' muda recarregando. O Julyan viu "Por pessoa"
     cortado as 08:47 com a correcao no ar desde 00:30. A pagina compara o commit dela com
     o versao.json publicado (a cada 5 min e quando a aba volta para a frente) e, se mudou,
     mostra uma faixa com "Atualizar". Nao recarrega sozinha: pode haver algo sendo preenchido. */
  var VERSAO = ${JSON.stringify(commit)};
  var avisada = false;
  function conferirVersao() {
    if (avisada) return;
    original('/gestao/cockpit/versao.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (v) {
        if (!v || !v.commit || v.commit === VERSAO || avisada) return;
        avisada = true;
        var faixa = document.createElement('div');
        faixa.setAttribute('role', 'status');
        faixa.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:12px;padding:10px 12px 10px 16px;border-radius:12px;background:#111827;color:#fff;font:600 13px/1.3 Poppins,system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);max-width:calc(100vw - 32px);';
        faixa.innerHTML = '<span>Saiu uma versão nova do cockpit.</span>';
        var bt = document.createElement('button');
        bt.type = 'button';
        bt.textContent = 'Atualizar';
        bt.style.cssText = 'height:34px;padding:0 14px;border:0;border-radius:8px;background:#E51A31;color:#fff;font:700 13px Poppins,system-ui,sans-serif;cursor:pointer;';
        bt.addEventListener('click', function () { location.reload(); });
        faixa.appendChild(bt);
        document.body.appendChild(faixa);
      })
      .catch(function () { /* sem rede: confere na proxima */ });
  }
  setInterval(conferirVersao, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') conferirVersao(); });
  window.addEventListener('focus', conferirVersao);
})();
</script>`;
// Logo DEPOIS do charset: o navegador so procura o charset nos primeiros 1024
// bytes, e a camada antes dele o empurraria para fora. Continua antes de
// qualquer script da pagina, que e o que importa para o fetch ja estar trocado.
const CHARSET = '<meta charset="UTF-8">';
const charsets = html.split(CHARSET).length - 1;
if (charsets !== 1) morrer('esperava 1 ' + CHARSET + ', achei ' + charsets);
if (html.indexOf('<script') < html.indexOf(CHARSET)) morrer('ha script antes do charset; a camada chegaria tarde');
html = html.replace(CHARSET, CHARSET + '\n' + camada);

// ---- troca 3: imagem com caminho absoluto ----
// No Cockpit a pagina e a raiz do site; aqui ela mora em /gestao/cockpit/, e
// "assets/x.png" relativo quebraria em /gestao/cockpit sem a barra final.
const relativas = html.split('src="assets/').length - 1;
if (!relativas) morrer('nenhuma imagem em assets/ — o formato da pagina mudou, conferir antes de gerar');
html = html.split('src="assets/').join('src="/gestao/cockpit/assets/');
if (/["'(]assets\//.test(html)) morrer('sobrou referencia relativa a assets/ fora de src="..."');

// ---- troca 4: o botao Mapa no cabecalho ----
// No PWA instalado nao existe o voltar do navegador (no iPhone, nenhum): quem
// entrava na gestao pelo mapa ficava preso nela. "Mapa" volta em um toque, na
// mesma janela e na mesma sessao. Mora logo antes do sino e herda o jeito dele
// (pilula, borda --line, fundo --panel), com 40px de altura para o polegar.
// Cockpit v5 (28/09/26): o cabecalho novo ja traz o botao Mapa (#v5Mapa), escondido,
// porque fora do PWA nao ha mapa para abrir. Aqui ele so' aparece. O caminho antigo
// (injetar o botao antes do sino) fica para um template anterior ao v5.
const MAPA_V5 = '<a id="v5Mapa" class="v5-mapa" href="/" hidden';
const mapasV5 = html.split(MAPA_V5).length - 1;
if (mapasV5 > 1) morrer('esperava no maximo 1 ' + MAPA_V5 + ', achei ' + mapasV5);
if (mapasV5 === 1) {
  html = html.replace(MAPA_V5, '<a id="v5Mapa" class="v5-mapa" href="/"');
}
const SINO = '<button id="avisosSinoBtn"';
const sinos = html.split(SINO).length - 1;
if (sinos !== 1) morrer('esperava 1 ' + SINO + ' no cabecalho, achei ' + sinos);
if (mapasV5 === 0) {
  const BOTAO_MAPA = '<a id="pwaVoltarMapa" class="pwa-voltar-mapa" href="/" aria-label="Voltar para o mapa" title="Voltar para o mapa">'
    + '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>'
    + '<span>Mapa</span></a>\n    ';
  html = html.replace(SINO, BOTAO_MAPA + SINO);
  const ESTILO_MAPA = '<style>/* scripts/importar-cockpit.cjs: botao Mapa do PWA */'
    + '.pwa-voltar-mapa{flex:none;display:inline-flex;align-items:center;gap:6px;height:40px;padding:0 14px;'
    + 'border-radius:var(--r-pill);border:1px solid var(--line);background:var(--panel);color:var(--ink);'
    + 'font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap;'
    + 'transition:background var(--t-rapido) var(--ease);}'
    + '.pwa-voltar-mapa:hover{background:var(--sunk);}'
    + '.pwa-voltar-mapa:focus-visible{outline:2px solid var(--ink);outline-offset:2px;}'
    // No cabecalho de celular (o mesmo 900px em que o Cockpit o troca) nao cabe o
    // rotulo: medido a 390px, a pilula de 86px empurrava o avatar 30px para fora
    // de um cabecalho com overflow:hidden. La' ela vira so' o icone, 40x40, como o
    // sino; o aria-label continua dizendo "Voltar para o mapa".
    + '@media (max-width:900px){.pwa-voltar-mapa{width:40px;padding:0;justify-content:center;}'
    + '.pwa-voltar-mapa span{display:none;}}'
    + '</style>';
  const FIM_HEAD = '</head>';
  if (html.split(FIM_HEAD).length - 1 !== 1) morrer('esperava 1 ' + FIM_HEAD);
  html = html.replace(FIM_HEAD, ESTILO_MAPA + '\n' + FIM_HEAD);
}

// ---- grava: a pagina e os arquivos que ela referencia por caminho relativo ----
fs.rmSync(DESTINO, { recursive: true, force: true });
fs.mkdirSync(path.join(DESTINO, 'assets'), { recursive: true });
fs.writeFileSync(path.join(DESTINO, 'index.html'), html);
// o commit publicado: a pagina aberta compara o dela com este para avisar que ha versao nova
fs.writeFileSync(path.join(DESTINO, 'versao.json'), JSON.stringify({ commit: commit }) + '\n');
const assets = git('ls-tree --name-only ' + REF + ' public/assets/').toString().split('\n').filter(Boolean);
assets.forEach((a) => {
  fs.writeFileSync(path.join(DESTINO, 'assets', path.basename(a)), git('show ' + REF + ':' + a));
});

console.log('OK — cockpit-unificado@' + commit + ' -> gestao/public/cockpit/ (' +
  (Buffer.byteLength(html) / 1024).toFixed(0) + ' KB, ' + assets.length + ' assets, rotas: ' +
  Object.keys(ROTAS).join(', ') + ')');
