// Supabase Edge Function: hubia
//
// A PONTE ENTRE O COCKPIT E A HUBIA (01/12/2026). A Hubia é a IA do TakeatHub, que
// conhece a wiki, a FAQ, as regras e os dados das lojas. O Tira-dúvida do Cockpit
// manda a pergunta para cá; esta função confere quem pede, acrescenta o papel
// ("apoio ao time de vendas de rua") e repassa a POST /hubia/chat.
//
// POR QUE EXISTE: a chave da API (takeathub_live_…) é um segredo e não pode ir para
// o navegador. Ela vive só aqui, no segredo TAKEATHUB_API_KEY.
//
// FAIL-CLOSED: sem sessão válida ou sem cadastro ativo em equipe_cockpit, nada sai.
// A Hubia só lê: não grava nem executa nada. Esta função também não grava no CRM;
// só registra a pergunta em conhecimento_eventos (a lista das dúvidas do time).

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const HUB = 'https://takeathub-api.vercel.app/hubia/chat';
const POR_HORA = 30; // perguntas por pessoa, por hora: a Hubia custa IA e o detalhado tem cota
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'private, no-store',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// O papel fixo que a Hubia assume no Cockpit. Os fatos abaixo foram confirmados pelo
// gestor de Field Sales em 01/12/2026 e valem acima do que estiver escrito em outra fonte.
const FUNCAO = [
  'Você apoia o time de Field Sales da Takeat: executivos que vendem de porta em porta, na rua, para donos de restaurante.',
  'Quem pergunta é um executivo de vendas, em geral no celular, na frente do cliente ou saindo de uma visita.',
  'Responda curto e direto, em português do Brasil: a resposta em uma a três frases, depois, se ajudar, até três pontos, e quando couber uma fala pronta para dizer ao dono.',
  'Fatos do Field Sales que valem sempre: a Takeat entrega o sistema completo em até 7 dias, contados do pacote completo (cadastro, cardápio e, se contratou, o fiscal), e nunca se promete para o mesmo dia.',
  'A Takeat não vende equipamento: computador, impressora, tablet, maquininha e totem são do cliente. No Totem, o que vai junto na venda é o SiTef, o TEF que faz o pagamento.',
  'Não há fidelidade nem multa de cancelamento. Desconto só pelo prazo do plano (trimestral, semestral, anual).',
  'Sem internet, só o PDV segue funcionando, com a operação local configurada, e sincroniza quando a conexão volta: não prometa a operação inteira sem internet.',
  'A conciliação bancária é por importação de arquivo OFX, não por conexão automática com o banco. O alerta de lucro ou prejuízo por prato em tempo real é do Plano Inovação.',
  'Não informe preço de plano nem de adicional: diga que o valor sai da aba Propostas do Cockpit.',
  'Se não tiver certeza, diga que não sabe e indique confirmar com o líder. Não invente.',
].join(' ');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { erro: 'Método não permitido' });

  const chave = Deno.env.get('TAKEATHUB_API_KEY') ?? '';
  const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // ---- 1. quem está chamando ----
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { erro: 'Sem sessão. Faça login de novo.' });
  const { data: u, error: erroUser } = await svc.auth.getUser(token);
  if (erroUser || !u?.user) return json(401, { erro: 'Sessão inválida ou expirada. Faça login de novo.' });
  const { data: eu } = await svc.from('equipe_cockpit').select('papel, nome').eq('profile_id', u.user.id).eq('ativo', true).maybeSingle();
  if (!eu) return json(403, { erro: 'Seu login não está na equipe do Cockpit.' });

  // ---- 2. a pergunta ----
  let corpo: any = {};
  try { corpo = await req.json(); } catch { return json(400, { erro: 'Corpo inválido.' }); }
  const pergunta = String(corpo?.pergunta ?? '').trim().slice(0, 1500);
  if (pergunta.length < 3) return json(400, { erro: 'Escreva a pergunta.' });
  if (!chave) return json(503, { erro: 'A Hubia ainda não foi ligada: falta a chave no servidor.', semChave: true });

  // ---- 3. limite por pessoa ----
  const umaHora = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await svc.from('conhecimento_eventos').select('id', { count: 'exact', head: true })
    .eq('pessoa', u.user.id).eq('cartao', 'hubia').gte('quando', umaHora);
  if ((count ?? 0) >= POR_HORA) return json(429, { erro: 'Você chegou ao limite de perguntas à Hubia nesta hora. Tente de novo mais tarde.' });
  await svc.from('conhecimento_eventos').insert({ pessoa: u.user.id, tipo: 'busca', termo: pergunta.slice(0, 80), cartao: 'hubia' });

  // ---- 4. a Hubia ----
  const historico = Array.isArray(corpo?.historico)
    ? corpo.historico.slice(-8).map((h: any) => ({ role: h?.role === 'model' ? 'model' : 'user', text: String(h?.text ?? '').slice(0, 3000) })).filter((h: any) => h.text)
    : [];
  const memoria = Array.isArray(corpo?.memoria) ? corpo.memoria.slice(0, 8) : undefined;
  const contexto = ('Papel de quem pergunta: ' + (eu.papel === 'manager' ? 'gestor' : 'executivo de rua') + '. ' + String(corpo?.contexto ?? '')).slice(0, 1800);
  const chamar = async (esforco: 'detalhado' | 'rapido') => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), esforco === 'detalhado' ? 110_000 : 45_000);
    try {
      const r = await fetch(HUB, {
        method: 'POST', signal: ctrl.signal,
        headers: { Authorization: 'Bearer ' + chave, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pergunta, funcao: FUNCAO, contexto, historico, memoria, esforco }),
      });
      let d: any = null;
      try { d = await r.json(); } catch { d = null; }
      return { status: r.status, d, retry: r.headers.get('Retry-After') };
    } finally { clearTimeout(t); }
  };
  try {
    // sempre o detalhado (pedido de quem criou a Hubia); se a chave não tiver o escopo ou a cota acabar, cai no rápido
    let r = await chamar('detalhado');
    let caiu = '';
    if (r.status === 403 || r.status === 429) { caiu = r.status === 403 ? 'sem-escopo' : 'cota'; r = await chamar('rapido'); }
    if (r.status === 401 || r.status === 403) return json(502, { erro: 'A chave da Hubia foi recusada. Avise o gestor.' });
    if (r.status === 429) return json(429, { erro: 'A Hubia está no limite de uso agora. Tente de novo em instantes.', retry: r.retry });
    if (r.status >= 400 || !r.d || r.d.ok === false) return json(502, { erro: 'A Hubia não respondeu agora. Tente de novo.' });
    return json(200, {
      ok: true,
      resposta: String(r.d.resposta ?? ''),
      fontes: Array.isArray(r.d.fontes) ? r.d.fontes.slice(0, 8) : [],
      memoria: Array.isArray(r.d.memoria) ? r.d.memoria.slice(0, 8) : [],
      esforco: r.d.esforco ?? (caiu ? 'rapido' : 'detalhado'),
      aviso: r.d.aviso ?? (caiu === 'cota' ? 'Respondido no modo rápido: a cota do detalhado acabou por agora.' : undefined),
    });
  } catch (e) {
    const abortou = String((e as Error)?.name ?? '') === 'AbortError';
    return json(504, { erro: abortou ? 'A Hubia demorou demais para responder. Tente de novo.' : 'Não consegui falar com a Hubia agora.' });
  }
});
