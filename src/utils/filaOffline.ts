// Fila offline do campo (mapa novo, entrega 1).
//
// Toda escrita que falha por falta de sinal entra aqui, na ordem, com um ID
// idempotente (acaoId) gerado NO TOQUE. O banco guarda esse ID
// (client_visits.acao_id, 0102): subir a mesma ação duas vezes grava uma. A
// fila vive no IndexedDB, então sobrevive a fechar o app, e sobe sozinha quando
// a rede volta (evento `online`, a cada 30 s e ao abrir).
//
// Estados: "na_fila" (esperando sinal) e "falhou" (o servidor recusou; não
// tenta de novo sozinho, espera o vendedor tocar em Tentar). Só erro de REDE
// deixa o item na fila; erro de regra (longe demais, lead sumiu) vira "falhou"
// na hora, porque tentar de novo daria o mesmo erro.

// 'negocio': um envio da porta única do Cockpit (negocio-acao) que ficou sem sinal.
// 'tarefa': concluir uma tarefa do HubSpot (aba Tarefas / Liguei) sem sinal.
// 'ficha': a linha da ficha de rua em fichas_de_rua (0120), idempotente pelo acaoId.
// 'plano': o HubSpot do "Marcar o próximo passo" (planoDoPino.ts). Entra ANTES do envio, em voo
// (naoAntesDe): se o app fechar no meio, sobe ao reabrir; se o envio terminar, sai da fila.
// 'aba-tarefas': Sem interesse e Adiar da aba Tarefas (FilaTarefasScreen registra o executor):
// sobem o Perdido/o adiamento e marcam a linha de fila_feitas como gravada.
export type TipoAcao = 'checkin' | 'negocio' | 'tarefa' | 'ficha' | 'plano' | 'aba-tarefas';

export type ItemFila = {
  acaoId: string;
  tipo: TipoAcao;
  payload: Record<string, unknown>;
  rotulo: string; // o que aparece na lista da fila ("Check-in · Bar do Zé")
  criadoEm: string;
  tentativas: number;
  estado: 'na_fila' | 'falhou';
  erro?: string;
  /** em voo: a tela ainda está enviando; a fila não sobe nem mostra antes desta hora (ISO). */
  naoAntesDe?: string;
  /** Quem criou (auth user id). Sem ele (item antigo, de antes de 01/11/26) sobe com a sessão atual, como antes. */
  uid?: string | null;
};

const emVoo = (i: ItemFila) => !!i.naoAntesDe && i.naoAntesDe > new Date().toISOString();

// A FILA TEM DONO (auditoria 01/11/26): o item não guardava quem o criou. Num aparelho
// emprestado, quem entrava depois de um logout subia com a PRÓPRIA sessão o check-in e a foto
// do colega — a visita ia para a conta errada. Agora o item leva o uid de quem estava logado,
// e a fila só sobe (e só mostra) o que é da sessão atual; o do outro fica guardado até ele voltar.
let donoAtual: string | null = null;
const ehDoDono = (i: ItemFila) => !i.uid || i.uid === donoAtual;
const visivel = (i: ItemFila) => !emVoo(i) && ehDoDono(i);

/** Quem está logado agora (AuthContext chama a cada troca de sessão; null = ninguém). */
export function definirDonoDaFila(uid: string | null) {
  if (donoAtual === uid) return;
  donoAtual = uid;
  avisar();
}

export type Executor = (item: ItemFila) => Promise<void>;

const BANCO = 'takeat-fila-offline';
const LOJA = 'acoes';

let memoria: ItemFila[] = []; // espelho em memória (e fallback sem IndexedDB)
let carregada = false;
const ouvintes = new Set<(itens: ItemFila[]) => void>();
const executores = new Map<TipoAcao, Executor>();
let subindo: Promise<number> | null = null;

export function novoAcaoId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // RFC 4122 v4 sem crypto.randomUUID (Safari antigo).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// Sem sinal de verdade: o fetch nem chegou ao servidor. Mensagens do supabase-js
// e do navegador variam; o navigator.onLine=false decide quando existe.
/** O QUE A TELA DIZ QUANDO ALGO FALHA (auditoria 03/12/26): a mensagem técnica do banco (em inglês, com nome de
 *  tabela) vai para o console; a pessoa lê o que fazer. */
export function motivoDeGente(err: unknown): string {
  console.warn('[erro]', err);
  return ehErroDeRede(err) ? 'sem sinal agora, tente de novo quando voltar' : 'não foi agora, tente de novo em instantes';
}

export function ehErroDeRede(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  /* A CHAMADA DE EDGE QUE NEM SAIU DO APARELHO (auditoria 03/12/26): com 4G fraco (mas "online") o supabase-js
     devolve FunctionsFetchError, "Failed to send a request to the Edge Function". Sem isto, mudar etapa e
     próximo passo com sinal ruim viravam falha em vez de ir para a fila. */
  const nome = String((err as { name?: string })?.name ?? '');
  if (nome === 'FunctionsFetchError' || nome === 'FunctionsRelayError') return true;
  const msg = String((err as { message?: string })?.message ?? err ?? '').toLowerCase();
  return /failed to fetch|failed to send a request|network ?error|networkerror|load failed|fetch failed|network request failed|timeout|aborted/.test(msg);
}

/** Sessão vencida (o token não renovou a tempo): passa quando a sessão volta, então é "tentar
 *  depois", nunca falha definitiva. Cobre o PostgREST (JWT/PGRST301), o Postgres (28000) e as
 *  Edge Functions: o cockpit-api responde 401 { erro: 'Sessão inválida ou expirada…' }, que chega
 *  como RecusaDoServidor com `status` 401 (e 403 só quando a mensagem fala de sessão). */
