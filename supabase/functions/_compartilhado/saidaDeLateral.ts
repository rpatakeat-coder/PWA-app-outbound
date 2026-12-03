// De Reciclagem e de Perdido o negócio só volta para o começo do funil (03/12/26, Julyan).
// A mesma regra do Cockpit e da cockpit-api (validarMovimentoEtapa em cockpit.js): sem ela, um negócio
// parado em Reciclagem pulava direto para Demo ou Ag. Pagamento, e Reciclagem → Perdido → etapa adiantada
// era o atalho. A rota antiga do app (hubspot-sync, change_stage: o check-in e o modal antigo) e o modal
// antigo leem daqui, para a tela não oferecer o que o servidor recusa.
// Arquivo puro, sem Deno: o app também importa.
export const LATERAL_PROSPECCAO = '1395880469';
export const LATERAL_VISITA = '1396005401';
export const LATERAL_PERDIDO = '1396006164';
export const LATERAL_RECICLAGEM = '1398311191';

const VOLTA_AO_COMECO = [LATERAL_PROSPECCAO, LATERAL_VISITA];

/** Para onde um negócio nesta etapa pode ir. `null` = esta regra não limita (a etapa não é lateral). */
export function saidasDaLateral(etapaDeAgora: string | null | undefined): string[] | null {
  const de = String(etapaDeAgora ?? '');
  if (de === LATERAL_RECICLAGEM) return [...VOLTA_AO_COMECO, LATERAL_PERDIDO];
  if (de === LATERAL_PERDIDO) return [...VOLTA_AO_COMECO, LATERAL_RECICLAGEM];
  return null;
}

/** A recusa, pronta para a resposta e para a tela; `null` quando o movimento passa por esta regra. */
export function recusaDeSaidaDaLateral(
  etapaDeAgora: string | null | undefined,
  destino: string | null | undefined,
): { error: string; detail: string } | null {
  const saidas = saidasDaLateral(etapaDeAgora);
  const para = String(destino ?? '');
  if (!saidas || !para || para === String(etapaDeAgora ?? '') || saidas.includes(para)) return null;
  return String(etapaDeAgora) === LATERAL_PERDIDO
    ? { error: 'Do Perdido o negócio volta para Prospecção, Visita ou Reciclagem', detail: 'De lá ele avança etapa por etapa.' }
    : { error: 'Da Reciclagem o negócio volta para Prospecção ou Visita', detail: 'De lá ele avança etapa por etapa.' };
}
