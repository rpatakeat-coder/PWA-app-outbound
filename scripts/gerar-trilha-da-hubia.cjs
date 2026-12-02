// Gera gestao/public/hubia/trilha.json: o conteúdo da trilha de entrada do Field em trechos,
// para a Hubia (Edge Function hubia) usar como material. Rodar depois de mudar a trilha:
//   node scripts/gerar-trilha-da-hubia.cjs <caminho do te.js>
// Entram só as etapas do OFÍCIO do vendedor. As de produto (A Takeat, Soluções, Por que a
// Takeat) ficam de fora de propósito: sobre o sistema, a Hubia responde pelas fontes dela.
const fs = require('fs'), path = require('path');
const fonte = process.argv[2] || path.join(__dirname, '..', '..', 'cockpit-trilha', 'preview', 'te', 'te.js');
const nada = function () { return null; };
const doc = { addEventListener: nada, createElement: function () { return { style: {}, setAttribute: nada, appendChild: nada }; }, querySelector: nada, querySelectorAll: function () { return []; }, getElementById: nada, head: { appendChild: nada }, body: { appendChild: nada } };
const TE = new Function('window', 'document', 'localStorage', 'navigator', fs.readFileSync(fonte, 'utf8') + ';return TE;')({ addEventListener: nada }, doc, { getItem: nada, setItem: nada, removeItem: nada }, {});

const FORA = ['takeat', 'solucoes', 'porque'];
// como o vendedor pergunta, por etapa
const PISTA = {
  boasvindas: 'primeiro dia começar novato quanto ganho variável bônus carreira primeiras semanas padrinho',
  field: 'o que é field sales vendedor de rua executivo papel porta a porta diferença inside',
  funil: 'funil etapas ordem das etapas prospecção visita decisor demo negociação pagamento ganho onboarding',
  inverso: 'funil inverso meta quantas visitas por dia quantas demos quantos clientes conta ritmo',
  app: 'app na rua cheguei registrar visita celular check-in ficha',
  cockpit: 'ferramentas cockpit abas hoje meu funil planejamento minha conversão propostas playbook hubia hubspot takeatos',
  rotina: 'rotina daily levar para a daily reunião placar pontos bônus da semana variável do mês faixa comissão',
  prospeccao: 'prospecção de rua escolher a rua quarteirão microrrota bairro onde bater',
  porta: 'porta a porta abordagem primeira fala decisor dono não está gerente quem decide',
  dor: 'descobrir a dor perguntas diagnóstico balcão o que perguntar ao dono',
  objecoes: 'objeção caro já tenho sistema vou pensar sócio role-play responder',
  demo: 'demo demonstração apresentar proposta fechamento fechar pagamento implantação prazo',
  followup: 'follow-up retorno voltar próximo passo sumiu não responde',
  cliente: 'depois do sim cliente novo implantação onboarding prazo 7 dias cardápio cadastro indicação',
  rampagem: 'rampa rampagem 60 dias corte régua novato quantos clientes por mês',
  marcos: 'marcos da rua primeira visita 30 visitas primeira demo primeiro cliente',
};
const limpa = function (s) { return String(s == null ? '' : s).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); };
const saida = [];
TE.ordem().forEach(function (id) {
  if (FORA.indexOf(id) >= 0) return;
  const et = TE.etapas[id], fase = TE.faseDe(id);
  // sem a palavra "trilha" no título: senão toda pergunta sobre a trilha puxaria qualquer cartão
  const onde = fase.nome + ' · ' + et.titulo;
  (et.passos || []).forEach(function (p) {
    if (p.t === 'cartao') {
      const linhas = (p.lista || []).map(function (l) { return '- ' + [l[0], l[1], l[2]].filter(Boolean).map(limpa).join(': ').replace(/^: /, ''); });
      const texto = [limpa(p.p)].concat(linhas).concat(p.frase ? [limpa(p.frase)] : []).filter(Boolean).join('\n');
      if (texto.length < 40) return;
      saida.push({ fonte: 'trilha', titulo: onde + ' › ' + limpa(p.h), chaves: limpa(p.rot), pagina: PISTA[id] || '', texto: texto.slice(0, 1700) });
    } else if (p.t === 'pergunta') {
      const ops = p.pilar ? TE.pilares : p.abas ? TE.abasDoCockpit : p.ops;
      if (!ops || ops[p.certa] == null) return;
      const cena = [p.cena, p.fala ? p.fala[0] + ': ' + p.fala[1] : ''].filter(Boolean).map(limpa).join(' ');
      saida.push({ fonte: 'trilha', titulo: onde + ' › ' + limpa(p.q), chaves: '', pagina: PISTA[id] || '', texto: ((cena ? 'Situação: ' + cena + '\n' : '') + 'Pergunta: ' + limpa(p.q) + '\nResposta certa: ' + limpa(ops[p.certa]) + '\nPor quê: ' + limpa(p.porque)).slice(0, 1700) });
    } else if (p.t === 'celular') {
      const passos = (p.telas || []).map(function (t, n) { return (n + 1) + '. ' + limpa(t.nome) + ': ' + limpa(t.ops[t.certa]); });
      saida.push({ fonte: 'trilha', titulo: onde + ' › ' + limpa(p.h), chaves: 'registrar visita app cheguei passo a passo', pagina: PISTA[id] || '', texto: (limpa(p.p) + '\n' + passos.join('\n')).slice(0, 1700) });
    }
  });
});
// a trilha em si: como funciona, o que o novato ganha
const total = TE.ordem().length - 1;
saida.push({ fonte: 'trilha', titulo: 'Trilha de entrada · como funciona', chaves: 'trilha, trilha de entrada, onboarding do novato, etapas, fases, como funciona a trilha, onde fica a trilha, quem vê a trilha', pagina: '',
  texto: 'A trilha de entrada é o treinamento do executivo novo do Field, dentro do Cockpit (aba "Trilha" do menu; no gestor, aba "Trilha", em modo de teste e com a turma). Aparece só para quem começa a rampa a partir de janeiro de 2027. Tem ' + total + ' etapas em quatro fases: ' + TE.fases.map(function (f) { return f.nome + ' (' + f.sub.charAt(0).toLowerCase() + f.sub.slice(1) + ')'; }).join('; ') + '. Cada etapa é curta: um filme, leituras e perguntas. A etapa seguinte só abre quando a anterior é concluída, e o filme precisa ser assistido para liberar o Continuar. O progresso fica guardado e o líder acompanha a turma.' });
