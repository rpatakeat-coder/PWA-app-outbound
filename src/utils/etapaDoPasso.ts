// O PASSO MARCADO LEVA O NEGÓCIO À ETAPA (30/11/26, Julyan: "esse próximo passo, se for uma
// demonstração tem que passar a etapa, se for reativação ir pra etapa, reciclagem ir pra etapa,
// tudo perfeito e sincronizado"). Até aqui marcar o passo só criava a parada e a tarefa: a etapa
// mudava pelo que ACONTECEU na visita (a ficha de rua). Agora o que foi marcado também move:
//   · Demo marcada → o negócio sobe até Demo/Proposta, degrau por degrau (o servidor não pula
//     fase), e a folha pede na hora o que cada degrau exige e o negócio ainda não tem;
//   · passo marcado num negócio em Reciclagem ou Perdido → ele volta para Prospecção (reativação);
//   · ex-cliente sem negócio no Field → negócio novo em Prospecção (entrarEmProspeccao, 30/11);
//   · cliente ativo da Takeat (o negócio do pino é de Onboarding/Sucesso) → nada vai ao HubSpot:
//     o servidor recusava ("não pertence ao pipeline Field Sales") e o executivo lia um erro.
//
// Aqui só a REGRA, sem rede, para o teste rodar sem Supabase (etapaDoPasso.teste.ts).
import type { AcaoId } from './acoesDoPlano';
import { ETAPA, PROPS_OBRIGATORIAS_POR_ETAPA, escadaAte, valorValido } from './fichaDeRua';

export type EtapaDoPasso = {
  /** o negócio está em Reciclagem ou Perdido: marcar o passo o traz de volta para Prospecção */
  voltaParaProspeccao: boolean;
  /** a etapa a que o passo leva (só a Demo leva), ou null */
  alvo: string | null;
  /** nada deste passo vai ao HubSpot (cliente ativo, negócio de outro pipeline) */
  semCrm: boolean;
};

const ANTES_DA_DEMO: string[] = [ETAPA.prospeccao, ETAPA.visita, ETAPA.decisor];

export function etapaDoPasso(p: { acao: AcaoId; etapa: string | null; status?: string | null; temNegocio: boolean; negocioNovo?: boolean }): EtapaDoPasso {
  /* cliente ativo sem etapa do Field: o negócio do pino é o de Onboarding/Sucesso. O mesmo vale para
     o ex-cliente cujo negócio do Field não nasceu (conta de outro executivo, HubSpot fora do ar). */
  if ((p.status === 'cliente' || p.status === 'churn') && !p.etapa && !p.negocioNovo) return { voltaParaProspeccao: false, alvo: null, semCrm: true };
  if (!p.temNegocio && !p.negocioNovo) return { voltaParaProspeccao: false, alvo: null, semCrm: false };
  const volta = !p.negocioNovo && (p.etapa === ETAPA.reciclagem || p.etapa === ETAPA.perdido);
  /* de onde a subida parte: negócio novo e negócio que voltou estão em Prospecção */
  const base = p.negocioNovo || volta ? ETAPA.prospeccao : p.etapa;
  const alvo = p.acao === 'demo' && !!base && ANTES_DA_DEMO.includes(base) ? ETAPA.demo : null;
  return { voltaParaProspeccao: volta, alvo, semCrm: false };
}

/** Os degraus que a folha sobe de `atual` até `destino` (um só quando são vizinhos ou o movimento é lateral). */
export function degrausAte(atual: string | null, destino: string): string[] {
  const escada = escadaAte(atual, destino);
  return escada.length ? escada : [destino];
}

/** O que os degraus exigem e o negócio ainda não tem, sem repetir e na ordem da subida. */
export function exigidosNaSubida(degraus: string[], jaTem: Record<string, unknown>): string[] {
  const vistos = new Set<string>();
  const lista: string[] = [];
  for (const d of degraus) {
    for (const k of PROPS_OBRIGATORIAS_POR_ETAPA[d] ?? []) {
      if (vistos.has(k)) continue;
      vistos.add(k);
      /* motivo do perdido sempre se pergunta; valor de lixo ("." no sistema) conta como vazio */
      if (k === 'motivo_do_perdido' || !valorValido(jaTem[k])) lista.push(k);
    }
  }
  return lista;
}
