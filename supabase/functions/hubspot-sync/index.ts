// Supabase Edge Function: hubspot-sync
// Substitui o webhook do n8n (workflow "Webhook App") falando DIRETO com a API
// do HubSpot. O app chama via supabase.functions.invoke('hubspot-sync') com o
// MESMO payload que mandava pro n8n — a migracao e' transparente e o app tem
// fallback automatico pro n8n se esta function retornar erro.
//
// Types tratados (mesmo switch do n8n):
//   change_stage — PATCH do deal (dealstage + sub_values). Responde NA HORA;
//                  a reconciliacao que o n8n fazia (Wait 10s -> re-le o deal ->
//                  grava etapa canonica + owner em clients) roda em background
//                  via EdgeRuntime.waitUntil.
//   update       — PATCH do contato associado + PATCH do deal (mesmos campos
//                  do ramo "Update" do n8n).
//   create_pin   — POST contato (trata conflito "Existing ID") -> POST deal ->
//                  associacao deal<->contato -> grava id_hubspot/url_hubspot em
//                  clients -> responde { id_hubspot, url_hubspot } (mesmo shape
//                  que o n8n respondia).
//   get_stages   — GET das etapas do pipeline; responde { results: [...] }.
//   create_note  — cria engagement de nota no deal (timeline do HubSpot).
//                  Usado pelas notas do lead E pelo follow up agendado.
//   update_note  — reescreve o corpo da nota (reagendar o follow up) ou marca
//                  como cancelada (cancelar:true).
//   create_task  — Task no deal. Hoje quem usa e' o check-in de visita: uma
//                  Task por visita, ja CONCLUIDA (concluida:true), datada na
//                  hora do check-in. Sem a flag, nasce pendente.
//   update_task  — reagendar (due) ou concluir. So' os follow ups da regra
//                  ANTIGA passam por aqui, via fallback do update_note (eles
//                  tem id de Task gravado em hs_engagement_id).
//   create_meeting / update_meeting  — Meeting no deal (demo agendada).
//                                      update: reagendar (start/end) ou cancelar.
//   -> devolvem { engagement_id }; o app guarda em
//      client_meetings.hs_engagement_id pra reagendar/concluir/cancelar depois.
//
// reuniao/followup (Google Calendar) CONTINUAM no n8n — dependem da credencial
// OAuth do Google que vive la. type=visited tambem segue pro n8n (sem rota de
// HubSpot). O helper src/utils/hubspotSync.ts no app faz esse roteamento.
// IMPORTANTE: os types da agenda NAO tem fallback pro n8n (o Switch de la
// criaria um deal na rota default). O app chama a edge direto p/ esses.
//
// Deploy (verify_jwt LIGADO — so o app logado chama):
//   supabase functions deploy hubspot-sync
//
// Secrets necessarios:
//   HUBSPOT_TOKEN             — token do private app do HubSpot (o mesmo valor
//                               da credencial "HS API KEY" do n8n).
//                               supabase secrets set HUBSPOT_TOKEN=pat-...
//   SUPABASE_URL              — preenchido automaticamente pela plataforma
//   SUPABASE_SERVICE_ROLE_KEY — preenchido automaticamente pela plataforma

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { espelharDepois, espelharNegocio } from '../_compartilhado/espelho.ts';
import { recusaDeSaidaDaLateral } from '../_compartilhado/saidaDeLateral.ts';

const HS = 'https://api.hubapi.com';
const FETCH_TIMEOUT_MS = 12_000;

// Pipeline e etapas do HubSpot. LER e ESCREVER no mesmo pipeline: ate
// 10/09/2026 o create_pin criava no 118032977 enquanto o get_stages lia do
// 916011864 (Field Sales) — duas verdades sobre onde o lead do app vive.
//
// O QUE ACONTECEU: os ids antigos eram herdados do workflow do n8n, com o
// comentario "manter sincronizados com o HubSpot". Em 10/09/2026, entre
// 17:55 do dia anterior (ultimo sucesso) e 10:56, o 118032977 deixou de
// existir no portal. A partir dali TODO cadastro de lead falhou: o HubSpot
// respondeu 400 "1319906944 is not a valid pipeline stage ID" em cada
// chamada, e o app continuou dizendo "Cliente cadastrado" por cima — o erro
// cai num console.warn de bloco em background.
//
// Agora os dois apontam pro mesmo lugar, e a etapa de entrada e' a MESMA
// que `FUNNEL_STAGE_IDS[0]` declara em src/constants/stages.ts. Se o funil
// mudar no HubSpot, os dois arquivos mudam juntos.
const CREATE_PIN_PIPELINE_ID = '916011864';  // Field Sales
const CREATE_PIN_STAGE_ID = '1395880469';    // Prospecção — 1a etapa do funil
const GET_STAGES_PIPELINE_ID = '916011864';  // o mesmo, de proposito
const HUBSPOT_PORTAL_ID = '24373118';
// Associacoes HUBSPOT_DEFINED: 3 = deal -> contact, 214 = note -> deal,
// 212 = meeting -> deal, 216 = task -> deal (ids default do HubSpot).
const ASSOC_DEAL_TO_CONTACT = 3;
const ASSOC_NOTE_TO_DEAL = 214;
const ASSOC_MEETING_TO_DEAL = 212;
const ASSOC_TASK_TO_DEAL = 216;

// CORS: sem isto o navegador barra a chamada ANTES de ela sair. O preflight
// OPTIONS caia no `405` do handler, que respondia sem `Access-Control-Allow-
// Origin`, e o browser bloqueava tudo — de qualquer origem, inclusive a de
// producao. Mesmo bloco das functions que ja' funcionavam (export-report).
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

const trimOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length === 0 ? null : s;
};

const str = (v: unknown): string => trimOrNull(v) ?? '';
// E-MAIL DO CONTATO (auditoria 01/12/26). O HubSpot recusa o contato INTEIRO quando o e-mail é inválido
// ("klr_kamila@hotmail", sem o ".com"): nome, cidade e telefone também não iam, e ninguém ficava sabendo
// (3 vezes num dia). E-mail vazio segue como antes; e-mail mal escrito fica de fora e o resto grava.
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const emailDoContato = (v: unknown): Record<string, string> => {
  const e = str(v);
  if (e && !EMAIL_VALIDO.test(e)) { console.warn('[hubspot-sync] e-mail inválido fica fora do contato:', e); return {}; }
  return { email: e };
};

// Escapa texto que vai virar rich text (hs_note_body) — HubSpot renderiza HTML
// nas notas, entao qualquer campo controlado pelo usuario (body, nome do autor)
// precisa ser neutralizado pra nao injetar links/imagens na timeline do CRM.
const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Mantem a function viva depois do Response pra terminar trabalho em
// background (reconciliacao do change_stage). Se o runtime nao expor
// EdgeRuntime (ex.: teste local antigo), degrada pra fire-and-forget.
const waitUntil = (p: Promise<unknown>) => {
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p);
  else p.catch((err) => console.warn('[hubspot-sync] background falhou', err));
};

type HsResult = { ok: boolean; status: number; body: any };

/* LIMITE POR SEGUNDO DO HUBSPOT (auditoria 05/10/26). Com o time inteiro abrindo o app, a busca
   de tarefas estourava o limite por segundo (429 "secondly limit", grupo crm:search): 11 respostas
   502 numa manhã, e a lista de tarefas falhava de vez em quando. 429 quer dizer que o HubSpot
   RECUSOU (nada foi gravado), então tentar de novo é seguro, inclusive em criação: espera ~1 s
   (e um pouco mais a cada vez, com um sorteio para os aparelhos não voltarem juntos), até 3 vezes. */
async function hsFetch(
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: unknown,
): Promise<HsResult> {
  let r = await hsFetchUmaVez(token, method, path, payload);
  for (let tentativa = 1; r.status === 429 && tentativa <= 3; tentativa++) {
    await new Promise((ok) => setTimeout(ok, 900 * tentativa + Math.floor(Math.random() * 400)));
    r = await hsFetchUmaVez(token, method, path, payload);
  }
  return r;
}

async function hsFetchUmaVez(
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: unknown,
): Promise<HsResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${HS}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: ctrl.signal,
    });
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      console.warn('[hubspot-sync] HubSpot', method, path, '->', res.status, JSON.stringify(body)?.slice(0, 400));
    }
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    console.warn('[hubspot-sync] HubSpot fetch falhou', method, path, err);
    return { ok: false, status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

function serviceClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );
}

// sub_values chegam do app com multi-select como array e boolean nativo.
// HubSpot (v3) espera multi-select como string "a;b" — o resto passa direto.
function normalizeProperties(sub: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sub)) {
    out[k] = Array.isArray(v) ? v.join(';') : v;
  }
  return out;
}

