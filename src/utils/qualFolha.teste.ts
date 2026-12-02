/* Roda na raiz: npx tsx src/utils/qualFolha.teste.ts */
import { pedeFichaDeRua, pedeRelacionamento } from './qualFolha';

let falhas = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };

ok(pedeFichaDeRua('lead') && pedeFichaDeRua('churn'), 'lead e ex-cliente recebem a ficha de rua');
ok(!pedeFichaDeRua('cliente') && !pedeFichaDeRua('ganho_fs') && !pedeFichaDeRua(null) && !pedeFichaDeRua(undefined), 'cliente ativo e status vazio não recebem a ficha de rua');
ok(pedeRelacionamento('cliente') && pedeRelacionamento('ganho_fs'), 'cliente da base e cliente ganho pelo Field recebem a folha de relacionamento');
ok(!pedeRelacionamento('lead') && !pedeRelacionamento('churn') && !pedeRelacionamento(null), 'lead e ex-cliente não recebem a folha de relacionamento');
ok(['lead', 'churn', 'cliente', 'ganho_fs'].every((s) => pedeFichaDeRua(s) !== pedeRelacionamento(s)), 'todo status de lugar visitável recebe exatamente uma folha');

if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nqual folha: tudo certo');
