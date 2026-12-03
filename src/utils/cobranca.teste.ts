// Teste das regras de Emitir cobrança (src/utils/cobranca.ts).
// A tela nunca pode oferecer o que o servidor recusa: as listas e os 15 campos
// são comparados com o arquivo do servidor no cockpit-unificado, quando ele
// está ao lado deste repositório.
import * as fs from 'fs';
import * as path from 'path';
import {
  ADICIONAIS, COBRANCA_VAZIA, DESAFIOS, PACOTES, alternarAdicional, conferirDocumento, faltaNoPasso,
  FRASE_QUE_COMPLETA, MINIMO_DESAFIO, propriedadesDaCobranca, rascunhoDoDesafio, valorDoPeriodo,
} from './cobranca';

let falhas = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK    ' : 'FALHA ') + m); if (!c) falhas++; };

ok(conferirDocumento('11.222.333/0001-81')?.ok === true, 'CNPJ válido (com pontuação) confere');
ok(conferirDocumento('11222333000180')?.ok === false, 'CNPJ com dígito errado recusa');
ok(conferirDocumento('1122233300018')?.texto.includes('13 dígitos') === true, 'CNPJ com 13 dígitos diz quantos vieram');
ok(conferirDocumento('529.982.247-25')?.ok === true, 'CPF válido confere');
ok(conferirDocumento('111.111.111-11')?.ok === false, 'CPF de dígitos repetidos recusa');
ok(valorDoPeriodo('449', 'Trimestral') === '1347', 'valor do período = MRR × 3 no trimestral');
ok(valorDoPeriodo('', 'Mensal') === '', 'sem MRR não inventa valor');
ok(alternarAdicional(['TEF'], 'Sem adicionais').join() === 'Sem adicionais', '"Sem adicionais" limpa os outros');
ok(alternarAdicional(['Sem adicionais'], 'TEF').join() === 'TEF', 'escolher um adicional tira o "Sem adicionais"');

const cheia = {
  ...COBRANCA_VAZIA, dealname: 'Cantina', cnpj_cpf: '11.222.333/0001-81', email: 'dono@cantina.com', celular: '(27) 99812-4410',
  cep: '29055-270', numero: '100', pacote_contratado: 'Profissional', adicional: ['Sem adicionais'], periodo_contratado: 'Mensal',
  tipo_de_pagamento: 'Crédito', mrr: '449', amount: '449', qual_maior_desafio_: 'Operação',
  informacoes_sobre_o_maior_desafio: 'Fila no almoço e demora para fechar a conta das mesas grandes.',
};
ok(faltaNoPasso(cheia, 1).length === 0 && faltaNoPasso(cheia, 2).length === 0 && faltaNoPasso(cheia, 3).length === 0, 'cobrança completa passa nos três passos');
ok(faltaNoPasso({ ...cheia, informacoes_sobre_o_maior_desafio: 'curto' }, 2).some((f) => f.includes('mín. 50')), 'desafio com menos de 50 caracteres trava o passo 2');
const props = propriedadesDaCobranca(cheia);
ok(props.cep === '29055270' && props.cnpj_cpf === '11222333000181', 'CEP e CNPJ vão só com dígitos');
ok(props.deseja_criar_perfil_no_asaas_ === 'true' && props.adicional === 'Sem adicionais', 'perfil Asaas e adicional no formato do servidor');

// ---- rascunho do desafio (28/10/26) ----
// O app escreve com o que já foi registrado; o executivo só confere. Asserção por texto
// exato de propósito: qualquer troca na composição aparece aqui, não só o tamanho.
const base = { nome: 'Cantina do Zé', dor: 'Fila', sistema: 'Saipos', pacote: 'Profissional', adicionais: ['Fiscal SN'] };
ok(rascunhoDoDesafio(base) === 'Cantina do Zé: a maior dor é a fila no atendimento. Hoje usa Saipos. Fechou Profissional com Fiscal SN para resolver isso.',
  'com dor da lista, sistema e pacote: a frase sai inteira');
ok(rascunhoDoDesafio(base).length >= MINIMO_DESAFIO, 'o rascunho completo já passa do mínimo do HubSpot');
ok(rascunhoDoDesafio({ ...base, dor: 'Cozinha lenta no almoço' }).startsWith('Cantina do Zé: a maior dor é cozinha lenta no almoço.'),
  'dor escrita pelo vendedor vai com as palavras dele');
ok(rascunhoDoDesafio({ ...base, adicionais: ['Sem adicionais'] }) === 'Cantina do Zé: a maior dor é a fila no atendimento. Hoje usa Saipos. Fechou Profissional para resolver isso.',
  '"Sem adicionais" não vira texto');
ok(rascunhoDoDesafio({ ...base, dor: '', sistema: '' }) === '', 'sem dor e sem sistema: nada é inventado, a tela volta a pedir');
ok(rascunhoDoDesafio({ ...base, dor: '' }) === 'Cantina do Zé usa Saipos. Fechou Profissional com Fiscal SN.',
  'só com o sistema: não fala de dor nem promete resolver');
ok(rascunhoDoDesafio({ ...base, nome: '' }).startsWith('A maior dor é a fila'), 'sem nome, a frase começa pela dor');
ok(!rascunhoDoDesafio({ ...base, pacote: '' }).includes('Fechou'), 'sem pacote, não inventa contrato');