// Campos do deal replicados do app — mesmo corpo dos nodes "HTTP Request4"/
// "Atualizar deal" do n8n. cep vai so com alfanumericos (o n8n fazia o mesmo
// replace). id_pin_app_outbound = uuid do client no app (body.id).
//
// withOwner: SO' o create_pin manda hubspot_owner_id. No update, mandar o owner
// significava "quem editou o cadastro vira dono do negocio" — editar telefone/
// endereco de um lead alheio roubava o lead no HubSpot (caso "Acaraje da Pri",
// 2026-07-29: uma edicao de cadastro reatribuiu o deal pro editor). Quem muda
// dono e' o HubSpot, nao uma edicao de pin.
// Valores internos da picklist origem_do_lead do deal (conferidos em
// 26/09/2026). Valor fora da lista e' descartado: mandar opcao inexistente e'
// 400 e derrubaria a criacao do negocio inteiro.
const ORIGENS_DO_LEAD = new Set(['Rua', 'Indicação', 'Casa dos Dados', 'Instagram', 'Ads', 'GoogleMaps', 'Familia', 'Eventos']);

function dealPropertiesFromBody(
  body: Record<string, unknown>,
  opts: { withOwner: boolean },
): Record<string, unknown> {
  const props: Record<string, unknown> = {
    dealname: str(body.dealname),
    bairro: str(body.bairro),
    celular: str(body.celular),
    cep: str(body.cep).replace(/[^a-zA-Z0-9]/g, ''),
    cidade: str(body.cidade),
    email: str(body.email),
    estado_uf: str(body.estado_uf),
    latitude: str(body.latitude),
    logradouro: str(body.logradouro),
    longitude: str(body.longitude),
    numero_do_local: str(body.numero_do_local),
    observacoes: str(body.observacoes),
    id_pin_app_outbound: str(body.id ?? body.id_pin),
  };
  if (opts.withOwner) props.hubspot_owner_id = str(body.vendedor_id);
  // Origem so' na CRIACAO (mesmo criterio do dono): o update nao reescreve a
  // origem que o time corrigiu no CRM.
  if (opts.withOwner && ORIGENS_DO_LEAD.has(str(body.origem_do_lead))) props.origem_do_lead = str(body.origem_do_lead);
  return props;
}

const dealUrl = (dealId: string) =>
  `https://app.hubspot.com/contacts/${HUBSPOT_PORTAL_ID}/record/0-3/${dealId}`;

// ===== change_stage =====
// Caminho quente: o vendedor esta com o modal aberto esperando. PATCH no deal
// e responde. A parte lenta do n8n (Wait 10s -> GET deal -> GET stage label ->
// UPDATE clients com etapa canonica/owner/atualizacao_diaria) roda depois da
// resposta, em background.
// QUEM REABRE, LEVA (Julyan, 12/11/26: "cada um tem a sua rota"). O check-in da Larah no Cachambi
// (11/11) tirou cinco negócios de Perdido para Visita e eles continuaram no nome do Sandro e do
// Bruno: ela trabalhava para a carteira dos outros. Agora, quando um executivo do time (equipe_cockpit
// ativa, papel rep) tira um negócio do Field Sales de Perdido ou Reciclagem, o negócio passa a ser
// dele. Negócio aberto de colega continua intocado. Quem pede sai do JWT, nunca do corpo.
const ETAPAS_REABRIVEIS = new Set(['1396006164', '1398311191']); // Perdido, Reciclagem
async function repQuePede(req: Request): Promise<string | null> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return null;
  try {
    const svc = serviceClient();
    const { data } = await svc.auth.getUser(jwt);
    const uid = data?.user?.id;
    if (!uid) return null;
    const [{ data: perfil }, { data: time }] = await Promise.all([
      svc.from('profiles').select('id_hubspot').eq('id', uid).maybeSingle(),
      svc.from('equipe_cockpit').select('papel, conta_no_time').eq('profile_id', uid).eq('ativo', true).limit(1),
    ]);
    // 0278: o team leader (master com conta_no_time) também vende — reabre e leva como executivo.
    const daRua = time?.[0]?.papel === 'rep' || time?.[0]?.conta_no_time === true;
    if (!perfil?.id_hubspot || !daRua) return null;
    return String(perfil.id_hubspot);
  } catch {
    return null; // sem identidade, a etapa muda e o dono fica: o comportamento de antes
  }
}

const ETAPA_GANHO = '1396006162';
const ETAPA_ENVIADO_ONBOARDING = '1396006163';
const ETAPAS_FECHADAS = new Set([ETAPA_GANHO, ETAPA_ENVIADO_ONBOARDING]);
// O dono é alguém que está na rua hoje? (a mesma lista de quem "reabre e leva"). Erro de leitura = não:
// a trava de colega só fecha quando há certeza.
async function ehDoTime(ownerId: string): Promise<boolean> {
  try {
    const svc = serviceClient();
    const { data: perfis } = await svc.from('profiles').select('id').eq('id_hubspot', ownerId).limit(5);
    const ids = (perfis ?? []).map((x: { id: string }) => x.id);
    if (!ids.length) return false;
    const { data: time } = await svc.from('equipe_cockpit').select('papel, conta_no_time').in('profile_id', ids).eq('ativo', true);
    return (time ?? []).some((t: { papel: string; conta_no_time: boolean | null }) => t.papel === 'rep' || t.conta_no_time === true);
  } catch {
    return false;
  }
}

// Quem pede tem o papel 'view'? Sai do JWT, nunca do corpo. Falha aberta de propósito: sem
// identidade ou com erro de leitura a resposta é "não", e a escrita segue como sempre seguiu
// — travar o check-in do time por causa de uma consulta que falhou seria pior que o defeito.
async function ehSoLeitura(req: Request): Promise<boolean> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return false;
  try {
    const svc = serviceClient();
    const { data } = await svc.auth.getUser(jwt);
    const uid = data?.user?.id;
    if (!uid) return false;
    const { data: perfil } = await svc.from('profiles').select('role').eq('id', uid).maybeSingle();
    return perfil?.role === 'view';
  } catch {
    return false;
  }
}

async function handleChangeStage(token: string, body: Record<string, unknown>, req: Request) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const stageId = trimOrNull(body.stage_id);
  const clientId = trimOrNull(body.id);
  if (!idHubspot || !stageId) {
    return json(400, { error: 'id_hubspot e stage_id sao obrigatorios' });
  }

  const sub =
    body.sub_values && typeof body.sub_values === 'object' && !Array.isArray(body.sub_values)
      ? (body.sub_values as Record<string, unknown>)
      : {};
  const properties: Record<string, unknown> = { ...normalizeProperties(sub), dealstage: stageId };

  // AS TRÊS TRAVAS QUE A OUTRA ROTA JÁ TINHA (auditoria 01/12/26). O Cockpit e a folha nova do app mudam etapa
  // pela cockpit-api, que confere dono, Ganho e negócio fechado. Esta rota (o check-in e o modal antigo do app)
  // não conferia nada: medido nos logs, um executivo fez check-in no negócio ABERTO de um colega e a etapa andou
  // (o próximo passo, pela outra rota, foi recusado: metade passou), e alguém tentou 3 vezes mover um cliente já
  // ganho. Em 30 dias, 0 mudanças legítimas para Ganho ou saindo de fechado por aqui, e 8 em aberto de colega.
  // Só vale para o funil do Field Sales e só quando o negócio foi lido: leitura que falha não trava o check-in.
  const eu = await repQuePede(req);
  const atual = await hsFetch(token, 'GET', `/crm/v3/objects/deals/${idHubspot}?properties=dealstage,pipeline,hubspot_owner_id`);
  const p = atual.ok ? (atual.body?.properties ?? {}) : {};
  const etapaDeAgora = trimOrNull(p.dealstage) ?? '';
  const donoDeAgora = trimOrNull(p.hubspot_owner_id);
  if (atual.ok && trimOrNull(p.pipeline) === CREATE_PIN_PIPELINE_ID && etapaDeAgora !== stageId) {
    if (stageId === ETAPA_GANHO) {
      return json(409, { error: 'Ganho só entra pelo pagamento no Asaas', detail: 'Quando o pagamento cai, o negócio vai para Ganho sozinho.' });
    }
    if (ETAPAS_FECHADAS.has(etapaDeAgora) && !(etapaDeAgora === ETAPA_GANHO && stageId === ETAPA_ENVIADO_ONBOARDING)) {
      return json(409, { error: 'Este negócio já está fechado e a etapa não muda mais por aqui', detail: 'Negócio pago só segue para o onboarding.' });
    }
    if (eu && donoDeAgora && donoDeAgora !== eu && !ETAPAS_REABRIVEIS.has(etapaDeAgora) && await ehDoTime(donoDeAgora)) {
      return json(403, { error: 'Este negócio é de um colega do time e a etapa não muda por você', detail: 'A visita fica registrada. Para trocar o dono, fale com a gestão.' });
    }
    // A QUARTA TRAVA (03/12/26, Julyan: "fecha a rota antiga do app também"): de Reciclagem e de Perdido o negócio só
    // volta para o começo. O Cockpit e a cockpit-api já recusavam; por aqui ainda passava a etapa que o corpo pedisse.
    // O check-in não é afetado: ele só pede Visita, que é saída permitida das duas.
    const recusa = recusaDeSaidaDaLateral(etapaDeAgora, stageId);
    if (recusa) return json(409, recusa);
  }

  let novoDono: string | null = null;
  if (!ETAPAS_REABRIVEIS.has(stageId) && eu) {
    if (trimOrNull(p.pipeline) === CREATE_PIN_PIPELINE_ID
      && ETAPAS_REABRIVEIS.has(etapaDeAgora)
      && donoDeAgora !== eu) novoDono = eu;
  }
  if (novoDono) properties.hubspot_owner_id = novoDono;

  const patch = await hsFetch(token, 'PATCH', `/crm/v3/objects/deals/${idHubspot}`, { properties });
  if (!patch.ok) {
    return json(502, {
      error: 'HubSpot recusou a mudanca de etapa',
      detail: patch.body?.message ?? `status ${patch.status}`,
    });
  }

  if (clientId) {
    waitUntil(reconcileStageChange(token, idHubspot, clientId));
  }

  return json(200, { ok: true, id_hubspot: idHubspot, dealstage: stageId, ...(novoDono ? { novo_dono: novoDono } : {}) });
}

