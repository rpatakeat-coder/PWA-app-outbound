/* Roda na raiz: npx tsx src/utils/registroDaFilaReciclagem.teste.ts */
import { pedidoDaReciclagem, textoDoSalvar } from './registroDaFila';

let falhas = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };
const base = { comoFoi: 'sem_interesse' as const, volta: null, outroDia: false, motivo: null, detalhe: '' };

ok(textoDoSalvar({ ...base, destino: null }).texto === 'Agora não, ou não vai comprar?' && !textoDoSalvar({ ...base, destino: null }).pode, 'sem interesse sem destino: o botão pergunta qual dos dois');
ok(textoDoSalvar({ ...base, destino: 'reciclagem', volta: '2027-01-04', motivoRec: '' }).texto === 'Escolha o motivo', 'reciclagem sem motivo: pede o motivo');
ok(textoDoSalvar({ ...base, destino: 'reciclagem', volta: null, motivoRec: 'Sem verba agora' }).texto === 'Escolha quando volta', 'reciclagem sem data: pede quando volta');
ok(textoDoSalvar({ ...base, destino: 'reciclagem', volta: '2027-01-04', motivoRec: 'Sem verba agora' }).pode, 'reciclagem com data e motivo: salva');
ok(textoDoSalvar({ ...base, destino: 'perdido' }).texto === 'Escolha o motivo' && textoDoSalvar({ ...base, destino: 'perdido', motivo: 'Preço' }).pode, 'perdido segue a regra de sempre');
ok(textoDoSalvar({ ...base, motivo: 'Preço' }).pode, 'quem chama sem dizer o destino (telas antigas) continua como antes');
const p = pedidoDaReciclagem({ dealId: '1', volta: '2027-01-04', motivo: 'Sem verba agora' });
ok(p.op === 'nota' && p.tipoAcao === 'proximo-passo' && p.data === '2027-01-04' && p.texto === 'Retomar contato · reciclagem · Sem verba agora', 'o passo da reciclagem: Retomar contato, na data de volta, com o motivo');

if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nreciclagem pela aba Hoje: tudo certo');
