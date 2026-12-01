// npx tsx src/utils/contatoDoNegocio.teste.ts
import { escolherContato } from './contatoDoNegocio';

let falhas = 0;
const confere = (nome: string, obtido: unknown, esperado: unknown) => {
  const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
  if (!ok) falhas++;
  console.log(`${ok ? 'ok   ' : 'FALHA'} ${nome}${ok ? '' : ` — veio ${JSON.stringify(obtido)}, esperado ${JSON.stringify(esperado)}`}`);
};

// o caso que motivou: a casa cadastrada como contato, o dono como segundo contato sem cargo
confere('pula o contato com o nome da casa',
  escolherContato([{ nome: 'DISTRIBUIDORA PAI E FILHOS', cargo: null }, { nome: 'Djalma', cargo: null }], ['DISTRIBUIDORA PAI E FILHOS', 'DISTRIBUIDORA PAI E FILHOS']),
  { nome: 'Djalma', cargo: null });
confere('Dono vence quem veio antes',
  escolherContato([{ nome: 'Ana', cargo: 'Gerente' }, { nome: 'Carlos', cargo: 'Dono' }], ['Bar X']),
  { nome: 'Carlos', cargo: 'Dono' });
confere('Gerente vence contato sem cargo',
  escolherContato([{ nome: 'Bia', cargo: null }, { nome: 'Ana', cargo: 'gerente' }], ['Bar X']),
  { nome: 'Ana', cargo: 'gerente' });
confere('cargo fora de Dono/Gerente não vira rótulo',
  escolherContato([{ nome: 'Bia', cargo: 'Caixa' }], ['Bar X']),
  { nome: 'Bia', cargo: null });
confere('nome da casa sem acento e caixa diferente também é a casa',
  escolherContato([{ nome: 'cafe do ze', cargo: null }], ['Café do Zé']),
  null);
confere('lixo do CRM não é gente',
  escolherContato([{ nome: '.', cargo: null }, { nome: '-', cargo: null }], ['Bar X']),
  null);
confere('contato com nome de gente que também é o contato do cadastro continua valendo',
  escolherContato([{ nome: 'Giovane', cargo: null }], ['Bicho Guloso']),
  { nome: 'Giovane', cargo: null });
confere('sem contatos', escolherContato([], ['Bar X']), null);

console.log(falhas ? `${falhas} FALHARAM` : 'TODOS PASSARAM');
if (falhas) process.exit(1);