// Reproduz o pos-processamento do n8n: espera o HubSpot assentar (workflows
// internos podem re-mover o deal), le o estado canonico e grava em clients.
async function reconcileStageChange(token: string, idHubspot: string, clientId: string) {
  try {
    await sleep(10_000);

    const deal = await hsFetch(
      token,
      'GET',
      // `closedate` entra aqui pra o app saber QUANDO o negocio fechou.
      // Antes so' sabiamos que o cliente virou cliente (clients.status), nunca
      // a data: `won_at` estava vazio nas 5.5k linhas e nenhuma mudanca de
      // etapa registrada apontava pra ganho — na pratica o funil do app morre
      // em Negociacao e o fechamento acontece direto no HubSpot. Sem data nao
      // ha' "fechados no mes", que e' o numero que um gestor comercial mais
      // olha.
      `/crm/v3/objects/deals/${idHubspot}?properties=dealstage,pipeline,hubspot_owner_id,closedate`,
    );
    if (!deal.ok) return;
    const props = deal.body?.properties ?? {};
    const pipeline = trimOrNull(props.pipeline);
    const dealstage = trimOrNull(props.dealstage);
    const ownerId = trimOrNull(props.hubspot_owner_id);
    const closedate = trimOrNull(props.closedate);
    if (!pipeline || !dealstage) return;

    const stage = await hsFetch(
      token,
      'GET',
      `/crm/v3/pipelines/deals/${pipeline}/stages/${dealstage}`,
    );
    // Le' a etapa so' pra confirmar que ela existe no pipeline; o rotulo em si
    // nao e' mais gravado — ver o comentario abaixo.
    const label = trimOrNull(stage.body?.label);
    if (!label) return;

    // NAO escreve `etapa` aqui (correcao de 14/09/2026).
    //
    // Escrevia o rotulo DO HUBSPOT por cima do que o app tinha acabado de
    // gravar — e o app usa o rotulo DELE. Nos tres em que os dois divergem
    // ("Ganho" x "Negocio Fechado", "Pagamento" x "Ag. Pagamento",
    // "Onboarding" x "Enviado Onboarding") o resultado era o lead sumir da
    // etapa certa na lista e aparecer no balde "Pipe Antigo", 10 segundos
    // depois de uma mudanca que tinha dado certo.
    //
    // O app ja' grava a etapa de forma otimista ANTES de chamar esta rota, com
    // o rotulo que ele entende, e reverte sozinho se o HubSpot recusar. Aqui
    // sobra o que so' o CRM sabe: o dono e a data do ganho.
    const update: Record<string, unknown> = { atualizacao_diaria: true };
    if (ownerId) update.vendedor_id_hubspot = ownerId;

    // Carimba a data do ganho quando o deal esta' numa etapa de fechamento.
    //
    // Os ids sao os mesmos de WON_STAGE_IDS em src/constants/stages.ts
    // (Ganho e Onboarding). O deal passa pelas DUAS, entao o carimbo tem que
    // acontecer UMA vez so' — por isso a RPC, que so' escreve quando won_at
    // ainda e' NULL. Repetir o update aqui sobrescreveria a data do fechamento
    // pela data do onboarding.
    //
    // `closedate` vem do HubSpot em ISO. Se vier vazio (deal fechado sem data,
    // acontece em importacao antiga), nao inventamos: deixa null e o KPI
    // continua honesto sobre o que nao sabe.
    const ETAPAS_DE_GANHO = ['1396006162', '1396006163'];
    if (ETAPAS_DE_GANHO.includes(dealstage) && closedate) {
      const { error: erroGanho } = await serviceClient().rpc('stamp_won_at_com_data', {
        p_client_id: clientId,
        p_won_at: closedate,
      });
      if (erroGanho) {
        console.warn('[hubspot-sync] carimbo de won_at falhou', erroGanho.message);
      }
    }

    const { error } = await serviceClient().from('clients').update(update).eq('id', clientId);
    if (error) console.warn('[hubspot-sync] reconcile clients falhou', error.message);
  } catch (err) {
    console.warn('[hubspot-sync] reconcile falhou', err);
  }
}

// ===== trava de Ag. Pagamento =====
// Depois de emitida a cobrança, nada do negócio muda até o Pago (handoff v4.1
// §12.5 e §13; a mesma regra de mudar-etapa-negocio.js no Cockpit). O RPA do
// Asaas lê o CONTATO e o negócio para gerar o link: editar cadastro, contato ou
// qualificação aqui mudaria o que ele cobra. A tela já esconde a edição; esta é
// a trava do servidor, para quem chegar por outro caminho.
const ETAPA_AG_PAGAMENTO = '1395880473';
async function travadoEmAgPagamento(token: string, idHubspot: string): Promise<Response | null> {
  const r = await hsFetch(token, 'GET', `/crm/v3/objects/deals/${idHubspot}?properties=dealstage`);
  if (r.ok && trimOrNull(r.body?.properties?.dealstage) === ETAPA_AG_PAGAMENTO) {
    return json(409, {
      error: 'Negócio em Ag. Pagamento: os dados ficam travados até o pagamento.',
      detail: 'A cobrança já saiu. Para mudar algo, o negócio sai de Ag. Pagamento (Reciclagem ou Perdido) pelo Cockpit.',
    });
  }
  return null;
}

// ===== update =====
// Ramo "Update" do n8n: atualiza o contato associado (se houver) e o deal.
async function handleUpdate(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  if (!idHubspot) return json(400, { error: 'id_hubspot e obrigatorio' });
  const travado = await travadoEmAgPagamento(token, idHubspot);
  if (travado) return travado;

  // Busca o contato associado — falha aqui nao bloqueia (onError: continue).
  const assoc = await hsFetch(token, 'GET', `/crm/v4/objects/deals/${idHubspot}/associations/contacts`);
  const contactId = trimOrNull(assoc.body?.results?.[0]?.toObjectId);

  // Sem hubspot_owner_id aqui tambem: o contato acompanha o deal — reatribuir o
  // contato por causa de uma edicao de cadastro tem o mesmo efeito indesejado.
  if (contactId) {
    await hsFetch(token, 'PATCH', `/crm/objects/2026-03/contacts/${contactId}`, {
      properties: {
        ...emailDoContato(body.email),
        firstname: str(body.nome),
        state: str(body.estado_uf),
        city: str(body.cidade),
      },
    });
  }

  const deal = await hsFetch(token, 'PATCH', `/crm/objects/2026-03/deals/${idHubspot}`, {
    properties: dealPropertiesFromBody(body, { withOwner: false }),
  });
  if (!deal.ok) {
    return json(502, {
      error: 'HubSpot recusou o update do deal',
      detail: deal.body?.message ?? `status ${deal.status}`,
    });
  }

  return json(200, { ok: true, id_hubspot: idHubspot, contact_id: contactId });
}

// ===== qualificar =====
// Escrita ESTREITA: so' as duas propriedades de qualificacao da visita, e so'
// quando vem com valor.
//
// NAO reusa `update` de proposito. `update` monta o corpo com
// `dealPropertiesFromBody`, que usa `str()` — e `str()` devolve '' pro que nao
// veio. PATCH com '' APAGA a propriedade no HubSpot, entao uma chamada parcial
// por aquela rota limparia dealname, celular, cep e endereco do negocio. A
// rota de la' so' e' segura porque quem chama manda o cadastro inteiro.
const QUALIFICACAO_PERMITIDA = new Set(['nome_do_sistema', 'gargalo_operacional', 'melhor_horario_do_decisor']);

