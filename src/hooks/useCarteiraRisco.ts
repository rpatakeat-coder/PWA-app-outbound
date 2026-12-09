// Os meus clientes em Risco e Pré-cancelamento no pós-venda (09/12/2026). Julyan: "preciso ter todos em risco
// e pré churn no app deles, no cockpit deles e no meu, precisamos disso já que vamos mudar o comissionamento".
// Vêm da cockpit-dados?recurso=carteira-risco: o robô lê o HubSpot (Onboarding + Sucesso, propriedade
// "vendedor") e o servidor corta para só os meus. Quem ainda não fez 90 dias vem primeiro: se sair antes do
// dia 90, conta no score da comissão de 2027. Só leitura; o snapshot do robô muda a cada 2 h.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../integrations/supabase/client';

export type ClienteEmRisco = {
  id: string; nome: string; entrou: string; etapa: string; mrr: number; cancela: string | null;
  dia: number; antesDo90: boolean;
};
export type CarteiraEmRisco = { chegou: boolean; clientes: ClienteEmRisco[] };

export const DIAS_DO_SCORE = 90;

/* dia desde a entrada no pós-venda, contado em datas de Brasília */
export function diaDesde(entrou: string, hojeIso: string): number {
  return Math.round((Date.parse(hojeIso + 'T12:00:00Z') - Date.parse(entrou + 'T12:00:00Z')) / 864e5);
}

/* antes do dia 90 primeiro (do mais novo); depois os outros, da maior mensalidade — a mesma ordem do Cockpit */
export function ordenarRisco(brutos: Array<Omit<ClienteEmRisco, 'dia' | 'antesDo90'>>, hojeIso: string): ClienteEmRisco[] {
  return brutos.map((c) => { const dia = diaDesde(c.entrou, hojeIso); return { ...c, dia, antesDo90: dia < DIAS_DO_SCORE }; })
    .sort((a, b) => (Number(b.antesDo90) - Number(a.antesDo90)) || (a.antesDo90 ? a.dia - b.dia : b.mrr - a.mrr));
}

export function useCarteiraRisco(enabled: boolean, hojeIso: string) {
  return useQuery<CarteiraEmRisco | null>({
    queryKey: ['carteira_risco', hojeIso],
    enabled,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('cockpit-dados?recurso=carteira-risco', { method: 'GET' });
      if (error || !data || !data.ok) return null;
      if (!data.chegou) return { chegou: false, clientes: [] };
      const brutos = (Array.isArray(data.clientes) ? data.clientes : [])
        .filter((c: any) => c && c.id && c.entrou)
        .map((c: any) => ({ id: String(c.id), nome: String(c.nome || ''), entrou: String(c.entrou), etapa: String(c.etapa || 'Risco'),
          mrr: Number(c.mrr) || 0, cancela: c.cancela ? String(c.cancela) : null }));
      return { chegou: true, clientes: ordenarRisco(brutos, hojeIso) };
    },
  });
}
