// Supabase Edge Function: fila-tarefas — "a fila do dinheiro" da aba Tarefas (docs/10 §1).
//
// Devolve UM registro por negócio que precisa de ação, já com grupo, porquê, verbo,
// prazo e ordem. A REGRA mora em ../_compartilhado/filaDoDinheiro.ts (módulo puro, com
// teste em src/utils/filaDoDinheiro.teste.ts); aqui só se busca e se cruza o dado:
//   - tarefas abertas do HubSpot do dono (ao vivo) + o negócio de cada uma;
//   - negócios abertos do dono: lista do snapshot do robô (temperatura, dias na etapa)
//     com a ETAPA conferida ao vivo no HubSpot (o que foi para Perdido hoje não aparece);
//   - pessoa e telefone do lead (clients), contatos (contatos_de_campo + client_visits),
//     quem já falou com o decisor (fichas_de_rua), visita de hoje sem registro e agenda.
// Leitura, e uma escrita: op desfazer (ver desfazer()). Feriados: nacionais (decisão do Julyan, 03/10/26), calculados no módulo.
//
// Deploy: verify_jwt LIGADO. Secrets: HUBSPOT_TOKEN; SUPABASE_URL e
// SUPABASE_SERVICE_ROLE_KEY vêm da plataforma.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  feriadosNacionais, montarFila, montarProximos, ORDEM_GRUPOS, ROTULO_GRUPO, pessoaDoCard, textoUltimoContato, tituloDoCard,
  secaoDoItem, quenteEsfriando,
  type NegocioEntrada, type TarefaEntrada,
} from '../_compartilhado/filaDoDinheiro.ts';
import { criarToques, itensDoApp } from '../_compartilhado/toquesDoCockpit.js';
import { semProximoPassoDaFila } from '../_compartilhado/hojeV3.ts';

const HS = 'https://api.hubapi.com';
const PIPELINE = '916011864';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const hojeBRT = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const horaBRT = (iso: string) => {
  const b = new Date(new Date(iso).getTime() - 3 * 3600000);
  const h = b.getUTCHours(); const m = b.getUTCMinutes();
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
};

async function hs(token: string, method: string, path: string, body?: unknown) {
  // 429 = o HubSpot recusou por rajada (nada foi gravado): espera e tenta de novo, até 3 vezes.
  // Com as ondas em paralelo (05/10/26), um lote de 100 negócios recusado sumia da fila calado.
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch(HS + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429 && tentativa < 3) {
      await r.body?.cancel().catch(() => {});
      await new Promise((ok) => setTimeout(ok, 700 * (tentativa + 1) + Math.random() * 300));
      continue;
    }
    const dados = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, dados };
  }
}