// Melhor horário para achar quem decide (propriedade criada pelo Julyan em
// 26/09/2026; valores internos conferidos na definição do HubSpot).
const HORARIOS_DECISOR = new Set(['Cedo, antes das 10', '10-11:30', '14:30-17:30', 'Noite, após as 17']);

// Enumeracao do HubSpot. Valor fora da lista volta como erro cru da API, que o
// vendedor na rua leria como "deu erro" sem saber o que corrigir.
const GARGALOS_VALIDOS = new Set([
  'Fila',
  'Falta de Gar\u00e7om',
  'Falta de Gest\u00e3o',
  'Sem fideliza\u00e7\u00e3o',
  'Demora na divis\u00e3o de contas',
  'Estoque',
]);

async function handleQualificar(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  if (!idHubspot) return json(400, { error: 'id_hubspot e obrigatorio' });
  const travado = await travadoEmAgPagamento(token, idHubspot);
  if (travado) return travado;

  const cru =
    body.propriedades && typeof body.propriedades === 'object' && !Array.isArray(body.propriedades)
      ? (body.propriedades as Record<string, unknown>)
      : {};

  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(normalizeProperties(cru))) {
    if (!QUALIFICACAO_PERMITIDA.has(k)) continue;
    const valor = trimOrNull(v);
    // Vazio NAO entra: nao existe "apagar a qualificacao". Se o vendedor pulou
    // o campo, o que estava la' antes continua valendo.
    if (valor) properties[k] = valor;
  }

  const horario = properties.melhor_horario_do_decisor;
  if (typeof horario === 'string' && !HORARIOS_DECISOR.has(horario)) {
    return json(400, {
      error: 'melhor_horario_do_decisor invalido',
      detail: `aceitos: ${[...HORARIOS_DECISOR].join(', ')}`,
    });
  }

  const gargalo = properties.gargalo_operacional;
  if (typeof gargalo === 'string' && !GARGALOS_VALIDOS.has(gargalo)) {
    return json(400, {
      error: 'gargalo_operacional invalido',
      detail: `aceitos: ${[...GARGALOS_VALIDOS].join(', ')}`,
    });
  }

  if (Object.keys(properties).length === 0) {
    return json(400, { error: 'nenhuma propriedade de qualificacao enviada' });
  }

  const patch = await hsFetch(token, 'PATCH', `/crm/v3/objects/deals/${idHubspot}`, { properties });
  if (!patch.ok) {
    return json(502, {
      error: 'HubSpot recusou a qualificacao',
      detail: patch.body?.message ?? `status ${patch.status}`,
    });
  }

  return json(200, { ok: true, id_hubspot: idHubspot, gravadas: Object.keys(properties) });
}

// ===== decisor =====
// Quem decide vira CONTATO associado ao negócio (handoff App de Campo v4.1,
// decisão 14). É o mesmo contato que o RPA do Asaas procura para mandar o
// link — por isso não se cria contato à toa:
//   1. contato já associado com o mesmo nome → só atualiza papel e celular;
//   2. contato com o mesmo celular (qualquer negócio) → associa esse;
//   3. senão, cria e associa.
// Nunca renomeia o contato que já está no negócio: se o nome é outro, é outra
// pessoa (o cadastro pode ter o gerente e a visita achou o dono).
const PAPEIS_DECISOR = new Set(['Dono', 'Gerente']);
const soDigitosTel = (v: unknown) => str(v).replace(/[^0-9]/g, '');
const mesmoNome = (a: unknown, b: unknown) =>
  str(a).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() ===
  str(b).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

async function handleDecisor(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const nome = trimOrNull(body.nome);
  if (!idHubspot || !nome) return json(400, { error: 'id_hubspot e nome sao obrigatorios' });
  const travado = await travadoEmAgPagamento(token, idHubspot);
  if (travado) return travado;
  const papel = trimOrNull(body.papel);
  if (papel && !PAPEIS_DECISOR.has(papel)) return json(400, { error: 'papel invalido', detail: 'aceitos: Dono, Gerente' });
  const celular = trimOrNull(body.celular);
  const props: Record<string, string> = { firstname: nome };
  if (papel) props.jobtitle = papel;
  if (celular) props.phone = celular;

  // 1) contatos já no negócio
  const assoc = await hsFetch(token, 'GET', `/crm/v4/objects/deals/${idHubspot}/associations/contacts`);
  const ids = ((assoc.body?.results ?? []) as { toObjectId?: string | number }[]).map((r) => String(r.toObjectId ?? '')).filter(Boolean);
  if (ids.length) {
    const lidos = await hsFetch(token, 'POST', '/crm/v3/objects/contacts/batch/read', {
      properties: ['firstname', 'lastname', 'phone'], inputs: ids.map((id) => ({ id })),
    });
    const igual = ((lidos.body?.results ?? []) as { id: string; properties?: Record<string, string> }[])
      .find((c) => mesmoNome(`${c.properties?.firstname ?? ''} ${c.properties?.lastname ?? ''}`, nome) || mesmoNome(c.properties?.firstname, nome));
    if (igual) {
      const upd: Record<string, string> = {};
      if (papel) upd.jobtitle = papel;
      if (celular) upd.phone = celular;
      if (Object.keys(upd).length) await hsFetch(token, 'PATCH', `/crm/v3/objects/contacts/${igual.id}`, { properties: upd });
      return json(200, { ok: true, contact_id: igual.id, acao: 'atualizado' });
    }
  }

  // 2) mesmo celular em outro contato
  let contactId: string | null = null;
  const digitos = soDigitosTel(celular);
  if (digitos.length >= 10) {
    const busca = await hsFetch(token, 'POST', '/crm/v3/objects/contacts/search', {
      filterGroups: [{ filters: [{ propertyName: 'phone', operator: 'CONTAINS_TOKEN', value: `*${digitos.slice(-8)}` }] }],
      properties: ['firstname', 'phone'], limit: 5,
    });
    // Contato que JÁ está no negócio com outro nome não é o decisor: é a casa
    // com o mesmo telefone (auditoria 26/09, o decisor "sumia" dentro dele).
    const achado = ((busca.body?.results ?? []) as { id: string; properties?: Record<string, string> }[])
      .find((c) => !ids.includes(String(c.id)) && soDigitosTel(c.properties?.phone).endsWith(digitos.slice(-8)));
    if (achado) contactId = achado.id;
  }

  // 3) cria
  let acao = 'associado';
  if (!contactId) {
    const owner = trimOrNull(body.owner_id);
    const novo = await hsFetch(token, 'POST', '/crm/v3/objects/contacts', { properties: { ...props, ...(owner ? { hubspot_owner_id: owner } : {}) } });
    contactId = trimOrNull(novo.body?.id) ?? novo.body?.message?.match(/Existing ID:\s*(\d+)/)?.[1] ?? null;
    if (!contactId) return json(502, { error: 'HubSpot recusou o contato', detail: novo.body?.message ?? `status ${novo.status}` });
    acao = 'criado';
  }
  const ligou = await hsFetch(token, 'PUT', `/crm/v4/objects/deals/${idHubspot}/associations/contacts/${contactId}`,
    [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_DEAL_TO_CONTACT }]);
  if (!ligou.ok) return json(502, { error: 'HubSpot recusou ligar o contato ao negocio', detail: ligou.body?.message ?? `status ${ligou.status}` });
  return json(200, { ok: true, contact_id: contactId, acao });
}

