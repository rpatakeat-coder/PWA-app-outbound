// npx tsx src/utils/hubia.teste.ts
import { blocosDaResposta, cumprimentoDaHora, miniValida, nomeDaFonte, partesDaLinha, textoLimpo } from './hubia';

let falhas = 0;
const igual = (nome: string, veio: unknown, esperado: unknown) => {
  const a = JSON.stringify(veio), b = JSON.stringify(esperado);
  if (a !== b) { falhas++; console.error(`FALHOU ${nome}\n  veio:     ${a}\n  esperado: ${b}`); } else console.log(`ok ${nome}`);
};

const r = '**Sim, integra.** A Takeat recebe os pedidos.\n\n- O pedido cai na **fila**\n- O estoque baixa\n\n## Para dizer ao dono\n> "O senhor para de digitar."\n\n---\n1. Primeiro passo';
const b = blocosDaResposta(r);
igual('tipos dos blocos', b.map((x) => x.tipo), ['texto', 'item', 'item', 'titulo', 'citacao', 'item']);
igual('negrito no começo', b[0].partes, [{ texto: 'Sim, integra.', forte: true }, { texto: ' A Takeat recebe os pedidos.' }]);
igual('negrito no item', b[1].partes, [{ texto: 'O pedido cai na ' }, { texto: 'fila', forte: true }]);
igual('lista numerada', b[5].partes, [{ texto: 'Primeiro passo' }]);

igual('link http vira link', partesDaLinha('Veja [o guia](https://exemplo.com/a) agora'), [{ texto: 'Veja ' }, { texto: 'o guia', link: 'https://exemplo.com/a' }, { texto: ' agora' }]);
igual('link inventado vira texto', partesDaLinha('Veja [o manual](manual-do-cockpit)'), [{ texto: 'Veja ' }, { texto: 'o manual' }]);
igual('link javascript não passa', partesDaLinha('[x](javascript:alert(1))').some((p) => p.link), false);
igual('asterisco solto some', partesDaLinha('negrito **aberto sem fechar'), [{ texto: 'negrito aberto sem fechar' }]);
igual('itálico perde a marca', partesDaLinha('o *Kitchen Display* é a tela'), [{ texto: 'o Kitchen Display é a tela' }]);

igual('emoji sai da resposta', blocosDaResposta('Bom dia! Tudo certo. 😊 Manda aí')[0].partes, [{ texto: 'Bom dia! Tudo certo. Manda aí' }]);
igual('fala entre aspas vira citação', blocosDaResposta('"O senhor para de digitar pedido duas vezes."')[0].tipo, 'citacao');
igual('frase curta entre aspas não vira', blocosDaResposta('"prova"')[0].tipo, 'texto');
igual('texto limpo', textoLimpo('**Sim.**\n- um\n> "dois"'), 'Sim.\n• um\n"dois"');
igual('fonte conhecida', nomeDaFonte('mcp'), 'Dados da loja');
igual('fonte nova passa como veio', nomeDaFonte('outra'), 'outra');

// 15h UTC = 12h em Brasília; 01h UTC = 22h do dia anterior em Brasília
igual('boa tarde ao meio-dia', cumprimentoDaHora('Julyan Ribeiro', new Date('2026-12-02T15:00:00Z')), 'Boa tarde, Julyan.');
igual('boa noite pela hora de Brasília', cumprimentoDaHora('', new Date('2026-12-03T01:00:00Z')), 'Boa noite.');
igual('bom dia', cumprimentoDaHora(null, new Date('2026-12-02T11:30:00Z')), 'Bom dia.');

igual('miniatura boa', miniValida('data:image/jpeg;base64,AAAA'), true);
igual('miniatura de outro tipo', miniValida('data:text/html;base64,AAAA'), false);
igual('miniatura que é endereço', miniValida('https://exemplo.com/a.jpg'), false);

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\ntudo certo');
