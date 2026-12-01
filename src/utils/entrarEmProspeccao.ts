// TODO LEAD PLANEJADO ENTRA NO FUNIL (16/10/26, Julyan: "quero q tudo entre em prospecção, tanto no
// app, quanto cockpit"). Pôr no plano um pino sem negócio deixava a conta só na rota: a visita
// contava, mas o lead ficava fora do funil, do Cobrar e do Cockpit. Agora o plano e a ficha criam o
// negócio em Prospecção (o create_pin de sempre, o mesmo do "É meu"), com quem planeja como dono.
//
// Aqui só a REGRA, sem rede, para o teste rodar sem Supabase:
//   - quem já tem negócio não precisa de nada;
//   - só lead vira Prospecção: cliente da Takeat (visita de relacionamento) e churn não;
//   - conta que já é de outro executivo não muda de dono por um plano: avisa e não cria;
//   - sem dono no HubSpot (id_hubspot do perfil) não há como criar.
//
// EX-CLIENTE TAMBÉM ENTRA (30/11/26, Julyan: "Ex-clientes no funil"). O pino do ex-cliente guarda o
// negócio ANTIGO dele (Onboarding/Sucesso), que não é do funil do Field: o próximo passo marcado ia
// para esse negócio e o servidor recusava, então o passo ficava só na rota. Com `reativar`, quem
// marca o passo cria um negócio NOVO em Prospecção no nome dele; a Edge confere que o que o pino
// tem não é do Field antes de criar (não duplica). A ligação com o cadastro de cliente continua
// (clientes_takeat.client_id), e o pino segue como ex-cliente até ele voltar a ser cliente.
import type { Client } from '../types/client';

export type Eu = { idHubspot: string | null; nome: string | null };

export type Decisao =
  | { criar: false; motivo: null }      // já tem negócio: nada a fazer, nada a avisar
  | { criar: false; motivo: string }    // não cria, e a tela diz por quê
  | { criar: true; motivo: null };

export function decidirProspeccao(c: Pick<Client, 'id_hubspot' | 'status' | 'vendedor_id_hubspot'>, eu: Eu, nomeDoDono?: string | null, opts?: { reativar?: boolean }): Decisao {
  const reativar = !!opts?.reativar && c.status === 'churn';
  if (c.id_hubspot && !reativar) return { criar: false, motivo: null };
  if (c.status && c.status !== 'lead' && !reativar) return { criar: false, motivo: null };
  if (!eu.idHubspot) return { criar: false, motivo: 'seu usuário não tem dono no HubSpot, então o lead não entrou no funil (peça para a gestão corrigir em Acessos)' };
  if (c.vendedor_id_hubspot && String(c.vendedor_id_hubspot) !== String(eu.idHubspot)) {
    return { criar: false, motivo: `a conta é de ${nomeDoDono || 'outro executivo'}: o negócio não foi criado no seu nome` };
  }
  return { criar: true, motivo: null };
}

/** A recusa 'fora do funil do Field' vira reativação quando o pino é ex-cliente e não é de um colega. */
export function podeReativar(c: Pick<Client, 'status' | 'vendedor_id_hubspot'>, meuId: string, erro: string): boolean {
  return c.status === 'churn' && /funil do Field Sales/i.test(erro)
    && (!c.vendedor_id_hubspot || String(c.vendedor_id_hubspot) === String(meuId));
}
