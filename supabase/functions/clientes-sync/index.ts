// Supabase Edge Function: clientes-sync (migration 0122)
//
// Os clientes da Takeat sempre sincronizados: a lista inteira (ativos, em risco e
// ex-clientes), a última comanda, o faturamento dos últimos meses e quem está em
// queda — para o executivo visitar. Substitui a hubspot-usage-sync, que estava parada
// desde 05/08 (agendamento sem credencial, propriedade desativada, etapas fixas erradas).
//
// Fonte: TODOS os negócios dos pipelines Onboarding e Sucesso do HubSpot, que o sistema
// da Takeat atualiza toda madrugada. Sem lista fechada de etapas: etapa nova entra como
// 'desconhecida' e a rodada avisa (clientes_takeat_rodadas.etapas_sem_classificacao).
//
// Chamada pelo pg_cron via public.invocar_clientes_sync (header x-cron-secret conferido
// por public.segredo_confere). verify_jwt DESLIGADO: quem chama é o banco, o segredo é
// a trava. Só LÊ do HubSpot; nada muda no CRM.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const HS = 'https://api.hubapi.com';
const PIPELINES = [
  { id: '87106112', nome: 'Onboarding' },
  { id: '87367429', nome: 'Sucesso' },
];

// Classificação decidida pelo Julyan (27/09/26). Onboarding inteiro é ativo.
const ETAPAS: Record<string, { rotulo: string; situacao: 'ativo' | 'em_risco' | 'ex' }> = {
  // Onboarding
  '162277290': { rotulo: 'Cliente Recebido', situacao: 'ativo' },
  '205372320': { rotulo: 'Setup', situacao: 'ativo' },
  '196627310': { rotulo: 'Ativação', situacao: 'ativo' },
  '175135768': { rotulo: 'Acompanhamento', situacao: 'ativo' },
  '162224696': { rotulo: 'Processo Pausado', situacao: 'ativo' },
  '1395758353': { rotulo: 'Risco (Onboarding)', situacao: 'ativo' },
  // Sucesso
  '171389297': { rotulo: 'Saudável', situacao: 'ativo' },
  '162508352': { rotulo: 'Risco', situacao: 'ativo' },
  '162579091': { rotulo: 'Engajamento', situacao: 'ativo' },
  '162579092': { rotulo: 'Integração', situacao: 'ativo' },
  // 24/11/26: etapa nova do HubSpot; sem ela 150 clientes vivos caíam em 'desconhecida'.
  '1481812601': { rotulo: 'Acompanhamento 90D', situacao: 'ativo' },
  // 24/11/26: os três rótulos abaixo passam a ser os do HubSpot (o id e a situação não mudam).
  '162579097': { rotulo: 'Pré - Churn', situacao: 'em_risco' },
  '1308818229': { rotulo: 'Pré-Cancelamento', situacao: 'em_risco' },
  '171389298': { rotulo: 'Pausado', situacao: 'em_risco' },
  '1122729590': { rotulo: 'Churn', situacao: 'ex' },
  '1154518702': { rotulo: 'Estorno - Comercial', situacao: 'ex' },
};

