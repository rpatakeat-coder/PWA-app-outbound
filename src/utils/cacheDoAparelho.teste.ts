// Teste do cache do aparelho.  Rode com:  npx tsx src/utils/cacheDoAparelho.teste.ts
// Protege as três travas: mesmo dia, mesma pessoa, só JSON puro; e que o restaurado entra como velho.
import { QueryClient } from '@tanstack/react-query';
import { CHAVE_CACHE, ehJsonPuro, guardarConsultas, restaurarConsultas } from './cacheDoAparelho';

let falhas = 0;
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.log('FALHOU: ' + m); } };
const guarda = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const hoje = new Date('2026-12-03T19:00:00Z'); // 16h em Brasília
const amanha = new Date('2026-12-04T12:00:00Z');
const viradaUTC = new Date('2026-12-04T01:00:00Z'); // 22h de 03/12 em Brasília: ainda é o mesmo dia

ok(ehJsonPuro({ a: [1, 'x', null, { b: true }] }), 'json simples é puro');
ok(!ehJsonPuro({ a: new Map() }), 'Map não é puro');
ok(!ehJsonPuro([new Set()]), 'Set não é puro');
ok(!ehJsonPuro({ d: new Date() }), 'Date não é puro');
ok(!ehJsonPuro({ n: NaN }), 'NaN não é puro');
ok(ehJsonPuro({ a: undefined, b: 1 }), 'campo undefined é tolerado');

const g = guarda();
g.setItem('takeat-perfil', JSON.stringify({ id: 'ana' }));
const a = new QueryClient();
a.setQueryData(['fila_feitas', 'ana'], { itens: [1, 2] }, { updatedAt: hoje.getTime() });
a.setQueryData(['clients', 'area'], [{ id: 1 }], { updatedAt: hoje.getTime() });
a.setQueryData(['dia_v3', 'ana'], { s: new Set([1]) }, { updatedAt: hoje.getTime() });
a.setQueryData(['meu_dia', 'ana'], { n: 3 }, { updatedAt: hoje.getTime() - 26 * 3600_000 });
ok(guardarConsultas(a, g, hoje) === 1, 'guarda só a consulta da lista, pura e confirmada hoje');
ok(!g.getItem(CHAVE_CACHE)!.includes('clients'), 'clients fica de fora');

const b = new QueryClient();
ok(restaurarConsultas(b, g, hoje) === 1, 'a mesma pessoa, no mesmo dia, recebe de volta');
ok(JSON.stringify(b.getQueryData(['fila_feitas', 'ana'])) === '{"itens":[1,2]}', 'o dado volta igual');
ok(b.getQueryState(['fila_feitas', 'ana'])!.dataUpdatedAt <= hoje.getTime() - 60 * 60_000, 'o restaurado entra como velho (vai buscar de novo)');
ok(guardarConsultas(b, g, hoje) === 1 && g.getItem(CHAVE_CACHE)!.includes('"itens":[1,2]'), 'regravar o restaurado do mesmo dia mantém a cópia');
ok(restaurarConsultas(new QueryClient(), g, viradaUTC) === 1, '22h de Brasília ainda é o mesmo dia');
ok(restaurarConsultas(new QueryClient(), g, amanha) === 0, 'no dia seguinte nada volta');

const c = new QueryClient();
c.setQueryData(['fila_feitas', 'ana'], { itens: ['novo'] }, { updatedAt: hoje.getTime() });
restaurarConsultas(c, g, hoje);
ok(JSON.stringify(c.getQueryData(['fila_feitas', 'ana'])) === '{"itens":["novo"]}', 'não passa por cima do que já está em memória');

g.setItem('takeat-perfil', JSON.stringify({ id: 'bia' }));
ok(restaurarConsultas(new QueryClient(), g, hoje) === 0, 'outra pessoa não recebe a cópia');
g.removeItem('takeat-perfil');
ok(restaurarConsultas(new QueryClient(), g, hoje) === 0, 'sem ninguém logado nada volta');
guardarConsultas(a, g, hoje);
ok(g.getItem(CHAVE_CACHE) === null, 'sem ninguém logado a cópia é apagada');
g.setItem(CHAVE_CACHE, '{quebrado');
g.setItem('takeat-perfil', JSON.stringify({ id: 'ana' }));
ok(restaurarConsultas(new QueryClient(), g, hoje) === 0, 'cópia corrompida não derruba');

// o que quase não muda volta com a hora real: o prazo de validade da consulta decide, não relê a cada abertura
const ge = guarda();
ge.setItem('takeat-perfil', JSON.stringify({ id: 'ana' }));
const e1 = new QueryClient();
e1.setQueryData(['abertura-dos-leads'], [['1', '2026-11-20']], { updatedAt: hoje.getTime() - 10 * 60_000 });
e1.setQueryData(['fila_feitas', 'ana'], { itens: [9] }, { updatedAt: hoje.getTime() - 10 * 60_000 });
guardarConsultas(e1, ge, hoje);
const e2 = new QueryClient();
restaurarConsultas(e2, ge, hoje);
ok(e2.getQueryState(['abertura-dos-leads'])!.dataUpdatedAt === hoje.getTime() - 10 * 60_000, 'estável volta com a hora real');
ok(e2.getQueryState(['fila_feitas', 'ana'])!.dataUpdatedAt <= hoje.getTime() - 60 * 60_000, 'o resto continua voltando velho');
ok(restaurarConsultas(new QueryClient(), ge, amanha) === 0, 'estável também não atravessa o dia');

console.log(falhas ? falhas + ' falha(s)' : 'cacheDoAparelho: tudo certo');
process.exit(falhas ? 1 : 0);