// ===== list_tasks =====
// As tarefas do vendedor que vivem NO CRM.
//
// O app tem tarefas proprias (`client_tasks`, geradas por regra no banco), mas
// o Cockpit de gestao cria Task no HubSpot -- visita posta no planejamento da
// semana, follow up do funil -- e o vendedor nunca as via. Em 14/09/2026 havia
// 78 pendentes so' para um executivo.
//
// SO' LEITURA, e so' do PROPRIO dono: `owner_id` vem do perfil de quem chama,
// e a rota nao aceita pedir a lista de outro. O recorte por pessoa e' o mesmo
// do resto do app.
//
// A interpretacao do corpo (o marcador COCKPIT:PLANO:...) NAO acontece aqui:
// fica em src/utils/tarefasDoCrm.ts, que e' modulo puro e tem teste. Aqui so'
// buscamos e devolvemos cru -- regra em Deno nao da' pra testar nesta casa.
async function handleListTasks(token: string, body: Record<string, unknown>) {
  const ownerId = trimOrNull(body.owner_id);
  if (!ownerId) return json(400, { error: 'owner_id e obrigatorio' });

  // SEM JANELA DE DATA (14/09/2026). Antes exigia `de`/`ate` e so' trazia o que
  // caisse entre eles — o vendedor via 35 de 78, e as vencidas mais antigas,
  // que sao as mais urgentes, ficavam de fora sem ninguem saber. A tela agrupa
  // por dia e recolhe o passado; quem decide o que mostrar e' ela, nao esta
  // rota. Filtro opcional continua aceito, pra quem quiser recortar.
  const de = toIso(body.de);
  const ate = toIso(body.ate);

  const filtros: Record<string, unknown>[] = [
    { propertyName: 'hubspot_owner_id', operator: 'EQ', value: ownerId },
    // Só o que ainda está em aberto: tarefa concluída é histórico, e o
    // vendedor está perguntando o que fazer agora.
    { propertyName: 'hs_task_status', operator: 'EQ', value: 'NOT_STARTED' },
  ];
  if (de && ate) {
    filtros.push({
      propertyName: 'hs_timestamp',
      operator: 'BETWEEN',
      value: String(new Date(de).getTime()),
      highValue: String(new Date(ate).getTime()),
    });
  }

  // PAGINA ate' o fim. Uma pagina do HubSpot tem 100; parar ali era mostrar
  // "100 de 178" na melhor hipotese, e silenciosamente 100 de 178 na pior.
  // Teto de 10 paginas (1.000 tarefas) como para-quedas: fila maior que isso
  // nao e' fila de vendedor, e' defeito de quem gera.
  const TETO_PAGINAS = 10;
  const tarefas: unknown[] = [];
  let after: string | undefined;
  let total = 0;

  for (let pagina = 0; pagina < TETO_PAGINAS; pagina++) {
    const busca = await hsFetch(token, 'POST', '/crm/v3/objects/tasks/search', {
      filterGroups: [{ filters: filtros }],
      properties: [
        'hs_task_subject',
        'hs_task_body',
        'hs_task_status',
        'hs_timestamp',
        'hs_task_type',
      ],
      sorts: [{ propertyName: 'hs_timestamp', direction: 'ASCENDING' }],
      limit: 100,
      ...(after ? { after } : {}),
    });

    if (!busca.ok) {
      // Se ja' trouxemos alguma pagina, devolve o que tem em vez de perder
      // tudo: meia fila e' melhor que nenhuma, e o `total` denuncia a falta.
      if (tarefas.length > 0) break;
      return json(502, {
        error: 'HubSpot recusou a busca de tarefas',
        detail: busca.body?.message ?? `status ${busca.status}`,
      });
    }

    total = busca.body?.total ?? total;
    for (const t of busca.body?.results ?? []) {
      tarefas.push({
        id: String(t.id),
        assunto: t.properties?.hs_task_subject ?? '',
        corpo: t.properties?.hs_task_body ?? '',
        vence_em: t.properties?.hs_timestamp ?? null,
        status: t.properties?.hs_task_status ?? null,
      });
    }

    after = busca.body?.paging?.next?.after;
    if (!after) break;
  }

  // ===== o negocio de cada tarefa, pela ASSOCIACAO =====
  //
  // O app achava o lead pelo marcador COCKPIT:PLANO que o Cockpit escreve no
  // corpo. Tarefa criada A' MAO no HubSpot nao tem marcador nenhum, e caia na
  // tela como "Cliente nao identificado" — com o negocio ali, associado, no
  // proprio CRM. Foi o que aconteceu com a Task 116966894658 ("Visita", deal
  // 64926992815 "Teste rpa") em 16/09/2026.
  //
  // A busca acima NAO devolve associacoes: o /search do HubSpot so' traz
  // properties. Entao lemos em lote, depois. Uma chamada por 100 tarefas.
  //
  // FALHAR AQUI NAO DERRUBA A LISTA. Sem a associacao a tarefa volta ao que
  // era — aparece com assunto e data, sem link pro lead. Perder as 78 por
  // causa do nome de uma seria trocar um defeito por outro pior.
  const porTarefa = new Map<string, string>();
  for (let i = 0; i < tarefas.length; i += 100) {
    const lote = tarefas.slice(i, i + 100) as { id: string }[];
    const assoc = await hsFetch(token, 'POST', '/crm/v4/associations/tasks/deals/batch/read', {
      inputs: lote.map((t) => ({ id: t.id })),
    });
    if (!assoc.ok) {
      console.warn('[list_tasks] associacoes falharam, seguindo sem elas');
      break;
    }
    for (const r of assoc.body?.results ?? []) {
      // Uma Task pode estar associada a mais de um negocio. Ficamos com o
      // PRIMEIRO e nao inventamos criterio de desempate: escolher errado em
      // silencio abriria a ficha do lead errado, que e' pior que nao abrir.
      const primeiro = (r?.to ?? [])[0]?.toObjectId;
      const idDaTarefa = r?.from?.id ?? r?._from?.id;
      if (idDaTarefa && primeiro) porTarefa.set(String(idDaTarefa), String(primeiro));
    }
  }
  for (const t of tarefas as { id: string; deal_id?: string | null }[]) {
    t.deal_id = porTarefa.get(t.id) ?? null;
  }

  // `total` continua vindo separado: se o teto de paginas cortar, a tela diz
  // quantas ficaram de fora em vez de fingir que trouxe tudo.
  return json(200, { tarefas, total: total || tarefas.length });
}

// ===== deal_names =====
// Nome do negocio a partir do id. SO' LEITURA, e so' o nome.
//
// Existe porque a tarefa do Cockpit aponta pro negocio por id, e muitos desses
// negocios NAO estao em `clients` (nasceram no CRM, nunca viraram pin no app).
// Sem o nome, o vendedor via seis follow ups identicos -- "Identificar o nome
// e o horario do decisor" -- sem saber de qual cliente era nenhum deles.
//
// Nao devolve mais nada do negocio de proposito: a tela so' precisa do nome
// pra dizer de quem e' a tarefa, e uma rota que devolve o deal inteiro vira,
// com o tempo, o jeito de ler carteira alheia.
async function handleDealNames(token: string, body: Record<string, unknown>) {
  const ids = Array.isArray(body.ids) ? body.ids.map((x) => trimOrNull(x)).filter(Boolean) : [];
  if (ids.length === 0) return json(200, { nomes: {} });
  // Teto do batch read do HubSpot.
  const lote = ids.slice(0, 100) as string[];

  const res = await hsFetch(token, 'POST', '/crm/v3/objects/deals/batch/read', {
    properties: ['dealname'],
    // `inputs` com id que nao existe nao derruba o lote: o HubSpot devolve o
    // resto e reporta o que faltou. Entao nao pre-validamos nada aqui.
    inputs: lote.map((id) => ({ id })),
  });
  if (!res.ok) {
    return json(502, {
      error: 'HubSpot recusou a leitura dos negocios',
      detail: res.body?.message ?? `status ${res.status}`,
    });
  }

  const nomes: Record<string, string> = {};
  for (const d of res.body?.results ?? []) {
    const nome = trimOrNull(d?.properties?.dealname);
    if (d?.id && nome) nomes[String(d.id)] = nome;
  }
  return json(200, { nomes });
}

// ===== ler_negocio =====
// O que o negócio JÁ TEM no HubSpot agora — só leitura, só do próprio dono.
// A tela de etapa lia só o snapshot do Cockpit (mapa_negocio), que atrasa até
// 2 h: telefone, dor, sistema, MRR e plano gravados minutos antes eram pedidos
// de novo (auditoria 26/09). Com isto a tela só pede o que falta de verdade.
const PROPS_LEITURA = ['dealstage', 'origem_do_lead', 'celular', 'gargalo_operacional', 'nome_do_sistema', 'plano_apresentado', 'valor_de_mrr', 'data_da_reuniao', 'hubspot_owner_id'];
async function handleLerNegocio(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const ownerId = trimOrNull(body.owner_id);
  if (!idHubspot || !ownerId) return json(400, { error: 'id_hubspot e owner_id sao obrigatorios' });
  const r = await hsFetch(token, 'GET', `/crm/v3/objects/deals/${idHubspot}?properties=${PROPS_LEITURA.join(',')}`);
  if (!r.ok) return json(502, { error: 'HubSpot nao devolveu o negocio', detail: r.body?.message ?? `status ${r.status}` });
  const p = (r.body?.properties ?? {}) as Record<string, string | null>;
  if (trimOrNull(p.hubspot_owner_id) !== ownerId) return json(403, { error: 'negocio de outro dono' });
  const propriedades: Record<string, string> = {};
  for (const k of PROPS_LEITURA) {
    if (k === 'hubspot_owner_id') continue;
    const v = trimOrNull(p[k]);
    if (v) propriedades[k] = k === 'data_da_reuniao' ? v.slice(0, 10) : v;
  }
  return json(200, { propriedades });
}

