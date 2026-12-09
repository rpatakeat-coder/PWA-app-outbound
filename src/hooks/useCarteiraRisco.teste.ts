// npx tsx src/hooks/useCarteiraRisco.teste.ts — a ordem da lista de clientes em risco no app (igual à do Cockpit)
import { diaDesde, ordenarRisco } from './useCarteiraRisco';
let falhas = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };
const base = { etapa: 'Risco', cancela: null };
const L = ordenarRisco([
  { ...base, id: '1', nome: 'Antigo', entrou: '2026-03-01', mrr: 300 },
  { ...base, id: '2', nome: 'Novo', entrou: '2026-11-20', mrr: 250 },
  { ...base, id: '3', nome: 'Meio', entrou: '2026-10-01', mrr: 400 },
  { ...base, id: '4', nome: 'Dia90', entrou: '2026-09-10', mrr: 900 },
  { ...base, id: '5', nome: 'Dia89', entrou: '2026-09-11', mrr: 100 },
], '2026-12-09');
ok(diaDesde('2026-11-20', '2026-12-09') === 19, 'conta os dias desde a entrada');
ok(L.map((c) => c.nome).join(',') === 'Novo,Meio,Dia89,Dia90,Antigo', 'antes do dia 90 primeiro, do mais novo; depois da maior mensalidade');
ok(L.find((c) => c.nome === 'Dia89')!.antesDo90 && !L.find((c) => c.nome === 'Dia90')!.antesDo90, 'dia 89 ainda pesa; dia 90 já passou');
console.log(falhas ? falhas + ' FALHA(S)' : 'todas as conferências passaram');
process.exit(falhas ? 1 : 0);
