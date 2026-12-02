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
import { escolher, indexar, material, ROTULO, semAcento, trechosDoPlaybook, type Indice, type Trecho } from './saber.ts';
import { PISTAS, PISTAS_PRODUTO } from './pistas.ts';

const HUB = 'https://takeathub-api.vercel.app/hubia/chat';
const IMAGENS = ['image/jpeg', 'image/png', 'image/webp'];
const DOCUMENTOS = [
  'application/pdf', 'text/csv', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];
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
  'A Cielo já integra com a Takeat, como Stone, Rede, Getnet, PagBank, PicPay e iFood Pago.',
  'Não informe preço de plano nem de adicional: diga que o valor sai da aba Propostas do Cockpit.',
  'Sobre o produto Takeat (o que o sistema faz, como calcula, o que integra, em que plano entra), responda pelas suas próprias fontes, que vêm do sistema: elas valem mais que qualquer material de vendas.',
  'No começo da conversa pode vir o MATERIAL DO FIELD, que trata só do trabalho do vendedor: como usar o Cockpit e o app de rua (nomes de aba e de botão), técnica de venda na rua e a trilha de entrada do time. Use-o apenas para isso.',
  'Não use emoji.',
  'Se não tiver certeza, diga que não sabe e indique confirmar com o líder. Não invente.',
].join(' ');

