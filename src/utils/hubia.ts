// A parte da aba Hubia que não depende de tela: dá para testar com tsx (hubia.teste.ts).

/** Um anexo pronto para ir: imagem (com miniatura) ou PDF (sem miniatura, com o nome). */
export type Foto = { mimeType: string; data: string; mini: string; nome?: string };
export type Turno = {
  role: 'user' | 'model'; text: string;
  fotos?: string[]; docs?: string[]; fontes?: string[]; apoio?: string[]; aviso?: string; de?: string; voto?: 'sim' | 'nao';
};

export const SUGESTOES: Array<{ assunto: string; pergunta: string }> = [
  { assunto: 'OBJEÇÃO', pergunta: 'O cliente achou caro. O que eu respondo?' },
  { assunto: 'NA PORTA', pergunta: 'O dono nunca está. Como eu chego nele?' },
  { assunto: 'PRODUTO', pergunta: 'Integra com iFood e 99Food?' },
  { assunto: 'O APP', pergunta: 'Minha visita não contou no placar. Por quê?' },
];
export const PERGUNTAS_DO_PDF = ['Resuma este documento', 'O que importa aqui para a venda?'];
export const PERGUNTAS_DA_FOTO = ['O que você vê aqui?', 'Leia este cardápio: o que a Takeat resolve?', 'Que sistema é este e como eu comparo?'];

const FONTES: Record<string, string> = {
  wiki: 'Wiki', faq: 'FAQ', cards: 'Cards', integracoes: 'Integrações', mcp: 'Dados da loja', regras: 'Regras',
  playbooks: 'Playbooks', telas: 'Telas', patch_notes: 'Novidades', codigo: 'Código',
};
export const nomeDaFonte = (f: string): string => FONTES[f] ?? f;

export function cumprimentoDaHora(nome?: string | null, agora: Date = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(agora));
  const oi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0];
  return primeiro ? `${oi}, ${primeiro}.` : `${oi}.`;
}

/** A miniatura guardada na conversa só vale se for mesmo uma imagem gerada pelo app. */
export const miniValida = (m: unknown): m is string => typeof m === 'string' && m.startsWith('data:image/jpeg;base64,') && m.length < 60_000;

export type Parte = { texto: string; forte?: boolean; link?: string };
export type Bloco = { tipo: 'texto' | 'titulo' | 'item' | 'citacao'; partes: Parte[] };

/** Negrito e link dentro de uma linha. Só link http(s) vira link; destino inventado fica como texto. */
export function partesDaLinha(linha: string): Parte[] {
  const partes: Parte[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let fim = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(linha))) {
    if (m.index > fim) partes.push({ texto: linha.slice(fim, m.index) });
    if (m[1] != null) partes.push({ texto: m[1], forte: true });
    else if (/^https?:\/\//i.test(m[3])) partes.push({ texto: m[2], link: m[3] });
    else partes.push({ texto: m[2] });
    fim = m.index + m[0].length;
  }
  if (fim < linha.length) partes.push({ texto: linha.slice(fim) });
  return partes.map((p) => ({ ...p, texto: p.texto.replace(/\*\*/g, '').replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,;:!?]|$)/g, '$1$2') })).filter((p) => p.texto.length > 0);
}

/** A resposta da Hubia vem num markdown simples: título, lista, citação e negrito. */
export function blocosDaResposta(texto: string): Bloco[] {
  const blocos: Bloco[] = [];
  for (const bruta of String(texto ?? '').split('\n')) {
    // a Hubia às vezes põe emoji na saudação; a regra do app é zero emoji na tela
    const l = bruta.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/ {2,}/g, " ").trim();
    if (!l || /^-{3,}$/.test(l)) continue;
    let tipo: Bloco['tipo'] = 'texto';
    let corpo = l;
    if (/^#{1,4}\s+/.test(l)) { tipo = 'titulo'; corpo = l.replace(/^#{1,4}\s+/, ''); }
    else if (/^>\s?/.test(l)) { tipo = 'citacao'; corpo = l.replace(/^>\s?/, ''); }
    else if (/^([-*•]|\d+[.)])\s+/.test(l)) { tipo = 'item'; corpo = l.replace(/^([-*•]|\d+[.)])\s+/, ''); }
    // a fala pronta para o dono vem entre aspas, nem sempre marcada como citação
    else if (l.length > 30 && /^["“]/.test(l) && /["”]$/.test(l)) tipo = 'citacao';
    const partes = partesDaLinha(corpo);
    if (partes.length) blocos.push({ tipo, partes });
  }
  return blocos;
}

/** O texto como vai para a área de transferência: sem a marcação. */
export function textoLimpo(texto: string): string {
  return blocosDaResposta(texto).map((b) => (b.tipo === 'item' ? '• ' : '') + b.partes.map((p) => p.texto).join('')).join('\n');
}