// ---- o rascunho nunca sai abaixo do mínimo (03/12/26) ----
// Um executivo marcou "Sem adicionais" e a cobrança não liberava: o app tinha escrito "Hoje usa Saipos. Fechou
// Básico." (31 caracteres), ele conferiu e o mínimo de 50 continuou barrando. Com um adicional a frase passava.
const curto = { nome: '', dor: '', sistema: 'Saipos', pacote: 'Básico', adicionais: ['Sem adicionais'] };
ok(rascunhoDoDesafio(curto) === 'Hoje usa Saipos. Fechou Básico, sem adicionais. Negócio fechado em campo pelo executivo da Takeat.',
  'só o sistema e sem adicionais: o app completa sozinho');
ok(rascunhoDoDesafio({ ...curto, desafio: 'Operação' }) === 'Hoje usa Saipos. Fechou Básico, sem adicionais. Maior desafio: operação.',
  'o maior desafio marcado completa antes da frase fixa');
ok(rascunhoDoDesafio({ ...curto, adicionais: ['TEF'] }) === 'Hoje usa Saipos. Fechou Básico com TEF. Negócio fechado em campo pelo executivo da Takeat.',
  'com adicional e ainda curto: não diz "sem adicionais"');
ok(rascunhoDoDesafio({ ...curto, pacote: '' }) === 'Hoje usa Saipos. Negócio fechado em campo pelo executivo da Takeat.', 'sem pacote não fala de adicional');
ok(FRASE_QUE_COMPLETA.length >= MINIMO_DESAFIO, 'a frase fixa sozinha já dá o mínimo');
{
  let curtos = 0, total = 0, completados = 0;
  for (const nome of ['', 'Zé', 'Restaurante Sabor da Terra']) for (const dor of ['', 'Fila', 'Estoque', 'x']) for (const sistema of ['', 'S', 'Saipos', 'caderno'])
    for (const pacote of ['', ...PACOTES]) for (const adicionais of [[], ['Sem adicionais'], ['TEF'], ['Fiscal SN', 'TEF']]) for (const desafio of ['', ...DESAFIOS]) {
      const r = rascunhoDoDesafio({ nome, dor, sistema, pacote, adicionais, desafio });
      if (!r) continue;
      total++; if (r.trim().length < MINIMO_DESAFIO) curtos++; if (r.includes(FRASE_QUE_COMPLETA)) completados++;
    }
  ok(total > 5000 && curtos === 0, `nenhum rascunho sai abaixo de ${MINIMO_DESAFIO} (${total} combinações, ${curtos} curtas)`);
  ok(completados > 0 && completados < total / 2, 'a frase fixa é exceção, não regra');
}
const travado = { ...cheia, pacote_contratado: 'Básico', adicional: ['Sem adicionais'], informacoes_sobre_o_maior_desafio: rascunhoDoDesafio(curto) };
ok(!faltaNoPasso(travado, 2).some((x) => x.startsWith('detalhe do desafio')), 'com o rascunho do app, "Sem adicionais" não trava mais o passo 2');

// ---- espelho do servidor ----
const servidor = path.resolve(__dirname, '../../../cockpit-unificado/lib/acoes-negocio/mudar-etapa-negocio.js');
if (fs.existsSync(servidor)) {
  const src = fs.readFileSync(servidor, 'utf8');
  const lista = (chave: string) => {
    const m = src.match(new RegExp(`${chave}: \\[([^\\]]*)\\]`));
    return m ? (m[1].match(/'([^']*)'/g) ?? []).map((x) => x.slice(1, -1)) : [];
  };
  ok(JSON.stringify(lista('pacote_contratado')) === JSON.stringify(PACOTES), 'pacotes iguais aos do servidor');
  ok(JSON.stringify(lista('adicional')) === JSON.stringify(ADICIONAIS), 'adicionais iguais aos do servidor');
  ok(JSON.stringify(lista('qual_maior_desafio_')) === JSON.stringify(DESAFIOS), 'desafios iguais aos do servidor');
  const exig = src.match(/'1395880473': \[([^\]]*)\]/);
  const campos = exig ? (exig[1].match(/'([^']*)'/g) ?? []).map((x) => x.slice(1, -1)).sort() : [];
  ok(campos.length === 15 && JSON.stringify(Object.keys(props).sort()) === JSON.stringify(campos), 'os 15 campos da cobrança são exatamente os que o servidor exige');
} else {
  console.log('(cockpit-unificado não está ao lado: espelho do servidor não conferido)');
}

// Celular na emissão (05/11/26): só DDD + número
ok(propriedadesDaCobranca({ ...cheia, celular: '+55 (27) 99812-4410' }).celular === '27998124410', 'emissão manda o celular sem +55');
ok(propriedadesDaCobranca(cheia).celular === '27998124410', 'celular com máscara vai só com dígitos');
ok(faltaNoPasso({ ...cheia, celular: '99812-4410' }, 1).some((f) => f.startsWith('celular')), 'celular sem DDD trava o passo 1');
ok(faltaNoPasso({ ...cheia, celular: '+55 27 99812-4410' }, 1).length === 0, '+55 colado do WhatsApp não trava');
if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\ncobrança: tudo certo');