// ===== contatos_do_negocio =====
// SÓ LEITURA (01/12/26, Julyan): os contatos de um negócio, para a aba Dados da
// ficha mostrar com quem falar. O robô do Cockpit só leva o contato com cargo
// Dono/Gerente dos negócios abertos do funil; ex-cliente e contato sem cargo
// (o dono cadastrado como segundo contato) ficavam de fora.
// Duas chamadas ao HubSpot por ficha aberta; nada é gravado no banco.
async function handleContatosDoNegocio(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  if (!idHubspot || !/^\d+$/.test(idHubspot)) return json(400, { error: 'id_hubspot e obrigatorio' });
  const assoc = await hsFetch(token, 'GET', `/crm/v4/objects/deals/${idHubspot}/associations/contacts`);
  if (!assoc.ok) return json(502, { error: 'HubSpot nao devolveu os contatos', detail: assoc.body?.message ?? `status ${assoc.status}` });
  const ids = ((assoc.body?.results ?? []) as { toObjectId?: string | number }[])
    .map((r) => String(r.toObjectId ?? '')).filter(Boolean).slice(0, 20);
  if (!ids.length) return json(200, { contatos: [] });
  const lidos = await hsFetch(token, 'POST', '/crm/v3/objects/contacts/batch/read', {
    properties: ['firstname', 'lastname', 'jobtitle'], inputs: ids.map((id) => ({ id })),
  });
  if (!lidos.ok) return json(502, { error: 'HubSpot recusou a leitura dos contatos', detail: lidos.body?.message ?? `status ${lidos.status}` });
  const contatos = ((lidos.body?.results ?? []) as { properties?: Record<string, string | null> }[])
    .map((c) => ({
      nome: [trimOrNull(c.properties?.firstname), trimOrNull(c.properties?.lastname)].filter(Boolean).join(' '),
      cargo: trimOrNull(c.properties?.jobtitle),
    }))
    .filter((c) => c.nome);
  return json(200, { contatos });
}

// ===== search_deals =====
// Negócios DO EXECUTIVO no Field Sales cujo nome casa com o termo — só leitura.
//
// Existe para a busca do mapa (handoff v4.1 §6.10): "inclui negócios que ainda
// não estão no mapa". O mapa só conhece o que tem pino em `clients`; negócio
// criado no HubSpot sem endereço não aparecia em busca nenhuma, e o executivo
// precisava abrir o CRM para achá-lo. Aqui ele acha e, pelo app, posiciona.
//
// Dono e pipeline vão no FILTRO, não no pós-processamento: a busca nunca
// devolve negócio de outro executivo nem de outro pipeline. Perdido fica de
// fora (é histórico; reabrir é decisão de etapa, não de busca).
const ETAPA_PERDIDO = '1396006164';
async function handleSearchDeals(token: string, body: Record<string, unknown>) {
  const ownerId = trimOrNull(body.owner_id);
  const termo = trimOrNull(body.q);
  if (!ownerId) return json(400, { error: 'owner_id e obrigatorio' });
  if (!termo || termo.length < 2) return json(200, { negocios: [] });

  const res = await hsFetch(token, 'POST', '/crm/v3/objects/deals/search', {
    query: termo.slice(0, 80),
    filterGroups: [{ filters: [
      { propertyName: 'hubspot_owner_id', operator: 'EQ', value: ownerId },
      { propertyName: 'pipeline', operator: 'EQ', value: CREATE_PIN_PIPELINE_ID },
      { propertyName: 'dealstage', operator: 'NEQ', value: ETAPA_PERDIDO },
    ] }],
    properties: ['dealname', 'dealstage', 'hs_lastmodifieddate'],
    sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'DESCENDING' }],
    limit: 20,
  });
  if (!res.ok) {
    return json(502, { error: 'HubSpot recusou a busca de negocios', detail: res.body?.message ?? `status ${res.status}` });
  }
  const negocios = (res.body?.results ?? [])
    .map((d: { id?: string; properties?: Record<string, unknown> }) => ({
      id: String(d?.id ?? ''),
      nome: trimOrNull(d?.properties?.dealname) ?? 'Negócio sem nome',
      etapa: trimOrNull(d?.properties?.dealstage),
    }))
    .filter((d: { id: string }) => d.id);
  return json(200, { negocios });
}

// ===== deal_stage =====
// A etapa ATUAL do negocio, direto do HubSpot, e o rotulo dela.
//
// Existe porque a sincronizacao so' andava num sentido: `reconcileStageChange`
// roda DEPOIS de uma mudanca feita pelo app, e nada trazia de volta o que
// mudou no CRM. Quem movesse o negocio direto no HubSpot deixava o app com a
// etapa velha — e o app calcula o PROXIMO destino a partir dela, entao o
// vendedor via a etapa errada e nao conseguia avancar.
//
// Caso real (14/09/2026): negocio movido pra Ganho no HubSpot; no app ele
// continuava em Negociacao, e o modal so' oferecia Ag. Pagamento. Onboarding
// nunca aparecia, porque da Demo/Proposta em diante o avanco e' um por vez.
//
// Tambem grava em `clients` quando recebe o id do pin: a etapa certa serve pro
// mapa, pros chips de filtro e pro proximo destino, nao so' pra tela que
// perguntou.
async function handleDealStage(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  if (!idHubspot) return json(400, { error: 'id_hubspot e obrigatorio' });

  const deal = await hsFetch(
    token,
    'GET',
    `/crm/v3/objects/deals/${idHubspot}?properties=dealstage,pipeline`,
  );
  if (!deal.ok) {
    return json(502, {
      error: 'HubSpot nao devolveu o negocio',
      detail: deal.body?.message ?? `status ${deal.status}`,
    });
  }
  const dealstage = trimOrNull(deal.body?.properties?.dealstage);
  const pipeline = trimOrNull(deal.body?.properties?.pipeline);
  if (!dealstage || !pipeline) return json(200, { dealstage: null, label: null });

  const stage = await hsFetch(
    token,
    'GET',
    `/crm/v3/pipelines/deals/${pipeline}/stages/${dealstage}`,
  );
  const label = trimOrNull(stage.body?.label);

  // NAO grava `clients.etapa` aqui, e isso e' correcao de 14/09/2026.
  //
  // Gravava o rotulo DO HUBSPOT ("Ganho"), e o app resolve etapa pelo rotulo
  // DELE ("Negocio Fechado"). Rotulo que nao bate nao cai em etapa nenhuma
  // conhecida: o lead ia parar no balde "Pipe Antigo" da lista. Os dois lados
  // divergem em pelo menos tres ("Pagamento" x "Ag. Pagamento", "Ganho" x
  // "Negocio Fechado", "Onboarding" x "Enviado Onboarding").
  //
  // Quem grava agora e' o APP, que tem o vocabulario dele e ja' traduz id ->
  // rotulo em src/constants/stages.ts. Daqui sai o ID, que e' o que nao muda.

  return json(200, { dealstage, pipeline, label });
}

