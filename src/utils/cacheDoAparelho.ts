// O QUE O APP JÁ SABIA AO FECHAR, ELE MOSTRA AO ABRIR (03/12/26, Julyan: "quero tudo instantâneo").
//
// Medido na abertura: a casca aparece em 0,3 s, mas o Hoje, o placar e o plano esperavam a rede (a fila de
// tarefas leva 1,8 s, com o banco em Oregon). Em toda abertura o executivo via a tela vazia primeiro.
// Agora as consultas da lista abaixo ficam guardadas no aparelho: ao abrir, a tela já nasce com o que estava
// lá da última vez e a rede atualiza por trás, como sempre atualizou (o dado restaurado entra como "velho",
// então toda consulta busca de novo ao montar).
//
// Três travas, para nunca mostrar número errado:
//   · só o MESMO DIA (Brasília): o "3 de 6" de ontem não aparece hoje nem por um segundo;
//   · só a MESMA PESSOA: a cópia leva o id de quem estava logado e só volta para ele;
//   · só JSON puro: consulta que devolve Map, Set ou Date não é guardada (voltaria quebrada).
// `clients` fica de fora (é grande, e o mapa já tem o caminho dele) e `fila_tarefas` também (já tem a cópia dela em dadosDaFila.ts).
import type { QueryClient } from '@tanstack/react-query';

export const CHAVE_CACHE = 'takeat-cache-consultas';
const CHAVE_PERFIL = 'takeat-perfil';
const TETO_BYTES = 1_500_000;
const TETO_POR_ITEM = 400_000;
const GUARDADAS = new Set([
  'fila_feitas', 'dia_v3', 'desenvolvimento_quadro', 'field_routes', 'field_route_stops',
  'plano_semana_fila', 'tarefas_crm', 'meu_dia', 'minha_daily', 'placar_da_semana', 'ranking_executivo',
  'comunicados_nao_lidos', 'client_meetings', 'abertura-dos-leads', 'etapa-de-para',
]);
/* O QUE QUASE NÃO MUDA VOLTA COM A HORA REAL (03/12/26): a data de abertura dos CNPJs (a Casa dos Dados roda uma
   vez por semana) e a tabela de etapas. Restauradas como "velhas" elas eram relidas em toda abertura: só a
   primeira são 4 páginas de mil linhas, as chamadas mais lentas da largada (0,9 a 1,2 s cada, medido). Com a
   hora real, o prazo de validade de cada consulta decide, e reabrir o app no mesmo dia não as busca de novo. */
const ESTAVEIS = new Set(['abertura-dos-leads', 'etapa-de-para']);

type Item = { k: unknown[]; d: unknown; t: number };
type Copia = { uid: string; dia: string; itens: Item[] };

export const diaDeBrasilia = (quando: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(quando);

/** só o que o JSON devolve igual: nada de Map, Set, Date, função ou undefined no meio */
export function ehJsonPuro(v: unknown, orcamento = { nos: 60_000 }): boolean {
  if (--orcamento.nos < 0) return false;
  if (v === null) return true;
  const t = typeof v;
  if (t === 'string' || t === 'boolean') return true;
  if (t === 'number') return Number.isFinite(v as number);
  if (t !== 'object') return false;
  if (Array.isArray(v)) return v.every((x) => ehJsonPuro(x, orcamento));
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  for (const x of Object.values(v as Record<string, unknown>)) {
    // undefined em campo de objeto some no JSON e volta como ausente: aceitável, é o que o banco devolveria
    if (x !== undefined && !ehJsonPuro(x, orcamento)) return false;
  }
  return true;
}

type Guarda = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
const guardaDoNavegador = (): Guarda | null => {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null; } catch { return null; }
};
const quemEstaLogado = (g: Guarda): string | null => {
  try { const p = JSON.parse(g.getItem(CHAVE_PERFIL) ?? 'null'); return p && typeof p.id === 'string' ? p.id : null; } catch { return null; }
};

