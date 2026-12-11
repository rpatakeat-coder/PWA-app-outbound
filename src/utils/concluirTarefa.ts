// Concluir uma tarefa do HubSpot pelo app (aba Tarefas e Liguei), com Desfazer.
//
// O Desfazer não reabre nada no HubSpot: a gravação SÓ sai depois dos 5 s do
// toast. Desfeito dentro da janela, nada foi escrito — nem no HubSpot, nem na
// contagem do Cockpit (tarefa COMPLETED conta como toque e, se for visita,
// como visita feita: concluir e reabrir em seguida deixaria rastro nos dois).
//
// Sem sinal, a conclusão entra na fila offline (tipo 'tarefa') e sobe quando o
// sinal volta. Se a pessoa fechar o app dentro da janela, a conclusão vai para
// a fila na hora — não se perde.
import { supabase } from '../integrations/supabase/client';
import { Toast } from '../components/Toast';
import { ehErroDeRede, enfileirar, novoAcaoId, type TipoAcao } from './filaOffline';
import { negocioAcao, RecusaDoServidor } from './negocioAcao';
import { gravarContato, type Contato } from './contatoDeCampo';
import { marcarGravada } from './filaFeitas';

export const idDe = (r: unknown) => (r && typeof r === 'object' && (r as { id?: unknown }).id != null ? String((r as { id: unknown }).id) : null);

export type PedidoConclusao = {
  taskId: string;
  /** Liguei: registra a ligação como nota no negócio, junto com a conclusão. */
  nota?: { dealId: string; texto: string } | null;
  /** Registro: o próximo passo (corpo da porta única), criado depois da conclusão. */
  proximo?: Record<string, unknown> | null;
  /** Tarefa de VISITA ou reunião registrada por telefone: grava a nota e o próximo
   *  passo, mas NÃO conclui — no Cockpit, visita COMPLETED conta como visita feita, e
   *  visita só se prova pelo Cheguei (GPS ou foto). Auditoria de 28/09/2026. */
  manterAberta?: boolean;
  /** Ponto de contato do dossiê de campo (0144). Gravado depois do registro, idempotente
   *  pelo acaoId — a fila repete o pedido inteiro e não duplica. */
  contato?: Contato | null;
};

export const JANELA_DESFAZER_MS = 5000;

/** O envio de verdade. É também o executor da fila offline. */
export async function enviarConclusao(p: PedidoConclusao): Promise<void> {
  // os ids que o registro cria no HubSpot vão para fila_feitas (0155): é com eles que o
  // Desfazer da aba Tarefas funciona depois dos 5 s. Pedido de outra tela casa zero linhas.
  let notaId: string | null = null; let proximoId: string | null = null; let proximoJaExistia = false;
  if (p.manterAberta) {
    // Sem conclusão: a nota é o registro. Rede cai → a fila repete o pedido inteiro.
    if (p.nota?.dealId) notaId = idDe(await negocioAcao({ op: 'nota', dealId: p.nota.dealId, texto: p.nota.texto }));
    if (p.proximo) {
      try { const rp = await negocioAcao(p.proximo); proximoId = idDe(rp); proximoJaExistia = !!(rp as { jaExistia?: boolean }).jaExistia; } catch (e) {
        // a nota já foi: só o próximo passo vai para a fila (não duplica a nota)
        if (!ehErroDeRede(e)) throw e;
        await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: 'Próximo passo do registro', payload: { corpo: p.proximo } });
      }
    }
    if (p.contato) await gravarContato(p.contato);
    await marcarGravada(p.contato?.acaoId, { notaId, proximoId, proximoJaExistia, concluiu: false });
    return;
  }
  const { data, error } = await supabase.functions.invoke('hubspot-sync', {
    body: { type: 'update_task', engagement_id: p.taskId, concluir: true },
  });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.status === 'number') {
      // FunctionsHttpError: o motivo do servidor vem no corpo ({ error, detail } da hubspot-sync);
      // sem ler, a tela mostrava "Edge Function returned a non-2xx status code".
      let motivo = error.message;
      try {
        const j = await ctx.clone().json();
        const base = j && (j.error || j.erro || j.message);
        motivo = (base && j.detail ? `${base}: ${j.detail}` : base || j?.detail) || motivo;
      } catch { /* corpo não-JSON */ }
      throw new RecusaDoServidor(String(motivo), ctx.status);
    }
    throw error;
  }
  if ((data as { error?: string } | null)?.error) {
    throw new RecusaDoServidor(String((data as { detail?: string; error: string }).detail ?? (data as { error: string }).error), 502);
  }
  if (p.nota?.dealId) {
    // A nota é complemento: a tarefa já foi concluída. Negócio que não é da
    // pessoa (403) fica sem a nota, sem desfazer a conclusão.
    try {
      notaId = idDe(await negocioAcao({ op: 'nota', dealId: p.nota.dealId, texto: p.nota.texto }));
    } catch (e) {
      if (ehErroDeRede(e)) throw e;
    }
  }
  // O PRÓXIMO PASSO vai no mesmo pedido (28/09/2026): antes ele saía só no aoGravar da
  // tela, que não roda na fila — sem sinal, a tarefa concluía e o próximo contato sumia.
  // Se só ele falhar por rede, entra sozinho na fila (a conclusão e a nota já foram).
  if (p.proximo) {
    try {
      const rp = await negocioAcao(p.proximo);
      proximoId = idDe(rp); proximoJaExistia = !!(rp as { jaExistia?: boolean }).jaExistia;
    } catch (e) {
      if (ehErroDeRede(e)) {
        await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: 'Próximo passo do registro', payload: { corpo: p.proximo } });
      } else {
        Toast.mostrar(`O registro entrou, mas o próximo passo não: ${(e as Error).message}`, 'erro');
      }
    }
  }
  if (p.contato) await gravarContato(p.contato);
  await marcarGravada(p.contato?.acaoId, { notaId, proximoId, proximoJaExistia, concluiu: true });
}

