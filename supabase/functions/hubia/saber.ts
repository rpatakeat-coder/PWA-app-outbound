// O que a Hubia passa a saber do Field Sales (02/12/2026).
//
// A Hubia conhece o produto Takeat (wiki, FAQ, regras, lojas), mas não o trabalho do
// executivo de rua: o Playbook do Field e o uso do Cockpit e do app. Este módulo escolhe,
// para cada pergunta, os trechos desse material que respondem, e a função os entrega
// junto da conversa. Nada aqui chama IA: é busca por palavra, com peso por raridade.
//
// Funções puras, sem Deno: dá para testar com node.

export type Trecho = { fonte: 'manual' | 'playbook' | 'trilha'; titulo: string; texto: string; chaves?: string; pagina?: string };

const VAZIAS = new Set(('a o e as os um uma uns umas de do da dos das no na nos nas em por para pra pro com sem que se eu ele ela '
  + 'meu minha meus minhas seu sua seus suas este esta esse essa isso isto aquele aquela como onde quando qual quais quem '
  + 'porque por que qu mas ou nem ja nao sim mais menos muito pouco tem ter tenho temos tinha foi ser sao esta estou estao estar '
  + 'fazer faco faz fazem feito posso pode podem poder devo deve quero quer preciso precisa vou vai ir la aqui ali so tambem '
  + 'ao aos pela pelo pelas pelos sobre entre ate depois antes agora hoje takeat coisa nunca sempre nele nela jeito forma dele dela me te '
  + 'bom dia boa tarde noite oi ola obrigado obrigada favor ai entao tipo ne '
  // palavras que aparecem em qualquer pergunta, de produto ou de rua: sozinhas não dizem o assunto
  + 'cliente clientes dono dona loja lojas restaurante restaurantes sistema sistemas funciona funcionar funcionam passa passar alguma algum '
  + 'existe existem serve usa usar uso gente voces voce nosso nossa').split(' '));