// ===== create_pin =====
// Ramo "Pin Criado" do n8n: cria contato (ou acha o existente via mensagem de
// conflito), cria o deal no pipeline/etapa de entrada, associa os dois e
// devolve { id_hubspot, url_hubspot }. Aqui tambem ja gravamos id_hubspot no
// clients direto (o app mantem o proprio UPDATE como redundancia inofensiva).
async function handleCreatePin(token: string, body: Record<string, unknown>) {
  const clientId = trimOrNull(body.id);

  // Dedupe: se este pin ja tem id_hubspot gravado (retry/fallback reenviando o
  // mesmo payload apos a resposta se perder), NAO cria um segundo deal —
  // devolve o que ja existe. Sem isso, uma queda de rede entre "deal criado" e
  // "resposta recebida" gera deals duplicados no HubSpot.
  //
  // REATIVACAO (30/11/2026, Julyan: "Ex-clientes no funil"): o pino do ex-cliente
  // guarda o negocio ANTIGO dele (Onboarding/Sucesso). Com `reativacao: true` e o
  // pino em status 'churn', esse negocio so' conta como "ja' tem" se for do
  // pipeline do Field; se for de outro pipeline, nasce o negocio novo em
  // Prospeccao. Na duvida (HubSpot nao respondeu, negocio sem pipeline) NAO cria:
  // devolver o que existe e' o erro barato, duplicar negocio e' o caro.
  let reativando = false;
  if (clientId) {
    const { data: existing } = await serviceClient()
      .from('clients')
      .select('id_hubspot, url_hubspot, status')
      .eq('id', clientId)
      .maybeSingle();
    const existingId = trimOrNull(existing?.id_hubspot);
    if (existingId && body.reativacao === true && existing?.status === 'churn') {
      const atual = await hsFetch(token, 'GET', `/crm/v3/objects/deals/${existingId}?properties=pipeline`);
      const pipe = atual.ok ? trimOrNull(atual.body?.properties?.pipeline) : null;
      reativando = !!pipe && pipe !== CREATE_PIN_PIPELINE_ID;
    }
    if (existingId && !reativando) {
      return json(200, {
        id_hubspot: existingId,
        url_hubspot: trimOrNull(existing?.url_hubspot) ?? dealUrl(existingId),
        deduped: true,
      });
    }
  }

  // phone: mesmo body.celular que alimenta a propriedade `celular` do deal — o
  // app manda o telefone uma vez so'. `celular` e' custom do deal; no contato o
  // equivalente padrao e' `phone` (o que aparece no cartao do registro). Sem
  // isso o contato nascia sem telefone nenhum enquanto o deal tinha o numero.
  const contact = await hsFetch(token, 'POST', '/crm/objects/2026-03/contacts', {
    properties: {
      ...emailDoContato(body.email),
      firstname: str(body.nome),
      phone: str(body.celular),
      state: str(body.estado_uf),
      city: str(body.cidade),
      hubspot_owner_id: str(body.vendedor_id),
    },
  });

  // Conflito de contato existente: a mensagem vem como "... Existing ID: 123".
  let contactId: string | null = null;
  if (contact.ok) {
    contactId = trimOrNull(contact.body?.id);
  } else {
    contactId = contact.body?.message?.match(/Existing ID:\s*(\d+)/)?.[1] ?? null;
  }

  // withOwner: true — na CRIACAO o vendedor que cadastrou o pin e' o dono
  // legitimo do lead novo. E' o unico ponto que define hubspot_owner_id.
  // a picklist origem_do_lead nao tem "Reativacao": a marca vai nas observacoes do negocio
  const corpoDoNegocio = reativando
    ? { ...body, observacoes: ['Reativação · ex-cliente Takeat', str(body.observacoes)].filter(Boolean).join(' · ') }
    : body;
  const deal = await hsFetch(token, 'POST', '/crm/v3/objects/deals', {
    properties: {
      ...dealPropertiesFromBody(corpoDoNegocio, { withOwner: true }),
      dealstage: CREATE_PIN_STAGE_ID,
      pipeline: CREATE_PIN_PIPELINE_ID,
    },
  });
  const dealId = trimOrNull(deal.body?.id);
  if (!deal.ok || !dealId) {
    return json(502, {
      error: 'HubSpot recusou a criacao do deal',
      detail: deal.body?.message ?? `status ${deal.status}`,
    });
  }

  if (contactId) {
    await hsFetch(
      token,
      'PUT',
      `/crm/v4/objects/deals/${dealId}/associations/contacts/${contactId}`,
      [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_DEAL_TO_CONTACT }],
    );
  }

  const urlHubspot = dealUrl(dealId);

  if (clientId) {
    const { error } = await serviceClient()
      .from('clients')
      .update({ id_hubspot: dealId, url_hubspot: urlHubspot })
      .eq('id', clientId);
    if (error) console.warn('[hubspot-sync] gravar id_hubspot falhou', error.message);
  }

  return json(200, { id_hubspot: dealId, url_hubspot: urlHubspot });
}

// ===== get_stages =====
async function handleGetStages(token: string) {
  const res = await hsFetch(token, 'GET', `/crm/v3/pipelines/deals/${GET_STAGES_PIPELINE_ID}/stages`);
  if (!res.ok || !Array.isArray(res.body?.results)) {
    return json(502, { error: 'HubSpot nao devolveu as etapas', detail: `status ${res.status}` });
  }
  return json(200, { results: res.body.results });
}

// ===== create_note =====
// Nota na timeline do deal. O n8n atual trata isso numa versao mais nova do
// workflow; aqui criamos o engagement direto via API.
async function handleCreateNote(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const noteBody = trimOrNull(body.body);
  if (!idHubspot || !noteBody) {
    return json(400, { error: 'id_hubspot e body sao obrigatorios' });
  }

  const autor = trimOrNull(body.autor_nome);
  const escaped = escapeHtml(noteBody).replace(/\n/g, '<br>');
  // autor_nome e' controlado pelo usuario (profile.full_name) — escapa tambem,
  // senao um nome com <a>/<img> injeta HTML na timeline lida pelos gestores.
  const hsBody = autor
    ? `${escaped}<br><br>— ${escapeHtml(autor)} (via App Outbound)`
    : escaped;

  const criadoEm = trimOrNull(body.criado_em);
  const timestamp = criadoEm && !Number.isNaN(new Date(criadoEm).getTime())
    ? new Date(criadoEm).toISOString()
    : new Date().toISOString();

  const note = await hsFetch(token, 'POST', '/crm/v3/objects/notes', {
    properties: { hs_timestamp: timestamp, hs_note_body: hsBody },
    associations: [
      {
        to: { id: idHubspot },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_NOTE_TO_DEAL }],
      },
    ],
  });
  if (!note.ok) {
    return json(502, {
      error: 'HubSpot recusou a nota',
      detail: note.body?.message ?? `status ${note.status}`,
    });
  }

  return json(200, { ok: true, note_id: note.body?.id ?? null });
}

// ===== Agenda -> HubSpot (Observacao pra follow up, Meeting pra demo) =====
// Reflete o compromisso na timeline do deal. O evento no Google Calendar
// continua no n8n; aqui criamos/atualizamos o engagement no CRM e devolvemos
// o engagement_id (o app guarda em client_meetings.hs_engagement_id pra depois
// reagendar/concluir/cancelar o MESMO engagement em vez de duplicar).

// Normaliza pra ISO 8601; null se ausente/invalido.
function toIso(v: unknown): string | null {
  const s = trimOrNull(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// observacoes viram rich text no HubSpot — escapa e troca \n por <br>.
function richBody(v: unknown): string {
  const s = trimOrNull(v);
  return s ? escapeHtml(s).replace(/\n/g, '<br>') : '';
}

// ---- Follow up -> Observacao (note) ----
// A criacao reusa o create_note (mesmo handler das notas do lead); aqui so' o
// update. Reagendar reescreve o corpo; cancelar prefixa o marcador MANTENDO o
// texto — nota e' registro de timeline, apagar/limpar perderia o historico.
const NOTE_CANCEL_MARKER = '[Follow Up cancelado]';

async function handleUpdateNote(token: string, body: Record<string, unknown>) {
  const id = trimOrNull(body.engagement_id);
  if (!id) return json(400, { error: 'engagement_id e obrigatorio' });
  const cancelar = body.cancelar === true;

  let novoCorpo: string | null = cancelar ? null : richBody(body.body) || null;

  if (cancelar) {
    // Precisa do corpo atual pra prefixar o marcador sem perder o texto.
    const atual = await hsFetch(token, 'GET', `/crm/v3/objects/notes/${id}?properties=hs_note_body`);
    // 404 = follow up da regra antiga (o id e' de Task, nao de Note).
    if (atual.status === 404) return await handleUpdateTask(token, { ...body, concluir: true });
    // Sem o corpo atual em maos, NAO patcheia: sobrescreveria a observacao do
    // vendedor com so' o marcador.
    if (!atual.ok) {
      return json(502, {
        error: 'HubSpot nao devolveu a observacao',
        detail: atual.body?.message ?? `status ${atual.status}`,
      });
    }
    const anterior = str(atual.body?.properties?.hs_note_body);
    novoCorpo = anterior.startsWith(NOTE_CANCEL_MARKER)
      ? anterior
      : `${NOTE_CANCEL_MARKER}${anterior ? `<br>${anterior}` : ''}`;
  }

  if (!novoCorpo) return json(200, { ok: true, noop: true });

  const res = await hsFetch(token, 'PATCH', `/crm/v3/objects/notes/${id}`, {
    properties: { hs_note_body: novoCorpo },
  });
  if (res.status === 404) return await handleUpdateTask(token, body);
  if (!res.ok) {
    return json(502, {
      error: 'HubSpot recusou o update da observacao',
      detail: res.body?.message ?? `status ${res.status}`,
    });
  }
  return json(200, { ok: true, engagement_id: id });
}

// ---- Task no deal ----
// Criada pelo check-in de visita (uma por visita, ja concluida, datada na hora
// do check-in). Follow up NAO usa mais: virou Observacao.
//
// O update so' e' exercido pelos follow ups da regra antiga — o handleUpdateNote
// cai aqui quando o HubSpot devolve 404 pro id deles como nota.
async function handleCreateTask(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const due = toIso(body.due_at);
  if (!idHubspot || !due) return json(400, { error: 'id_hubspot e due_at sao obrigatorios' });

  const props: Record<string, unknown> = {
    hs_timestamp: due,
    hs_task_subject: trimOrNull(body.titulo) ?? 'Tarefa',
    hs_task_body: richBody(body.descricao),
    // concluida:true nasce fechada — o caso do check-in, que registra algo que
    // JA aconteceu e nao pode entrar na fila de pendencias do vendedor.
    hs_task_status: body.concluida === true ? 'COMPLETED' : 'NOT_STARTED',
    hs_task_type: 'TODO',
    hs_task_priority: 'MEDIUM',
  };
  const owner = trimOrNull(body.owner_id);
  if (owner) props.hubspot_owner_id = owner;

  const res = await hsFetch(token, 'POST', '/crm/v3/objects/tasks', {
    properties: props,
    associations: [{
      to: { id: idHubspot },
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_TASK_TO_DEAL }],
    }],
  });
  if (!res.ok) return json(502, { error: 'HubSpot recusou a task', detail: res.body?.message ?? `status ${res.status}` });
  return json(200, { ok: true, engagement_id: res.body?.id ?? null });
}

