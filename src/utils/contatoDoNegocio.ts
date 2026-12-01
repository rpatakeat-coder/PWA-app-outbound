// Qual contato do negócio no HubSpot é o responsável pelo restaurante (01/12/26).
// Puro, sem banco: testado em contatoDoNegocio.teste.ts.
const limpo = (v: unknown) => String(v ?? '').trim();

export type ContatoDoHubspot = { nome: string; cargo: string | null };

const semAcento = (v: unknown) => limpo(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * O contato que é gente: Dono primeiro, depois Gerente, depois qualquer um que
 * não seja o próprio restaurante (o CRM cadastra a casa como contato — "DISTRIBUIDORA
 * PAI E FILHOS" — e o dono vem como segundo contato). Só lixo ("." ou "-") não conta.
 */
export function escolherContato(contatos: ContatoDoHubspot[], nomesDaCasa: unknown[]): ContatoDoHubspot | null {
  const casa = new Set(nomesDaCasa.map(semAcento).filter(Boolean));
  const gente = contatos.filter((x) => /[a-zà-ÿ]/i.test(x.nome) && !casa.has(semAcento(x.nome)));
  const cargo = (re: RegExp) => gente.find((x) => re.test(limpo(x.cargo)));
  const achado = cargo(/^dono$/i) ?? cargo(/^gerente$/i) ?? gente[0] ?? null;
  if (!achado) return null;
  return { nome: achado.nome, cargo: /^(dono|gerente)$/i.test(limpo(achado.cargo)) ? limpo(achado.cargo) : null };
}
