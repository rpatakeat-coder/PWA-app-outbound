// Supabase Edge Function: cockpit-dados
//
// PORTA de julyanrib/cockpit-unificado api/dados.js (25/09/2026). É por aqui que
// o Cockpit, servido em /gestao do APP, recebe os dados do CRM depois do login.
//
// O que mudou em relação ao original, e só isto:
//   - a sessão é a do APP (mesmo login do mapa), validada com auth.getUser;
//   - quem é da equipe e com que papel vem de equipe_cockpit + profiles (0091),
//     não de data/usuarios.json. O dono no HubSpot é profiles.id_hubspot;
//   - o snapshot é lido de public.cockpit_snapshot do APP (0089).
// A montagem e o recorte por papel (montar-dados.js) são os do Cockpit,
// conferidos contra o original: mesma entrada, mesma saída, pessoa por pessoa.
//
// FAIL-CLOSED, como o original: sem sessão válida ou sem cadastro ativo na
// equipe, nada sai. O snapshot é o CRM inteiro do time; o que sai daqui é só o
// recorte de quem pediu (gestor: tudo; executivo: o próprio funil + resumo
// agregado dos colegas).
//
// Recursos (?recurso=): playbook (sem o capítulo Liderança para executivo),
// negocios, pino-do-negocio, meu-pdi.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  montarDadosCompletos, filtrarParaPapel, usarEquipe, usarExTime, usarConfig, usarSnapshot, temSnapshot, faltandoNoSnapshot,
} from './montar-dados.js';
import * as REALIZADO from './realizado.js';
import { STAGES, PROP_ENTRADA_ONBOARDING } from '../_compartilhado/lead-do-funil.js';
import { espelharRecentes, montarCardDoEspelho } from '../_compartilhado/espelho.ts';

