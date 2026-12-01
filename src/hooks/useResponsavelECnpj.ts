// Responsável (dono/decisor do restaurante) e CNPJ para a aba Dados da ficha
// (pedido do Julyan, 01/12/26: chegar na visita sabendo com quem falar).
//
// Nada novo no banco: só junta o que já existe e o executivo já pode ler.
//  - Responsável: o decisor de `useFatosDoNegocio` (ficha de visita mais
//    recente com decisor; senão o contato Dono/Gerente do negócio no HubSpot,
//    via mapa_negocio). Sem nenhum dos dois, o sócio da base de CNPJ
//    (`leads_prospeccao.socio`, quase sempre vazio).
//  - CNPJ: `leads_prospeccao.cnpj` (lead que veio da prospecção) ou
//    `clientes_takeat.cnpj` (cliente e ex-cliente).
// Medido em 01/12/26: CNPJ em ~2,8 mil de 6,1 mil leads e em ~6 mil de 6,2 mil
// clientes/ex-clientes; decisor em ~370 negócios (o resto ainda não foi anotado).
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../integrations/supabase/client';
import type { Client } from '../types/client';
import { useFatosDoNegocio } from './useArmaDoPino';
import { escolherContato, type ContatoDoHubspot } from '../utils/contatoDoNegocio';

/** "54.812.330/0001-07"; null se não tiver 14 dígitos. */
export function formatarCnpj(c: unknown): string | null {
  const n = String(c ?? '').replace(/\D/g, '');
  return n.length === 14 ? `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}` : null;
}

const limpo = (v: unknown) => String(v ?? '').trim();

export function useResponsavelECnpj(c: Client | null, ativo = true): { responsavel: string | null; cnpj: string | null } {
  const fatos = useFatosDoNegocio(c, ativo).data ?? null;
  const lp = c?.lead_prospeccao_id ? String(c.lead_prospeccao_id) : null;
  const doc = useQuery({
    queryKey: ['responsavel-cnpj', c?.id ?? null, lp],
    enabled: ativo && !!c?.id,
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const [prosp, cli] = await Promise.all([
        lp
          ? Promise.resolve(supabase.from('leads_prospeccao').select('cnpj, socio').eq('id', lp).maybeSingle())
            .then(({ data }) => (data ?? null) as { cnpj: string | null; socio: string | null } | null, () => null)
          : Promise.resolve(null),
        Promise.resolve(supabase.from('clientes_takeat').select('cnpj').eq('client_id', c!.id).not('cnpj', 'is', null).limit(1))
          .then(({ data }) => ((data ?? [])[0] ?? null) as { cnpj: string | null } | null, () => null),
      ]);
      return { cnpj: formatarCnpj(prosp?.cnpj) ?? formatarCnpj(cli?.cnpj), socio: limpo(prosp?.socio) || null };
    },
  });
  const decisor = limpo(fatos?.decisor);
  const papel = limpo(fatos?.papel);
  // Sem decisor anotado: os contatos do negócio no HubSpot (só leitura, pela
  // hubspot-sync). Só pergunta depois que os fatos chegaram e vieram sem decisor.
  const dealId = c?.id_hubspot ? String(c.id_hubspot) : null;
  const doHubspot = useQuery({
    queryKey: ['contatos-do-negocio', dealId],
    enabled: ativo && !!dealId && fatos !== null && !decisor,
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const { data } = await supabase.functions.invoke('hubspot-sync', { body: { type: 'contatos_do_negocio', id_hubspot: dealId } });
      return ((data as { contatos?: ContatoDoHubspot[] } | null)?.contatos ?? []) as ContatoDoHubspot[];
    },
  });
  // Só o nome do RESTAURANTE é "a casa". `nome` é o contato do cadastro quando há
  // empresa (Bicho Guloso: nome Giovane) — e esse é justamente quem queremos.
  const doCrm = escolherContato(doHubspot.data ?? [], [c?.empresa?.trim() ? c.empresa : c?.nome]);
  const responsavel = decisor
    ? `${decisor}${papel ? ` (${papel.toLowerCase()})` : ''}`
    : doCrm?.cargo
      ? `${doCrm.nome} (${doCrm.cargo.toLowerCase()})`
      : doData(doc.data?.socio) ?? (doCrm ? `${doCrm.nome} (contato)` : null);
  return { responsavel, cnpj: doc.data?.cnpj ?? null };
}

const doData = (socio: string | null | undefined) => (socio ? `${socio} (sócio)` : null);