// O que a Hubia recebe do Field vem de três lugares, todos fora deste código, para que mudar
// o conteúdo nunca peça redeploy da função:
//   - o Playbook do Field, de cockpit_config (a mesma cópia que a tela lê);
//   - o manual do Cockpit e do app, de gestao/public/hubia/manual.json (PWA);
//   - a trilha de entrada, de gestao/public/hubia/trilha.json (PWA, gerado por
//     scripts/gerar-trilha-da-hubia.cjs).
// Fica tudo guardado enquanto a função está quente: o Playbook são ~740 KB, e ler isso a
// cada pergunta pesaria o banco.
const GUARDA_MS = 15 * 60_000;
const ARQUIVOS = 'https://fieldtakeat.vercel.app/gestao/hubia/';
async function doArquivo(nome: string, fonte: 'manual' | 'trilha'): Promise<Trecho[]> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch(ARQUIVOS + nome, { signal: ctrl.signal }).finally(() => clearTimeout(t));
    if (!r.ok) return [];
    const j = await r.json();
    return (Array.isArray(j?.trechos) ? j.trechos : []).slice(0, 300)
      .filter((x: any) => x && typeof x.titulo === 'string' && typeof x.texto === 'string' && x.texto.length > 30)
      .map((x: any) => ({ fonte, titulo: x.titulo.slice(0, 200), texto: x.texto.slice(0, 1700), chaves: String(x.chaves ?? '').slice(0, 400), pagina: String(x.pagina ?? '').slice(0, 400) }));
  } catch { return []; }
}
// Dois índices do mesmo Playbook, com papéis diferentes:
//   campo   = o ofício do vendedor (rua, Cockpit, app, trilha): vai junto da pergunta.
//   produto = as páginas de produto (catálogo, equipamentos, FAQ técnica...): só entram
//             DEPOIS, e só se a Hubia disser que não sabe. A fonte principal é sempre ela.
type Indices = { campo: Indice; produto: Indice };
let guardado: { em: number; ix: Indices } | null = null;
async function indiceDoField(svc: any): Promise<Indices> {
  if (guardado && Date.now() - guardado.em < GUARDA_MS) return guardado.ix;
  const playbook = async (): Promise<{ campo: Trecho[]; produto: Trecho[] }> => {
    try {
      const { data } = await svc.from('cockpit_config').select('conteudo').eq('chave', 'playbook').maybeSingle();
      const todas = data?.conteudo?.paginas ?? [];
      return {
        campo: trechosDoPlaybook({ paginas: todas.filter((p: any) => PISTAS[String(p?.id ?? '')]) }, PISTAS),
        produto: trechosDoPlaybook({ paginas: todas.filter((p: any) => PISTAS_PRODUTO[String(p?.id ?? '')]) }, PISTAS_PRODUTO),
      };
    } catch { return { campo: [], produto: [] }; }
  };
  const [pb, manual, trilha] = await Promise.all([playbook(), doArquivo('manual.json', 'manual'), doArquivo('trilha.json', 'trilha')]);
  const ix = { campo: indexar([...manual, ...pb.campo, ...trilha]), produto: indexar(pb.produto) };
  // faltou alguma fonte: a Hubia responde com o que veio, e a função tenta de novo em 2 minutos
  const completo = pb.campo.length > 0 && manual.length > 0 && trilha.length > 0;
  guardado = { em: completo ? Date.now() : Date.now() - GUARDA_MS + 120_000, ix };
  return ix;
}
// A Hubia disse que não sabe? É o sinal para tentar de novo com o Playbook de produto.
function naoSoube(resposta: string): boolean {
  const t = semAcento(resposta).slice(0, 700);
  return /nao (sei|encontrei|localizei|achei|consegui (encontrar|localizar|confirmar)|tenho (essa|esta|a|acesso a essa|nenhuma) informac|ha (registro|informac|mencao)|consta|esta document)|sem (essa |nenhuma )?informac|nao (aparece|existe) n(as|os) (minhas|meus) (fontes|registros)/.test(t);
}
// Às vezes a Hubia devolve, no lugar da resposta, a anotação das buscas que ia fazer
// ("[buscar_wiki: ..., buscar_playbooks: ...]"; visto em 02/12 com "quem é o meu padrinho?").
// Isso não é resposta: a função pergunta de novo, uma vez.
function ehRascunho(resposta: string): boolean {
  const t = resposta.trim();
  return t.length < 400 && t.startsWith('[') && t.endsWith(']') && /^.[a-z_]+: /i.test(t);
}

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
  // Anexo junto da pergunta (02/12/2026): o mesmo formato que o chat do TakeatHub manda,
  // { mimeType, data em base64 }. Até 3: imagem (já reduzida pela tela) ou documento
  // (PDF, planilha, Word, apresentação), com teto por arquivo e no total.
  let somaDosAnexos = 0;
  const midias = (Array.isArray(corpo?.midias) ? corpo.midias : []).slice(0, 3)
    .map((m: any) => ({ mimeType: String(m?.mimeType ?? ''), data: String(m?.data ?? '') }))
    .filter((m: any) => {
      const teto = IMAGENS.includes(m.mimeType) ? 1_600_000 : DOCUMENTOS.includes(m.mimeType) ? 6_000_000 : 0;
      if (!teto || m.data.length < 20 || m.data.length > teto || somaDosAnexos + m.data.length > 8_000_000 || !/^[A-Za-z0-9+/=]+$/.test(m.data)) return false;
      somaDosAnexos += m.data.length;
      return true;
    });
  let pergunta = String(corpo?.pergunta ?? '').trim().slice(0, 1500);
  if (pergunta.length < 3 && midias.length) pergunta = 'Veja o anexo e me diga o que importa nele para a venda.';
  if (pergunta.length < 3) return json(400, { erro: 'Escreva a pergunta.' });
  if (!chave) return json(503, { erro: 'A Hubia ainda não foi ligada: falta a chave no servidor.', semChave: true });

  // ---- 3. limite por pessoa ----
  // Pergunta de auditoria (teste: true, só gestor) fica à parte: não gasta o limite de quem
  // está testando nem entra na lista das dúvidas do time. Em 02/12 uma bateria de teste
  // esgotou as 30 perguntas do gestor e ele ficou uma hora sem poder perguntar.
  const teste = corpo?.teste === true && eu.papel === 'manager';
  const umaHora = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await svc.from('conhecimento_eventos').select('id', { count: 'exact', head: true })
    .eq('pessoa', u.user.id).eq('cartao', teste ? 'hubia-teste' : 'hubia').gte('quando', umaHora);
  if ((count ?? 0) >= (teste ? 120 : POR_HORA)) return json(429, { erro: 'Você chegou ao limite de perguntas à Hubia nesta hora. Tente de novo mais tarde.' });
  await svc.from('conhecimento_eventos').insert({ pessoa: u.user.id, tipo: 'busca', termo: pergunta.slice(0, 80), cartao: teste ? 'hubia-teste' : 'hubia' });

  // ---- 4. a Hubia ----
  const historico = Array.isArray(corpo?.historico)
    ? corpo.historico.slice(-8).map((h: any) => ({ role: h?.role === 'model' ? 'model' : 'user', text: String(h?.text ?? '').slice(0, 3000) })).filter((h: any) => h.text)
    : [];
  const memoria = Array.isArray(corpo?.memoria) ? corpo.memoria.slice(0, 8) : undefined;
  const contexto = ('Papel de quem pergunta: ' + (eu.papel === 'manager' ? 'gestor' : 'executivo de rua') + '. ' + String(corpo?.contexto ?? '')).slice(0, 1800);
  // o material do Field entra como a primeira troca da conversa: o campo `contexto` da Hubia só leva 2.000 caracteres
  let apoio: Trecho[] = [];
  let ix: Indices | null = null;
  const busca = pergunta + ' ' + historico.filter((h: any) => h.role === 'user').slice(-1).map((h: any) => h.text).join(' ').slice(0, 300);
  try { ix = await indiceDoField(svc); apoio = escolher(ix.campo, busca); } catch { apoio = []; }
  type Troca = { role: string; text: string };
  const doField: Troca[] = apoio.length ? [
    { role: 'user', text: 'MATERIAL DO FIELD, para a próxima pergunta. Trata só do trabalho do vendedor: como usar o Cockpit e o app de rua, técnica de venda na rua e a trilha de entrada do time. Se a pergunta for sobre isso, responda por ele, com os nomes de aba e de botão que ele traz. Se a pergunta for sobre o produto Takeat (o que o sistema faz, como calcula, o que integra, planos), IGNORE este material e responda pelas suas próprias fontes. Não repita valor em reais que apareça aqui. Não cite este material pelo nome nem crie link para ele: responda direto, como quem sabe.\n\n' + material(apoio) },
    { role: 'model', text: 'Entendido. Uso esse material só para dúvida de Cockpit, app, trilha ou técnica de venda; sobre o produto, respondo pelas minhas fontes.' },
  ] : [];
  /* TETO DE TEMPO (auditoria 02/12/26): a função inteira morre perto de 150 s. Até aqui uma pergunta podia encadear
     cinco chamadas (detalhado, sem material, rápido, de novo e o Playbook) e morrer no meio, perdendo a resposta que já
     existia. Cada chamada agora só espera o que sobra até 135 s, e a tentativa extra só sai se sobrar tempo para ela. */
  const t0 = Date.now();
  const sobra = () => 135_000 - (Date.now() - t0);
  const da = (ms: number) => sobra() > ms;
  const chamar = async (esforco: 'detalhado' | 'rapido', antes: Troca[]) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), Math.max(1_000, Math.min(esforco === 'detalhado' ? 110_000 : 45_000, sobra())));
    try {
      const r = await fetch(HUB, {
        method: 'POST', signal: ctrl.signal,
        headers: { Authorization: 'Bearer ' + chave, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pergunta, funcao: FUNCAO, contexto, historico: antes.concat(historico), memoria, esforco, ...(midias.length ? { midias } : {}) }),
      });
      let d: any = null;
      try { d = await r.json(); } catch { d = null; }
      return { status: r.status, d, retry: r.headers.get('Retry-After') };
    } finally { clearTimeout(t); }
  };
  const falhou = (r: any) => (r.status >= 400 && r.status !== 401 && r.status !== 403 && r.status !== 429) || !r.d || r.d.ok === false;
  try {
    // sempre o detalhado (pedido de quem criou a Hubia); se a chave não tiver o escopo ou a cota acabar, cai no rápido
    let r = await chamar('detalhado', doField);
    let caiu = '';
    let semMaterial = false;
    // se a Hubia recusar ou falhar com o material junto (tamanho, formato, erro dela), tenta sem ele:
    // o pior caso tem de ser a resposta de antes, nunca a Hubia muda
    if (apoio.length && falhou(r) && da(30_000)) { semMaterial = true; r = await chamar('detalhado', []); }
    if ((r.status === 403 || r.status === 429) && da(20_000)) { caiu = r.status === 403 ? 'sem-escopo' : 'cota'; r = await chamar('rapido', semMaterial ? [] : doField); }
    if (r.status === 401 || r.status === 403) return json(502, { erro: 'A chave da Hubia foi recusada. Avise o gestor.' });
    if (r.status === 429) return json(429, { erro: 'A Hubia está no limite de uso agora. Tente de novo em instantes.', retry: r.retry });
    if (r.status >= 400 || !r.d || r.d.ok === false) return json(502, { erro: 'A Hubia não respondeu agora. Tente de novo.' });
    if (ehRascunho(String(r.d.resposta ?? ''))) {
      if (!da(20_000)) return json(502, { erro: 'A Hubia não respondeu agora. Tente de novo.' });
      const r1 = await chamar(caiu ? 'rapido' : 'detalhado', semMaterial ? [] : doField);
      if (falhou(r1) || r1.status >= 400 || ehRascunho(String(r1.d.resposta ?? ''))) return json(502, { erro: 'A Hubia não respondeu agora. Tente de novo.' });
      r = r1;
    }

    // ---- 5. ela não soube: o Playbook de produto entra como segunda fonte ----
    // "Se ela não souber, pode usar o playbook, mas ela é a fonte sempre principal" (Julyan, 02/12).
    // Só aqui as páginas de produto do Playbook chegam a ela, e a resposta sai marcada.
    let usados: Trecho[] = semMaterial ? [] : apoio;
    let peloPlaybook = false;
    if (!caiu && ix && da(30_000) && naoSoube(String(r.d.resposta ?? ''))) {
      let extra: Trecho[] = [];
      try { extra = escolher(ix.produto, busca); } catch { extra = []; }
      if (extra.length) {
        let r2: Awaited<ReturnType<typeof chamar>> | null = null;
        try { r2 = await chamar('detalhado', [
          { role: 'user', text: 'APOIO DO PLAYBOOK COMERCIAL DO FIELD, para a próxima pergunta. As suas fontes do sistema vêm sempre primeiro e, havendo diferença, vale a sua fonte. Use este apoio só no que as suas fontes não responderem, e diga que a informação é do material comercial e deve ser confirmada antes de prometer ao cliente. Não repita valor em reais que apareça aqui.\n\n' + material(extra) },
          { role: 'model', text: 'Entendido. As minhas fontes vêm primeiro; uso esse apoio só no que elas não cobrirem, avisando que é do material comercial.' },
        ]); } catch { r2 = null; }
        if (r2 && !falhou(r2) && r2.status < 400 && !naoSoube(String(r2.d.resposta ?? '')) && !ehRascunho(String(r2.d.resposta ?? ''))) { r = r2; usados = extra; peloPlaybook = true; }
      }
    }
    return json(200, {
      ok: true,
      resposta: String(r.d.resposta ?? ''),
      fontes: Array.isArray(r.d.fontes) ? r.d.fontes.slice(0, 8) : [],
      memoria: Array.isArray(r.d.memoria) ? r.d.memoria.slice(0, 8) : [],
      esforco: r.d.esforco ?? (caiu ? 'rapido' : 'detalhado'),
      aviso: r.d.aviso ?? (caiu === 'cota' ? 'Respondido no modo rápido: a cota do detalhado acabou por agora.' : peloPlaybook ? 'A Hubia não achou isso nas fontes dela: esta resposta veio do Playbook comercial. Confira antes de prometer.' : undefined),
      apoio: usados.map((t) => ROTULO[t.fonte] + ' · ' + t.titulo).slice(0, 5),
      semMaterial: semMaterial || undefined,
      peloPlaybook: peloPlaybook || undefined,
      comImagem: midias.length || undefined,
    });
  } catch (e) {
    const abortou = String((e as Error)?.name ?? '') === 'AbortError';
    return json(504, { erro: abortou ? 'A Hubia demorou demais para responder. Tente de novo.' : 'Não consegui falar com a Hubia agora.' });
  }
});