const CAPITULO_DE_GESTOR = 'Liderança';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  // Dado sensível por sessão — nunca em cache compartilhado.
  'Cache-Control': 'private, no-store',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Snapshot já baixado por esta instância (mesma lógica do original: guarda as
// FONTES cruas, nunca o dado montado, para o recorte por papel ter um lugar só).
const CACHE: { assinatura: string | null; fontes: Record<string, unknown> | null; atualizadoEm: string | null; hubspotEm: string | null } =
  { assinatura: null, fontes: null, atualizadoEm: null, hubspotEm: null };

/* ══ ESPELHO AO VIVO POR CIMA DO SNAPSHOT (0116, 26/09/2026) ══════════════════════
   O snapshot é do robô (a cada 2 h, nada no fim de semana). Tudo o que o app escreve
   no HubSpot relê o negócio e grava em espelho_negocios / espelho_agenda. Aqui, o que
   for MAIS NOVO que o snapshot entra por cima: o card sai do funil onde estava e entra
   na etapa nova, montado por lib/lead-do-funil.js — o MESMO código do robô, portado
   (supabase/functions/_compartilhado/) —, e tarefas/reuniões entram na agenda.
   Sem espelho mais novo, nada muda: o Cockpit é exatamente o do snapshot.
   Não mexe no CACHE: devolve fontes novas só para esta resposta. */
const PIPELINE_FIELD_SALES = '916011864';
// As colunas de desfecho: ordenadas por "quando foi" (mais recente primeiro).
const FECHADAS: string[] = [STAGES.perdido, STAGES.ganho1, STAGES.ganho2];
/* ══ RECICLAGEM AO VIVO (30/11/2026, Julyan: "ele jogou um lead pra reciclagem e não foi pro funil
   dele de reciclagem... não quero nenhum delay") ══════════════════════════════════════════════════
   Medido no Silva's Restaurante: o HubSpot recebeu a Reciclagem às 15:31:24, e a releitura ao vivo
   respondia `fora: true`, porque montarCardDoEspelho só conhece as etapas abertas e as fechadas. O
   Cockpit então TIRAVA o cartão da tela, e ele só voltava na coluna Reciclagem na carga seguinte do
   robô (até 2 h; na segunda, o da sexta).
   Reciclagem é coluna lateral do Meu funil e vem de hub.leadsReciclagem. Este é o MESMO formato da
   linha que o robô monta (scripts/fetch-hubspot.js, leadsReciclagem): a tela não distingue quem a
   escreveu. `dias` conta da entrada na etapa; sem a data, zero (acabou de entrar). */
function coordenadaOuNula(v: unknown): number | null {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(x) && x !== 0 ? x : null;
}
function montarCardReciclagem(id: string, p: Record<string, any>, nomes: Record<string, string>) {
  const entrou = Date.parse(String(p['hs_v2_date_entered_' + STAGES.reciclagem] || ''));
  const dias = Number.isFinite(entrou) ? Math.max(0, Math.floor((Date.now() - entrou) / 86400000)) : 0;
  const dono = p.hubspot_owner_id ? String(p.hubspot_owner_id) : null;
  return {
    name: p.dealname || 'Sem nome', dealname: p.dealname || 'Sem nome', id: String(id), dias,
    vendedor: (dono && nomes[dono]) || '—', ownerId: dono,
    bairro: p.bairro || null, cidade: p.cidade || null,
    lat: coordenadaOuNula(p.latitude), lng: coordenadaOuNula(p.longitude),
    cep: p.cep || null, logradouro: p.logradouro || null, numero: p.numero || null,
    stageId: STAGES.reciclagem, stage: 'Reciclagem', valor: Math.round(parseFloat(String(p.amount ?? '')) || 0),
  };
}

async function aplicarEspelho(svc: any, fontes: any, desde: string | null, equipe: any[]) {
  const hub = fontes && fontes.hubspot;
  if (!hub || !desde) return null;
  const [n, a] = await Promise.all([
    svc.from('espelho_negocios').select('deal_id, owner_id, dealstage, pipeline, props, tarefas, atualizado_em').gt('atualizado_em', desde).limit(1000),
    svc.from('espelho_agenda').select('hs_object_id, tipo, props, atualizado_em').gt('atualizado_em', desde).limit(3000),
  ]);
  const negs: any[] = n.data ?? [];
  const ags: any[] = a.data ?? [];
  if (!negs.length && !ags.length) return null;

  const funil: Record<string, any[]> = {};
  Object.entries(hub.funilLeads || {}).forEach(([k, v]) => { funil[k] = Array.isArray(v) ? (v as any[]).slice() : []; });
  // Os donos que o robô desenha e o nome de cada um: os que JÁ têm card no snapshot
  // (é a lista REPS do robô, com o nome que ele usa) + os executivos da equipe, para
  // quem ainda não tem card nenhum.
  const nomes: Record<string, string> = {};
  (equipe || []).forEach((u: any) => { if (u && u.role === 'rep' && u.ownerId) nomes[String(u.ownerId)] = String(u.nome || ''); });
  Object.values(funil).forEach((lista) => lista.forEach((c: any) => {
    if (c && c.ownerId && c.vendedor && c.vendedor !== '—') nomes[String(c.ownerId)] = String(c.vendedor);
  }));
  const cfg = CONFIG.valores && CONFIG.valores.temperatura;
  let negocios = 0;
  // as duas listas laterais de Reciclagem (todos; e os parados há 60+ dias), copiadas para esta resposta
  let recic: any[] | null = Array.isArray(hub.leadsReciclagem) ? (hub.leadsReciclagem as any[]).slice() : null;
  let recic60: any[] | null = Array.isArray(hub.leadsReciclagem60) ? (hub.leadsReciclagem60 as any[]).slice() : null;
  for (const e of negs) {
    if (e.pipeline && e.pipeline !== PIPELINE_FIELD_SALES) continue;
    if (!nomes[String(e.owner_id)]) continue;
    // Os mesmos que o robô descarta (nome com "teste", ids excluídos): nunca entram.
    if ((REALIZADO as any).ehNegocioExcluido({ id: String(e.deal_id), properties: e.props || {} })) continue;
    let antigo: any = null;
    for (const k of Object.keys(funil)) {
      const i = funil[k].findIndex((c: any) => String(c && c.id) === String(e.deal_id));
      if (i >= 0) { antigo = funil[k][i]; funil[k].splice(i, 1); }
    }
    const st = String(e.dealstage || '');
    const p = e.props || {};
    // Reciclagem: sai das listas onde estava e, se é lá que o negócio está agora, entra de novo
    const idE = String(e.deal_id);
    const antigoRecic = recic ? recic.find((c: any) => String(c && c.id) === idE) : null;
    const estavaNaRecic = !!antigoRecic;
    if (st === STAGES.reciclagem) {
      // JÁ ESTAVA NA LISTA DO ROBÔ: fica como está. O espelho não guarda a data de entrada na
      // Reciclagem, então remontar a linha zeraria os dias e tiraria o negócio dos "60+ dias".
      if (antigoRecic) { if (antigo) negocios++; continue; }
      const cr = montarCardReciclagem(idE, p, nomes);
      (recic = recic || []).push(cr);
      if (cr.dias >= 60) (recic60 = recic60 || []).push(cr);
      negocios++;
      continue;
    }
    if (recic) recic = recic.filter((c: any) => String(c && c.id) !== idE);
    if (recic60) recic60 = recic60.filter((c: any) => String(c && c.id) !== idE);
    if (estavaNaRecic) negocios++;
    let card: any = montarCardDoEspelho(String(e.deal_id), st, p, e.tarefas || [], nomes, cfg);
    // COLUNA FECHADA TEM JANELA NO ROBÔ (datas de corte): só entra por aqui quem já estava
    // no funil do snapshot ou fechou DEPOIS dele — nunca uma venda ou perda antiga só
    // porque alguém editou o negócio e o espelho periódico o trouxe.
    if (card && FECHADAS.includes(st) && !antigo) {
      const quando = Date.parse(String((st === STAGES.ganho2 ? p[PROP_ENTRADA_ONBOARDING] : p.closedate) || ''));
      if (!(quando > Date.parse(desde) - 86400000)) card = null;
    }
    if (card) {
      if (antigo && antigo.notas) card.notas = antigo.notas;   // as notas do app vêm do robô
      // Onboarding: o robô clona TODAS as propriedades; o espelho só as do card.
      if (st === STAGES.ganho2 && antigo && antigo.props) card.props = { ...antigo.props, ...card.props };
      (funil[st] = funil[st] || []).push(card);
    }
    if (card || antigo) negocios++;
  }
  Object.keys(funil).forEach((k) => {
    funil[k].sort((x: any, y: any) => (FECHADAS.includes(k) ? (x.dias - y.dias) : (y.dias - x.dias)));
  });

  // Agenda: a mesma janela do robô (60 dias atrás, 90 à frente), trocando pelo id.
  const ini = Date.now() - 60 * 86400000, fim = Date.now() + 90 * 86400000;
  const itens: any[] = Array.isArray(hub.agenda && hub.agenda.itens) ? hub.agenda.itens.slice() : [];
  const pos = new Map(itens.map((it: any, i: number) => [String(it && it.hs_object_id), i]));
  let agenda = 0;
  for (const g of ags) {
    const p = g.props || {};
    if (!nomes[String(p.hubspot_owner_id || '')]) continue;
    const quando = Date.parse(p.hs_timestamp || p.hs_meeting_start_time || '');
    if (!Number.isFinite(quando) || quando < ini || quando > fim) continue;
    const i = pos.get(String(g.hs_object_id));
    if (i != null) itens[i] = { ...itens[i], ...p }; else itens.push(p);
    agenda++;
  }
  if (!negocios && !agenda) return null;
  return {
    fontes: { ...fontes, hubspot: { ...hub, funilLeads: funil, ...(recic ? { leadsReciclagem: recic } : {}), ...(recic60 ? { leadsReciclagem60: recic60 } : {}), agenda: { ...(hub.agenda || {}), itens } } },
    contagem: { negocios, agenda, desde },
  };
}
// Configuração (public.cockpit_config, 0092): mesma ideia da assinatura — só
// baixa de novo quando alguma chave mudou.
const CONFIG: { assinatura: string | null; valores: Record<string, any> } = { assinatura: null, valores: {} };

async function lerConfig(svc: any): Promise<Record<string, any>> {
  const { data: ass } = await svc.from('cockpit_config').select('chave, atualizado_em');
  const assinatura = Array.isArray(ass) && ass.length
    ? ass.map((l: any) => String(l.chave) + '@' + String(l.atualizado_em)).sort().join('|') : null;
  if (assinatura && CONFIG.assinatura === assinatura) return CONFIG.valores;
  const { data: lin, error } = await svc.from('cockpit_config').select('chave, conteudo');
  if (error) throw new Error('cockpit_config: ' + error.message);
  const valores: Record<string, any> = {};
  (lin ?? []).forEach((l: any) => { valores[l.chave] = l.conteudo; });
  if (assinatura) { CONFIG.assinatura = assinatura; CONFIG.valores = valores; }
  return valores;
}

function removerNulosRecursivo(valor: any): any {
  if (Array.isArray(valor)) return valor.map(removerNulosRecursivo);
  if (valor && typeof valor === 'object') {
    const limpo: Record<string, unknown> = {};
    for (const chave in valor) {
      const v = valor[chave];
      if (v === null) continue;
      limpo[chave] = removerNulosRecursivo(v);
    }
    return limpo;
  }
  return valor;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'GET') return json(405, { erro: 'Método não permitido' });

  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  /* ---- 0. AQUECER (16/11/26) ----
     A 1ª abertura do Cockpit depois de um tempo parado levava 6 s só aqui (medido: 6,2 s fria, ~2 s
     quente): a função acorda, relê o snapshot de 2,9 MB e o desmonta. O robô (public.invocar_cockpit_aquecer,
     a cada 4 min em horário de trabalho) bate aqui com o segredo do vault e deixa o snapshot na memória.
     Não devolve dado nenhum e não passa pela sessão: só o segredo abre este ramo. */
  const segredoAq = req.headers.get('x-cron-secret');
  if (segredoAq && new URL(req.url).searchParams.get('aquecer') === '1') {
    const { data: okAq } = await svc.rpc('segredo_confere', { p_nome: 'push_fila', p_valor: segredoAq });
    if (okAq !== true) return json(403, { erro: 'segredo' });
    const t0Aq = Date.now();
    try {
      const pAq: any = await lerSnapshot();
      return json(200, { ok: true, aquecido: true, reaproveitado: !!pAq.reaproveitado, fonte: pAq.fonte, ms: Date.now() - t0Aq });
    } catch (e) { return json(500, { erro: 'aquecer: ' + String((e as Error).message || e) }); }
  }

  // ---- 1. sessão válida + quem está chamando ----
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { erro: 'Sem sessão. Faça login de novo.' });
  /* TUDO JUNTO, NÃO EM FILA (16/11/26). Medido: a função fria levava 6–8 s e o snapshot sozinho só 1,2–1,8 s;
     o resto eram cinco idas ao banco UMA DEPOIS DA OUTRA (sessão, equipe, quem saiu, configuração, snapshot),
     cada uma abrindo a sua conexão a frio. Agora saem todas no mesmo instante e cada trecho só espera a sua.
     O snapshot só é adiantado na carga principal (sem ?recurso). Nada é devolvido antes de a sessão conferir. */
  const t0Carga = Date.now();
  const tempos: Record<string, number> = {};
  const marca = <T>(nome: string, p: Promise<T>): Promise<T> => p.then((v) => { tempos[nome] = Date.now() - t0Carga; return v; });
  const pUser = marca('sessao', svc.auth.getUser(token));
  const pEquipe = marca('equipe', Promise.resolve(svc
    .from('equipe_cockpit')
    .select('profile_id, papel, nome, ordem, ignorar_owner, so_acesso, conta_no_time, ramp_stage, a_comecar, field_status, profiles!inner(email, full_name, id_hubspot)')
    .eq('ativo', true)
    .order('ordem', { ascending: true, nullsFirst: false })));
  const pSaiu = marca('saiu', Promise.resolve(svc
    .from('equipe_cockpit')
    .select('nome, papel, profiles!inner(full_name, id_hubspot)')
    .eq('ativo', false)
    .eq('papel', 'rep')));
  const pConfig = marca('config', lerConfig(svc));
  pConfig.catch(() => {});
  const pSnap: Promise<any> | null = new URL(req.url).searchParams.get('recurso') ? null : marca('snapshot', lerSnapshot());
  if (pSnap) pSnap.catch(() => {});
  const { data: u, error: erroUser } = await pUser;
  if (erroUser || !u?.user) return json(401, { erro: 'Sessão inválida ou expirada. Faça login de novo.' });
  const emailLogado = String(u.user.email ?? '').toLowerCase();
  if (!emailLogado) return json(401, { erro: 'Sessão sem e-mail associado. Faça login de novo.' });

  // ---- 2. a equipe (equipe_cockpit + profiles) ----
  const { data: linhas, error: erroEquipe } = await pEquipe as any;
  if (erroEquipe) return json(500, { erro: 'Não consegui ler a equipe: ' + erroEquipe.message });
  const cadastro = (linhas ?? []).map((l: any) => {
    const p = l.profiles ?? {};
    const x: Record<string, unknown> = {
      email: String(p.email ?? '').toLowerCase(),
      role: l.papel,
      // ignorar_owner (0094): no Cockpit esta pessoa não tem dono no HubSpot.
      ownerId: (l.ignorar_owner || l.so_acesso) ? null : (p.id_hubspot ?? null),
      // O nome do Cockpit (0093) é a chave dos arquivos de território: o recorte
      // do executivo casa a rota e as praças por ele.
      nome: l.nome ?? p.full_name ?? undefined,
    };
    if (l.ramp_stage) x.rampStage = l.ramp_stage;
    if (l.a_comecar) x.aComecar = true;
    if (l.field_status) x.fieldStatus = l.field_status;
    // conta_no_time (0278): o team leader é master (Daily do gestor) e também vende.
    if (l.papel === 'manager' && l.conta_no_time) x.contaNoTime = true;
    return { pessoa: x, soAcesso: !!l.so_acesso };
  });
  // so_acesso (0095): entra como gestor, mas fica FORA da equipe da montagem —
  // DATA.usuarios é denominador ("visto por X/N") e fonte do placar; quem só tem
  // acesso não pode mudar nenhum dos dois.
  /* O TEAM LEADER NA EQUIPE É EXECUTIVO (0278, 26/11/26): na lista do time (placar, pódio,
     Daily, metas, "visto por") ele entra como rep; só a sessão dele (usuario, abaixo) segue
     manager, para abrir as telas de gestor. Sem isto ele sumia do time ao virar master. */
  const equipe = cadastro.filter((c) => !c.soAcesso).map((c) => (c.pessoa.contaNoTime ? { ...c.pessoa, role: 'rep' } : c.pessoa));
  usarEquipe(equipe);
  /* QUEM SAIU DO TIME (cockpit-unificado #915): os executivos INATIVOS com owner, só para a
     venda deles no mês contar no total. Falhar aqui não derruba a carga: sem a lista, a
     venda de quem saiu volta para foraDoTime, como antes. */
  const { data: saiu } = await pSaiu as any;
  usarExTime((saiu ?? []).map((l: any) => ({
    ownerId: l.profiles?.id_hubspot ?? null,
    nome: l.nome ?? String(l.profiles?.full_name ?? '').replace(/\s*\/\s*DESATIVADO\s*$/i, ''),
  })));
  const usuario: any = (cadastro.find((c) => c.pessoa.email === emailLogado) || {}).pessoa;
  if (!usuario) return json(403, { erro: 'Seu login não está na equipe do Cockpit. Fale com seu gestor.' });
  const url = new URL(req.url);
  const recurso = url.searchParams.get('recurso');

  let config: Record<string, any>;
  try { config = await pConfig; } catch (e) { return json(500, { erro: (e as Error).message }); }
  usarConfig(config);
  const PLAYBOOK = config.playbook ?? { paginas: [], categorias: [] };

  if (recurso === 'playbook') {
    if (usuario.role === 'manager') return json(200, { ok: true, playbook: PLAYBOOK, papel: 'manager' });
    const pb: any = PLAYBOOK;
    const semLideranca = Object.assign({}, pb, {
      paginas: (pb.paginas || []).filter((p: any) => p.categoria !== CAPITULO_DE_GESTOR),
      categorias: (pb.categorias || []).filter((c: any) => c !== CAPITULO_DE_GESTOR),
    });
    return json(200, { ok: true, playbook: semLideranca, papel: 'rep' });
  }

  /* ══ AO VIVO (Cockpit v5, fase 2, 28/09/2026) ══════════════════════════════════
     O Cockpit recebe pelo Realtime um sinal "o negócio X mudou" (0128) e pede aqui só
     os cards desses negócios, montados pelo MESMO montarCardDoEspelho do carregamento.
     O executivo só recebe os dele; negócio de fora do Field Sales ou excluído pelo robô
     volta como `fora`, e a tela o tira do funil. Máximo de 50 por pedido. */
  if (recurso === 'negocios') {
    const ids = String(url.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter((s) => /^\d{1,20}$/.test(s)).slice(0, 50);
    if (!ids.length) return json(400, { erro: 'Passe ids=1,2,3.' });
    const { data: rows, error } = await svc.from('espelho_negocios')
      .select('deal_id, owner_id, dealstage, pipeline, props, tarefas, atualizado_em').in('deal_id', ids);
    if (error) return json(500, { erro: 'Não consegui ler o espelho: ' + error.message });
    const nomes: Record<string, string> = {};
    (equipe || []).forEach((p: any) => { if (p && p.ownerId) nomes[String(p.ownerId)] = String(p.nome || ''); });
    const cfg = config.temperatura;
    const ehGestor = String(usuario.role) === 'manager';
    const negocios = (rows || []).map((e: any) => {
      const id = String(e.deal_id);
      if (!ehGestor && String(e.owner_id) !== String(usuario.ownerId)) return { id, fora: true };
      if (e.pipeline && e.pipeline !== PIPELINE_FIELD_SALES) return { id, fora: true };
      if (!nomes[String(e.owner_id)]) return { id, fora: true };
      if ((REALIZADO as any).ehNegocioExcluido({ id, properties: e.props || {} })) return { id, fora: true };
      const st = String(e.dealstage || '');
      // Reciclagem não é "fora": é a coluna lateral do Meu funil, e o cartão vai para ela
      if (st === STAGES.reciclagem) return { id, stageId: st, fechada: false, atualizadoEm: e.atualizado_em, card: removerNulosRecursivo(montarCardReciclagem(id, e.props || {}, nomes)) };
      const card = montarCardDoEspelho(id, st, e.props || {}, e.tarefas || [], nomes, cfg);
      if (!card) return { id, fora: true };
      return { id, stageId: st, fechada: FECHADAS.includes(st), atualizadoEm: e.atualizado_em, card: removerNulosRecursivo(card) };
    });
    return json(200, { ok: true, negocios });
  }

  /* ══ PINO DO NEGÓCIO (28/09/2026) ══════════════════════════════════════════════
     "Ele tem endereço mas não vai no mapa" (Julyan). Medido: 144 de 532 negócios do
     funil sem pino — os criados pelo Cockpit ("Criar em Prospecção" só com texto) e as
     contas-alvo que viraram negócio sem o id voltar ao pino. O "Abrir no mapa" chama
     aqui quando não acha o pino:
       1. já tem pino → devolve;
       2. UM pino sem negócio com o mesmo nome (a conta-alvo) → liga ao negócio;
       3. senão devolve o endereço do negócio; o app geocodifica e chama de novo com
          lat/lng, e o pino nasce no dono do negócio, com posição aproximada.
     Só o dono (ou o gestor) e só Field Sales. Não cria nada no HubSpot. */
  if (recurso === 'pino-do-negocio') {
    const deal = String(url.searchParams.get('deal') || '').trim();
    if (!/^\d{1,20}$/.test(deal)) return json(400, { erro: 'Passe deal=<id>.' });
    const ja = await svc.from('clients').select('id').eq('id_hubspot', deal).limit(1).maybeSingle();
    if (ja.data) return json(200, { ok: true, clientId: (ja.data as any).id, como: 'ja-tinha' });
    const hsTok = Deno.env.get('HUBSPOT_TOKEN');
    if (!hsTok) return json(500, { erro: 'Sem o token do HubSpot na função.' });
    const campos = 'dealname,hubspot_owner_id,pipeline,logradouro,numero,bairro,cidade,estado,cep,celular,description';
    const rh = await fetch(`https://api.hubapi.com/crm/v3/objects/deals/${deal}?properties=${campos}`, { headers: { Authorization: `Bearer ${hsTok}` } });
    if (!rh.ok) return json(404, { erro: 'Não achei esse negócio no HubSpot.' });
    const p: any = ((await rh.json()) as any).properties || {};
    if (p.pipeline && p.pipeline !== PIPELINE_FIELD_SALES) return json(200, { ok: false, erro: 'Esse negócio não é do funil Field Sales.' });
    const dono = String(p.hubspot_owner_id || '');
    if (String(usuario.role) !== 'manager' && dono !== String(usuario.ownerId)) return json(403, { erro: 'Esse negócio é de outra pessoa.' });
    const nome = String(p.dealname || '').trim();
    // Só com a CIDADE do negócio: "Bar do Zé" de outra cidade não é este. Sem cidade,
    // o casamento é pela posição (a ~200 m, adiante), depois de geocodificar.
    if (nome && p.cidade) {
      const padrao = nome.replace(/[\\%_]/g, (m) => '\\' + m);
      const [a, b] = await Promise.all([
        svc.from('clients').select('id, vendedor_id_hubspot').is('id_hubspot', null).eq('is_archived', false).ilike('empresa', padrao).ilike('cidade', String(p.cidade).trim()).limit(5),
        svc.from('clients').select('id, vendedor_id_hubspot').is('id_hubspot', null).eq('is_archived', false).ilike('nome', padrao).ilike('cidade', String(p.cidade).trim()).limit(5),
      ]);
      const vistos = new Map<string, any>();
      [...(a.data || []), ...(b.data || [])].forEach((c: any) => vistos.set(String(c.id), c));
      const cands = [...vistos.values()].filter((c: any) => !c.vendedor_id_hubspot || String(c.vendedor_id_hubspot) === dono);
      if (cands.length === 1) {
        const up = await svc.from('clients').update({ id_hubspot: deal, vendedor_id_hubspot: dono || null }).eq('id', cands[0].id).is('id_hubspot', null).select('id');
        if (!up.error && (up.data || []).length) return json(200, { ok: true, clientId: cands[0].id, como: 'ligou' });
      }
    }
    // 2b. a conta-alvo que virou este negócio: o banco (0132) cria o pino dela já ligado.
    const lp = await svc.from('leads_prospeccao').select('id, endereco').eq('hubspot_deal_id', deal).limit(1).maybeSingle();
    if (lp.data) {
      const { data: pinDaConta } = await svc.rpc('municao_sincronizar_pino', { p_lead: (lp.data as any).id });
      if (pinDaConta) return json(200, { ok: true, clientId: pinDaConta, como: 'conta-alvo' });
    }
    // O endereço: os campos do negócio; senão o da conta-alvo; senão a linha "Endereço:" que
    // o Cockpit escreve na descrição do negócio que ele cria ("R. X, 79 - Bairro, Cidade...").
    let logradouro = [p.logradouro, p.numero].filter(Boolean).join(', ');
    if (!logradouro && lp.data && (lp.data as any).endereco) logradouro = String((lp.data as any).endereco);
    if (!logradouro && p.description) {
      const m = /Endere[cç]o:\s*([^\n—]+)/i.exec(String(p.description));
      if (m) logradouro = m[1].replace(/\s+(Google|Origem|Telefone):.*$/i, '').trim();
    }
    const endereco = [logradouro, p.bairro, p.cidade, p.estado, p.cep].filter(Boolean).join(', ');
    const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return json(200, { ok: true, precisaPosicao: true, nome, endereco, cep: p.cep || null, temEndereco: !!(logradouro || p.cep) });
    }
    if (!nome) return json(200, { ok: false, erro: 'O negócio está sem nome no HubSpot.' });
    // 3a. antes de criar: um pino sem negócio a até ~200 m cujo nome contém o outro
    // ("Maria Cereja" × "Padaria Maria Cereja") é a mesma casa — liga em vez de duplicar.
    const norm = (x: string) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const nNome = norm(nome);
    const dLat = 0.0018, dLng = 0.0018 / Math.max(0.2, Math.cos(lat * Math.PI / 180));
    const perto = await svc.from('clients').select('id, nome, empresa, vendedor_id_hubspot').is('id_hubspot', null).eq('is_archived', false)
      .gte('latitude', lat - dLat).lte('latitude', lat + dLat).gte('longitude', lng - dLng).lte('longitude', lng + dLng).limit(50);
    const mesmos = (perto.data || []).filter((c: any) => {
      if (c.vendedor_id_hubspot && String(c.vendedor_id_hubspot) !== dono) return false;
      return [c.empresa, c.nome].some((x: any) => { const n = norm(x); return n.length >= 4 && (nNome.includes(n) || n.includes(nNome)); });
    });
    if (mesmos.length === 1) {
      const up = await svc.from('clients').update({ id_hubspot: deal, vendedor_id_hubspot: dono || null }).eq('id', mesmos[0].id).is('id_hubspot', null).select('id');
      if (!up.error && (up.data || []).length) return json(200, { ok: true, clientId: mesmos[0].id, como: 'ligou-perto' });
    }
    const prof = dono ? await svc.from('profiles').select('id').eq('id_hubspot', dono).limit(1).maybeSingle() : { data: null };
    const ins = await svc.from('clients').insert({
      nome, empresa: nome, endereco: logradouro || null, bairro: p.bairro || null, cidade: p.cidade || null,
      estado: p.estado || null, cep: p.cep || null, telefone: p.celular || null,
      latitude: lat, longitude: lng, geo_source: 'nominatim', geo_approximate: true,
      status: 'lead', origem: 'api', tags: ['pino_do_negocio'], id_hubspot: deal,
      vendedor_id_hubspot: dono || null, created_by: (prof.data as any)?.id ?? null,
    }).select('id').single();
    if (ins.error) return json(500, { erro: 'Não consegui criar o pino: ' + ins.error.message });
    return json(200, { ok: true, clientId: (ins.data as any).id, como: 'criou' });
  }

  /* ══ O MEU PDI NO APP (28/09/2026) ═════════════════════════════════════════════
     Desde a 0082 o PDI é o do Cockpit: os acordos são texto da análise semanal
     (narrativas.reps[owner].compromissos, na POSIÇÃO) e o estado de cada um vive em
     pdi_compromissos (owner_id + versao_analise, arrays pelo mesmo índice). O app lia o
     formato antigo (pdi_id, texto, feito_em) e quebrava com 42703. Aqui ele recebe os
     dois juntos, só os dele. */
  if (recurso === 'meu-pdi') {
    if (!usuario.ownerId) return json(200, { ok: true, semOwner: true });
    await lerSnapshot();
    const narr: any = (CACHE.fontes && (CACHE.fontes as any).narrativas) || {};
    const n: any = (narr.reps || {})[String(usuario.ownerId)] || {};
    const versao = String(narr._atualizado_em || 'v1');
    const { data: est } = await svc.from('pdi_compromissos')
      .select('checked, validado_em, devolvido_em, devolvido_motivo, treino_foco, treino_feito_em, data_um_a_um')
      .eq('owner_id', String(usuario.ownerId)).eq('versao_analise', versao).maybeSingle();
    return json(200, {
      ok: true, versaoAnalise: versao,
      compromissos: Array.isArray(n.compromissos) ? n.compromissos : [],
      prazos: Array.isArray(n.compromissosPrazo) ? n.compromissosPrazo : [],
      estado: est || null,
    });
  }

  /* ══ CLIENTES EM RISCO NO APP (09/12/2026) ═══════════════════════════════════════
     O Julyan: "preciso ter todos em risco e pré churn no app deles, no cockpit deles e no
     meu". O robô grava em hubspot.carteiraRisco quem está em Risco ou Pré-cancelamento no
     pós-venda, pela propriedade "vendedor". Cada um recebe só os dele, gestor incluído
     (o corte é aqui, no servidor). Leve: não monta o Cockpit. */
  if (recurso === 'carteira-risco') {
    await lerSnapshot();
    const hub: any = (CACHE.fontes && (CACHE.fontes as any).hubspot) || {};
    const C: any = hub.carteiraRisco;
    if (!C || !Array.isArray(C.clientes)) return json(200, { ok: true, chegou: false, clientes: [] });
    /* sempre só os de quem pediu, gestor incluído: o pós-venda tem 800+ clientes em risco (Inside e quem
       saiu); a visão do time inteiro é a gaveta da Pessoas no Cockpit */
    if (!usuario.ownerId) return json(200, { ok: true, chegou: true, semOwner: true, clientes: [] });
    const clientes = C.clientes.filter((c: any) => c && String(c.dono) === String(usuario.ownerId));
    return json(200, { ok: true, chegou: true, lidoEm: C.lidoEm || null, clientes });
  }

  // ---- 3. snapshot (assinatura barata antes da leitura cara, como no original) ----
  async function lerSnapshot() {
    const { data: ass } = await svc.from('cockpit_snapshot').select('chave, atualizado_em');
    const assinatura = Array.isArray(ass) && ass.length
      ? ass.map((l: any) => String(l.chave) + '@' + String(l.atualizado_em)).sort().join('|')
      : null;
    const linhaHub = Array.isArray(ass) ? ass.find((l: any) => l && l.chave === 'hubspot') : null;
    CACHE.hubspotEm = linhaHub ? String(linhaHub.atualizado_em) : null;
    if (assinatura && CACHE.assinatura === assinatura && CACHE.fontes) {
      const trocadasC = usarSnapshot(CACHE.fontes);
      const temHubspotC = trocadasC.indexOf('hubspot') >= 0;
      return { fonte: !trocadasC.length ? 'vazio' : (temHubspotC ? (trocadasC.length === 6 ? 'supabase' : 'supabase-parcial') : 'misto'),
        motivo: null, chaves: trocadasC, atualizadoEm: CACHE.atualizadoEm, reaproveitado: true };
    }
    const { data: lin, error } = await svc.from('cockpit_snapshot').select('chave, conteudo, atualizado_em');
    if (error) return { fonte: 'vazio', motivo: 'tabela respondeu erro: ' + error.message, chaves: [], atualizadoEm: null };
    if (!Array.isArray(lin) || !lin.length) return { fonte: 'vazio', motivo: 'tabela ainda vazia', chaves: [], atualizadoEm: null };
    const fontes: Record<string, unknown> = {};
    let maisRecente: string | null = null;
    lin.forEach((l: any) => {
      if (!l || !l.chave || l.conteudo == null) return;
      fontes[l.chave] = l.conteudo;
      if (!maisRecente || String(l.atualizado_em) > maisRecente) maisRecente = String(l.atualizado_em);
    });
    const trocadas = usarSnapshot(fontes);
    if (assinatura) { CACHE.assinatura = assinatura; CACHE.fontes = fontes; CACHE.atualizadoEm = maisRecente; }
    const temHubspot = trocadas.indexOf('hubspot') >= 0;
    return {
      fonte: !trocadas.length ? 'vazio' : (temHubspot ? (trocadas.length === 6 ? 'supabase' : 'supabase-parcial') : 'misto'),
      motivo: trocadas.length ? (temHubspot ? null : 'a tabela tem complementos, mas falta o funil') : 'tabela sem nenhuma chave conhecida',
      chaves: trocadas, atualizadoEm: maisRecente,
    };
  }

  try {
    const procedencia: any = await (pSnap ?? lerSnapshot());
    if (!temSnapshot()) {
      const faltando = faltandoNoSnapshot();
      return json(503, {
        erro: 'Falta ' + (faltando.join(' e ') || 'o snapshot do CRM') + ' agora (' +
          (procedencia.motivo || 'origem desconhecida') + '). A próxima carga do robô resolve; nada foi perdido.',
      });
    }
    // Espelho ao vivo por cima do snapshot (ver aplicarEspelho). Falhar aqui nunca
    // derruba o Cockpit: sem espelho, sai o snapshot como sempre.
    try {
      const esp = await aplicarEspelho(svc, CACHE.fontes, CACHE.hubspotEm, equipe);
      if (esp) { usarSnapshot(esp.fontes); procedencia.espelho = esp.contagem; }
    } catch (e) { console.warn('[cockpit-dados] espelho não aplicado:', (e as Error).message); }
    // Espelho periódico em segundo plano (0117): o que mudou direto no HubSpot entra
    // no espelho para a PRÓXIMA abertura do Cockpit. Não segura esta resposta.
    try {
      const donos = (equipe || []).map((u: any) => u && u.ownerId).filter(Boolean).map(String);
      const tarefa = espelharRecentes(Deno.env.get('HUBSPOT_TOKEN') ?? '', svc, donos, CACHE.hubspotEm)
        .catch((e) => console.warn('[cockpit-dados] espelho periódico:', (e as Error).message));
      const rt = (globalThis as any).EdgeRuntime;
      if (rt && typeof rt.waitUntil === 'function') rt.waitUntil(tarefa);
    } catch { /* nunca derruba o Cockpit */ }
    tempos.espelho = Date.now() - t0Carga;
    const completo: any = montarDadosCompletos();
    tempos.montado = Date.now() - t0Carga;
    /* VISÃO DE EXECUTIVO PARA O GESTOR (28/09/2026, Julyan: "eu queria uma tela como se
       fosse do executivo pra mim"). ?visao=executivo, só para quem já é gestor e tem dono
       no HubSpot: o recorte sai como o de um executivo com o funil dele. Não abre nada que
       o gestor já não veja — é menos, não mais. */
    const visaoExecutivo = usuario.role === 'manager' && !!usuario.ownerId && url.searchParams.get('visao') === 'executivo';
    const quem: any = visaoExecutivo ? { ...usuario, role: 'rep' } : usuario;
    /* GESTOR NÃO É EXECUTIVO DO TIME ("tirar do cockpit p n sujar"): o dono do HubSpot de
       um gestor entrou em narrativas por causa do login de teste e virava o 10º executivo —
       Daily, placar, pódio, Visitas com prova. Sai da lista do time para todo mundo, menos
       na própria visão de executivo dele. Os negócios dele continuam no funil. */
    const donosGestores = new Set(cadastro.filter((c: any) => c.pessoa.role === 'manager' && !c.pessoa.contaNoTime && c.pessoa.ownerId).map((c: any) => String(c.pessoa.ownerId)));
    const meuDono = String(quem.ownerId ?? '');
    const fica = (o: unknown) => { const k = String(o ?? ''); return !donosGestores.has(k) || (quem.role === 'rep' && k === meuDono); };
    // CÓPIAS, nunca no lugar: partes do objeto vêm do snapshot em cache e seriam cortadas
    // também para o próximo pedido (inclusive a visão de executivo do próprio gestor).
    const semObjeto = (obj: any) => { const o: any = {}; Object.keys(obj || {}).forEach((k) => { if (fica(k)) o[k] = obj[k]; }); return o; };
    const recorte: any = { ...completo };
    if (Array.isArray(completo.reps)) recorte.reps = completo.reps.filter((r: any) => fica(r && r.ownerId));
    if (completo.vendasMes && Array.isArray(completo.vendasMes.porRep)) {
      /* A VENDA DO GESTOR NÃO SOME (auditoria 15/10/26): a linha do gestor sai do pódio (porRep),
         mas a venda dele é venda da casa e conta no placar — antes ela era só descartada aqui, e o
         Cockpit somava porRep: o "Clientes X de 52" ficava sem ela. Vai para `gestor`, onde o robô já
         põe a venda de quem é só gestor. */
      const vm = completo.vendasMes;
      const saem = vm.porRep.filter((r: any) => !fica(r && r.ownerId));
      let gestor = vm.gestor ? { ...vm.gestor, clientes: [...(vm.gestor.clientes || [])] } : null;
      for (const r of saem) {
        gestor = gestor || { count: 0, mrrTotal: 0, receitaTotal: 0, clientes: [], name: r.name, ownerId: r.ownerId };
        gestor.count += r.count || 0;
        gestor.mrrTotal += r.mrrTotal || 0;
        gestor.receitaTotal += r.receitaTotal || 0;
        gestor.clientes.push(...(r.clientes || []));
      }
      recorte.vendasMes = { ...vm, porRep: vm.porRep.filter((r: any) => fica(r && r.ownerId)), ...(gestor ? { gestor } : {}) };
    }
    const rs = completo.resumoSemanal;
    if (rs) {
      recorte.resumoSemanal = { ...rs,
        ...(Array.isArray(rs.ranking) ? { ranking: rs.ranking.filter((r: any) => fica(r && r.ownerId)) } : {}),
        ...(rs.porRep && typeof rs.porRep === 'object' ? { porRep: semObjeto(rs.porRep) } : {}),
        ...(rs.snapshotReps && typeof rs.snapshotReps === 'object' ? { snapshotReps: semObjeto(rs.snapshotReps) } : {}) };
    }
    const dados: any = removerNulosRecursivo(filtrarParaPapel(recorte, quem));
    const pwaDeepLink = String(Deno.env.get('PWA_DEEP_LINK') || '').trim();
    if (/^https?:\/\//i.test(pwaDeepLink)) dados.pwa = { deepLink: pwaDeepLink };
    return json(200, {
      sessao: { email: usuario.email, role: quem.role, ownerId: usuario.ownerId, nome: usuario.nome, aComecar: !!usuario.aComecar, ...(visaoExecutivo ? { visaoDeGestor: true } : {}) },
      procedencia: { fonte: procedencia.fonte, motivo: procedencia.motivo || null,
        chaves: procedencia.chaves || [], atualizadoEm: procedencia.atualizadoEm || null,
        espelho: procedencia.espelho || null,
        /* quanto cada leitura levou, em ms desde o começo do pedido (16/11/26): para medir a função fria */
        tempos: { ...tempos, total: Date.now() - t0Carga } },
      dados,
    });
  } catch (e) {
    return json(500, { erro: 'Falha ao montar os dados: ' + String((e as Error).message || e) });
  }
});
