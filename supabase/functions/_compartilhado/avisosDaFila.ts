// OS AVISOS DA FILA (push das 08:30, 12:30, 17:30 e 18:05). Função pura: a Edge push-fila só lê, chama e envia.
//
// REESCRITO EM 01/12/26 (Julyan: "as notificações no celular do executivo têm que ser melhores, interessantes
// ... eles precisam saber o que fazer"). Lidos os avisos reais do dia, os defeitos eram:
//   1. o título repetia o nome: "Summer · Ligar para Summer";
//   2. 12:30 e 17:30 mandavam O MESMO negócio com a mesma frase (11 de 11 pessoas em 01/12);
//   3. "Hora das ligações" apontava uma VISITA ("Grupo Tropicalia · Visitar ...");
//   4. "Antes de sair" mandava visitar às 17:30;
//   5. o rodapé desanimava: "Depois dele, mais 77 negócios na fila";
//   6. negócio parado há 56 dias vinha como se fosse de ontem;
//   7. o motivo vinha cru: "Follow-up de hoje: Visita - D'gust Sorveteria".
// Agora: um negócio por aviso e nunca o mesmo duas vezes no dia; o verbo combina com a hora; a contagem é só
// do que cabe HOJE; o parado há mais de 30 dias pede decisão; e às 17:30 a demonstração de amanhã vem primeiro,
// com o WhatsApp de confirmar a um toque.
// Sem import: o arquivo é lido pela Edge (Deno) e pelo teste (tsx), e as duas regras da fila chegam por `dep`.

export type ItemAviso = {
  dealId: string; negocio: string; titulo?: string; etapaId: string; venceu: boolean; prazo: string | null;
  motivo: string; grupo: string; porque: string; score: number;
  verbo?: string; pessoa?: string | null; papel?: string | null; presencial?: boolean;
};
export type ProximoAviso = { dealId: string; negocio: string; pessoa: string | null; presencial: boolean; assunto: string | null; dia: string; hora: string | null };
export type AvisoPush = { titulo: string; texto: string; tag: string; url: string; acoes: Array<{ acao: string; titulo: string; url: string }> };
export type DepAviso = {
  secaoDoItem: (i: { venceu: boolean; motivo: string; grupo: string }) => string;
  quenteEsfriando: (i: { etapaId: string; venceu: boolean; prazo: string | null }, hoje: string) => boolean;
};

