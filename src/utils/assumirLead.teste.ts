// Teste da regra do "É meu" em ex-cliente. Roda: npx tsx src/utils/assumirLead.teste.ts
import { podeReativar } from './entrarEmProspeccao';

let falhas = 0;
const ok = (c: unknown, m: string) => { if (c) console.log('OK   ', m); else { falhas++; console.log('FALHA', m); } };
const RECUSA = 'Este negócio não está no funil do Field Sales.';

ok(podeReativar({ status: 'churn', vendedor_id_hubspot: null }, '10', RECUSA), 'ex-cliente sem dono: o É meu vira reativação');
ok(podeReativar({ status: 'churn', vendedor_id_hubspot: '10' }, '10', RECUSA), 'ex-cliente que já é meu: também');
ok(!podeReativar({ status: 'churn', vendedor_id_hubspot: '20' }, '10', RECUSA), 'ex-cliente de colega continua do colega');
ok(!podeReativar({ status: 'cliente', vendedor_id_hubspot: null }, '10', RECUSA), 'cliente ativo não vira negócio do Field');
ok(!podeReativar({ status: 'lead', vendedor_id_hubspot: null }, '10', RECUSA), 'lead com negócio de outro funil segue recusado');
ok(!podeReativar({ status: 'churn', vendedor_id_hubspot: null }, '10', 'O negócio já tem dono no time.'), 'outra recusa do servidor não vira reativação');

console.log(falhas ? `\n${falhas} falha(s)` : '\né meu em ex-cliente: tudo certo');
if (falhas) process.exit(1);