// PAGINADO (auditoria 16/10/26): o PostgREST corta em 1000 linhas sem erro. client_visits já tem
// 1.419 linhas em 120 dias; cortadas, o negócio perdia toques e o decisor alcançado.
async function tudo<T>(pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await pagina(de, de + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

// ---- desfazer um registro da fila depois dos 5 s (0155, 04/10/2026) ----------------------
// O app grava em fila_feitas os ids que o registro criou no HubSpot. Aqui cada id é
// conferido contra o NEGÓCIO (associação) e o DONO antes de mexer: a linha é do cliente,
// e um id trocado não pode arquivar a nota de outra pessoa. Só no mesmo dia (Brasília).
// Nota e próximo passo são ARQUIVADOS (o HubSpot guarda 90 dias), nunca apagados de vez.
// Perdido volta para a etapa anterior — exceto Ag. Pagamento e as de ganho: a entrada em
// Ag. Pagamento dispara a cobrança automática, e isso o app não refaz.
const VOLTA_PERMITIDA = new Set(['1395880469', '1396005401', '1395880470', '1395880471', '1395880472']);
const PERDIDO_ID = '1396006164';
const diaBRTde = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : null;

async function associadoAo(token: string, tipo: 'notes' | 'tasks', id: string, dealId: string) {
  const a = await hs(token, 'GET', `/crm/v4/objects/${tipo}/${id}/associations/deals`);
  return a.ok && (a.dados?.results ?? []).some((r: { toObjectId?: string | number }) => String(r.toObjectId) === dealId);
}

// deno-lint-ignore no-explicit-any
async function desfazer(svc: any, token: string, uid: string, owner: string, id: string): Promise<Response> {
  if (!id) return json(400, { erro: 'Falta o id do registro.' });
  const { data: f } = await svc.from('fila_feitas').select('*').eq('id', id).eq('user_id', uid).maybeSingle();
  if (!f) return json(404, { erro: 'Registro não encontrado.' });
  if (f.estado === 'desfeita') return json(200, { ok: true, jaDesfeito: true });
  if (f.estado !== 'gravada') return json(409, { erro: 'Este registro ainda está subindo. Tente de novo em instantes.' });
  if (f.dia !== hojeBRT()) return json(409, { erro: 'Só dá para desfazer no mesmo dia. Corrija pelo HubSpot.' });
  const dealId = String(f.deal_id);
  const d = await hs(token, 'GET', `/crm/v3/objects/deals/${dealId}?properties=hubspot_owner_id,dealstage`);
  if (!d.ok) return json(502, { erro: 'O HubSpot não respondeu sobre o negócio. Tente de novo.' });
  if (String(d.dados?.properties?.hubspot_owner_id ?? '') !== owner) return json(403, { erro: 'Este negócio não está mais com você.' });
  const feito: string[] = []; const falhou: string[] = [];

  if (f.perdido) {
    const anterior = f.etapa_anterior ? String(f.etapa_anterior) : '';
    if (!VOLTA_PERMITIDA.has(anterior)) return json(409, { erro: 'Este negócio estava numa etapa que o app não reabre (pagamento ou ganho). Reabra pelo HubSpot.' });
    if (String(d.dados?.properties?.dealstage ?? '') === PERDIDO_ID) {
      const m = await hs(token, 'PATCH', `/crm/v3/objects/deals/${dealId}`, { properties: { dealstage: anterior } });
      if (m.ok) feito.push('etapa'); else return json(502, { erro: 'O HubSpot recusou reabrir o negócio: ' + (m.dados?.message ?? m.status) });
    }
  }
  if (f.nota_id && await associadoAo(token, 'notes', String(f.nota_id), dealId)) {
    const n = await hs(token, 'GET', `/crm/v3/objects/notes/${f.nota_id}?properties=hs_createdate`);
    if (n.ok && diaBRTde(n.dados?.properties?.hs_createdate ?? n.dados?.createdAt) === f.dia) {
      const x = await hs(token, 'DELETE', `/crm/v3/objects/notes/${f.nota_id}`);
      (x.ok || x.status === 204 ? feito : falhou).push('nota');
    }
  }
  if (f.proximo_id && !f.proximo_ja_existia && await associadoAo(token, 'tasks', String(f.proximo_id), dealId)) {
    const t = await hs(token, 'GET', `/crm/v3/objects/tasks/${f.proximo_id}?properties=hs_task_status,hs_createdate`);
    if (t.ok && t.dados?.properties?.hs_task_status === 'NOT_STARTED' && diaBRTde(t.dados?.properties?.hs_createdate ?? t.dados?.createdAt) === f.dia) {
      const x = await hs(token, 'DELETE', `/crm/v3/objects/tasks/${f.proximo_id}`);
      (x.ok || x.status === 204 ? feito : falhou).push('próximo passo');
    }
  }
  if (f.concluiu_tarefa && f.tarefa_id && /^\d+$/.test(String(f.tarefa_id)) && await associadoAo(token, 'tasks', String(f.tarefa_id), dealId)) {
    const t = await hs(token, 'GET', `/crm/v3/objects/tasks/${f.tarefa_id}?properties=hs_task_status`);
    if (t.ok && t.dados?.properties?.hs_task_status === 'COMPLETED') {
      const x = await hs(token, 'PATCH', `/crm/v3/objects/tasks/${f.tarefa_id}`, { properties: { hs_task_status: 'NOT_STARTED' } });
      (x.ok ? feito : falhou).push('tarefa reaberta');
    }
  }
  if (f.acao_id) await svc.from('contatos_de_campo').delete().eq('acao_id', f.acao_id).eq('seller_id', uid);
  await svc.from('fila_feitas').update({ estado: 'desfeita', desfeita_em: new Date().toISOString() }).eq('id', id);
  return json(200, { ok: true, feito, falhou });
}

// ---- remarcar a tarefa junto com a visita (um plano só, 06/10/2026) -----------------------
// Mover um pino de dia (ou mudar a hora) no "Pôr no plano" deixava a tarefa do HubSpot no dia
// antigo. Aqui: as tarefas ABERTAS do negócio, do mesmo dono, que vencem no dia `de` (Brasília)
// passam para o dia `para`, com a hora nova ou mantendo a hora que tinham. Nada é criado nem
// concluído (nunca em lote): só a data muda. Negócio de outro dono é recusado.
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const horaHHMM = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

async function remarcar(token: string, owner: string, corpo: Record<string, unknown>): Promise<Response> {
  const dealId = String(corpo.dealId ?? '');
  const de = String(corpo.de ?? '');
  const para = String(corpo.para ?? '');
  const hora = corpo.hora == null || corpo.hora === '' ? null : String(corpo.hora);
  if (!/^\d+$/.test(dealId) || !DIA.test(de) || !DIA.test(para) || (hora && !HORA.test(hora))) {
    return json(400, { erro: 'Pedido de remarcar incompleto (negócio, dia de, dia para, hora HH:MM).' });
  }
  if (para < hojeBRT()) return json(400, { erro: 'Não dá para remarcar para um dia que já passou.' });
  const d = await hs(token, 'GET', `/crm/v3/objects/deals/${dealId}?properties=hubspot_owner_id`);
  if (!d.ok) return json(502, { erro: 'O HubSpot não respondeu sobre o negócio. Tente de novo.' });
  if (String(d.dados?.properties?.hubspot_owner_id ?? '') !== owner) return json(403, { erro: 'Este negócio não está com você.' });
  const a = await hs(token, 'GET', `/crm/v4/objects/deals/${dealId}/associations/tasks?limit=100`);
  const ids = ((a.dados?.results ?? []) as Array<{ toObjectId?: string | number }>).map((r) => String(r.toObjectId)).filter((x) => /^\d+$/.test(x));
  if (!ids.length) return json(200, { ok: true, remarcadas: [] });
  const t = await hs(token, 'POST', '/crm/v3/objects/tasks/batch/read', {
    inputs: ids.map((id) => ({ id })), properties: ['hs_task_status', 'hs_timestamp', 'hubspot_owner_id', 'hs_task_subject'],
  });
  if (!t.ok) return json(502, { erro: 'O HubSpot recusou a leitura das tarefas do negócio.' });
  type T = { id: string; properties?: Record<string, string | null> };
  const abertaDele = (x: T, dia: string) => {
    const p = x.properties ?? {};
    return p.hs_task_status === 'NOT_STARTED' && String(p.hubspot_owner_id ?? '') === owner && !!p.hs_timestamp && diaBRTde(p.hs_timestamp) === dia;
  };
  const lidas = (t.dados?.results ?? []) as T[];
  const alvo = lidas.filter((x) => abertaDele(x, de));
  // jaNoDia: o app reenviando depois de fechar no meio (fila do aparelho) — se a remarcação já
  // andou, a tarefa está no dia novo, e o app não cria outra (planoDoPino.crmDoPlano).
  const jaNoDia = de === para ? 0 : lidas.filter((x) => abertaDele(x, para)).length;
  const remarcadas: Array<{ id: string; assunto: string; quando: string }> = [];
  const falhou: string[] = [];
  for (const x of alvo) {
    const hh = hora ?? horaHHMM(String(x.properties!.hs_timestamp));
    const quando = new Date(`${para}T${hh}:00-03:00`).toISOString();
    const r = await hs(token, 'PATCH', `/crm/v3/objects/tasks/${x.id}`, { properties: { hs_timestamp: quando } });
    if (r.ok) remarcadas.push({ id: x.id, assunto: String(x.properties?.hs_task_subject ?? ''), quando }); else falhou.push(x.id);
  }
  return json(200, { ok: true, remarcadas, falhou, jaNoDia });
}

/* O SNAPSHOT DO FUNIL NA MEMÓRIA (05/11/26). Cada abertura da fila baixava ~2,5 MB do snapshot do
   HubSpot (reps, funil, agenda) — ~740 vezes por dia — e o banco Nano descompactava tudo a cada vez:
   foi o que mais pesou na CPU e no tráfego de saída quando o banco travou. O snapshot só muda quando o
   robô roda; aqui pergunta-se só a hora (leitura minúscula) e, se for a mesma, usa o que já está na
   memória desta instância. Falhou a pergunta? Lê inteiro, como antes. */
let SNAP_EM_MEMORIA: { em: string; linha: Record<string, unknown> } | null = null;
async function snapshotDoFunil(svc: any): Promise<{ data: any; error: any }> {
  try {
    const { data: marca } = await svc.from('cockpit_snapshot').select('atualizado_em').eq('chave', 'hubspot').maybeSingle();
    if (marca && SNAP_EM_MEMORIA && SNAP_EM_MEMORIA.em === String(marca.atualizado_em)) return { data: structuredClone(SNAP_EM_MEMORIA.linha), error: null };
  } catch { /* sem a marca, lê inteiro */ }
  const r = await svc.from('cockpit_snapshot')
    .select('atualizado_em, reps:conteudo->reps, funilLeads:conteudo->funilLeads, funilForaDoTime:conteudo->funilForaDoTime, agenda:conteudo->agenda, passosDoMes:conteudo->historicoEtapas->passosDoMes')
    .eq('chave', 'hubspot').maybeSingle();
  // cópia própria em cada pedido: o resto da função pode mexer nos arrays sem estragar a memória
  if (!r.error && r.data) SNAP_EM_MEMORIA = { em: String(r.data.atualizado_em), linha: structuredClone(r.data) };
  return r;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { erro: 'Método não permitido' });
  const token = Deno.env.get('HUBSPOT_TOKEN');
  if (!token) return json(503, { erro: 'HUBSPOT_TOKEN não configurado' });
  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const t0 = Date.now();
  const tempos: Record<string, number> = {};
  const marcar = (nome: string) => { tempos[nome] = Date.now() - t0; };
  let corpo: Record<string, unknown> = {};
  try { corpo = await req.json(); } catch { /* sem corpo: é a leitura da fila */ }
  /* O SNAPSHOT NÃO ESPERA A SESSÃO (04/12/26): não depende de quem pede, e na instância quente é só a
     pergunta da hora. Sai antes da conferência do login; desfazer e remarcar simplesmente não o usam. */
  const escrita = corpo?.op === 'desfazer' || corpo?.op === 'remarcar';
  const snapP = escrita ? null : snapshotDoFunil(svc).catch((e) => ({ data: null, error: e }));
  /* O ROBÔ DO PUSH LÊ A FILA DE CADA UM (17/10/26): com o segredo do cron (vault 'push_fila'), a
     fila sai para o executivo indicado em corpo.uid, pela MESMA regra da tela. Só leitura: as
     escritas (desfazer, remarcar) continuam exigindo a sessão da própria pessoa. */
  let uid: string | undefined;
  const segredoCron = req.headers.get('x-cron-secret');
  if (segredoCron) {
    const { data: ok } = await svc.rpc('segredo_confere', { p_nome: 'push_fila', p_valor: segredoCron });
    if (ok !== true) return json(403, { erro: 'segredo' });
    if (corpo?.op) return json(400, { erro: 'O robô só lê a fila.' });
    uid = typeof corpo?.uid === 'string' ? corpo.uid : undefined;
    if (!uid) return json(400, { erro: 'Falta o uid.' });
  } else {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: quem } = await svc.auth.getUser(jwt);
    uid = quem?.user?.id;
  }
  if (!uid) return json(401, { erro: 'Sessão inválida. Entre de novo.' });
  const { data: perfil } = await svc.from('profiles').select('id, id_hubspot, full_name').eq('id', uid).maybeSingle();
  const owner = perfil?.id_hubspot ? String(perfil.id_hubspot) : null;
  if (!owner) return json(200, { itens: [], semMedicao: 'Seu usuário não está ligado a um dono no HubSpot: não há carteira para montar a fila.' });
  if (corpo?.op === 'desfazer') return await desfazer(svc, token, uid, owner, String(corpo.id ?? ''));
  if (corpo?.op === 'remarcar') return await remarcar(token, owner, corpo);
  if (!snapP) return json(400, { erro: 'Operação desconhecida.' }); // não acontece: só desfazer/remarcar ficam sem
  marcar('sessao');

  const hoje = hojeBRT();
  const ano = Number(hoje.slice(0, 4));
  const feriados = [...feriadosNacionais(ano), ...feriadosNacionais(ano + 1)];

  // EM PARALELO (auditoria de velocidade, 05/10/26): a fila levava 2,3–3,1 s porque cada leitura
  // esperava a anterior. O que não depende das tarefas do HubSpot (snapshot, reuniões do app, rota
  // de hoje) sai já, enquanto a busca de tarefas roda. Do snapshot só as quatro chaves usadas.
  const reunioesP = (async () => {
    const de60 = new Date(Date.now() - 60 * 86400000).toISOString();
    const ate60 = new Date(Date.now() + 60 * 86400000).toISOString();
    const mm = await tudo<Record<string, unknown>>((a, b) => svc.from('client_meetings')
      .select('id, client_id, scheduled_at, duration_minutes, observacoes, status, type, created_by, hs_engagement_id')
      .gte('scheduled_at', de60).lte('scheduled_at', ate60).order('id').range(a, b)).catch(() => [] as Record<string, unknown>[]);
    const idsC = Array.from(new Set((mm ?? []).map((m: { client_id: string }) => m.client_id).filter(Boolean)));
    const idsP = Array.from(new Set((mm ?? []).map((m: { created_by: string }) => m.created_by).filter(Boolean)));
    const clientePorId = new Map<string, { nome: string | null; id_hubspot: string | null }>();
    const donoPorProfile = new Map<string, string>();
    const lotes: Promise<void>[] = [];
    for (let i = 0; i < idsC.length; i += 150) {
      lotes.push((async () => {
        const { data: cs } = await svc.from('clients').select('id, nome, id_hubspot').in('id', idsC.slice(i, i + 150));
        for (const c of cs ?? []) clientePorId.set(String(c.id), { nome: c.nome as string | null, id_hubspot: c.id_hubspot as string | null });
      })());
    }
    if (idsP.length) {
      lotes.push((async () => {
        const { data: ps } = await svc.from('profiles').select('id, id_hubspot').in('id', idsP);
        for (const p of ps ?? []) if (p.id_hubspot) donoPorProfile.set(String(p.id), String(p.id_hubspot));
      })());
    }
    await Promise.all(lotes);
    return { mm: mm ?? [], clientePorId, donoPorProfile };
  })();
  const paradasP = (async () => {
    const { data: rotas } = await svc.from('field_routes').select('id').eq('seller_id', uid).eq('route_date', hoje);
    const idsRota = (rotas ?? []).map((r: { id: string }) => r.id);
    if (!idsRota.length) return [] as Array<{ client_id: string; horario_fixo: string | null; status: string }>;
    const { data: paradas } = await svc.from('field_route_stops').select('client_id, horario_fixo, status').in('route_id', idsRota).eq('status', 'planned');
    return (paradas ?? []) as Array<{ client_id: string; horario_fixo: string | null; status: string }>;
  })();
  /* O PASSO MARCADO FORA DO HUBSPOT (19/10/26): a parada da rota depois de hoje e o negócio num dia do
     Planejamento (esta semana e a próxima, de hoje em diante) — o mesmo que a Agenda e a mensagem
     das 18h contam como próximo passo. */
  const planoFuturoP = (async () => {
    const clientes = new Set<string>(); const deals = new Set<string>();
    const { data: rotas } = await svc.from('field_routes').select('id').eq('seller_id', uid).gt('route_date', hoje);
    const idsRota = (rotas ?? []).map((x: { id: string }) => x.id);
    for (let i = 0; i < idsRota.length; i += 150) {
      const { data: ps } = await svc.from('field_route_stops').select('client_id').in('route_id', idsRota.slice(i, i + 150)).eq('status', 'planned');
      for (const p of ps ?? []) if (p.client_id) clientes.add(String(p.client_id));
    }
    if (owner) {
      const d0 = new Date(hoje + 'T12:00:00Z'); const dow = d0.getUTCDay() || 7;
      const seg = new Date(d0.getTime() - (dow - 1) * 86400000).toISOString().slice(0, 10);
      const prox = new Date(Date.parse(seg + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
      const { data: pl } = await svc.from('planos_semanais').select('data_segunda, grade').eq('owner_id', owner).in('data_segunda', [seg, prox]);
      for (const p of (pl ?? []) as Array<{ data_segunda: string; grade: unknown }>) {
        (Array.isArray(p.grade) ? p.grade : []).forEach((dia: unknown, i: number) => {
          const iso = new Date(Date.parse(p.data_segunda + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10);
          if (iso < hoje || !Array.isArray(dia)) return;
          // visita já feita (feito: true) fica registrada na grade, mas não é passo futuro
          for (const s of dia as Array<{ id?: string; feito?: boolean } | null>) { const id = s?.id ? String(s.id) : ''; if (id.startsWith('c-') && !s?.feito) deals.add(id.slice(2)); }
        });
      }
    }
    return { clientes, deals };
  })();
  // promessa que rejeita antes de alguém aguardar vira "unhandled rejection": já nascem com catch
  reunioesP.catch(() => {}); paradasP.catch(() => {}); planoFuturoP.catch(() => {});

  /* A CARTEIRA DO SNAPSHOT NÃO ESPERA AS TAREFAS (04/12/26, Julyan: "relataram lentidão"). Medido no ar: a fila
     levava 1,5–2,4 s (p95 3–5 s), e o caminho era uma fila indiana — busca de tarefas (página a página), depois
     associações, depois a etapa ao vivo dos negócios, depois clientes/contatos/fichas, depois visitas, depois a
     gravação do fila_do_dia. Os negócios do snapshot (quase toda a carteira) não dependem das tarefas: a etapa ao
     vivo e os registros de campo deles saem JÁ, junto da busca de tarefas. Depois, só o que as tarefas trouxeram
     de fora do snapshot (em geral nada ou poucos). O resultado é o mesmo: as leituras são as mesmas, para um
     conjunto que contém o de antes, e tudo é filtrado por `meus` antes de usar. */
  type Linha = Record<string, unknown>;
  type Campo = { clientes: Linha[]; cc: Linha[]; ff: Linha[]; cd: Linha[]; vv: Linha[] };
  const CAMPO_VAZIO: Campo = { clientes: [], cc: [], ff: [], cd: [], vv: [] };
  const desde = new Date(Date.now() - 120 * 86400000).toISOString();
  const doSnap = new Map<string, { name?: string; stageId?: string; dias?: number; mrr?: number | string; temperatura?: number | string; slaBreach?: boolean }>();
  const vivos = new Map<string, { nome: string; etapa: string; mrr: number | null; owner: string | null; pipeline: string | null; entrada: string | null }>();
  const passoNoHubspot = new Map<string, string>();
  let lotesFalharam = false;
  // a etapa ao vivo (e o passo que o HubSpot já sabe) de uma lista de negócios
  async function lerNegocios(lista: string[]) {
    const lotesDeal: string[][] = [];
    for (let i = 0; i < lista.length; i += 100) lotesDeal.push(lista.slice(i, i + 100));
    await Promise.all(lotesDeal.map(async (lote) => {
      const r = await hs(token!, 'POST', '/crm/v3/objects/deals/batch/read', {
        inputs: lote.map((id) => ({ id })),
        properties: ['dealname', 'dealstage', 'valor_de_mrr', 'hubspot_owner_id', 'pipeline', 'notes_next_activity_date', 'hs_next_meeting_start_time'],
      });
      if (!r.ok) { lotesFalharam = true; return; }
      for (const d of r.dados?.results ?? []) {
        const p = d.properties ?? {};
        vivos.set(String(d.id), { nome: p.dealname ?? '', etapa: String(p.dealstage ?? ''), mrr: Number(p.valor_de_mrr) || null, owner: p.hubspot_owner_id ? String(p.hubspot_owner_id) : null, pipeline: p.pipeline ? String(p.pipeline) : null, entrada: null });
        /* O PASSO QUE O HUBSPOT JÁ SABE (auditoria 02/11/26): a busca de tarefas é só a do dono, então a
           tarefa que o gestor criou no negócio e a reunião marcada no HubSpot não contavam como passo, e o
           Cockpit (proximaAtividade e proximaReuniao do robô, as mesmas duas propriedades) contava. */
        const proxHs = [p.notes_next_activity_date, p.hs_next_meeting_start_time].map((x) => diaBRTde(x ? String(x) : '')).filter((x) => !!x && /^\d{4}-\d{2}-\d{2}$/.test(x)) as string[];
        if (proxHs.length) passoNoHubspot.set(String(d.id), proxHs.sort()[proxHs.length - 1]);
      }
    }));
  }
  /* os registros de campo de uma lista de negócios: o lead, contatos, fichas, decisor, e as visitas dos leads.
     Qualquer leitura falhando LANÇA (quem chama devolve 502): sem elas a fila sairia menor que a verdade
     (auditoria do servidor, 02/11/26). */
  async function lerCampo(lista: string[]): Promise<Campo> {
    if (!lista.length) return CAMPO_VAZIO;
    const certo = <T,>(r: { data: T[] | null; error: { message: string } | null }) => { if (r.error) throw r.error; return r.data ?? []; };
    const clientesEVisitas = (async () => {
      const clientes = certo(await svc.from('clients').select('id, id_hubspot, nome, telefone, latitude, longitude, bairro').in('id_hubspot', lista));
      const ids = Array.from(new Set(clientes.map((c: Linha) => String(c.id))));
      const vv = ids.length
        ? await tudo<Linha>((a, b) => svc.from('client_visits').select('id, client_id, visited_at, visited_by').in('client_id', ids).gte('visited_at', desde).order('id').range(a, b))
        : [];
      return { clientes, vv };
    })();
    const [cv, cc, ff, cd] = await Promise.all([
      clientesEVisitas,
      svc.from('contatos_de_campo').select('deal_id, client_id, ocorrido_em, canal').in('deal_id', lista).gte('ocorrido_em', desde).then(certo),
      tudo<Linha>((a, b) => svc.from('fichas_de_rua').select('deal_id, como_foi, ocorrido_em, criado_em').in('deal_id', lista).order('id').range(a, b)),
      svc.from('contatos_de_campo').select('deal_id').in('deal_id', lista).eq('resultado', 'decisor').then(certo),
    ]);
    return { clientes: cv.clientes, cc: cc as Linha[], ff, cd: cd as Linha[], vv: cv.vv };
  }
  // a carteira do snapshot conhecida: as páginas de tarefa já sabem o que está fora dela
  let doSnapPronto!: () => void;
  const doSnapP = new Promise<void>((ok) => { doSnapPronto = ok; });
  const faseSnapP = (async () => {
    const lido = await snapP;
    if (lido.error) { doSnapPronto(); return { snapLido: null, snapErro: lido.error as { message?: string }, campo: CAMPO_VAZIO }; }
    const snapLido = lido.data;
    // 2) negócios abertos: snapshot (temperatura, dias) + etapa ao vivo
    const abertos = (snapLido?.reps as Record<string, { abertos?: unknown[] }> | null | undefined)?.[owner]?.abertos ?? [];
    for (const d of abertos as Array<{ id?: string | number }>) if (d?.id != null) doSnap.set(String(d.id), d as never);
    /* QUEM ESTÁ FORA DO TIME (o Julyan) NÃO TEM LINHA EM reps (auditoria 01/11/26): a carteira saía só dos
       negócios com tarefa (7) e o Cockpit contava os 20 do funil dele. Sem linha no robô, a carteira é o
       funil com ele de dono, a mesma gaveta que a tela dele no Cockpit usa (funilForaDoTime + funilLeads). */
    if (!abertos.length) {
      const c = (snapLido ?? {}) as { funilLeads?: Record<string, unknown[]>; funilForaDoTime?: Record<string, Record<string, unknown[]>> };
      const gaveta = Object.values(c.funilForaDoTime?.[owner] ?? {});
      for (const lista of [...gaveta, ...Object.values(c.funilLeads ?? {})]) {
        const daGaveta = gaveta.includes(lista);
        for (const l of (Array.isArray(lista) ? lista : []) as Array<Record<string, unknown>>) {
          if (l?.id == null || doSnap.has(String(l.id)) || (!daGaveta && String(l.ownerId ?? '') !== owner)) continue;
          doSnap.set(String(l.id), { name: (l.name ?? l.dealname) as string | undefined, stageId: l.stageId as string | undefined, dias: l.dias as number | undefined,
            mrr: (l.valor_de_mrr ?? l.mrr) as number | string | undefined, temperatura: (l.temp ?? undefined) as number | undefined });
        }
      }
    }
    doSnapPronto();
    const idsSnap = Array.from(doSnap.keys());
    const [, campo] = await Promise.all([lerNegocios(idsSnap), lerCampo(idsSnap)]);
    return { snapLido, snapErro: null, campo };
  })();
  faseSnapP.catch(() => {});

  // 1) tarefas abertas do dono
  const tarefas: TarefaEntrada[] = [];
  // quando a tarefa nasceu: a Agenda diz "combinado na visita de sex 16/10" (Tarefas por dia, 2.5)
  const criadaPorTarefa = new Map<string, string>();
  let after: string | undefined;
  let paginasDeTarefa = 0;
  /* CADA PÁGINA JÁ SEGUE SOZINHA (04/12/26): a associação tarefa→negócio de uma página sai enquanto a próxima
     página ainda é buscada, e o negócio que ela trouxer de fora do snapshot já sai para a leitura (etapa ao vivo
     e registros de campo). Antes: todas as páginas, depois todas as associações, depois os negócios. */
  const assocPs: Promise<void>[] = [];
  const foraPedido = new Set<string>();
  const foraPs: Promise<Campo>[] = [];
  const associar = async (lote: TarefaEntrada[]) => {
    let a = await hs(token, 'POST', '/crm/v4/associations/tasks/deals/batch/read', { inputs: lote.map((t) => ({ id: t.id })) });
    if (!a.ok) a = await hs(token, 'POST', '/crm/v4/associations/tasks/deals/batch/read', { inputs: lote.map((t) => ({ id: t.id })) });
    // sem a associação a tarefa some e o negócio aparece "sem próximo passo" (auditoria 16/10/26)
    if (!a.ok) { lotesFalharam = true; return; }
    const mapa = new Map<string, string>();
    for (const r of a.dados?.results ?? []) {
      const de = r?.from?.id ?? r?._from?.id; const para = (r?.to ?? [])[0]?.toObjectId;
      if (de && para) mapa.set(String(de), String(para));
    }
    for (const t of lote) t.dealId = mapa.get(t.id) ?? null;
    await doSnapP;
    const novos = Array.from(new Set(lote.map((t) => t.dealId).filter((d): d is string => !!d && !doSnap.has(d) && !foraPedido.has(d))));
    for (const d of novos) foraPedido.add(d);
    if (novos.length) {
      const p = Promise.all([lerNegocios(novos), lerCampo(novos)]).then(([, c]) => c);
      p.catch(() => {}); // quem espera é o Promise.all(foraPs) lá embaixo; sem isto, rejeição solta
      foraPs.push(p);
    }
  };
  for (let p = 0; p < 20; p++) {
    paginasDeTarefa++;
    const r = await hs(token, 'POST', '/crm/v3/objects/tasks/search', {
      filterGroups: [{ filters: [
        { propertyName: 'hubspot_owner_id', operator: 'EQ', value: owner },
        { propertyName: 'hs_task_status', operator: 'EQ', value: 'NOT_STARTED' },
      ] }],
      properties: ['hs_task_subject', 'hs_task_body', 'hs_timestamp', 'hs_createdate'],
      limit: 100, ...(after ? { after } : {}),
    });
    // falha no meio da busca: a fila sairia sem as tarefas das páginas seguintes e poderia dizer
    // "Tudo em dia" (auditoria 16/10/26). Melhor a tela de erro que uma fila menor que a verdade.
    if (!r.ok) return json(502, { erro: 'O HubSpot recusou a busca de tarefas.', detalhe: r.dados?.message });
    const inicioDaPagina = tarefas.length;
    for (const t of r.dados?.results ?? []) {
      // a busca nem sempre devolve hs_createdate nas propriedades; o createdAt do objeto vem sempre (medido 20/10)
      const criada = t.properties?.hs_createdate ?? t.createdAt;
      if (criada) criadaPorTarefa.set(String(t.id), String(criada));
      tarefas.push({ id: String(t.id), dealId: null, assunto: t.properties?.hs_task_subject ?? '', corpo: t.properties?.hs_task_body ?? '', venceEm: t.properties?.hs_timestamp ?? null });
    }
    // a página pode vir com mais de 100? Não (limit 100); em lotes de 100 como antes, por garantia
    const pagina = tarefas.slice(inicioDaPagina);
    for (let i = 0; i < pagina.length; i += 100) { const ap = associar(pagina.slice(i, i + 100)); ap.catch(() => {}); assocPs.push(ap); }
    after = r.dados?.paging?.next?.after;
    if (!after) break;
  }
  if (after) return json(502, { erro: 'Você tem mais de 2.000 tarefas abertas no HubSpot: a fila não cabe numa leitura. Fale com o gestor.' });
  marcar('tarefas');
  await Promise.all(assocPs);
  marcar('associacoes');

  /* A LEITURA DO SNAPSHOT SEM CONFERIR O ERRO (auditoria do servidor, 02/11/26): com a leitura falhando, o
     snapshot vinha nulo e a fila saía sem temperatura, dias e a carteira de quem está fora do time — menor
     que a verdade e calada, o defeito que lotesFalharam já recusa. Erro aqui é 502, como lá. (Sem linha
     nenhuma, sem erro, segue como antes: o robô ainda não gravou.) */
  const msgCampo = 'Não consegui ler os registros de campo da sua carteira agora. Puxe para tentar de novo.';
  const detalheDe = (e: unknown) => (e as { message?: string })?.message ?? String(e);
  let fase: Awaited<typeof faseSnapP>;
  try { fase = await faseSnapP; } catch (e) { return json(502, { erro: msgCampo, detalhe: detalheDe(e) }); }
  if (fase.snapErro) return json(502, { erro: 'Não consegui ler o snapshot do Cockpit agora. Puxe para tentar de novo.', detalhe: fase.snapErro.message });
  marcar('carteira');
  const snapLido = fase.snapLido;
  const snap = snapLido
    ? { atualizado_em: snapLido.atualizado_em, conteudo: { reps: snapLido.reps, funilLeads: snapLido.funilLeads, funilForaDoTime: snapLido.funilForaDoTime, agenda: snapLido.agenda } }
    : null;
  // o que as tarefas trouxeram de fora do snapshot: só isso ainda espera
  const fora = Array.from(new Set(tarefas.map((t) => t.dealId).filter((d): d is string => !!d && !doSnap.has(d))));
  // já pedidos página a página (associar); aqui só se espera e se junta
  let campoFora = CAMPO_VAZIO;
  try {
    const cs = await Promise.all(foraPs);
    campoFora = { clientes: cs.flatMap((c) => c.clientes), cc: cs.flatMap((c) => c.cc), ff: cs.flatMap((c) => c.ff), cd: cs.flatMap((c) => c.cd), vv: cs.flatMap((c) => c.vv) };
  } catch (e) { return json(502, { erro: msgCampo, detalhe: detalheDe(e) }); }
  marcar('fora_do_snapshot');
  const ids = [...doSnap.keys(), ...fora];
  // um lote de negócios ou de associações que o HubSpot não devolveu (5xx depois do retry do 429):
  // a fila sairia sem esses negócios, calada (auditoria 16/10/26)
  if (lotesFalharam) return json(502, { erro: 'O HubSpot não devolveu parte dos seus negócios agora. Puxe para tentar de novo.' });
  // fora do funil do Field Sales ou de outro dono não entra na fila desta pessoa
  // + negócio de teste fora, a mesma regra do robô do Cockpit (ehNegocioDeTeste, lib/realizado.js: "teste"
  // no nome não conta em métrica nenhuma). Sem isto os "ZZ TESTE" entravam na fila e no "sem próximo passo"
  // do app e não no do Cockpit (auditoria 01/11/26).
  const meus = ids.filter((id) => { const v = vivos.get(id); return v && v.pipeline === PIPELINE && v.owner === owner && !/teste/i.test(v.nome || ''); });
  const ehMeu = new Set(meus);

  // 3) o lead de cada negócio, contatos, decisor, visitas — já lidos acima (lerCampo), para um conjunto que
  // contém `meus`; aqui só se separa o que é de `meus`, como as leituras de antes filtravam no banco
  const doMeu = (l: Linha) => ehMeu.has(String(l.deal_id));
  const clientes = [...fase.campo.clientes, ...campoFora.clientes].filter((c) => ehMeu.has(String(c.id_hubspot)));
  const cc = [...fase.campo.cc, ...campoFora.cc].filter(doMeu);
  const ff = [...fase.campo.ff, ...campoFora.ff].filter(doMeu);
  const cd = [...fase.campo.cd, ...campoFora.cd].filter(doMeu);
  const clientePorDeal = new Map<string, { id: string; nome: string | null; telefone: string | null; lat: number | null; lng: number | null; bairro: string | null }>();
  for (const c of clientes) clientePorDeal.set(String(c.id_hubspot), { id: String(c.id), nome: (c.nome as string) ?? null, telefone: (c.telefone as string) ?? null, lat: c.latitude != null ? Number(c.latitude) : null, lng: c.longitude != null ? Number(c.longitude) : null, bairro: (c.bairro as string) ?? null });
  const dealPorCliente = new Map<string, string>();
  for (const [d, c] of clientePorDeal) dealPorCliente.set(c.id, d);

  const contatos: Record<string, { n: number; ultimo: string | null }> = {};
  const canalDoUltimo: Record<string, string> = {};
  const soma = (deal: string | undefined | null, em: string | null, canal = 'visita') => {
    if (!deal || !em) return;
    const c = contatos[deal] ?? (contatos[deal] = { n: 0, ultimo: null });
    c.n++; if (!c.ultimo || em > c.ultimo) { c.ultimo = em; canalDoUltimo[deal] = canal; }
  };
  for (const x of cc) soma(String(x.deal_id), x.ocorrido_em as string, String(x.canal ?? 'contato'));
  const vv = [...fase.campo.vv, ...campoFora.vv].filter((v) => dealPorCliente.has(String(v.client_id)));
  for (const v of vv) soma(dealPorCliente.get(String(v.client_id)), v.visited_at as string);
  // "visita sem registro" é a MINHA visita de hoje sem ficha; a de um colega no meu lead não me cobra
  const visitasHoje = vv.filter((v) => String(v.visited_by ?? '') === uid && new Date(new Date(v.visited_at as string).getTime() - 3 * 3600000).toISOString().slice(0, 10) === hoje) as unknown as Array<{ client_id: string; visited_at: string }>;
  // OS TOQUES DO COCKPIT (auditoria do Cockpit do gestor, 04/10/26): o "x de 4" do cartão e as
  // regras "poucos contatos" e "parado" passam a contar como o Cockpit conta (Pessoas, Raio X,
  // "piso de 4 toques") — agenda do robô + reuniões do app + notas de contato + última
  // interação. A conta de antes (contatos_de_campo + client_visits) fica só para negócio que não
  // está no snapshot. Validado: 246 de 246 negócios abertos iguais à função do Cockpit.
  try {
    const conteudo = (snap?.conteudo ?? {}) as { funilLeads?: Record<string, unknown[]>; funilForaDoTime?: Record<string, Record<string, unknown[]>>; agenda?: { itens?: unknown[] }; reps?: unknown };
    const leadPorDeal = new Map<string, Record<string, unknown>>();
    // o funil do time e, para quem está fora do time (o Julyan), a gaveta dele — a mesma que a tela dele usa
    for (const lista of [...Object.values(conteudo.funilLeads ?? {}), ...Object.values(conteudo.funilForaDoTime?.[owner] ?? {})]) {
      for (const l of (Array.isArray(lista) ? lista : []) as Array<Record<string, unknown>>) if (l?.id != null) leadPorDeal.set(String(l.id), l);
    }
    if (meus.some((d) => leadPorDeal.has(d))) {
      const { mm, clientePorId, donoPorProfile } = await reunioesP; // já lidas em paralelo, lá em cima
      const doRobo = ((conteudo.agenda?.itens ?? []) as Array<Record<string, unknown>>).filter((it) => !it?.origem_app);
      // no snapshot, reps é { [ownerId]: { name, ... } } — o dono é a chave
      const reps = Object.entries((conteudo.reps ?? {}) as Record<string, { name?: string }>).map(([ownerId, r]) => ({ name: r?.name, ownerId }));
      const { toquesDoLead, normalizar } = criarToques({ reps });
      const eventos = normalizar([...doRobo, ...itensDoApp(mm ?? [], doRobo, clientePorId, donoPorProfile, leadPorDeal)]);
      for (const d of meus) {
        const lead = leadPorDeal.get(d);
        if (!lead) continue;
        const t = toquesDoLead(eventos, lead) as { total: number; ultimo: string | null };
        const antes = contatos[d];
        contatos[d] = { n: t.total, ultimo: t.ultimo };
        if (!antes?.ultimo || (t.ultimo && t.ultimo > antes.ultimo)) canalDoUltimo[d] = 'contato';
      }
    }
  } catch (e) {
    console.error('toques do Cockpit', e); // sem a conta do Cockpit, fica a de antes (não derruba a fila)
  }
  const decisorAlcancado: string[] = [];
  const comFichaHoje = new Set<string>();
  for (const f of ff ?? []) {
    if (f.como_foi === 'falou_com_decisor') decisorAlcancado.push(String(f.deal_id));
    if (String(f.criado_em ?? '').length && new Date(new Date(f.criado_em as string).getTime() - 3 * 3600000).toISOString().slice(0, 10) === hoje) comFichaHoje.add(String(f.deal_id));
  }
  for (const x of cd ?? []) decisorAlcancado.push(String(x.deal_id));
  const visitaHojeSemRegistro: Record<string, string> = {};
  for (const v of visitasHoje) {
    const d = dealPorCliente.get(String(v.client_id));
    if (d && !comFichaHoje.has(d)) visitaHojeSemRegistro[d] = horaBRT(v.visited_at);
  }
  // agenda de hoje: paradas da rota de hoje ainda não feitas
  const agendaHoje: Record<string, string> = {};
  for (const p of await paradasP.catch(() => [])) {
    const d = dealPorCliente.get(String(p.client_id));
    // a hora é a do cadeado (horario_fixo); planned_at é QUANDO a parada entrou no plano, e saía como
    // hora da visita (auditoria 06/10). Sem cadeado: 'hoje' (a tela não repete a palavra).
    if (d) agendaHoje[d] = p.horario_fixo ? String(p.horario_fixo).slice(0, 5) : 'hoje';
  }

  // 4) a fila
  const negocios: NegocioEntrada[] = meus.map((id) => {
    const v = vivos.get(id)!; const s = doSnap.get(id); const c = clientePorDeal.get(id);
    const temp = s?.temperatura != null ? Number(s.temperatura) : null;
    // A2 (handoff das abas): o contato só vira título quando é confiável; sem papel no CRM, é o negócio.
    const { pessoa, porque: tituloPorque } = pessoaDoCard(c?.nome, v.nome || s?.name || '', perfil?.full_name, null);
    return {
      dealId: id, nome: v.nome || s?.name || 'Negócio', etapaId: v.etapa, mrr: v.mrr ?? (Number(s?.mrr) || null),
      temperatura: Number.isFinite(temp as number) ? temp : null, diasNaEtapa: s?.stageId === v.etapa && s?.dias != null ? Number(s.dias) : null,
      pessoa, papel: null, tituloPorque, temTelefone: !!(c?.telefone && String(c.telefone).replace(/\D/g, '').length >= 10),
      clientId: c?.id ?? null, lat: c?.lat ?? null, lng: c?.lng ?? null,
    };
  });
  // reunião do app agendada de hoje em diante (a lista de reuniões já lida, 60 dias para a frente)
  const passoFuturo = new Set<string>();
  try {
    const pf = await planoFuturoP;
    for (const cId of pf.clientes) { const d = dealPorCliente.get(cId); if (d) passoFuturo.add(d); }
    for (const d of pf.deals) passoFuturo.add(d);
    for (const [d, dia] of passoNoHubspot) if (dia >= hoje) passoFuturo.add(d);
    const { mm } = await reunioesP;
    // a reunião no cliente desta pessoa conta mesmo se quem marcou foi o gestor (o Cockpit conta a reunião do negócio)
    for (const m of (mm ?? []) as Array<{ client_id?: string; scheduled_at?: string; status?: string; created_by?: string }>) {
      if (m.status !== 'agendada' || !m.scheduled_at || (diaBRTde(m.scheduled_at) ?? '') < hoje) continue;
      const d = m.client_id ? dealPorCliente.get(String(m.client_id)) : undefined; if (d) passoFuturo.add(d);
    }
  } catch (e) { console.error('passo futuro fora do HubSpot', e); }
  /* ONDE FOI COMBINADO: o contato do mesmo negócio no dia em que a tarefa nasceu — a ficha da visita,
     ou a ligação/WhatsApp registrados pelo app. Sem contato naquele dia, só o dia. */
  const fichasPorDeal = new Map<string, Set<string>>();
  for (const x of (ff ?? []) as Array<Record<string, unknown>>) {
    const d = String(x.deal_id ?? ''); const dia = diaBRTde(String(x.ocorrido_em ?? x.criado_em ?? ''));
    if (d && dia) { const s = fichasPorDeal.get(d) ?? new Set<string>(); s.add(dia); fichasPorDeal.set(d, s); }
  }
  const canalPorDealDia = new Map<string, string>();
  for (const x of (cc ?? []) as Array<Record<string, unknown>>) {
    const dia = diaBRTde(String(x.ocorrido_em ?? '')); if (dia) canalPorDealDia.set(`${x.deal_id}|${dia}`, String(x.canal ?? ''));
  }
  const combinado = (dealId: string, tarefaId: string | null | undefined) => {
    const criada = tarefaId ? criadaPorTarefa.get(tarefaId) : null;
    const dia = criada ? diaBRTde(criada) : null;
    if (!dia) return { combinadoEm: null, combinadoNa: null };
    const canal = canalPorDealDia.get(`${dealId}|${dia}`);
    const na = fichasPorDeal.get(dealId)?.has(dia) ? 'visita' : canal === 'ligacao' || canal === 'whatsapp' ? canal : null;
    return { combinadoEm: dia, combinadoNa: na };
  };
  const itens = montarFila(negocios, tarefas.filter((t) => t.dealId && meus.includes(t.dealId)), {
    hoje, feriados, contatos, decisorAlcancado, visitaHojeSemRegistro, agendaHoje, passoFuturo: [...passoFuturo],
  }).map((i) => ({ ...i, titulo: tituloDoCard(i), ultimoContatoTexto: textoUltimoContato(i.ultimoContato, hoje),
    telefone: i.temTelefone ? clientePorDeal.get(i.dealId)?.telefone ?? null : null, ...combinado(i.dealId, i.tarefaId) }));

  // OS PRÓXIMOS DIAS (handoff Tarefas por dia, 20/10/26): a próxima tarefa futura de quem não está na fila de hoje
  const proximos = montarProximos(negocios, tarefas.filter((t) => t.dealId && meus.includes(t.dealId)), { hoje }, new Set(itens.map((i) => i.dealId)))
    .map((p) => ({ ...p, titulo: tituloDoCard(p), telefone: p.temTelefone ? clientePorDeal.get(p.dealId)?.telefone ?? null : null, ...combinado(p.dealId, p.tarefaId) }));

  // A CARTEIRA (Fase 4 das abas, 04/10/26): todos os negócios abertos do dono, com os mesmos
  // números da fila (etapa ao vivo, dias e temperatura do snapshot, contatos), para a Lista do
  // computador abrir em "Minha carteira" sem depender da área do mapa.
  const proximoPorDeal = new Map<string, string>();
  for (const t of tarefas) {
    if (!t.dealId || !t.venceEm) continue;
    const atual = proximoPorDeal.get(t.dealId);
    if (!atual || t.venceEm < atual) proximoPorDeal.set(t.dealId, t.venceEm);
  }
  const carteira = negocios.filter((n) => ['1395880469', '1396005401', '1395880470', '1395880471', '1395880472', '1395880473'].includes(n.etapaId)).map((n) => {
    const c = clientePorDeal.get(n.dealId);
    return {
      dealId: n.dealId, clientId: n.clientId, negocio: n.nome, etapaId: n.etapaId, diasNaEtapa: n.diasNaEtapa,
      temperatura: n.temperatura, mrr: n.mrr, contato: n.pessoa, bairro: c?.bairro ?? null, temTelefone: n.temTelefone,
      ultimoContato: contatos[n.dealId]?.ultimo ?? null, canalUltimo: canalDoUltimo[n.dealId] ?? null,
      contatos: Math.min(4, contatos[n.dealId]?.n ?? 0), proximoPasso: proximoPorDeal.get(n.dealId) ?? null,
      /* PARADO = O TRAVADO DO ROBÔ (24/11/26): o Hoje do celular conta "N parados" e a etapa com acúmulo pela mesma
         slaBreach que o Cockpit lê (passou da régua sem atividade combinada à frente). Etapa mudada depois do
         robô: null, e o app cai na régua. */
      travado: (() => { const s = doSnap.get(n.dealId); return s && s.stageId === n.etapaId && typeof s.slaBreach === 'boolean' ? s.slaBreach : null; })(),
    };
  });

  /* A RECICLAGEM DO MEU FUNIL (auditoria 02/12/26): os negócios do dono em Reciclagem que já vieram para a fila
     pela tarefa de volta. Nenhuma leitura nova: é o que a fila já leu, separado da carteira (que a Lista e o
     Limpar funil usam só com as etapas abertas). Quem está em Reciclagem sem tarefa não tem data de volta. */
  const reciclagem = negocios.filter((n) => n.etapaId === '1398311191').map((n) => ({
    dealId: n.dealId, clientId: n.clientId, negocio: n.nome, etapaId: n.etapaId, mrr: n.mrr,
    bairro: clientePorDeal.get(n.dealId)?.bairro ?? null, proximoPasso: proximoPorDeal.get(n.dealId) ?? null,
  }));

  /* A FILA DO DIA (0217): quanto está aberto em cada seção, para o % que o gestor vê e o push.
     Os combinados do 1:1 não passam por aqui (vêm do PDI): quem grava essa coluna é o app. */
  {
    const c = { atrasados: 0, hoje: 0, sem_passo: 0, quentes: 0 };
    for (const i of itens) { c[secaoDoItem(i)]++; if (quenteEsfriando(i, hoje)) c.quentes++; }
    /* O "SEM PRÓXIMO PASSO" GRAVADO COM A REGRA DO COCKPIT (0242, 02/11/26). sem_passo é a SEÇÃO da fila (só
       o que nunca teve passo); o número que o Cockpit, a folha da manhã e o push das 8h mostram é outro: a
       seção + os vencidos sem passo futuro, Ag. Pagamento fora (semProximoPassoDaFila, a mesma do push).
       Grava os dois e o atualizado_em do snapshot que montou a fila, para quem ler saber de quando é. */
    const sem_proximo_passo = semProximoPassoDaFila(itens as never).total;
    const linhaDoDia = { user_id: uid, dia: hoje, ...c, atualizado_em: new Date().toISOString() };
    /* A GRAVAÇÃO NÃO SEGURA A RESPOSTA (04/12/26): o fila_do_dia é para o gestor e o push, não para esta tela.
       Grava depois de responder (waitUntil mantém a instância viva até terminar); sem waitUntil, espera como antes. */
    const gravar = (async () => {
      const r = await svc.from('fila_do_dia').upsert({ ...linhaDoDia, sem_proximo_passo, snapshot_em: snap?.atualizado_em ?? null }, { onConflict: 'user_id,dia' })
        .then((x) => x, () => null);
      // Edge publicada antes da 0242 (coluna que ainda não existe, PGRST204): grava o de antes, sem as duas
      if (r && r.error && /sem_proximo_passo|snapshot_em|PGRST204/.test(`${r.error.code ?? ''} ${r.error.message ?? ''}`)) {
        await svc.from('fila_do_dia').upsert(linhaDoDia, { onConflict: 'user_id,dia' }).then(() => {}, () => {});
      }
    })();
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt && typeof rt.waitUntil === 'function') rt.waitUntil(gravar); else await gravar;
  }
  marcar('pronto');
  // os tempos de cada etapa no log (o p95 de 3–5 s não dizia onde), com o tamanho da carteira para comparar pessoas
  console.log('[fila-tarefas] tempos ' + JSON.stringify({ ms: tempos, nTarefas: tarefas.length, nNegocios: ids.length, nFora: fora.length, paginas: paginasDeTarefa }));

  return json(200, {
    itens,
    proximos,
    carteira,
    reciclagem,
    grupos: ORDEM_GRUPOS.map((g) => ({ id: g, rotulo: ROTULO_GRUPO[g] })),
    mrrEmJogo: itens.reduce((s, i) => s + (i.mrr ?? 0), 0),
    hoje,
    feriados: feriados.filter((f) => f >= hoje).slice(0, 20),
    snapshotLidoEm: snap?.atualizado_em ?? null,
    /* AS DEMOS DO MÊS (24/11/26): os negócios do dono que entraram em Demo/Proposta no mês, a MESMA lista
       (historicoEtapas.passosDoMes) que o Cockpit usa na conta "isso pede N portas e M demos" do Hoje.
       null quando a lista é de outro mês (o robô ainda não virou o mês). */
    demosDoMes: (() => {
      const pm = (snapLido as { passosDoMes?: { mes?: string; porOwner?: Record<string, { demo?: unknown[] }> } } | null)?.passosDoMes;
      if (!pm || pm.mes !== hoje.slice(0, 7) || !owner) return null;
      const lista = pm.porOwner?.[owner]?.demo;
      return Array.isArray(lista) ? lista.length : 0;
    })(),
  });
});