const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000);
const curto = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
const urlApp = (acao: string, deal?: string) => `/?fila=${acao}${deal ? `&deal=${encodeURIComponent(deal)}` : ''}&origem=push`;
const DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const minuscula = (t: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const PARADO_DIAS = 30;

/** "Ligar para Marcos" quando se sabe quem; só o verbo quando não (o nome do lugar já está no título). */
export function acaoDoAviso(i: Pick<ItemAviso, 'verbo' | 'pessoa'>): string {
  const quem = (i.pessoa ?? '').trim().split(/\s+/)[0] ?? '';
  if (i.verbo === 'Registrar') return 'Registrar a visita';
  if (i.verbo === 'Visitar') return quem ? `Visitar ${quem}` : 'Visitar';
  if (i.verbo === 'WhatsApp') return quem ? `WhatsApp para ${quem}` : 'Mandar WhatsApp';
  return quem ? `Ligar para ${quem}` : 'Ligar';
}

/** O motivo em uma frase limpa, sem o assunto cru do HubSpot e sem repetir o nome do lugar. */
export function motivoDoAviso(i: Pick<ItemAviso, 'porque' | 'negocio' | 'prazo' | 'venceu'>, hoje: string): string {
  const dias = i.venceu && i.prazo ? diasEntre(i.prazo, hoje) : 0;
  if (dias > PARADO_DIAS) return `Parado há ${dias} dias. Decida hoje: nova data, Reciclagem ou Perdido`;
  let p = (i.porque || '').trim().replace(/\.$/, '');
  const m = /^Follow-up de hoje:\s*(.*)$/i.exec(p);
  if (m) {
    let resto = m[1].replace(/^(?:visita|follow.?up|reuni[aã]o|tarefa)\s*[-–—:]\s*/i, '').trim();
    /* o que o executivo digitou só para preencher ('LIGAR', 'visita', 'follow up') não é combinado: o verbo já está no título */
    if (!resto || resto.toLowerCase() === (i.negocio || '').trim().toLowerCase() || /^(ligar|liga[cç][aã]o|visitar?|follow.?up|retorno|whats(app)?|reuni[aã]o).?$/i.test(resto)) resto = '';
    if (resto && resto === resto.toUpperCase()) resto = resto.toLowerCase();
    p = resto ? `Combinado para hoje: ${minuscula(resto)}` : 'Combinado para hoje';
  }
  return p || 'É o primeiro da sua fila';
}

const ehConversa = (i: ItemAviso) => !i.presencial && (i.verbo === 'Ligar' || i.verbo === 'WhatsApp' || !i.verbo);

export function montarAviso(
  momento: string, f: { itens: ItemAviso[]; hoje: string; proximos?: ProximoAviso[] }, combinados: number,
  jaMandados: Set<string>, dep: DepAviso, amanha: string | null = null,
): { aviso: AvisoPush; tipo: string; ref: string; deal: string | null } | null {
  const { itens, hoje } = f;
  const sec = (i: ItemAviso) => dep.secaoDoItem(i);
  const abertos = itens.filter((i) => sec(i) !== 'sem_passo');
  if (abertos.length + combinados + (itens.length - abertos.length) === 0) return null; // fila zerada: nada
  const atraso = (i: ItemAviso) => (i.venceu && i.prazo ? diasEntre(i.prazo, hoje) : 0);
  const quente = (i: ItemAviso) => dep.quenteEsfriando(i, hoje);
  const novo = (i: ItemAviso) => !jaMandados.has(`negocio:${i.dealId}`) && !jaMandados.has(`quente:${i.dealId}`);
  /* a ordem de quem merece o aviso: quente esfriando, o que vence hoje, o atrasado MAIS RECENTE (o de ontem ainda
     se salva; o de 56 dias é decisão, não urgência), e por fim o resto pela nota do servidor */
  const peso = (i: ItemAviso) => (quente(i) ? 0 : sec(i) === 'hoje' ? 1 : sec(i) === 'atrasados' && atraso(i) <= PARADO_DIAS ? 2 : sec(i) === 'atrasados' ? 3 : 4);
  const ordem = (a: ItemAviso, b: ItemAviso) => peso(a) - peso(b) || atraso(a) - atraso(b) || b.score - a.score;
  const nome = (i: { negocio: string; titulo?: string }) => (i.negocio || i.titulo || 'o primeiro da fila').trim();
  const tituloDe = (i: ItemAviso) => curto(`${nome(i)} · ${acaoDoAviso(i)}`, 64);
  const botoes = (dealId: string) => [
    { acao: 'ligar', titulo: 'Ligar agora', url: urlApp('ligar', dealId) },
    { acao: 'whatsapp', titulo: 'WhatsApp', url: urlApp('whatsapp', dealId) },
  ];
  const sai = (tipo: string, ref: string, i: ItemAviso, texto: string, tag: string, titulo?: string) => ({
    tipo, ref, deal: i.dealId,
    aviso: { titulo: titulo ?? tituloDe(i), texto: curto(texto, 150), tag, url: urlApp('cartao', i.dealId), acoes: botoes(i.dealId) },
  });
  /* SÓ VISITA ATRASADA NA FILA: do celular, o que dá para fazer é remarcar para um dia da rota */
  const remarcar = (tipo: string, ref: string) => {
    const v = itens.filter((i) => novo(i) && i.presencial && sec(i) === 'atrasados').sort(ordem)[0];
    return v ? sai(tipo, ref, v, `${motivoDoAviso(v, hoje)}. Remarque para um dia da sua rota, em um toque, e ele sai dos atrasados.`, 'janela', curto(`${nome(v)} · Remarcar a visita`, 64)) : null;
  };
  /* o que ainda cabe hoje: o que vence hoje e o atrasado de até uma semana (a fila inteira não é meta do dia) */
  const deHoje = (i: ItemAviso) => sec(i) === 'hoje' || (sec(i) === 'atrasados' && atraso(i) <= 7);

  if (momento === '0830') {
    const q = itens.filter((i) => novo(i) && (quente(i) || sec(i) === 'atrasados')).sort(ordem)[0];
    if (!q) return null;
    return sai('quente', q.dealId, q, `Comece o dia por ele. ${motivoDoAviso(q, hoje)}.`, `quente-${q.dealId}`);
  }

  if (momento === '1230') {
    const conversas = itens.filter((i) => ehConversa(i) && sec(i) !== 'sem_passo').sort(ordem);
    const c = conversas.find(novo);
    if (c) {
      const outras = conversas.filter((i) => i.dealId !== c.dealId && deHoje(i)).length;
      return sai('janela', '1230', c, `Hora das ligações. ${motivoDoAviso(c, hoje)}. ${outras ? `Depois, mais ${pl(outras, 'ligação', 'ligações')} para hoje.` : 'É a única ligação de hoje.'}`, 'janela');
    }
    /* sem ligação pendente: a hora do almoço serve para o que está sem passo, que se resolve do celular */
    const s = itens.filter((i) => novo(i) && sec(i) === 'sem_passo').sort((a, b) => b.score - a.score)[0];
    if (!s) return remarcar('janela', '1230');
    return sai('janela', '1230', s, 'Está sem próximo passo. Marque a data agora, em um toque, e ele volta para a sua agenda.', 'janela', curto(`${nome(s)} · Marcar o próximo passo`, 64));
  }

  if (momento === '1730') {
    /* 1º: a demonstração ou a visita com hora de AMANHÃ — confirmada hoje, não fura amanhã */
    const dm = amanha ? (f.proximos ?? []).filter((p) => p.presencial && p.dia === amanha && !!p.hora && !jaMandados.has(`negocio:${p.dealId}`))
      .sort((a, b) => String(a.hora).localeCompare(String(b.hora)))[0] : null;
    if (dm) {
      const quando = diasEntre(hoje, amanha as string) === 1 ? 'amanhã' : DIA[new Date(amanha + 'T12:00:00Z').getUTCDay()];
      const quem = (dm.pessoa ?? '').trim().split(/\s+/)[0] ?? '';
      const hora = String(dm.hora).replace(/:00$/, 'h').replace(':', 'h');
      return {
        tipo: 'faltam', ref: '1730', deal: dm.dealId,
        aviso: {
          titulo: curto(`${nome(dm)} · ${quando} às ${hora}`, 64),
          texto: `Confirme hoje${quem ? ` com ${quem}` : ''} pelo WhatsApp. Encontro confirmado na véspera não fura.`,
          tag: 'vespera', url: urlApp('cartao', dm.dealId),
          acoes: [{ acao: 'whatsapp', titulo: 'Confirmar no WhatsApp', url: urlApp('whatsapp', dm.dealId) }, { acao: 'ligar', titulo: 'Ligar agora', url: urlApp('ligar', dm.dealId) }],
        },
      };
    }
    /* 2º: uma conversa que ainda cabe hoje (visita, às 17:30, já não cabe) */
    const conversas = itens.filter((i) => ehConversa(i) && sec(i) !== 'sem_passo').sort(ordem);
    const c = conversas.find(novo);
    if (c) {
      const faltam = conversas.filter((i) => i.dealId !== c.dealId && deHoje(i)).length;
      return sai('faltam', '1730', c, `Ainda cabe hoje. ${motivoDoAviso(c, hoje)}. ${faltam ? `Com ele, ${pl(faltam + 1, 'ligação', 'ligações')} para fechar o dia.` : 'É a última ligação do dia.'}`, 'janela');
    }
    /* 3º: o que está sem próximo passo */
    const s = itens.filter((i) => novo(i) && sec(i) === 'sem_passo').sort((a, b) => b.score - a.score)[0];
    if (!s) return remarcar('faltam', '1730');
    const nSem = itens.filter((i) => sec(i) === 'sem_passo').length;
    return sai('faltam', '1730', s, `Está sem próximo passo. Marque a data antes de fechar o dia.${nSem > 1 ? ` São ${nSem} sem passo na sua carteira.` : ''}`, 'janela', curto(`${nome(s)} · Marcar o próximo passo`, 64));
  }

  if (momento === '1805') {
    const v = itens.filter((i) => novo(i) && sec(i) === 'atrasados' && ehConversa(i)).sort(ordem)[0]
      ?? itens.filter((i) => novo(i) && sec(i) === 'atrasados').sort(ordem)[0];
    if (!v) return null;
    const nAtr = itens.filter((i) => sec(i) === 'atrasados' && atraso(i) <= PARADO_DIAS).length;
    return sai('naozerou', '1805', v, `${motivoDoAviso(v, hoje)}. ${ehConversa(v) ? 'Uma mensagem agora resolve.' : 'Remarque agora e ele sai dos atrasados.'}${nAtr > 1 ? ` Amanhã você começa com ${nAtr} atrasados.` : ''}`, 'fim-do-dia');
  }
  return null;
}

// ── A SEGUNDA RODADA (01/12/26): dois avisos que nascem de um FATO, não de um horário ─────────────────────────
/** 30 minutos depois do Cheguei sem a ficha: o lugar e a pergunta. A visita já contou; falta o que vem agora. */
export function avisoFichaPendente(v: { nome: string; hora: string; clientId: string }): AvisoPush {
  return {
    titulo: curto(`${v.nome.trim()} · e agora?`, 64),
    texto: `A visita das ${v.hora} já contou. Falta dizer o que vem agora: são 3 toques.`,
    tag: `ficha-${v.clientId}`, url: '/?origem=push', acoes: [],
  };
}
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** A venda de um colega (puxa o time) e a própria (confirma o ponto). `nDoTime` e `nMinhas` contam o mês. */
export function avisoVenda(v: { quem: string; negocio: string; negocioId: string; minha: boolean; pts: number; nDoTime: number; nMinhas: number; mes: number }): AvisoPush {
  const quem = (v.quem || 'Um colega').trim().split(/\s+/)[0];
  const mes = MES[(v.mes - 1 + 12) % 12];
  const lugar = v.negocio.trim() || 'mais um restaurante';
  if (v.minha) {
    return {
      titulo: curto(`Venda confirmada: ${lugar}`, 64),
      texto: `${v.pts > 0 ? `+${v.pts} pts no seu placar. ` : ''}É a sua ${v.nMinhas}ª venda de ${mes} e a ${v.nDoTime}ª do time.`,
      tag: `venda-${v.negocioId}`, url: '/?desenvolvimento=semana&origem=push', acoes: [],
    };
  }
  return {
    titulo: curto(`${quem} fechou ${lugar}`, 64),
    texto: `É a ${v.nDoTime}ª venda do time em ${mes}. A próxima pode ser a sua: abra a fila e puxe o seu negócio mais quente.`,
    tag: `venda-${v.negocioId}`, url: urlApp('fila'), acoes: [],
  };
}
/** O FECHO DAS 18h DIZ QUAL (01/12/26): "Feche o dia: 6 portas · 2 sem próximo passo" só contava. Agora nomeia o
 *  lugar que ficou sem passo, que é o que se resolve em 1 toque; sem pendência, é o dia que deu certo. O texto
 *  troca só no push: a tela do fecho (hojeV3, espelhada no Cockpit) continua igual. */
export function avisoDoFecho(v: { portas: number; pendentes: string[]; sequencia: number | null }): { titulo: string; texto: string } {
  const portas = pl(v.portas, 'porta', 'portas');
  const nomes = v.pendentes.map((n) => (n || '').trim()).filter(Boolean);
  const n = v.pendentes.length;
  if (n === 1) return { titulo: curto(`${nomes[0] || '1 visita'} ficou sem próximo passo`, 64), texto: `Marque em 1 toque e feche o dia. ${portas} hoje.` };
  if (n > 1) return { titulo: `${n} visitas de hoje sem próximo passo`, texto: curto(`${nomes.slice(0, 2).join(', ')}${n > 2 ? ` e mais ${n - 2}` : ''}. Feche o dia em 1 minuto.`, 150) };
  const seq = v.sequencia && v.sequencia > 1 ? ` Sequência de ${v.sequencia} dias: não quebre.` : '';
  return { titulo: `${portas} hoje, todas com próximo passo`, texto: `Feche o dia em 1 toque.${seq}` };
}
