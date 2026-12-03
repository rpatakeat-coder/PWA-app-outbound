/* A voz da Hubia: ela lê a resposta em voz alta, com voz de mulher em português do Brasil,
   a melhor que o aparelho tiver, um pouco mais aguda e mais ágil que a leitura padrão.
   É a mesma regra do Cockpit (TD.fala*, no bloco td-js do template). */
import { blocosDaResposta } from './hubia';

type Voz = { name: string; lang: string };
type Trecho = { lang: string; voice: unknown; rate: number; pitch: number; volume: number; onend: (() => void) | null; onerror: (() => void) | null };
type Sintetizador = { getVoices: () => Voz[]; speak: (u: Trecho) => void; cancel: () => void };

/* a ordem de preferência: as vozes neurais de mulher primeiro; nome de homem nunca */
const MULHER = [/francisca/i, /thalita/i, /google portugu/i, /luciana/i, /fernanda|let[ií]cia|brenda|elza|giovanna|manuela|yara|leila|maria/i];
const HOMEM = /daniel|ant[oô]nio|felipe|f[aá]bio|donato|humberto|j[uú]lio|nicolau|val[eé]rio|eddy|reed|rocko|grandpa/i;

export function escolherVoz<V extends Voz>(vozes: readonly V[] | null | undefined): V | null {
  const br = (vozes ?? []).filter((v) => v && /^pt[-_]br/i.test(String(v.lang || '')));
  for (const padrao of MULHER) {
    const achou = br.find((v) => padrao.test(String(v.name || '')));
    if (achou) return achou;
  }
  return br.find((v) => !HOMEM.test(String(v.name || ''))) ?? null;
}

/** O que ela diz: a resposta sem a marcação, sem endereço de link e sem emoji. */
export function textoParaFalar(texto: string | null | undefined): string {
  return blocosDaResposta(String(texto ?? '')).map((b) => {
    const l = b.partes.map((p) => p.texto).join('')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
      .split('_').join(' ').replace(/\s+/g, ' ').trim();
    if (!l) return '';
    return '.!?:;…'.includes(l.charAt(l.length - 1)) ? l : `${l}.`;
  }).filter(Boolean).join('\n');
}

/** Em pedaços curtos: o Chrome corta a fala no meio quando o trecho é longo. */
export function partesDaFala(s: string): string[] {
  const frases: string[] = []; let atual = '';
  const fecha = () => { const f = atual.trim(); if (f) frases.push(f); atual = ''; };
  for (let k = 0; k < s.length; k++) {
    const c = s.charAt(k), prox = s.charAt(k + 1);
    if (c === '\n') { fecha(); continue; }
    atual += c;
    if ('.!?…'.includes(c) && (!prox || prox === ' ' || prox === '\n')) fecha();
    else if (atual.length >= 180 && (c === ',' || c === ';' || c === ':')) fecha();
    else if (atual.length >= 240 && c === ' ') fecha();
  }
  fecha();
  const partes: string[] = [];
  for (const f of frases) {
    const u = partes.length - 1;
    if (u >= 0 && `${partes[u]} ${f}`.length <= 200) partes[u] += ` ${f}`; else partes.push(f);
  }
  return partes;
}

function sintetizador(): { sint: Sintetizador; Novo: new (t: string) => Trecho } | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { speechSynthesis?: Sintetizador; SpeechSynthesisUtterance?: new (t: string) => Trecho };
  return w.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function' ? { sint: w.speechSynthesis, Novo: w.SpeechSynthesisUtterance } : null;
}
export const temFala = () => !!sintetizador();

/* cada leitura tem um número: o trecho interrompido ainda avisa que acabou, e sem o número ele religaria a fila */
let vez = 0;
let guardado: Trecho | null = null;
let destravada = false;

/** O primeiro som precisa nascer de um toque da pessoa (regra do navegador, sobretudo no iPhone):
 *  um trecho mudo no toque libera a fala que vem depois, quando a resposta chega. */
export function destravarFala() {
  const s = sintetizador();
  if (!s || destravada) return;
  destravada = true;
  try { const u = new s.Novo(' '); u.volume = 0; u.lang = 'pt-BR'; s.sint.speak(u); } catch { /* sem voz neste aparelho */ }
}

export function calar() {
  vez++; guardado = null;
  const s = sintetizador();
  if (s) { try { s.sint.cancel(); } catch { /* já calada */ } }
}

/** Lê o texto. `aoAcabar` é chamado uma vez, quando ela termina sozinha (não quando é calada). */
export function falar(texto: string, aoAcabar: () => void): boolean {
  const s = sintetizador();
  if (!s) return false;
  const partes = partesDaFala(textoParaFalar(texto));
  calar();
  if (!partes.length) return false;
  let voz: Voz | null = null;
  try { voz = escolherVoz(s.sint.getVoices()); } catch { voz = null; }
  const minha = ++vez;
  let k = 0;
  const acabou = () => { if (vez !== minha) return; vez++; guardado = null; aoAcabar(); };
  const proxima = () => {
    if (vez !== minha) return;
    if (k >= partes.length) { acabou(); return; }
    const u = new s.Novo(partes[k++]);
    u.lang = 'pt-BR'; if (voz) u.voice = voz;
    u.rate = 1.1; u.pitch = 1.12;
    u.onend = proxima; u.onerror = acabou;
    /* a referência fica guardada: sem ela o navegador pode descartar o trecho antes do fim */
    guardado = u;
    try { s.sint.speak(u); } catch { acabou(); }
  };
  proxima();
  return true;
}

/* a lista de vozes chega depois: pedir cedo faz ela estar pronta na primeira resposta */
{ const s = sintetizador(); if (s) { try { s.sint.getVoices(); } catch { /* sem voz neste aparelho */ } } }
