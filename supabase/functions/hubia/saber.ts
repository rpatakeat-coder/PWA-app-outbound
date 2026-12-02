// O que a Hubia passa a saber do Field Sales (02/12/2026).
//
// A Hubia conhece o produto Takeat (wiki, FAQ, regras, lojas), mas não o trabalho do
// executivo de rua: o Playbook do Field e o uso do Cockpit e do app. Este módulo escolhe,
// para cada pergunta, os trechos desse material que respondem, e a função os entrega
// junto da conversa. Nada aqui chama IA: é busca por palavra, com peso por raridade.
//
// Funções puras, sem Deno: dá para testar com node.

export type Trecho = { fonte: 'manual' | 'playbook'; titulo: string; texto: string; chaves?: string; pagina?: string };

const VAZIAS = new Set(('a o e as os um uma uns umas de do da dos das no na nos nas em por para pra pro com sem que se eu ele ela '
  + 'meu minha meus minhas seu sua seus suas este esta esse essa isso isto aquele aquela como onde quando qual quais quem '
  + 'porque por que qu mas ou nem ja nao sim mais menos muito pouco tem ter tenho temos tinha foi ser sao esta estou estao estar '
  + 'fazer faco faz fazem feito posso pode podem poder devo deve quero quer preciso precisa vou vai ir la aqui ali so tambem '
  + 'ao aos pela pelo pelas pelos sobre entre ate depois antes agora hoje takeat coisa nunca sempre nele nela jeito forma dele dela me te '
  + 'bom dia boa tarde noite oi ola obrigado obrigada favor ai entao tipo ne').split(' '));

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

// Devolve os trechos que mais respondem à pergunta, até `tetoTotal` caracteres.
// Palavra no título ou nas chaves vale três vezes a palavra no corpo; o manual do Cockpit
// tem um empurrão, porque é a única fonte que diz onde clicar.
export function escolher(ix: Indice, pergunta: string, tetoTotal = 5200, maximo = 5): Trecho[] {
  const q = radicais(pergunta);
  if (!q.length) return [];
  const pontos = ix.trechos.map((t, i) => {
    let s = 0, casou = 0;
    for (const k of q) {
      const p = ix.peso.get(k);
      if (!p) continue;
      const r = ix.rad[i];
      let v = r.t.has(k) ? 3 * p : r.x.has(k) ? p : 0;
      // a pista da página soma ao que o trecho já tem: é ela que leva a pergunta ao capítulo certo
      if (r.p.has(k)) v += 1.6 * p;
      if (v) { s += v; casou++; }
    }
    if (t.fonte === 'manual') s *= 1.4;
    // quem casa só uma palavra de uma pergunta de várias quase nunca responde
    if (q.length >= 3 && casou < 2) s *= 0.35;
    return { i, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  if (!pontos.length) return [];
  const corte = Math.max(pontos[0].s * 0.45, 2.2);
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

export function material(trechos: Trecho[]): string {
  return trechos.map((t, n) => '[' + (n + 1) + '] ' + (t.fonte === 'manual' ? 'Manual do Cockpit e do app' : 'Playbook do Field') + ' · ' + t.titulo + '\n' + t.texto).join('\n\n');
}