/** O que a tela faz depois da conclusão (Perdido, remarcar a visita). Com sinal roda no aoGravar; sem sinal ou
 *  com o app fechado na janela, vai para a fila junto com a conclusão (auditoria 11/12/26: antes se perdia). */
export type ExtraDaFila = { tipo: TipoAcao; rotulo: string; payload: Record<string, unknown> };
type Pendente = { pedido: PedidoConclusao; rotulo: string; timer: ReturnType<typeof setTimeout>; extras: ExtraDaFila[] };
const pendentes = new Map<string, Pendente>();

async function mandarParaFila(pedido: PedidoConclusao, rotulo: string, extras: ExtraDaFila[] = []) {
  await enfileirar({ acaoId: `tarefa-${pedido.taskId}-${novoAcaoId()}`, tipo: 'tarefa', rotulo, payload: pedido as unknown as Record<string, unknown> });
  for (const x of extras) await enfileirar({ acaoId: novoAcaoId(), tipo: x.tipo, rotulo: x.rotulo, payload: x.payload });
}

async function efetivar(pedido: PedidoConclusao, rotulo: string, aoVoltar: () => void, aoGravar: () => void, extras: ExtraDaFila[] = []) {
  try {
    await enviarConclusao(pedido);
    aoGravar();
  } catch (e) {
    if (ehErroDeRede(e) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      await mandarParaFila(pedido, rotulo, extras);
      Toast.mostrar('Sem sinal · conclusão salva no celular, na fila', 'fila');
      return;
    }
    aoVoltar();
    Toast.mostrar(`Não consegui concluir no HubSpot: ${(e as Error).message}`, 'erro');
  }
}

/**
 * Marca como feita já na tela e mostra o toast com Desfazer. A escrita sai
 * no fim da janela. `aoVoltar` devolve a tarefa à lista (desfeito ou recusado).
 */
export function concluirComDesfazer(opts: {
  pedido: PedidoConclusao;
  rotulo: string;
  textoToast: string;
  aoVoltar: () => void;
  aoGravar: () => void;
  /** ver ExtraDaFila: o mesmo que o aoGravar faz, em forma de item da fila */
  extrasNaFila?: ExtraDaFila[];
}) {
  const { pedido, rotulo, textoToast, aoVoltar, aoGravar } = opts;
  const extras = opts.extrasNaFila ?? [];
  if (pendentes.has(pedido.taskId)) return;
  const timer = setTimeout(() => {
    pendentes.delete(pedido.taskId);
    void efetivar(pedido, rotulo, aoVoltar, aoGravar, extras);
  }, JANELA_DESFAZER_MS);
  pendentes.set(pedido.taskId, { pedido, rotulo, timer, extras });
  Toast.mostrar(textoToast, 'ok', {
    rotulo: 'Desfazer',
    onPress: () => { desfazerConclusao(pedido.taskId, aoVoltar); },
  });
}

/** O mesmo Desfazer do toast, chamado também pelo "✓ Desfazer 5s" da linha da aba Hoje (04/11/26).
 *  false = a janela já fechou e foi gravado. */
export function desfazerConclusao(taskId: string, aoVoltar: () => void): boolean {
  const p = pendentes.get(taskId);
  if (!p) return false;
  clearTimeout(p.timer);
  pendentes.delete(taskId);
  aoVoltar();
  return true;
}

// Fechou o app dentro da janela: a conclusão vai para a fila (IndexedDB) na
// hora, e sobe na próxima abertura.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const [id, p] of pendentes) {
      clearTimeout(p.timer);
      pendentes.delete(id);
      void mandarParaFila(p.pedido, p.rotulo, p.extras);
    }
  });
}