const PROPS = [
  'dealname', 'dealstage', 'pipeline', 'hubspot_owner_id', 'hs_lastmodifieddate',
  'data_ultima_comanda', 'data_ultima_comanda_takeat', 'data_ultima_comanda_integracoes',
  'numero_de_comandas_ate_o_momento_number',
  'faturamento_0_mes', 'faturamento_a', 'faturamento_b', 'faturamento_c', 'variacao_faturamento',
  'data_solicitacao_cancelamento', 'data_ultimo_caixa_fechado', 'data_ultima_cobranca_recebida',
  'cnpj_cpf', 'celular', 'logradouro', 'numero', 'bairro', 'cidade', 'estado', 'cep', 'latitude', 'longitude',
  // 0221: por que o cliente saiu (N1 macro, N2 micro, N3 observação e o setor de origem do cancelamento)
  'n1___motivo_macro', 'n2___motivo_micro', 'observacoes___cancelamento', 'etapa_de_cancelamento',
  // 0254: o plano contratado e a assinatura, para o executivo ver no cartão do cliente antes da visita
  'pacote_contratado', 'periodo_contratado',
  // 24/11/26 (0277): quanto o cliente paga (MRR do contrato no negócio).
  'mrr',
];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const txt = (v: unknown) => { const s = v == null ? '' : String(v).trim(); return s ? s : null; };
const num = (v: unknown) => { const s = txt(v); if (s == null) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const int = (v: unknown) => { const n = num(v); return n == null ? null : Math.trunc(n); };
// Data do HubSpot: 'AAAA-MM-DD' ou epoch em ms. Devolve 'AAAA-MM-DD' (o dia que o HubSpot mostra).
function dia(v: unknown): string | null {
  const s = txt(v); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = /^-?\d+$/.test(s) ? Number(s) : Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}
function coord(v: unknown, lim: number): number | null {
  const n = num(v); return n != null && n !== 0 && Math.abs(n) <= lim ? n : null;
}

async function buscar(token: string, body: unknown) {
  for (let t = 0; t < 5; t++) {
    const r = await fetch(`${HS}/crm/v3/objects/deals/search`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (r.ok) return await r.json();
    if (r.status === 429 || r.status >= 500) { await sleep(Math.min(2000 * 2 ** t, 30000)); continue; }
    throw new Error(`HubSpot ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  throw new Error('HubSpot: limite de tentativas');
}

// ── O MÊS DO FATURAMENTO (0309, 08/12/26) ─────────────────────────────────────────
// faturamento_a é o faturamento do mês ANTERIOR à última troca do número (o sistema da
// Takeat só troca nos dias 1 e 2). Quem saiu congela no mês antes da saída. A troca do
// dia a dia a gravar_clientes_takeat percebe sozinha; aqui só se busca, no histórico da
// propriedade no HubSpot, a data de quem ainda não tem mês (congelado antes de 27/09 ou
// negócio novo). Até HIST_POR_RODADA negócios por rodada, em lotes de 50 (o limite da
// batch/read com histórico). Só leitura.
const HIST_POR_RODADA = 500; // a rodada leva ~90 s de 150; 10 lotes somam ~10 s
const diaSP = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));
/** 'AAAA-MM-01' do mês anterior ao do dia dado. */
function mesAnterior(diaISO: string): string {
  const [a, m] = diaISO.split('-').map(Number);
  return m === 1 ? `${a - 1}-12-01` : `${a}-${String(m - 1).padStart(2, '0')}-01`;
}
type Hist = { value?: string | null; timestamp?: string };
/** Quando o valor atual foi gravado: anda do mais novo para trás enquanto o valor é o mesmo. */
export function refDoHistorico(h: Hist[] | undefined): string | null {
  if (!h || !h.length) return null;
  const ord = [...h].sort((x, y) => Date.parse(String(y.timestamp)) - Date.parse(String(x.timestamp)));
  const atual = ord[0].value ?? null;
  let k = 0;
  while (k + 1 < ord.length && (ord[k + 1].value ?? null) === atual) k++;
  const ms = Date.parse(String(ord[k].timestamp));
  return Number.isFinite(ms) ? mesAnterior(diaSP(ms)) : null;
}
async function refsPeloHistorico(token: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const body = JSON.stringify({ inputs: ids.slice(i, i + 50).map((id) => ({ id })), properties: ['faturamento_a'], propertiesWithHistory: ['faturamento_a'] });
    for (let t = 0; t < 5; t++) {
      const r = await fetch(`${HS}/crm/v3/objects/deals/batch/read`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body,
      });
      if (r.ok) {
        const d = await r.json();
        for (const x of d.results ?? []) {
          const ref = refDoHistorico(x.propertiesWithHistory?.faturamento_a);
          if (ref) out.set(String(x.id), ref);
        }
        break;
      }
      if (r.status === 429 || r.status >= 500) { await sleep(Math.min(2000 * 2 ** t, 30000)); continue; }
      throw new Error(`HubSpot histórico ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }
    await sleep(350);
  }
  return out;
}

// ── CLIENTE SEM PINO GANHA PINO (27/09/26, Julyan: "pode seguir") ────────────────
// 246 clientes ativos não estavam no mapa: não dá para visitar o que não se vê. Cada
// rodada cria até PINOS_POR_RODADA pinos: coordenada do HubSpot se houver; senão o
// endereço no Google Geocoding (~R$ 0,03 cada, uma vez só). Sem endereço que o Google
// ache, fica sem pino e tenta de novo na rodada seguinte. O pino nasce 'cliente',
// ligado ao negócio (id_hubspot), dono = executivo do território (0125), criado pelo
// mesmo usuário RPA do webhook do HubSpot.
const PINOS_POR_RODADA = 80;
const USUARIO_RPA = 'be747e54-0ceb-45ee-bf1a-4398cdc9e6a0';

async function localizar(chave: string, c: Record<string, unknown>) {
  const endereco = [[c.numero, c.logradouro].filter(Boolean).join(' '), c.bairro, c.cidade, c.estado, c.cep, 'Brasil']
    .map((x) => (x == null ? '' : String(x).trim())).filter(Boolean).join(', ');
  if (!c.logradouro && !c.cep) return null;
  const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(endereco)}&region=br&language=pt-BR&key=${chave}`);
  const d = await r.json().catch(() => null);
  const hit = d?.status === 'OK' ? d.results?.[0] : null;
  const loc = hit?.geometry?.location;
  if (!loc || typeof loc.lat !== 'number') return null;
  const tipo = String(hit.geometry?.location_type ?? '');
  return { lat: loc.lat as number, lng: loc.lng as number, aproximado: !(tipo === 'ROOFTOP' || tipo === 'RANGE_INTERPOLATED') };
}

async function criarPinosQueFaltam(svc: ReturnType<typeof createClient>) {
  const chave = Deno.env.get('GOOGLE_GEOCODING_API_KEY') ?? '';
  const { data: faltam } = await svc.from('clientes_takeat')
    .select('deal_id, nome, cnpj, celular, logradouro, numero, bairro, cidade, estado, cep, latitude, longitude, executivo_owner_id')
    .is('client_id', null).in('situacao', ['ativo', 'em_risco']).limit(PINOS_POR_RODADA);
  let criados = 0, semEndereco = 0, ligados = 0;
  for (const c of faltam ?? []) {
    // Já existe pino deste negócio (arquivado ou criado agora por outro caminho)? Não duplica.
    const { data: ja } = await svc.from('clients').select('id').eq('id_hubspot', c.deal_id).limit(1);
    if (ja && ja.length) continue;
    // O PINO DO EXECUTIVO NA MESMA CIDADE (0251, 05/11/26), ANTES de geocodificar. O endereço no
    // Google caiu a 9 km do Escritório Bar & Botequim, e a regra de 1 km abaixo não ligava: o Marco
    // abria o pino errado dentro do restaurante. Nome igual + cidade igual + posição marcada pelo
    // executivo (check-in, mapa, endereço digitado) já é o restaurante, a qualquer distância.
    const { data: doExecutivo } = await svc.rpc('pino_do_executivo_na_cidade', { p_nome: String(c.nome ?? ''), p_cidade: String(c.cidade ?? '') });
    if (doExecutivo) {
      const { error: eLiga } = await svc.from('clientes_takeat').update({ client_id: doExecutivo }).eq('deal_id', c.deal_id);
      if (eLiga) console.warn('[clientes-sync] ligar pela cidade', c.deal_id, eLiga.message); else ligados++;
      continue;
    }
    let geo = c.latitude != null && c.longitude != null ? { lat: c.latitude, lng: c.longitude, aproximado: true } : null;
    if (!geo && chave) geo = await localizar(chave, c);
    if (!geo) { semEndereco++; continue; }
    const nome = String(c.nome ?? '').trim() || 'Cliente Takeat';
    // O MESMO RESTAURANTE JÁ TEM PINO (0187, 09/10/26)? O pino do executivo está ligado ao
    // negócio de Field Sales, não ao de Onboarding/Sucesso, e o id_hubspot acima não o acha.
    // Criar outro deixou o Mesma Turma com dois pinos, o do robô a 424 m do lugar, e o check-in
    // do Marco "sem prova". Liga ao que existe; gravar_clientes_takeat mantém a ligação.
    const { data: gemeo } = await svc.rpc('pino_existente_do_cliente', { p_nome: nome, p_lat: geo.lat, p_lng: geo.lng });
    if (gemeo) {
      const { error: eLiga } = await svc.from('clientes_takeat').update({ client_id: gemeo }).eq('deal_id', c.deal_id);
      if (eLiga) console.warn('[clientes-sync] ligar', c.deal_id, eLiga.message); else ligados++;
      continue;
    }
    const { error } = await svc.from('clients').insert({
      nome, empresa: nome, status: 'cliente', origem: 'api', tags: ['clientes_sync'],
      id_hubspot: c.deal_id, telefone: c.celular, endereco: c.logradouro, numero: c.numero, bairro: c.bairro,
      cidade: c.cidade, estado: c.estado, cep: c.cep, latitude: geo.lat, longitude: geo.lng,
      geo_source: c.latitude != null ? 'hubspot' : 'google', geo_approximate: geo.aproximado,
      vendedor_id_hubspot: c.executivo_owner_id, created_by: USUARIO_RPA, updated_by: USUARIO_RPA,
    });
    if (error) { console.warn('[clientes-sync] pino', c.deal_id, error.message); continue; }
    criados++;
  }
  return { criados, semEndereco, ligados };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });
  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: ok } = await svc.rpc('segredo_confere', { p_nome: 'clientes_sync', p_valor: req.headers.get('x-cron-secret') ?? '' });
  if (ok !== true) return json(403, { error: 'segredo' });
  const token = Deno.env.get('HUBSPOT_TOKEN_USAGE') ?? Deno.env.get('HUBSPOT_TOKEN');
  if (!token) return json(503, { error: 'sem HUBSPOT_TOKEN' });

  const inicio = Date.now();
  const linhas: Record<string, unknown>[] = [];
  const semClassificacao: Record<string, number> = {};
  let erro: string | null = null;
  try {
    for (const p of PIPELINES) {
      let after: string | undefined;
      for (let pagina = 0; pagina < 100; pagina++) {
        const res = await buscar(token, {
          filterGroups: [{ filters: [{ propertyName: 'pipeline', operator: 'EQ', value: p.id }] }],
          properties: PROPS,
          sorts: [{ propertyName: 'hs_object_id', direction: 'ASCENDING' }],
          limit: 100,
          ...(after ? { after } : {}),
        });
        for (const d of res.results ?? []) {
          const q = d.properties ?? {};
          const etapaId = String(q.dealstage ?? '');
          const cls = ETAPAS[etapaId];
          if (!cls) semClassificacao[etapaId] = (semClassificacao[etapaId] ?? 0) + 1;
          linhas.push({
            deal_id: String(d.id), nome: txt(q.dealname), pipeline: p.nome, etapa_id: etapaId,
            etapa: cls?.rotulo ?? etapaId, situacao: cls?.situacao ?? 'desconhecida',
            dono_cs_owner_id: txt(q.hubspot_owner_id),
            ultima_comanda: dia(q.data_ultima_comanda), ultima_comanda_takeat: dia(q.data_ultima_comanda_takeat),
            ultima_comanda_integracoes: dia(q.data_ultima_comanda_integracoes),
            comandas_total: int(q.numero_de_comandas_ate_o_momento_number),
            faturamento_mes0: num(q.faturamento_0_mes), faturamento_mes1: num(q.faturamento_a),
            faturamento_mes2: num(q.faturamento_b), faturamento_mes3: num(q.faturamento_c),
            variacao_bimestre: num(q.variacao_faturamento),
            cancelamento_pedido: dia(q.data_solicitacao_cancelamento), ultimo_caixa: dia(q.data_ultimo_caixa_fechado),
            ultima_cobranca: dia(q.data_ultima_cobranca_recebida),
            cnpj: txt(q.cnpj_cpf), celular: txt(q.celular), logradouro: txt(q.logradouro), numero: txt(q.numero),
            bairro: txt(q.bairro), cidade: txt(q.cidade), estado: txt(q.estado), cep: txt(q.cep),
            latitude: coord(q.latitude, 90), longitude: coord(q.longitude, 180),
            hs_modificado_em: txt(q.hs_lastmodifieddate),
            churn_motivo_macro: txt(q.n1___motivo_macro), churn_motivo_micro: txt(q.n2___motivo_micro),
            churn_motivo_texto: txt(q.observacoes___cancelamento), churn_setor: txt(q.etapa_de_cancelamento),
            plano: txt(q.pacote_contratado), assinatura: txt(q.periodo_contratado),
            mrr: num(q.mrr),
          });
        }
        after = res.paging?.next?.after;
        if (!after) break;
        await sleep(350); // divide o limite da Search API com os outros fluxos do portal
      }
    }
  } catch (e) {
    erro = String((e as Error).message ?? e);
  }

  // 0309: o mês do faturamento de quem ainda não tem (falha aqui não derruba a rodada).
  let refsHistorico = 0;
  if (!erro) {
    try {
      const { data: semRef } = await svc.from('clientes_takeat').select('deal_id')
        .is('faturamento_ref', null).not('faturamento_mes1', 'is', null).limit(HIST_POR_RODADA);
      const comValor = new Set(linhas.filter((l) => l.faturamento_mes1 != null).map((l) => String(l.deal_id)));
      const ids = (semRef ?? []).map((x) => String(x.deal_id)).filter((id) => comValor.has(id));
      const refs = await refsPeloHistorico(token, ids);
      for (const l of linhas) { const r = refs.get(String(l.deal_id)); if (r) l.faturamento_ref = r; }
      refsHistorico = refs.size;
    } catch (e) { console.warn('[clientes-sync] mês do faturamento', (e as Error).message); }
  }

  // Uma rodada que falhou no meio NÃO grava pela metade: a lista fica a de ontem, e a
  // rodada registra o erro. Melhor dado de ontem inteiro que dado de hoje pela metade.
  let pinos = 0;
  if (!erro) {
    const unicos = [...new Map(linhas.map((l) => [l.deal_id, l])).values()];
    for (let i = 0; i < unicos.length; i += 500) {
      const { data, error } = await svc.rpc('gravar_clientes_takeat', { p_rows: unicos.slice(i, i + 500) });
      if (error) { erro = `gravação do lote ${i / 500 + 1}: ${error.message}`; break; }
      pinos += Number(data ?? 0);
    }
  }
  // Pinos novos entram no mapa já nesta rodada; o vínculo client_id se acerta na próxima
  // gravação (a subconsulta por id_hubspot em gravar_clientes_takeat).
  let pinosNovos: { criados: number; semEndereco: number; ligados: number } | null = null;
  if (!erro) {
    try { pinosNovos = await criarPinosQueFaltam(svc); } catch (e) { console.warn('[clientes-sync] pinos novos', (e as Error).message); }
  }
  const porSituacao = linhas.reduce((a: Record<string, number>, l) => { const s = String(l.situacao); a[s] = (a[s] ?? 0) + 1; return a; }, {});
  const resumo = {
    negocios: linhas.length, pinos, por_situacao: { ...porSituacao, ...(pinosNovos ? { pinos_criados: pinosNovos.criados, sem_endereco: pinosNovos.semEndereco, pinos_ligados: pinosNovos.ligados } : {}), faturamento_mes_pelo_historico: refsHistorico },
    etapas_sem_classificacao: Object.keys(semClassificacao).length ? semClassificacao : null,
    erro, duracao_ms: Date.now() - inicio,
  };
  await svc.from('clientes_takeat_rodadas').insert(resumo);
  return json(erro ? 500 : 200, resumo);
});