saida.push({ fonte: 'trilha', titulo: 'Trilha de entrada · pontos, selos, placar da turma e formatura', chaves: 'trilha, pontos da trilha, selo, selos, placar da turma, ranking da trilha, formatura, diploma, game, gamificação, o que ganho', pagina: '',
  texto: 'Cada etapa concluída dá pontos, com 10 a mais por pergunta acertada de primeira; refazer uma etapa nunca tira ponto. Cada fase fechada dá um selo: ' + TE.fases.map(function (f) { return '"' + f.selo + '"'; }).join(', ') + '. O "Placar da turma" mostra a posição, as etapas, os marcos e os pontos de quem entrou junto. Ao fechar todas as etapas e os quatro marcos da rua, abre a formatura, com o diploma na tela. Os pontos da trilha não são os pontos do placar da semana: são coisas separadas.' });
saida.push({ fonte: 'trilha', titulo: 'Trilha de entrada · os quatro marcos da rua', chaves: 'marcos da rua, marco, primeira visita, 30 visitas, primeira demo, primeiro cliente, até o dia 60, conferir agora', pagina: PISTA.marcos,
  texto: 'São quatro, valem 100 pontos cada na trilha e ninguém marca na mão: o app confere. ' + TE.marcos.map(function (m) { return m.titulo + ' (' + limpa(m.como) + ')'; }).join('; ') + '. Na etapa "Marcos da rua" o botão "Conferir agora" relê a rampa. Marco batido fica batido.' });
// os três role-plays com o líder
saida.push({ fonte: 'trilha', titulo: 'Trilha de entrada · role-plays com o líder', chaves: 'role-play, roleplay, treino com o líder, pitch, descoberta da dor, objeção, simulação', pagina: '',
  texto: 'Na etapa "Objeções" o novato faz três role-plays com o líder: ' + TE.rp.map(function (r) { return r[1].charAt(0).toLowerCase() + r[1].slice(1); }).join(', ') + '. Só o líder marca como feito, pela aba Trilha do gestor; o novato vê na etapa o que já fez, com quem e quando.' });
const arq = path.join(__dirname, '..', 'gestao', 'public', 'hubia', 'trilha.json');
fs.mkdirSync(path.dirname(arq), { recursive: true });
fs.writeFileSync(arq, JSON.stringify({ geradoEm: new Date().toISOString().slice(0, 10), trechos: saida }));
console.log('trechos', saida.length, '· bytes', fs.statSync(arq).size, '· maior', Math.max.apply(null, saida.map(function (t) { return t.texto.length; })));
