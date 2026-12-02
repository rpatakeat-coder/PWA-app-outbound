/* MEU FUNIL NO CELULAR (02/12/26, pacote do design "App Field", 4.8). Regras sem React.

   O executivo via a carteira dele por etapa só no computador (o Meu funil do Cockpit). Na rua, a pergunta é
   outra e mais curta: "o que eu tenho aberto, em que etapa, e qual está sem próximo passo?". A fonte é a mesma
   carteira que a aba Hoje já recebe da fila (uma leitura só, nada novo no banco).

   O pipeline de hoje tem seis etapas abertas. O desenho mostra quatro (o pipeline novo, que ainda não existe):
   aqui valem as seis de hoje, na ordem do funil. Reciclagem, se vier na carteira, fica recolhida no fim. */

export type LinhaDoFunil = {
  dealId: string; clientId: string | null; negocio: string; etapaId: string;
  mrr: number | null; proximoPasso: string | null; bairro?: string | null;
};
export type EstadoDoPasso = 'ok' | 'vencido' | 'sem';
export type CartaoDoFunil = LinhaDoFunil & { estado: EstadoDoPasso; passo: string };
export type GrupoDoFunil = { etapaId: string; rotulo: string; numero: number; cartoes: CartaoDoFunil[]; semPasso: number };

export const ETAPAS_ABERTAS: Array<{ id: string; rotulo: string }> = [
  { id: '1395880469', rotulo: 'Prospecção' }, { id: '1396005401', rotulo: 'Visita' }, { id: '1395880470', rotulo: 'Conversa com decisor' },
  { id: '1395880471', rotulo: 'Demo/Proposta' }, { id: '1395880472', rotulo: 'Negociação' }, { id: '1395880473', rotulo: 'Ag. Pagamento' },
];
export const ETAPA_RECICLAGEM = '1398311191';
const ETAPA_PAGAMENTO = '1395880473';

const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** o dia de Brasília de um instante ISO */
const diaBRT = (iso: string) => new Date(Date.parse(iso) - 3 * 3600000).toISOString().slice(0, 10);
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000);

/** A linha do passo: "amanhã", "sex 04/12", "vencido há 3 dias" ou "Sem próximo passo". */
export function passoDoCartao(l: LinhaDoFunil, hoje: string, semPassoIds: Set<string>): { estado: EstadoDoPasso; passo: string } {
  /* em Ag. Pagamento o passo é o pagamento, que não é do executivo: nunca cobra */
  if (l.etapaId === ETAPA_PAGAMENTO && !l.proximoPasso) return { estado: 'ok', passo: 'esperando o pagamento' };
  /* Quem decide se há passo é a fila (a mesma regra do Hoje e do Cockpit): ela vê a tarefa futura, o plano do dia e a
     data de próxima atividade. A data daqui é só a da tarefa aberta mais antiga e serve para escrever o texto
     (auditoria 02/12/26: uma tarefa velha esquecida não pode pintar de vermelho quem tem follow-up marcado). */
  const semPasso = semPassoIds.has(l.dealId);
  const dia = l.proximoPasso ? diaBRT(l.proximoPasso) : null, d = dia ? diasEntre(hoje, dia) : null;
  if (semPasso) {
    return d != null && d < 0 ? { estado: 'vencido', passo: `passo vencido há ${-d === 1 ? '1 dia' : `${-d} dias`}` } : { estado: 'sem', passo: 'Sem próximo passo' };
  }
  if (!dia || d == null || d < 0) return { estado: 'ok', passo: 'próximo passo marcado' };
  const dt = new Date(dia + 'T12:00:00Z');
  const quando = d === 0 ? 'hoje' : d === 1 ? 'amanhã' : `${SEM[dt.getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  return { estado: 'ok', passo: `próximo passo ${quando}` };
}

/** Os grupos na ordem do funil, só os que têm negócio; em cada um, primeiro quem está sem passo ou vencido. */
export function montarMeuFunil(carteira: LinhaDoFunil[], hoje: string, semPassoIds: Set<string>): {
  grupos: GrupoDoFunil[]; reciclagem: CartaoDoFunil[]; abertos: number; semPasso: number;
} {
  const peso = (e: EstadoDoPasso) => (e === 'sem' ? 0 : e === 'vencido' ? 1 : 2);
  const cartao = (l: LinhaDoFunil): CartaoDoFunil => ({ ...l, ...passoDoCartao(l, hoje, semPassoIds) });
  const ordenar = (a: CartaoDoFunil, b: CartaoDoFunil) => peso(a.estado) - peso(b.estado) || (b.mrr ?? 0) - (a.mrr ?? 0) || a.negocio.localeCompare(b.negocio);
  const grupos = ETAPAS_ABERTAS.map((e, i) => {
    const cartoes = (carteira ?? []).filter((l) => l.etapaId === e.id).map(cartao).sort(ordenar);
    return { etapaId: e.id, rotulo: e.rotulo, numero: i + 1, cartoes, semPasso: cartoes.filter((c) => c.estado !== 'ok').length };
  }).filter((g) => g.cartoes.length > 0);
  const reciclagem = (carteira ?? []).filter((l) => l.etapaId === ETAPA_RECICLAGEM).map((l) => {
    const volta = l.proximoPasso ? diaBRT(l.proximoPasso) : null;
    return { ...l, estado: 'ok' as EstadoDoPasso, passo: volta ? `volta em ${volta.slice(8, 10)}/${volta.slice(5, 7)}` : 'sem data de volta' };
  }).sort((a, b) => a.negocio.localeCompare(b.negocio));
  return { grupos, reciclagem, abertos: grupos.reduce((n, g) => n + g.cartoes.length, 0), semPasso: grupos.reduce((n, g) => n + g.semPasso, 0) };
}

/** A linha de baixo do título e do atalho: "12 negócios abertos · 5 sem próximo passo". */
export function resumoDoFunil(abertos: number, semPasso: number): string {
  const a = abertos === 1 ? '1 negócio aberto' : `${abertos} negócios abertos`;
  return semPasso ? `${a} · ${semPasso} sem próximo passo` : abertos ? `${a} · todos com próximo passo` : 'nenhum negócio aberto';
}
