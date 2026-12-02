// Supabase Edge Function: reciclagem-automatica
//
// A REGRA (02/12/26, Julyan): negócio travado há mais de 15 dias úteis vai para Reciclagem sozinho.
// "Travado" é a mesma conta do Cockpit (lead-do-funil.js): dias úteis desde o último toque (entrada na etapa,
// nota no HubSpot, visita do app) acima da régua da etapa, e nenhuma atividade marcada à frente.
// Até hoje isso era feito à mão (225 negócios em 01/12, 51 em 02/12) e o funil enchia de novo.
//
// O que ela faz, a cada chamada (uma por dia útil, antes da rua):
//   1. lê do HubSpot os negócios do pipeline Field Sales nas etapas abertas ANTES do pagamento;
//   2. decide quem vai (regra em _compartilhado/reciclagemAutomatica.ts): só executivo ativo do time;
//   3. relê cada um na hora de mover (etapa igual, nada marcado à frente) e muda a etapa para Reciclagem;
//   4. deixa uma nota no negócio dizendo por quê, e atualiza o espelho e o pino;
//   5. grava o que fez em cockpit_config.reciclagem_automatica_log (o Cockpit lê daí).
//
// O que ela NÃO faz, de propósito:
//   - não toca em Ag. Pagamento, Ganho, Onboarding nem Perdido;
//   - não muda o dono, não apaga tarefa, não mexe em valor;
//   - não move negócio que está no Planejamento de hoje em diante (isso é próximo passo, e o HubSpot não vê);
//   - não move ninguém se não conseguir ler o time, as visitas do app ou o plano (falha fechada);
//   - não move mais que `teto` por rodada, e nenhum se passar do `freio` (sinal de conta errada).
//
// cockpit_config.reciclagem_automatica = { ligado, dias, teto, freio, aviso }. Desligada, só ensaia.
//
// Autenticação: header x-cron-secret, conferido por public.segredo_confere ('reciclagem_automatica').
// Corpo (opcional): { "dry_run": true }  → não grava nada no HubSpot; devolve o que faria.
// Deploy: verify_jwt DESLIGADO (quem entra é o robô, com o segredo).

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { daysInCurrentStage, estadoDaRegua } from '../_compartilhado/lead-do-funil.js';
import { espelharNegocio } from '../_compartilhado/espelho.ts';
import { feriadosNacionais, ehDiaUtil } from '../_compartilhado/filaDoDinheiro.ts';
import {
  ETAPAS_QUE_RECICLAM, ETAPA_RECICLAGEM, lerConfig, planejar, textoDaNota, type Negocio, type Linha,
} from '../_compartilhado/reciclagemAutomatica.ts';

const PIPELINE = '916011864';
const HS = 'https://api.hubapi.com';
const ASSOC_NOTE_TO_DEAL = 214;
const CHAVE = 'reciclagem_automatica';
const CHAVE_LOG = 'reciclagem_automatica_log';
const PROPS = ['dealname', 'dealstage', 'pipeline', 'hubspot_owner_id', 'createdate', 'notes_last_updated',
  'notes_next_activity_date', ...Object.keys(ETAPAS_QUE_RECICLAM).map((s) => 'hs_v2_date_entered_' + s)];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

// deno-lint-ignore no-explicit-any
async function hs(token: string, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; body: any }> {
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch(HS + path, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429 && tentativa < 3) { await espera(1200 * (tentativa + 1)); continue; }
    // deno-lint-ignore no-explicit-any
    let j: any = null;
    try { j = await r.json(); } catch { /* sem corpo */ }
    return { ok: r.ok, status: r.status, body: j };
  }
}

type Deal = { id: string; properties: Record<string, string | null> };
async function negociosAbertos(token: string): Promise<Deal[] | null> {
  const todos: Deal[] = [];
  let after: string | undefined;
  for (let pagina = 0; pagina < 30; pagina++) {
    const r = await hs(token, 'POST', '/crm/v3/objects/deals/search', {
      filterGroups: [{ filters: [
        { propertyName: 'pipeline', operator: 'EQ', value: PIPELINE },
        { propertyName: 'dealstage', operator: 'IN', values: Object.keys(ETAPAS_QUE_RECICLAM) },
      ] }],
      properties: PROPS, sorts: [{ propertyName: 'hs_object_id', direction: 'ASCENDING' }], limit: 200, after,
    });
    if (!r.ok) return null;
    for (const d of r.body?.results ?? []) todos.push({ id: String(d.id), properties: d.properties ?? {} });
    after = r.body?.paging?.next?.after;
    if (!after) return todos;
    await espera(250);
  }
  return null; // 6 mil negócios abertos não existe: página sem fim é erro, não dado
}

const hojeBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });
  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const segredo = req.headers.get('x-cron-secret') ?? '';
  const { data: ok } = await svc.rpc('segredo_confere', { p_nome: CHAVE, p_valor: segredo });
  if (ok !== true) return json(403, { error: 'segredo' });

  const corpo = await req.json().catch(() => ({}));
  const token = Deno.env.get('HUBSPOT_TOKEN');
  if (!token) return json(503, { error: 'HUBSPOT_TOKEN ausente' });

  const { data: linhaCfg, error: erroCfg } = await svc.from('cockpit_config').select('conteudo').eq('chave', CHAVE).maybeSingle();
  if (erroCfg) return json(502, { error: 'não li a configuração', detalhe: erroCfg.message });
  const cfg = lerConfig(linhaCfg?.conteudo);
  const ensaio = corpo?.dry_run === true || !cfg.ligado;

  const hoje = hojeBR();
  if (!ehDiaUtil(hoje, feriadosNacionais(Number(hoje.slice(0, 4)))) && corpo?.dry_run !== true) {
    return json(200, { ok: true, pulou: 'não é dia útil', hoje });
  }

  // O TIME: executivo ativo (ou team leader que conta no time). Sem conseguir ler, ninguém é movido.
  const { data: time, error: erroTime } = await svc.from('equipe_cockpit').select('profile_id, nome, papel, conta_no_time').eq('ativo', true);
  if (erroTime || !time) return json(502, { error: 'não li o time', detalhe: erroTime?.message });
  const daRua = (time as Array<{ profile_id: string; nome: string | null; papel: string; conta_no_time: boolean | null }>)
    .filter((t) => t.papel === 'rep' || t.conta_no_time === true);
  const { data: perfis, error: erroPerfis } = await svc.from('profiles').select('id, id_hubspot, full_name').in('id', daRua.map((t) => t.profile_id));
  if (erroPerfis || !perfis) return json(502, { error: 'não li os perfis do time', detalhe: erroPerfis?.message });
  const donos: Record<string, string> = {};
  for (const p of perfis as Array<{ id: string; id_hubspot: string | null; full_name: string | null }>) {
    if (!p.id_hubspot) continue;
    const t = daRua.find((x) => x.profile_id === p.id);
    donos[String(p.id_hubspot)] = (t?.nome || p.full_name || '').trim() || String(p.id_hubspot);
  }
  if (!Object.keys(donos).length) return json(502, { error: 'time vazio: não movo ninguém' });

  const deals = await negociosAbertos(token);
  if (!deals) return json(502, { error: 'não li os negócios do HubSpot' });

  // Primeiro corte sem a visita do app (a visita só diminui os dias): quem nem assim chega perto, sai.
  const perto = cfg.dias - cfg.aviso;
  const doTime = deals.filter((d) => donos[String(d.properties.hubspot_owner_id ?? '')]);
  const suspeitos = doTime.filter((d) => daysInCurrentStage(d.properties) > perto);

  // A VISITA DO APP TAMBÉM É TOQUE (0164). Sem conseguir ler, a conta ficaria maior que a verdade: para tudo.
  const ultimaVisita: Record<string, string> = {};
  for (let i = 0; i < suspeitos.length; i += 150) {
    const ids = suspeitos.slice(i, i + 150).map((d) => d.id);
    const { data: vis, error: erroVis } = await svc.from('ultima_visita_por_negocio').select('deal_id, ultima_visita').in('deal_id', ids);
    if (erroVis) return json(502, { error: 'não li as visitas do app', detalhe: erroVis.message });
    for (const v of (vis ?? []) as Array<{ deal_id: string; ultima_visita: string | null }>) if (v.ultima_visita) ultimaVisita[String(v.deal_id)] = v.ultima_visita;
  }

  // NO PLANO JÁ É PRÓXIMO PASSO (a mesma regra do Cockpit, proximoPassoDoLead): esta semana e a próxima,
  // de hoje em diante. O item é c-<negócio> ou o pino (clients) do negócio. Sem ler o plano, para tudo.
  const noPlano = new Set<string>();
  {
    const d0 = new Date(hoje + 'T12:00:00Z');
    const dw = d0.getUTCDay();
    d0.setUTCDate(d0.getUTCDate() + (dw === 0 ? -6 : 1 - dw));
    const segunda = d0.toISOString().slice(0, 10);
    d0.setUTCDate(d0.getUTCDate() + 7);
    const proxima = d0.toISOString().slice(0, 10);
    const itens: Array<{ dia: string; item_id: string | null; client_id: string | null }> = [];
    for (const seg of [segunda, proxima]) {
      const { data, error } = await svc.rpc('itens_do_plano', { p_segunda: seg, p_donos: Object.keys(donos) });
      if (error) return json(502, { error: 'não li o plano', detalhe: error.message });
      for (const x of (data ?? []) as Array<{ dia: string; item_id: string | null; client_id: string | null }>) if (String(x.dia) >= hoje) itens.push(x);
    }
    const pinos = [...new Set(itens.filter((x) => !String(x.item_id ?? '').startsWith('c-') && x.client_id).map((x) => String(x.client_id)))];
    const dealDoPino: Record<string, string> = {};
    for (let i = 0; i < pinos.length; i += 150) {
      const { data, error } = await svc.from('clients').select('id, id_hubspot').in('id', pinos.slice(i, i + 150));
      if (error) return json(502, { error: 'não li os pinos do plano', detalhe: error.message });
      for (const c of (data ?? []) as Array<{ id: string; id_hubspot: string | null }>) if (c.id_hubspot) dealDoPino[String(c.id)] = String(c.id_hubspot);
    }
    for (const x of itens) {
      const k = String(x.item_id ?? '');
      const deal = k.startsWith('c-') ? k.slice(2) : (x.client_id ? dealDoPino[String(x.client_id)] : null);
      if (deal) noPlano.add(deal);
    }
  }

  const negocios: Negocio[] = suspeitos.map((d) => {
    const props = { ...d.properties, _ultima_visita_app: ultimaVisita[d.id] ?? null };
    const etapaId = String(d.properties.dealstage ?? '');
    const dias = daysInCurrentStage(props);
    return {
      id: d.id, nome: String(d.properties.dealname ?? ''), etapaId, donoId: d.properties.hubspot_owner_id ?? null,
      dias, travado: estadoDaRegua(dias, etapaId, d.properties.notes_next_activity_date).slaBreach === true,
      noPlano: noPlano.has(d.id),
    };
  });
  const plano = planejar(negocios, donos, cfg);

  const movidos: Linha[] = [];
  const pulados: Array<Linha & { por: string }> = [];
  const falhas: Array<Linha & { erro: string }> = [];
  if (!ensaio && !plano.freio) {
    const inicio = Date.now();
    for (const l of plano.vao) {
      if (Date.now() - inicio > 110_000) { pulados.push({ ...l, por: 'faltou tempo nesta rodada' }); continue; }
      // RELÊ NA HORA: a busca do HubSpot pode estar segundos atrás, e alguém pode ter mexido agora.
      const atual = await hs(token, 'GET', `/crm/v3/objects/deals/${l.id}?properties=dealstage,pipeline,hubspot_owner_id,notes_next_activity_date`);
      const p = atual.ok ? (atual.body?.properties ?? {}) : null;
      if (!p) { falhas.push({ ...l, erro: 'não reli o negócio (' + atual.status + ')' }); continue; }
      const antes = negocios.find((n) => n.id === l.id)!;
      const marcada = p.notes_next_activity_date ? new Date(p.notes_next_activity_date).getTime() : NaN;
      if (String(p.pipeline) !== PIPELINE || String(p.dealstage) !== antes.etapaId || String(p.hubspot_owner_id ?? '') !== String(antes.donoId ?? '')
        || (Number.isFinite(marcada) && marcada > Date.now())) { pulados.push({ ...l, por: 'mudou desde a leitura' }); continue; }

      const r = await hs(token, 'PATCH', `/crm/v3/objects/deals/${l.id}`, { properties: { dealstage: ETAPA_RECICLAGEM } });
      if (!r.ok) { falhas.push({ ...l, erro: 'HubSpot recusou a etapa (' + r.status + ')' }); continue; }
      movidos.push(l);
      // a nota e o espelho não desfazem a mudança se falharem: a etapa já foi
      try {
        await hs(token, 'POST', '/crm/v3/objects/notes', {
          properties: { hs_timestamp: new Date().toISOString(), hs_note_body: textoDaNota(l, cfg.dias) },
          associations: [{ to: { id: l.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_NOTE_TO_DEAL }] }],
        });
      } catch (e) { console.warn('[reciclagem-automatica] nota', l.id, (e as Error).message); }
      try { await espelharNegocio(token, svc, l.id, 'periodico'); } catch (e) { console.warn('[reciclagem-automatica] espelho', l.id, (e as Error).message); }
      await espera(150);
    }
  }

  const rodada = {
    em: new Date().toISOString(), dia: hoje, ensaio, limite: cfg.dias, freio: plano.freio,
    lidos: deals.length, do_time: doTime.length, no_plano: negocios.filter((n) => n.noPlano && n.travado && n.dias > cfg.dias).length,
    movidos, iriam: ensaio || plano.freio ? plano.vao : [], ficaram: plano.ficaram + pulados.filter((x) => x.por !== 'mudou desde a leitura').length,
    pulados, falhas, a_caminho: plano.a_caminho,
  };
  // O REGISTRO: a última rodada inteira + as 30 últimas que moveram alguém (o Cockpit lê daqui).
  try {
    const { data: logAntes } = await svc.from('cockpit_config').select('conteudo').eq('chave', CHAVE_LOG).maybeSingle();
    const historico = Array.isArray(logAntes?.conteudo?.historico) ? logAntes!.conteudo.historico : [];
    const novo = movidos.length ? [{ em: rodada.em, dia: hoje, movidos }, ...historico].slice(0, 30) : historico;
    const { error: erroLog } = await svc.from('cockpit_config').upsert({
      chave: CHAVE_LOG, conteudo: { ultima: rodada, historico: novo }, atualizado_em: rodada.em, origem: 'reciclagem-automatica',
    });
    if (erroLog) console.warn('[reciclagem-automatica] registro', erroLog.message);
  } catch (e) { console.warn('[reciclagem-automatica] registro', (e as Error).message); }

  console.log('[reciclagem-automatica]', JSON.stringify({ ensaio, lidos: deals.length, vao: plano.vao.length, movidos: movidos.length, falhas: falhas.length, freio: plano.freio }));
  return json(200, { ok: true, ...rodada });
});
