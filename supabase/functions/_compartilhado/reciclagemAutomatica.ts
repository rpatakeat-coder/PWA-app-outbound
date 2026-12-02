// A REGRA DA RECICLAGEM AUTOMÁTICA, sem rede e sem banco (02/12/26, Julyan: "a gente não tinha feito o prazo
// de mais de 15 dias ir pra reciclagem? ... vamos limpar esse funil"). Quem lê o HubSpot e grava é a Edge
// reciclagem-automatica; aqui só se decide QUEM vai, para a regra ser testada sozinha
// (scripts/testar-reciclagem-automatica.cjs).
//
// Vai para Reciclagem o negócio que, ao mesmo tempo:
//   - está numa etapa aberta ANTES do pagamento (Prospecção, Visita, Conversa com decisor, Demo/Proposta,
//     Negociação). Ag. Pagamento nunca entra: é da automação do Asaas;
//   - é de um executivo ativo do time (a carteira do gestor, de quem saiu e a sem dono não entram aqui);
//   - está TRAVADO pela mesma conta do Cockpit (passou da régua da etapa e não tem atividade marcada à frente);
//   - passou do limite de dias úteis sem toque (15);
//   - NÃO está no Planejamento de hoje em diante. No Cockpit, estar no plano já é ter próximo passo
//     (proximoPassoDoLead); o HubSpot não sabe do plano, então quem protege é esta regra.
// Negócio de teste não entra. O dono não muda.

export const ETAPAS_QUE_RECICLAM: Record<string, string> = {
  '1395880469': 'Prospecção',
  '1396005401': 'Visita',
  '1395880470': 'Conversa com Decisor',
  '1395880471': 'Demo/Proposta',
  '1395880472': 'Negociação',
};
export const ETAPA_RECICLAGEM = '1398311191';
export const EH_TESTE = /(^|[\s\-_])(teste|test)([\s\-_]|$)|^zz[\s_]|escrit[oó]rio da takeat/i;

export type Config = { ligado: boolean; dias: number; teto: number; freio: number; aviso: number };
export const CONFIG_PADRAO: Config = { ligado: false, dias: 15, teto: 40, freio: 120, aviso: 3 };

export function lerConfig(bruto: unknown): Config {
  const c = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const n = (v: unknown, padrao: number, min: number, max: number) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= min && x <= max ? Math.round(x) : padrao;
  };
  return {
    ligado: c.ligado === true,
    // menos de 10 dias úteis nunca: um número digitado errado não pode varrer o funil
    dias: n(c.dias, CONFIG_PADRAO.dias, 10, 90),
    teto: n(c.teto, CONFIG_PADRAO.teto, 1, 60),
    freio: n(c.freio, CONFIG_PADRAO.freio, 1, 500),
    aviso: n(c.aviso, CONFIG_PADRAO.aviso, 0, 10),
  };
}

export type Negocio = {
  id: string; nome: string; etapaId: string; donoId: string | null;
  dias: number; travado: boolean; noPlano?: boolean;
};
export type Linha = { id: string; nome: string; dono: string; etapa: string; dias: number };
export type Plano = {
  vao: Linha[];        // os que esta rodada move (os mais antigos primeiro, até o teto)
  ficaram: number;     // passaram do limite mas não couberam no teto: vão na próxima rodada
  a_caminho: Linha[];  // travados que chegam ao limite em até `aviso` dias úteis
  freio: boolean;      // gente demais de uma vez: a rodada não move ninguém e avisa
};

export function planejar(negocios: Negocio[], donosDoTime: Record<string, string>, cfg: Config): Plano {
  const linha = (n: Negocio): Linha => ({
    id: n.id, nome: n.nome, dono: donosDoTime[String(n.donoId)] ?? String(n.donoId ?? ''),
    etapa: ETAPAS_QUE_RECICLAM[n.etapaId] ?? n.etapaId, dias: n.dias,
  });
  const elegiveis = negocios.filter((n) =>
    !!ETAPAS_QUE_RECICLAM[n.etapaId] && !!n.donoId && !!donosDoTime[String(n.donoId)]
    && !EH_TESTE.test(n.nome || '') && n.travado === true && n.noPlano !== true && Number.isFinite(n.dias));
  const porIdade = (a: Negocio, b: Negocio) => b.dias - a.dias || (a.id < b.id ? -1 : 1);
  const passaram = elegiveis.filter((n) => n.dias > cfg.dias).sort(porIdade);
  const aCaminho = elegiveis.filter((n) => n.dias <= cfg.dias && n.dias > cfg.dias - cfg.aviso).sort(porIdade);
  if (passaram.length > cfg.freio) return { vao: [], ficaram: passaram.length, a_caminho: aCaminho.map(linha), freio: true };
  return {
    vao: passaram.slice(0, cfg.teto).map(linha),
    ficaram: Math.max(0, passaram.length - cfg.teto),
    a_caminho: aCaminho.map(linha),
    freio: false,
  };
}

export function textoDaNota(l: Linha, limite: number): string {
  return 'Reciclagem automática (Cockpit): ' + l.dias + ' dias úteis sem contato e sem próximo passo marcado, em '
    + l.etapa + '. O limite é ' + limite + ' dias úteis. O dono continua o mesmo; para retomar, é só voltar a etapa.';
}