export function ehSessaoVencida(err: unknown): boolean {
  const e = err as { message?: string; code?: string; status?: number; context?: { status?: number } } | null;
  const msg = String(e?.message ?? err ?? '') + ' ' + String(e?.code ?? '');
  if (/jwt expired|JWT|PGRST301|28000|não autenticado|nao autenticado|401|sess[aã]o (inv[aá]lida|expirada|vencida)|sem sess[aã]o/i.test(msg)) return true;
  const status = e?.status ?? e?.context?.status;
  if (status === 401) return true;
  if (status === 403 && /sess[aã]o|login|token|autentica/i.test(msg)) return true;
  return false;
}

function abrir(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(BANCO, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(LOJA)) req.result.createObjectStore(LOJA, { keyPath: 'acaoId' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function comLoja<T>(modo: IDBTransactionMode, fn: (loja: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await abrir();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(LOJA, modo);
      const req = fn(tx.objectStore(LOJA));
      tx.oncomplete = () => { resolve(req ? (req.result as T) : undefined); db.close(); };
      tx.onerror = () => { resolve(undefined); db.close(); };
      /* armazenamento cheio (foto no payload) aborta no commit, sem 'error': sem isto a promessa nunca
         voltava e o Cheguei ficava travado até recarregar (auditoria 03/12/26) */
      tx.onabort = () => { resolve(undefined); db.close(); };
    } catch {
      resolve(undefined);
      db.close();
    }
  });
}

function avisar() {
  const copia = memoria.filter(visivel);
  ouvintes.forEach((fn) => { try { fn(copia); } catch { /* ouvinte não derruba a fila */ } });
}

async function carregar() {
  if (carregada) return;
  carregada = true;
  const itens = await comLoja<ItemFila[]>('readonly', (l) => l.getAll());
  if (itens && itens.length) {
    const ja = new Set(memoria.map((i) => i.acaoId));
    memoria = [...memoria, ...itens.filter((i) => !ja.has(i.acaoId))]
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
    avisar();
  }
}

async function gravar(item: ItemFila) {
  const i = memoria.findIndex((x) => x.acaoId === item.acaoId);
  if (i >= 0) memoria[i] = item; else memoria.push(item);
  avisar();
  await comLoja('readwrite', (l) => l.put(item));
}

async function remover(acaoId: string) {
  memoria = memoria.filter((x) => x.acaoId !== acaoId);
  avisar();
  await comLoja('readwrite', (l) => l.delete(acaoId));
}

export function itensDaFila(): ItemFila[] {
  return memoria.filter(visivel);
}

export function ouvirFila(fn: (itens: ItemFila[]) => void): () => void {
  ouvintes.add(fn);
  void carregar();
  fn(memoria.filter(visivel));
  return () => { ouvintes.delete(fn); };
}

export function registrarExecutor(tipo: TipoAcao, fn: Executor): () => void {
  executores.set(tipo, fn);
  return () => { if (executores.get(tipo) === fn) executores.delete(tipo); };
}

export async function enfileirar(item: Omit<ItemFila, 'criadoEm' | 'tentativas' | 'estado'> & { criadoEm?: string }) {
  await carregar();
  if (memoria.some((x) => x.acaoId === item.acaoId)) return; // mesma ação não entra duas vezes
  await gravar({ ...item, uid: item.uid ?? donoAtual, criadoEm: item.criadoEm ?? new Date().toISOString(), tentativas: 0, estado: 'na_fila' });
}

export async function descartar(acaoId: string) {
  await remover(acaoId);
}

/** O envio em voo caiu por falta de sinal: o item passa a esperar o sinal como os outros. */
export async function liberar(acaoId: string, payload?: Record<string, unknown>) {
  await carregar();
  const item = memoria.find((x) => x.acaoId === acaoId);
  // payload: só o que ainda falta (o que já foi não sobe de novo)
  if (item) await gravar({ ...item, ...(payload ? { payload } : {}), naoAntesDe: undefined });
}

// Sobe o que está "na_fila", na ordem. Devolve quantos subiram. Um só por vez:
// chamadas simultâneas (evento online + intervalo) esperam a mesma promessa.
export function subirFila(incluirFalhas = false): Promise<number> {
  if (subindo) return subindo;
  subindo = (async () => {
    await carregar();
    let enviados = 0;
    for (const item of [...memoria]) {
      if (item.estado === 'falhou' && !incluirFalhas) continue;
      if (emVoo(item)) continue; // a tela ainda está enviando este
      if (!ehDoDono(item)) continue; // de outra conta neste aparelho: fica guardado, não sobe com a sessão errada
      const exec = executores.get(item.tipo);
      if (!exec) continue;
      /* descartado na tela enquanto os de cima subiam: não sobe (o laço anda sobre uma cópia) */
      if (!memoria.some((x) => x.acaoId === item.acaoId)) continue;
      try {
        await exec(item);
        await remover(item.acaoId);
        enviados++;
      } catch (err) {
        // sessão vencida durante o sem-sinal (o evento online chega antes do token renovar): tenta de
        // novo depois, não marca como falha (auditoria do GPS, 04/10)
        if (ehErroDeRede(err) || ehSessaoVencida(err)) {
          await gravar({ ...item, tentativas: item.tentativas + 1, estado: 'na_fila' });
          break; // sem sinal: o resto também não sobe agora, e a ordem se mantém
        }
        await gravar({ ...item, tentativas: item.tentativas + 1, estado: 'falhou', erro: String((err as { message?: string })?.message ?? err) });
      }
    }
    return enviados;
  })().finally(() => { subindo = null; });
  return subindo;
}
