// npx tsx src/utils/falaHubia.teste.ts
/* o sintetizador de mentira entra antes do módulo: ele olha `window` na hora de falar */
type T = { text: string; lang: string; voice: { name: string } | null; rate: number; pitch: number; volume: number; onend: (() => void) | null; onerror: (() => void) | null };
const ditos: T[] = [];
let fila: { u: T; t: ReturnType<typeof setTimeout> }[] = [];
let cancelou = 0;
const VOZES = [{ name: 'Microsoft Daniel - Portuguese (Brazil)', lang: 'pt-BR' }, { name: 'Microsoft Francisca Online (Natural) - Portuguese (Brazil)', lang: 'pt-BR' }];
(globalThis as unknown as { window: unknown }).window = {
  speechSynthesis: {
    getVoices: () => VOZES,
    speak: (u: T) => { ditos.push(u); const t = setTimeout(() => { fila = fila.filter((x) => x.u !== u); u.onend?.(); }, 5); fila.push({ u, t }); },
    /* como no Safari e no Firefox: o trecho interrompido avisa por onend */
    cancel: () => { cancelou++; const f = fila; fila = []; f.forEach((x) => { clearTimeout(x.t); x.u.onend?.(); }); },
  },
  SpeechSynthesisUtterance: function (this: T, texto: string) { this.text = texto; this.volume = 1; this.rate = 1; this.pitch = 1; this.voice = null; this.onend = null; this.onerror = null; },
};

let falhas = 0;
const igual = (nome: string, veio: unknown, esperado: unknown) => {
  const a = JSON.stringify(veio), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU ${nome}\n  veio:     ${a}\n  esperado: ${b}`); } else console.log(`ok ${nome}`);
};
const espera = (ms: number) => new Promise((z) => setTimeout(z, ms));
const V = (name: string, lang: string) => ({ name, lang });

void (async () => {
  const { calar, escolherVoz, falar, partesDaFala, temFala, textoParaFalar } = await import('./falaHubia');

  igual('prefere a Francisca à voz de homem', escolherVoz([V('Microsoft Antonio Online (Natural)', 'pt-BR'), V('Microsoft Francisca Online (Natural)', 'pt-BR')])?.name, 'Microsoft Francisca Online (Natural)');
  igual('no Chrome fica com a do Google', escolherVoz([V('Microsoft Daniel', 'pt-BR'), V('Google português do Brasil', 'pt-BR')])?.name, 'Google português do Brasil');
  igual('Luciana no iPhone', escolherVoz([V('Felipe', 'pt-BR'), V('Luciana', 'pt-BR'), V('Samantha', 'en-US')])?.name, 'Luciana');
  igual('só voz de homem: nenhuma pelo nome', escolherVoz([V('Microsoft Daniel', 'pt-BR')]), null);
  igual('voz do Brasil sem nome conhecido serve', escolherVoz([V('português Brasil', 'pt_BR')])?.name, 'português Brasil');
  igual('não pega Portugal nem outro idioma', escolherVoz([V('Joana', 'pt-PT'), V('Maria', 'es-ES')]), null);
  igual('lista vazia não quebra', [escolherVoz([]), escolherVoz(null)], [null, null]);

  const s = textoParaFalar('## Plano\n**Takeat PDV** custa R$ 199,90 por mês.\n- Integra com *iFood*\n- [Veja a wiki](https://wiki.exemplo.com/pdv)\n> "Dono, o senhor economiza 12%."\nMais em https://exemplo.com/planos 🚀');
  igual('sem marcação', /[*#>•]/.test(s), false);
  igual('link vira só o rótulo', [s.includes('Veja a wiki'), s.includes('http'), s.includes('wiki.exemplo')], [true, false, false]);
  igual('sem emoji', s.includes('🚀'), false);
  igual('o preço fica inteiro', s.includes('R$ 199,90'), true);
  igual('linha sem ponto ganha a pausa', [s.startsWith('Plano.\n'), s.includes('Integra com iFood.')], [true, true]);
  igual('vazio não quebra', [textoParaFalar(null), textoParaFalar('')], ['', '']);

  const longo = 'O plano custa R$ 1.200,50 por mês e inclui 3.500 pedidos. ' + 'Ele integra com o iFood e com o 99Food sem custo extra, e a ativação leva dois dias úteis. '.repeat(8) + 'Combinado?';
  const p = partesDaFala(longo);
  igual('texto longo vira vários trechos', p.length >= 4, true);
  igual('nenhum trecho passa de 260', p.every((x) => x.length <= 260), true);
  igual('nada se perde', p.join(' ').replace(/\s+/g, ' '), longo.replace(/\s+/g, ' ').trim());
  igual('não corta dentro do número', [p.some((x) => x.includes('R$ 1.200,50')), p.some((x) => x.includes('3.500 pedidos'))], [true, true]);
  const semPonto = partesDaFala('palavra '.repeat(120).trim());
  igual('frase enorme sem pontuação também é cortada', [semPonto.length >= 3, semPonto.every((x) => x.length <= 260)], [true, true]);

  igual('o aparelho tem voz', temFala(), true);
  let acabou = 0;
  falar('**Primeira frase.** Segunda frase.\n- Terceira\n\n' + 'Quarta frase bem comprida para forçar outro trecho da leitura em voz alta, com mais palavras do que cabe em um só. '.repeat(3), () => { acabou++; });
  await espera(120);
  igual('leu tudo, em ordem', [ditos.length >= 2, ditos[0].text.startsWith('Primeira frase.'), ditos.map((u) => u.text).join(' ').includes('Terceira.')], [true, true, true]);
  igual('voz de mulher em todos os trechos', ditos.every((u) => /Francisca/.test(u.voice?.name ?? '')), true);
  igual('português do Brasil, mais aguda e mais ágil', ditos.every((u) => u.lang === 'pt-BR' && u.pitch > 1 && u.pitch <= 1.3 && u.rate > 1 && u.rate <= 1.2), true);
  igual('avisa uma vez que acabou', acabou, 1);

  const antes = ditos.length;
  falar('Uma. Duas. ' + 'Três bem comprida para virar outro trecho, com mais palavras do que cabe em duzentos caracteres de uma leitura só, e mais um pouco para garantir a quebra em dois. '.repeat(2), () => { acabou++; });
  calar();
  await espera(60);
  igual('calada, não sai mais nenhum trecho', ditos.length - antes, 1);
  igual('calada, não avisa que acabou', acabou, 1);
  igual('cancelou no sintetizador', cancelou >= 2, true);
  igual('texto sem nada a dizer não fala', falar('🚀', () => undefined), false);

  if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
  console.log('\nvoz da Hubia: tudo certo');
  process.exit(0);
})();