export function semAcento(s: string): string {
  return String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
// radical simples: tira plural e final de verbo e corta em 6 letras, para "planejar", "planejamento"
// e "planejo" se acharem, e "chego" achar "chegar"
function radical(p: string): string {
  let r = p;
  if (r.length > 4 && r.endsWith('s')) r = r.slice(0, -1);
  const m = r.match(/^(.{4,}?)(ando|endo|indo|ar|er|ir|ou|ei|am|em|o|a|e)$/);
  if (m) r = m[1];
  return r.length > 6 ? r.slice(0, 6) : r;
}
export function radicais(texto: string): string[] {
  const vistos = new Set<string>();
  for (const p of semAcento(texto).split(/[^a-z0-9]+/)) {
    if (p.length < 3 || VAZIAS.has(p)) continue;
    vistos.add(radical(p));
  }
  return [...vistos];
}

const ENTIDADES: Record<string, string> = { '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#39;': "'", '&nbsp;': ' ' };
export function semTags(html: string): string {
  return String(html ?? '')
    .replace(/<(br|\/p|\/li|\/h\d|\/tr|\/blockquote)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(quot|amp|lt|gt|#39|nbsp);/g, (m) => ENTIDADES[m] ?? m)
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
}

// Cada página do Playbook vira um trecho por título de segundo ou terceiro nível.
export function trechosDoPlaybook(playbook: any, pistas: Record<string, string> = {}, teto = 1700): Trecho[] {
  const saida: Trecho[] = [];
  for (const pg of (playbook?.paginas ?? [])) {
    const html = String(pg?.html ?? '');
    const partes = html.split(/(?=<h[23][ >])/i);
    for (const parte of partes) {
      const m = parte.match(/^<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
      const cab = m ? semTags(m[1]) : '';
      const corpo = semTags(m ? parte.slice(m[0].length) : parte);
      if (corpo.length < 60) continue;
      const titulo = String(pg?.titulo ?? '') + (cab ? ' › ' + cab : '');
      // trecho longo é cortado em pedaços, cada um com o título, para nenhum estourar o teto
      for (let i = 0, n = 1; i < corpo.length; i += teto, n++) {
        let fim = Math.min(corpo.length, i + teto);
        if (fim < corpo.length) { const q = corpo.lastIndexOf('\n', fim); if (q > i + teto * 0.6) fim = q; }
        saida.push({ fonte: 'playbook', titulo: titulo + (n > 1 ? ' (parte ' + n + ')' : ''), texto: corpo.slice(i, fim).trim(), pagina: String(pg?.resumo ?? '') + ' ' + (pistas[String(pg?.id ?? '')] ?? '') });
        if (fim !== Math.min(corpo.length, i + teto)) i = fim - teto; // o próximo começa onde este parou
      }
    }
  }
  return saida;
}

export type Indice = { trechos: Trecho[]; rad: { t: Set<string>; p: Set<string>; x: Set<string> }[]; peso: Map<string, number> };
export function indexar(trechos: Trecho[]): Indice {
  const rad = trechos.map((t) => ({ t: new Set(radicais(t.titulo + ' ' + (t.chaves ?? ''))), p: new Set(radicais(t.pagina ?? '')), x: new Set(radicais(t.texto)) }));
  const conta = new Map<string, number>();
  // a raridade se mede no título e no corpo; a pista da página se repete em todo trecho dela e não entra na conta
  for (const r of rad) for (const k of new Set([...r.t, ...r.x])) conta.set(k, (conta.get(k) ?? 0) + 1);
  for (const r of rad) for (const k of r.p) if (!conta.has(k)) conta.set(k, 8);
  const peso = new Map<string, number>();
  for (const [k, n] of conta) peso.set(k, Math.log(1 + trechos.length / n));
  return { trechos, rad, peso };
}

// Palavras que só existem no trabalho do Field: uma delas sozinha já diz que a pergunta é nossa
// ("quem é o meu padrinho?"). Não entra aqui palavra que também é do produto (plano, sistema,
// delivery, pagamento, cardápio): essas continuam precisando de duas para trazer material.
const NOSSAS = new Set(radicais('padrinho daily rampa rampagem reciclagem trilha selo selos formatura marcos cockpit planejamento placar bônus comissão variável funil cheguei check-in role-play prospecção follow-up decisor objeção hubspot onboarding carteira território microrrota indicação proposta churn'));

// Jeitos de falar que só fazem sentido inteiros: as palavras soltas ("dono", "sistema", "está")
// são genéricas demais para escolher material, mas a frase é um assunto nosso.
const FRASES: [RegExp, string][] = [
  [/\b(dono|dona|ele|ela|gerente|decisor|socio)\s+(nunca|nao|quase nunca)\s+(esta|estava|fica|aparece|atende)\b/, ' decisor barreira '],
  [/\bja\s+(tem|tenho|usa|uso|possui|trabalha com)\s+(um\s+|outro\s+)?sistema\b/, ' objecao concorrente trocar '],
  [/\b(achou|acha|ta|esta|muito)\s+caro\b/, ' objecao caro '],
  [/\bvou\s+pensar\b/, ' objecao pensar '],
  [/\bcliente\s+(quer|vai|pediu para|pediu pra|ameacou)\s+(cancelar|sair|trocar)\b/, ' churn retencao '],
];
export function comFrases(pergunta: string): string {
  const p = semAcento(pergunta);
  return pergunta + FRASES.map(([re, extra]) => (re.test(p) ? extra : '')).join('');
}

// Devolve os trechos que respondem à pergunta, até `tetoTotal` caracteres, ou NADA.
//
// A régua é alta de propósito (02/12/2026): a Hubia responde melhor sozinha sobre o produto, e
// material que só "parece" com a pergunta atrapalha. Só conta palavra da pergunta que esteja no
// TÍTULO, nas CHAVES do manual ou na PISTA da página; palavra que aparece só no corpo do texto
// é coincidência e não escolhe nada. E precisa casar pelo menos duas palavras fortes (uma só
// basta quando ela é das NOSSAS).
export function escolher(ix: Indice, pergunta: string, tetoTotal = 4200, maximo = 4): Trecho[] {
  const q = radicais(comFrases(pergunta));
  if (!q.length) return [];
  const precisa = 2;
  const pontos = ix.trechos.map((t, i) => {
    const r = ix.rad[i];
    let s = 0, fortes = 0, nossa = false;
    for (const k of q) {
      const p = ix.peso.get(k);
      if (!p) continue;
      const noTitulo = r.t.has(k), naPista = r.p.has(k);
      if (noTitulo || naPista) { fortes++; if (NOSSAS.has(k)) nossa = true; s += (noTitulo ? 3 : 0) * p + (naPista ? 1.6 : 0) * p; }
      else if (r.x.has(k)) s += 0.3 * p; // só desempata entre quem já passou
    }
    if (fortes < precisa && !nossa) return { i, s: 0 };
    // o manual diz onde clicar e vem na frente; a trilha complementa e vem atrás
    if (t.fonte === 'manual') s *= 2;
    if (t.fonte === 'trilha') s *= 0.8;
    return { i, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  if (!pontos.length) return [];
  const corte = pontos[0].s * 0.55;
  const saida: Trecho[] = [];
  let soma = 0;
  for (const p of pontos) {
    if (p.s < corte || saida.length >= maximo) break;
    const t = ix.trechos[p.i];
    if (soma + t.texto.length > tetoTotal && saida.length) continue;
    saida.push(t); soma += t.texto.length;
  }
  return saida;
}

export const ROTULO: Record<string, string> = { manual: 'Manual do Cockpit e do app', playbook: 'Playbook do Field', trilha: 'Trilha de entrada do Field' };
export function material(trechos: Trecho[]): string {
  return trechos.map((t, n) => '[' + (n + 1) + '] ' + ROTULO[t.fonte] + ' · ' + t.titulo + '\n' + t.texto).join('\n\n');
}
