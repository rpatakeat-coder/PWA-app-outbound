// A varredura do espelho, sem rede: quais linhas divergem do HubSpot e de onde a próxima rodada parte.
//
// POR QUE EXISTE (03/12/26). O espelho periódico só relê o que mudou no HubSpot desde a última rodada,
// e a rodada só acontece com o Cockpit aberto. O que muda de dono ou de etapa enquanto ninguém está
// olhando (troca de carteira em massa à noite, por exemplo) entra no snapshot do robô, mas a linha do
// espelho fica para sempre com o dono antigo: em 03/12 eram 23 dos 83 negócios de uma carteira.
// A varredura percorre o espelho inteiro, 100 linhas por rodada, compara dono e etapa com o HubSpot
// (uma leitura em lote) e relê só as que divergem. Ela se corrige sozinha e não depende de data.
export const VARREDURA_LOTE = 100;

export type LinhaDoEspelho = { deal_id: string | number; owner_id?: string | null; dealstage?: string | null };
export type NegocioDoHubspot = { id: string | number; properties?: Record<string, unknown> | null };

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** As linhas cujo dono ou etapa não é o do HubSpot. Negócio que o HubSpot não devolveu (apagado ou mesclado) fica de fora. */
export function divergentes(linhas: LinhaDoEspelho[], negocios: NegocioDoHubspot[]): string[] {
  const hs = new Map<string, Record<string, unknown>>();
  (negocios || []).forEach((n) => { if (n && n.id != null) hs.set(String(n.id), n.properties || {}); });
  return (linhas || []).filter((l) => {
    const p = hs.get(String(l.deal_id));
    if (!p) return false;
    return txt(p.hubspot_owner_id) !== txt(l.owner_id) || txt(p.dealstage) !== txt(l.dealstage);
  }).map((l) => String(l.deal_id));
}

/** O que esta rodada relê (até `vagas`) e de onde a próxima parte.
 *  - Sobrou divergente sem vaga: a próxima recomeça nele (cursor = a linha anterior), nada é pulado.
 *  - Lote incompleto: chegou ao fim, a próxima recomeça do início (cursor null). */
export function planejarVarredura(
  linhas: LinhaDoEspelho[], negocios: NegocioDoHubspot[], vagas: number, cursorAtual: string | null, lote: number = VARREDURA_LOTE,
): { espelhar: string[]; cursor: string | null; divergentes: number } {
  const div = divergentes(linhas, negocios);
  const cabem = Math.max(0, Math.floor(Number(vagas) || 0));
  const espelhar = div.slice(0, cabem);
  if (div.length > cabem) {
    const i = linhas.findIndex((l) => String(l.deal_id) === div[cabem]);
    return { espelhar, cursor: i > 0 ? String(linhas[i - 1].deal_id) : cursorAtual, divergentes: div.length };
  }
  const fim = !linhas.length || linhas.length < lote;
  return { espelhar, cursor: fim ? null : String(linhas[linhas.length - 1].deal_id), divergentes: div.length };
}