// Reagendar (novo due) ou concluir (concluir:true -> status COMPLETED).
async function handleUpdateTask(token: string, body: Record<string, unknown>) {
  const id = trimOrNull(body.engagement_id);
  if (!id) return json(400, { error: 'engagement_id e obrigatorio' });

  const props: Record<string, unknown> = {};
  if (body.concluir === true) props.hs_task_status = 'COMPLETED';
  const due = toIso(body.due_at);
  if (due) props.hs_timestamp = due;
  const titulo = trimOrNull(body.titulo);
  if (titulo) props.hs_task_subject = titulo;
  if (body.descricao !== undefined) props.hs_task_body = richBody(body.descricao);
  if (Object.keys(props).length === 0) return json(200, { ok: true, noop: true });

  const res = await hsFetch(token, 'PATCH', `/crm/v3/objects/tasks/${id}`, { properties: props });
  if (!res.ok) return json(502, { error: 'HubSpot recusou o update da task', detail: res.body?.message ?? `status ${res.status}` });
  // O NEGÓCIO DA TAREFA (28/09/2026): o app só manda o engagement_id, e sem o negócio o
  // espelho não relia nada — tarefa concluída no mapa só chegava ao Cockpit pelo robô
  // (até 2 h). A associação dá o negócio, e o espelho ao vivo faz o resto.
  let idHubspot: string | null = null;
  try {
    const a = await hsFetch(token, 'GET', `/crm/v4/objects/tasks/${id}/associations/deals`);
    idHubspot = a.ok ? trimOrNull(a.body?.results?.[0]?.toObjectId) : null;
  } catch { /* sem negócio: segue como antes */ }
  return json(200, { ok: true, engagement_id: id, id_hubspot: idHubspot });
}

// ---- Demo/reuniao -> Meeting ----
async function handleCreateMeeting(token: string, body: Record<string, unknown>) {
  const idHubspot = trimOrNull(body.id_hubspot);
  const start = toIso(body.start_at);
  if (!idHubspot || !start) return json(400, { error: 'id_hubspot e start_at sao obrigatorios' });
  const end = toIso(body.end_at) ?? start;

  const props: Record<string, unknown> = {
    hs_timestamp: start,
    hs_meeting_title: trimOrNull(body.titulo) ?? 'Reunião',
    hs_meeting_body: richBody(body.descricao),
    hs_meeting_start_time: start,
    hs_meeting_end_time: end,
    hs_meeting_outcome: 'SCHEDULED',
  };
  const owner = trimOrNull(body.owner_id);
  if (owner) props.hubspot_owner_id = owner;

  const res = await hsFetch(token, 'POST', '/crm/v3/objects/meetings', {
    properties: props,
    associations: [{
      to: { id: idHubspot },
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: ASSOC_MEETING_TO_DEAL }],
    }],
  });
  if (!res.ok) return json(502, { error: 'HubSpot recusou a meeting', detail: res.body?.message ?? `status ${res.status}` });
  return json(200, { ok: true, engagement_id: res.body?.id ?? null });
}

// Reagendar (novo start/end) ou cancelar (cancelar:true -> outcome CANCELED).
async function handleUpdateMeeting(token: string, body: Record<string, unknown>) {
  const id = trimOrNull(body.engagement_id);
  if (!id) return json(400, { error: 'engagement_id e obrigatorio' });

  const props: Record<string, unknown> = {};
  if (body.cancelar === true) props.hs_meeting_outcome = 'CANCELED';
  const start = toIso(body.start_at);
  if (start) { props.hs_timestamp = start; props.hs_meeting_start_time = start; }
  const end = toIso(body.end_at);
  if (end) props.hs_meeting_end_time = end;
  const titulo = trimOrNull(body.titulo);
  if (titulo) props.hs_meeting_title = titulo;
  if (body.descricao !== undefined) props.hs_meeting_body = richBody(body.descricao);
  if (Object.keys(props).length === 0) return json(200, { ok: true, noop: true });

  const res = await hsFetch(token, 'PATCH', `/crm/v3/objects/meetings/${id}`, { properties: props });
  if (!res.ok) return json(502, { error: 'HubSpot recusou o update da meeting', detail: res.body?.message ?? `status ${res.status}` });
  return json(200, { ok: true, engagement_id: id });
}

// Operações que mudam o negócio, suas tarefas, reuniões ou notas — as que o espelho acompanha.
const ESCRITAS_NO_NEGOCIO = new Set(['change_stage', 'update', 'qualificar', 'decisor', 'create_pin',
  'create_note', 'update_note', 'create_task', 'update_task', 'create_meeting', 'update_meeting']);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  const token = Deno.env.get('HUBSPOT_TOKEN');
  if (!token) {
    // 503 proposital: o app interpreta como "function ainda nao configurada"
    // e cai no fallback do n8n sem alarde.
    return json(503, { error: 'HUBSPOT_TOKEN not configured' });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }

  const type = trimOrNull(body?.type);
  const rotear = async (): Promise<Response> => {
  try {
    switch (type) {
      case 'change_stage':
        return await handleChangeStage(token, body, req);
      case 'update':
        return await handleUpdate(token, body);
      case 'qualificar':
        return await handleQualificar(token, body);
      case 'list_tasks':
        return await handleListTasks(token, body);
      case 'decisor':
        return await handleDecisor(token, body);
      case 'espelhar': {
        // Só LÊ do HubSpot e grava no espelho do banco (0116): nada muda no CRM.
        // Base do espelhamento periódico e do reteste sem escrever em negócio real.
        const ids = (Array.isArray(body.deal_ids) ? body.deal_ids : [body.id_hubspot]).map((x) => trimOrNull(x)).filter(Boolean).slice(0, 20) as string[];
        const svc = serviceClient();
        const resultados = [];
        for (const id of ids) resultados.push({ id, ...(await espelharNegocio(token, svc, id, 'periodico')) });
        return json(200, { resultados });
      }
      case 'ler_negocio':
        return await handleLerNegocio(token, body);
      case 'search_deals':
        return await handleSearchDeals(token, body);
      case 'deal_names':
        return await handleDealNames(token, body);
      case 'contatos_do_negocio':
        return await handleContatosDoNegocio(token, body);
      case 'deal_stage':
        return await handleDealStage(token, body);
      case 'create_pin':
        return await handleCreatePin(token, body);
      case 'get_stages':
        return await handleGetStages(token);
      case 'create_note':
        return await handleCreateNote(token, body);
      case 'update_note':
        return await handleUpdateNote(token, body);
      case 'create_task':
        return await handleCreateTask(token, body);
      case 'update_task':
        return await handleUpdateTask(token, body);
      case 'create_meeting':
        return await handleCreateMeeting(token, body);
      case 'update_meeting':
        return await handleUpdateMeeting(token, body);
      default:
        return json(400, { error: `type nao suportado: ${type ?? '(vazio)'}` });
    }
  } catch (err) {
    console.error('[hubspot-sync] erro inesperado', type, err);
    return json(500, { error: 'Erro interno', detail: String(err) });
  }
  };

  // SÓ LEITURA (13/11/26): quem tem o papel 'view' vê os negócios e abre os cartões, mas não
  // altera. O RLS já barra a escrita nas tabelas; a mudança de etapa, a nota e a tarefa passam
  // por aqui, com o token do HubSpot, e esta função não olhava o papel.
  if (ESCRITAS_NO_NEGOCIO.has(type ?? '') && await ehSoLeitura(req)) {
    return json(403, { error: 'Seu acesso é só de leitura: você vê os negócios, mas não altera.' });
  }

  const resp = await rotear();

  // ESPELHO AO VIVO (0116): escreveu no negócio e deu certo? Relê o negócio (e as
  // tarefas/reuniões dele) e grava no banco, sem segurar esta resposta, para o
  // Cockpit do gestor ver a mudança na hora em vez de esperar o robô.
  if (resp.ok && ESCRITAS_NO_NEGOCIO.has(type ?? '')) {
    let dealId = trimOrNull(body.id_hubspot) ?? trimOrNull(body.deal_id);
    if (!dealId) {
      try { dealId = trimOrNull((await resp.clone().json())?.id_hubspot); } catch { /* sem corpo */ }
    }
    espelharDepois(token, serviceClient(), dealId);
  }
  return resp;
});