/** Põe de volta no cliente de consultas o que foi guardado hoje por esta pessoa. Devolve quantas voltaram. */
export function restaurarConsultas(qc: QueryClient, g: Guarda | null = guardaDoNavegador(), agora: Date = new Date()): number {
  if (!g) return 0;
  try {
    const uid = quemEstaLogado(g);
    const c = JSON.parse(g.getItem(CHAVE_CACHE) ?? 'null') as Copia | null;
    if (!uid || !c || c.uid !== uid || c.dia !== diaDeBrasilia(agora) || !Array.isArray(c.itens)) return 0;
    let n = 0;
    // "velho" de propósito: toda consulta restaurada busca de novo ao montar, como buscava antes
    const velho = agora.getTime() - 60 * 60_000;
    for (const i of c.itens) {
      if (!Array.isArray(i.k) || !GUARDADAS.has(String(i.k[0])) || i.d === undefined) continue;
      if (qc.getQueryData(i.k) !== undefined) continue;
      const real = Number(i.t) || velho;
      qc.setQueryData(i.k, i.d, { updatedAt: ESTAVEIS.has(String(i.k[0])) ? Math.min(real, agora.getTime()) : Math.min(real, velho) });
      n++;
    }
    return n;
  } catch { return 0; }
}

/** Grava a cópia do que está em memória agora. Sem ninguém logado, apaga. Devolve quantas consultas guardou. */
export function guardarConsultas(qc: QueryClient, g: Guarda | null = guardaDoNavegador(), agora: Date = new Date()): number {
  if (!g) return 0;
  try {
    const uid = quemEstaLogado(g);
    if (!uid) { g.removeItem(CHAVE_CACHE); return 0; }
    const hoje = diaDeBrasilia(agora);
    const itens: Array<Item & { peso: number }> = [];
    for (const q of qc.getQueryCache().getAll()) {
      const k = q.queryKey as unknown[];
      if (!GUARDADAS.has(String(k[0])) || q.state.status !== 'success' || q.state.data === undefined) continue;
      // só o que é de hoje: consulta que ficou na memória desde ontem (app aberto na virada) não é guardada
      if (diaDeBrasilia(new Date(q.state.dataUpdatedAt)) !== hoje) continue;
      if (!ehJsonPuro(k) || !ehJsonPuro(q.state.data)) continue;
      const peso = JSON.stringify(q.state.data).length;
      if (peso > TETO_POR_ITEM) continue;
      itens.push({ k, d: q.state.data, t: q.state.dataUpdatedAt, peso });
    }
    // os mais novos primeiro; corta no teto para não encher o armazenamento do aparelho
    itens.sort((a, b) => b.t - a.t);
    let soma = 0;
    const cabem = itens.filter((i) => (soma += i.peso) <= TETO_BYTES).map(({ k, d, t }) => ({ k, d, t }));
    if (!cabem.length) return 0;
    g.setItem(CHAVE_CACHE, JSON.stringify({ uid, dia: hoje, itens: cabem } satisfies Copia));
    return cabem.length;
  } catch { return 0; }
}

/** Liga tudo: restaura já, e passa a guardar 3 s depois de cada mudança e ao sair da tela. */
export function ligarCacheDoAparelho(qc: QueryClient): void {
  const g = guardaDoNavegador();
  if (!g) return;
  restaurarConsultas(qc, g);
  let t: ReturnType<typeof setTimeout> | null = null;
  const agendar = () => { if (t) return; t = setTimeout(() => { t = null; guardarConsultas(qc, g); }, 3000); };
  qc.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'success') return;
    if (GUARDADAS.has(String((e.query.queryKey as unknown[])[0]))) agendar();
  });
  try {
    window.addEventListener('pagehide', () => { guardarConsultas(qc, g); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') guardarConsultas(qc, g); });
  } catch { /* sem janela */ }
}
