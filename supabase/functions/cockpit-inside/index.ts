// cockpit-inside — a ÁREA INSIDE do Cockpit, em teste (11/12/2026).
//
// O Julyan pediu "a aba de inside só no meu login pra ir testando, com o Caio Caiado de
// referência". A /gestao troca fetch('/api/inside') por esta função (scripts/importar-cockpit.cjs).
//
// - SÓ LÊ o HubSpot. Nenhuma escrita sai daqui.
// - O corte é AQUI, não na tela: só quem está em LIBERADOS recebe dado (403 para o resto,
//   antes de qualquer leitura). A tela tem a mesma lista só para esconder o botão.
// - A conta mora no Cockpit, num lugar só: lib/inside.mjs, importado do GitHub num commit
//   FIXO (o mesmo padrão "pino" da cockpit-api). Mudou a conta? Novo commit lá, troca o sha aqui.
//   A suíte dela é scripts/testar-inside.js, no cockpit-unificado.
// - verify_jwt desligado na publicação: a sessão é conferida no código (401 sem ela).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { diaDoCloser } from 'https://raw.githubusercontent.com/julyanrib/cockpit-unificado/0219a9ff26be6f6ecd0abc5b7a00b115a81ec7b3/lib/inside.mjs';

const LIBERADOS = ['outbound@takeat.app', 'julyan.takeat@gmail.com'];
const REFERENCIA = '92669210'; // Caio Caiado, closer do Inside

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'private, no-store',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// 5 min por dono (429 em 11/12: a cota de busca do HubSpot é da conta inteira); Atualizar pede fresco=1
const CACHE: Record<string, { em: number; dados: Record<string, unknown> }> = {};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'GET') return json(405, { erro: 'Só leitura.' });

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { erro: 'Sem sessão. Faça login de novo.' });
  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: u, error } = await svc.auth.getUser(token);
  if (error || !u?.user) return json(401, { erro: 'Sessão inválida ou expirada. Faça login de novo.' });
  const email = String(u.user.email ?? '').toLowerCase();
  if (!LIBERADOS.includes(email)) return json(403, { erro: 'A área Inside ainda está em teste.' });

  const hsToken = Deno.env.get('HUBSPOT_TOKEN');
  if (!hsToken) return json(503, { erro: 'Servidor sem HUBSPOT_TOKEN.' });

  const url = new URL(req.url);
  const owner = /^\d+$/.test(url.searchParams.get('owner') ?? '') ? url.searchParams.get('owner')! : REFERENCIA;
  const guardado = CACHE[owner];
  if (guardado && Date.now() - guardado.em < 300000 && url.searchParams.get('fresco') !== '1') {
    return json(200, { ok: true, cache: true, ...guardado.dados });
  }

  const hsSearch = async (tipo: string, body: unknown) => {
    const r = await fetch('https://api.hubapi.com/crm/v3/objects/' + tipo + '/search', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + hsToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('HubSpot ' + tipo + ' respondeu ' + r.status);
    return r.json();
  };
  const hsGet = async (caminho: string) => {
    const r = await fetch('https://api.hubapi.com' + caminho, { headers: { Authorization: 'Bearer ' + hsToken } });
    if (!r.ok) throw new Error('HubSpot ' + r.status);
    return r.json();
  };

  try {
    const dados = await diaDoCloser(hsSearch, hsGet, owner, Date.now());
    dados.medidoEm = new Date().toISOString();
    CACHE[owner] = { em: Date.now(), dados };
    return json(200, { ok: true, ...dados });
  } catch (e) {
    return json(502, { erro: 'Não foi possível ler o HubSpot agora: ' + String((e as Error).message || e) });
  }
});
