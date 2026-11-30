// PÔR NO PLANO (Claude Design "entrega-um-plano-so", A5–A7 / C2–C5, 06/10/2026).
//
// O mapa planeja: do pino, o executivo escolhe o que vai fazer (7 chips, o sugerido pela
// etapa já marcado), o dia (com a contagem de paradas, o cheio a 15 e o sugerido pela rota)
// e, se quiser, a hora (cadeado). As três linhas de "O que acontece" mudam ao vivo. Pino que
// já está no plano: outro dia MOVE, o mesmo dia ATUALIZA, e há "Tirar do plano". Grava pelas
// funções de src/utils/planoDoPino.ts. Nada trava o salvar ("obrigatório é avisar").
import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CampoData } from '../components/CampoData';
import { Painel } from '../components/Painel';
import { Toast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { useMeetings } from '../hooks/useMeetings';
import { supabase } from '../integrations/supabase/client';
import type { Client, ClientMeeting } from '../types/client';
import { ACOES, LIMITE_DO_DIA, acaoPorId, acaoSugerida, diaComEspaco, diaSugerido, ehReativacao, propositoDaAcao, rotuloDaAcao, type AcaoId } from '../utils/acoesDoPlano';
import { ehErroDeRede, enfileirar, novoAcaoId } from '../utils/filaOffline';
import { etapaDoPasso } from '../utils/etapaDoPasso';
import { ETAPA, ROTULO_ETAPA } from '../utils/fichaDeRua';
import { negocioAcao } from '../utils/negocioAcao';
import { ehDiaUtil, proximoDiaUtil } from '../utils/desfechoVisita';
import { diasPlanejaveis, rotuloDoDia, vaiAoCockpit } from '../utils/planoNoMapa';
import { entrarEmProspeccao } from '../utils/assumirLead';
import { decidirProspeccao } from '../utils/entrarEmProspeccao';
import { pedirMotivoDeTirar } from '../utils/pedirMotivoDeTirar';
import { avisarQueOPlanoMudou, lerPlanoDosDias, ondeEsta, porNoPlano, tirarDoPlano, type OndeEsta, type PlanoLido } from '../utils/planoDoPino';

type Props = {
  visivel: boolean;
  client: Client;
  /** Código da etapa do negócio (ETAPA.*), ou null em conta-alvo. */
  etapaCodigo: string | null;
  tipoPino: string | null;
  cor: string;
  onFechar: () => void;
  /** depois de gravar: o dia, para a Agenda abrir nele */
  onFeito?: (dia: string) => void;
  /** o chip já escolhido por quem abriu (o "Reunião" ou o "Follow-up" da ficha) */
  acaoInicial?: AcaoId;
  /** o passo trouxe o negócio de volta de Reciclagem/Perdido: o pino e o cartão mudam na hora */
  onEtapaMudou?: (client: Client, codigo: string, etapaAntes: string | null) => void;
  /** Demo marcada: depois do plano gravado, abre a folha que sobe o negócio até Demo/Proposta */
  onSubirEtapa?: (p: { client: Client; etapaAtual: string | null; destino: string; preenchido: Record<string, string> }) => void;
};

const HORAS = ['09:00', '10:00', '11:00', '14:00', '15:00', '15:30', '16:00', '17:00'];
const SEMANA_LONGA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const agoraBRT = () => new Date(Date.now() - 3 * 3600000);
const ordinal = (n: number) => `${n}ª`;

export default function PorNoPlano({ visivel, client, etapaCodigo, tipoPino, cor, onFechar, onFeito, acaoInicial, onEtapaMudou, onSubirEtapa }: Props) {
  const { user, profile } = useAuth();
  const { addMeeting, rescheduleMeeting, deleteMeeting } = useMeetings();
  const queryClient = useQueryClient();
  const uid = user?.id ?? null;
  const hoje = agoraBRT().toISOString().slice(0, 10);
  const horaAgora = agoraBRT().getUTCHours();
  const dias = useMemo(() => diasPlanejaveis(hoje, 5), [hoje]);
  const isos = dias.map((d) => d.iso);
  /* OUTRO DIA (Julyan, 19/10/26: "se o lead quiser o próximo passo para 15 dias, os executivos não
     conseguem escolher a data"): a folha mostrava só 5 dias úteis. Agora lê o plano dos próximos ~3
     meses (para achar o pino já marcado longe e mover, não duplicar) e o "Outro dia" abre o
     calendário do aparelho. */
  const isosLeitura = useMemo(() => diasPlanejaveis(hoje, 65).map((d) => d.iso), [hoje]);
  const ultimoDia = isosLeitura[isosLeitura.length - 1];
  const [outroAberto, setOutroAberto] = useState(false);
  const [avisoOutro, setAvisoOutro] = useState<string | null>(null);
  const nome = client.empresa?.trim() || client.nome;
  const sugerida = acaoSugerida({ etapa: etapaCodigo, tipoPino, cliente: client.status === 'cliente' || client.status === 'ganho_fs' });
  /* lead de reativação (ex-cliente, Reciclagem, Perdido): a visita se chama "Visita de reativação" */
  const reativacao = ehReativacao({ etapa: etapaCodigo, tipoPino, status: client.status });

  const [plano, setPlano] = useState<PlanoLido | null>(null);
  const [erroLeitura, setErroLeitura] = useState<string | null>(null);
  const [antes, setAntes] = useState<OndeEsta | null>(null);
  const [acao, setAcao] = useState<AcaoId>(acaoInicial ?? sugerida.id);
  const [dia, setDia] = useState<string | null>(null);
  const [hora, setHora] = useState<string | null>(null);
  const [outraHora, setOutraHora] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!visivel || !uid) return;
    let vivo = true;
    setPlano(null); setErroLeitura(null); setAntes(null); setAcao(acaoInicial ?? sugerida.id); setHora(null); setOutraHora(''); setDia(null); setOutroAberto(false); setAvisoOutro(null);
    lerPlanoDosDias(uid, isosLeitura).then((p) => {
      if (!vivo) return;
      setPlano(p);
      /* A PARADA JÁ FEITA NÃO É O PRÓXIMO PASSO (auditoria 29/10/26): visitado hoje, o lead abria
         esta folha com "Já está marcado para hoje" e o botão travado — e "Outro dia move" tiraria
         a visita feita do plano de hoje. Só a parada ainda por fazer conta como "antes". */
      const pendentes = { ...p, paradas: Object.fromEntries(Object.entries(p.paradas).map(([d, l]) => [d, l.filter((x) => x.status !== 'done')])) };
      const onde = ondeEsta(client.id, pendentes, isosLeitura);
      setAntes(onde);
      if (onde) {
        setDia(onde.dia);
        if (!acaoInicial && onde.acao && acaoPorId(onde.acao)) setAcao(onde.acao as AcaoId);
        setHora(onde.hora);
      }
    }, (e) => { if (vivo) setErroLeitura(String((e as Error)?.message ?? e)); });
    return () => { vivo = false; };
  }, [visivel, uid, client.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const contagem = plano?.contagem ?? {};
  const ponto = client.latitude != null && client.longitude != null ? { lat: Number(client.latitude), lng: Number(client.longitude) } : null;
  const sugestaoDia = useMemo(() => (plano ? diaSugerido({ dias: isos, hoje, horaBRT: horaAgora, ponto, contagem, pontosDoDia: plano.paradas }) : null), [plano]); // eslint-disable-line react-hooks/exhaustive-deps
  const escolhido = dia ?? sugestaoDia?.dia ?? isos[0];
  const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  // fora da semana à vista, o nome do dia sozinho é ambíguo: vai com a data ("seg 03/11")
  const nomeDoDia = (d: string) => (d === hoje ? 'hoje' : d === amanha ? 'amanhã' : isos.includes(d) ? SEMANA_LONGA[new Date(`${d}T12:00:00Z`).getUTCDay()] : rotuloDoDia(d));
  const foraDaSemana = !isos.includes(escolhido);
  const a = acaoPorId(acao)!;
  const contaAlvo = !client.id_hubspot && !!client.lead_prospeccao_id;
  /* TODO LEAD PLANEJADO ENTRA NO FUNIL (16/10/26): pino sem negócio ganha o negócio em Prospecção
     antes de o plano gravar, para o próximo passo ir ao HubSpot no mesmo gesto */
  const eu = { idHubspot: profile?.id_hubspot ?? null, nome: profile?.full_name ?? null };
  /* ex-cliente que ainda não tem negócio no funil do Field (sem etapa): marcar o passo cria o negócio */
  const reativarEx = client.status === 'churn' && !etapaCodigo;
  const funil = decidirProspeccao(client, eu, undefined, { reativar: reativarEx });
  /* O PASSO LEVA À ETAPA (30/11/26): Demo sobe até Demo/Proposta; Reciclagem e Perdido voltam para
     Prospecção; cliente ativo (negócio de outro pipeline) não manda nada ao HubSpot. */
  const passo = etapaDoPasso({ acao, etapa: etapaCodigo, status: client.status, temNegocio: !!client.id_hubspot, negocioNovo: funil.criar });
  const terNegocio = (!!client.id_hubspot || funil.criar) && !passo.semCrm;
  const jaNoDia = !!antes && antes.dia === escolhido;
  const cheio = !jaNoDia && (contagem[escolhido] ?? 0) >= LIMITE_DO_DIA && a.ehParada;
  const alternativo = cheio ? diaComEspaco(foraDaSemana ? isosLeitura.filter((d) => d >= escolhido) : isos, contagem, escolhido) : null;
  const diaFinal = cheio ? alternativo : escolhido;
  // parada sem chip gravado (anterior a 0175): o chip que a folha mostra é o sugerido, e isso não é mudança
  const acaoAntes = antes && acaoPorId(antes.acao) ? antes.acao : sugerida.id;
  const mudou = !!antes && (antes.dia !== escolhido || acaoAntes !== acao || (antes.hora ?? null) !== hora);
  const ordemPrevista = jaNoDia ? antes!.ordem : (diaFinal ? (contagem[diaFinal] ?? 0) + 1 : null);

  /* a tarefa aberta mais antiga deste negócio na lista do HubSpot que o app já tem (Tarefas) */
  function tarefaAbertaDoNegocio(): string | null {
    if (!client.id_hubspot) return null;
    let melhor: string | null = null;
    for (const [, d] of queryClient.getQueriesData<{ tarefas?: Array<{ dealId?: string | null; venceEm: string | null }> }>({ queryKey: ['tarefas_crm'] })) {
      (d?.tarefas ?? []).forEach((t) => {
        if (String(t.dealId ?? '') !== String(client.id_hubspot) || !t.venceEm) return;
        const dia = new Date(new Date(t.venceEm).getTime() - 3 * 3600000).toISOString().slice(0, 10);
        if (!melhor || dia < melhor) melhor = dia;
      });
    }
    return melhor;
  }

  async function confirmar() {
    if (!uid || !diaFinal || enviando) return;
    setEnviando(true);
    try {
      const g = await entrarEmProspeccao(client, eu, undefined, { reativar: reativarEx });
      if (g.criado) void queryClient.invalidateQueries({ queryKey: ['clients'] });
      const alvo = g.client;
      /* a regra com o que aconteceu de fato: o negócio pode ter nascido agora, ou não ter nascido */
      const dealId = alvo.id_hubspot ? String(alvo.id_hubspot) : null;
      /* 'jaTinha' com o MESMO negócio de antes é a Edge dizendo que não criou (na dúvida ela devolve o antigo) */
      const nasceu = g.criado || (funil.criar && g.jaTinha && !!dealId && dealId !== String(client.id_hubspot ?? ''));
      const fim = etapaDoPasso({ acao, etapa: etapaCodigo, status: client.status, temNegocio: !!dealId, negocioNovo: nasceu });
      const r = await porNoPlano({
        uid, client: alvo, dia: diaFinal, acao, hora, antes, tarefaAbertaEm: tarefaAbertaDoNegocio(), semCrm: fim.semCrm,
        criarCompromisso: async ({ tipo, acao: ac, quando }) => {
          await addMeeting.mutateAsync({ form: { client_id: client.id, scheduled_at: quando, duration_minutes: 30, observacoes: null, type: tipo, acao: ac }, client });
        },
        remarcarCompromisso: async ({ de, quando }) => {
          const ini = new Date(`${de}T00:00:00-03:00`).toISOString();
          const fim = new Date(`${de}T23:59:59-03:00`).toISOString();
          const { data } = await supabase.from('client_meetings').select('*').eq('client_id', client.id).eq('created_by', uid!)
            .eq('status', 'agendada').gte('scheduled_at', ini).lte('scheduled_at', fim).order('scheduled_at').limit(1);
          const m = (data ?? [])[0] as ClientMeeting | undefined;
          if (!m) return false;
          await rescheduleMeeting.mutateAsync({ meeting: m, client, scheduled_at: quando, duration_minutes: m.duration_minutes ?? 30 });
          return true;
        },
      });
      const onde = a.ehParada ? `${r.ordem ? ordinal(r.ordem) + ' de ' : ''}${nomeDoDia(diaFinal)}` : `Ligar · ${nomeDoDia(diaFinal)}`;
      /* O PLANO JÁ ESTÁ GRAVADO: a folha fecha agora. Agenda do app, Google e HubSpot terminam em
         segundo plano; se algum falhar, um segundo aviso diz o quê (nada falha calado). */
      const vaiAoCrm = !!alvo.id_hubspot && !fim.semCrm && (!!hora || (!!antes && antes.dia !== diaFinal));
      Toast.mostrar(`${nome} · ${onde} · ${vaiAoCockpit(alvo) ? 'já no Planejamento do Cockpit' : 'na rota do app'}${g.criado ? ' · entrou no seu funil em Prospecção' : ''}${vaiAoCrm ? ' · HubSpot a caminho' : ''}`, 'ok');
      if (g.aviso) Toast.mostrar(`${nome}: o plano está gravado, mas ${g.aviso}`, 'aviso');
      avisarQueOPlanoMudou();
      void r.depois.then((d) => {
        avisarQueOPlanoMudou();
        if (d.avisos.length) Toast.mostrar(`${nome}: o plano está gravado, mas ${d.avisos.join(' e ')}`, 'aviso');
      });
      /* A ETAPA, depois do plano gravado (o plano nunca espera o HubSpot) */
      let etapaAgora: string | null = nasceu ? ETAPA.prospeccao : etapaCodigo;
      let subir = !!dealId && !!fim.alvo;
      if (dealId && fim.voltaParaProspeccao && etapaCodigo) {
        /* fecharTarefas: false — o passo acabou de criar a tarefa; voltar ao funil não a conclui */
        const corpo = { op: 'mudar-etapa', dealId, novaEtapa: ETAPA.prospeccao, propriedades: {}, etapaEsperada: etapaCodigo, fecharTarefas: false };
        try {
          await negocioAcao(corpo);
          etapaAgora = ETAPA.prospeccao;
          onEtapaMudou?.(alvo, ETAPA.prospeccao, etapaCodigo);
          Toast.mostrar(`${nome} voltou de ${ROTULO_ETAPA[etapaCodigo] ?? 'fora do funil'} para Prospecção · HubSpot + Cockpit`, 'ok');
        } catch (e) {
          subir = false;
          if (ehErroDeRede(e)) {
            await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: `Etapa → Prospecção · ${nome}`, payload: { corpo } }).catch(() => undefined);
            Toast.mostrar(`Sem sinal · a volta de ${nome} para Prospecção está na fila, sobe sozinha`, 'fila');
          } else Toast.mostrar(`${nome}: o plano está gravado, mas o negócio não voltou para Prospecção (${String((e as Error)?.message ?? e)})`, 'aviso');
        }
      }
      onFeito?.(diaFinal);
      if (subir && fim.alvo && onSubirEtapa) onSubirEtapa({ client: alvo, etapaAtual: etapaAgora, destino: fim.alvo, preenchido: { data_da_reuniao: diaFinal } });
      onFechar();
    } catch (e) {
      Toast.mostrar(ehErroDeRede(e) ? 'Sem sinal agora: nada foi gravado. Tente de novo quando o sinal voltar.' : `Não entrou no plano: ${String((e as Error)?.message ?? e)}`, 'erro');
    } finally {
      setEnviando(false);
    }
  }
  async function tirar() {
    if (!uid || !antes || enviando) return;
    /* o motivo, num toque (15/11/26): desistiu da pergunta, nada sai do plano */
    const motivo = await pedirMotivoDeTirar({ nome, dia: antes.dia, hoje });
    if (!motivo) return;
    setEnviando(true);
    try {
      await tirarDoPlano(uid, client.id, antes.dia, motivo);
      /* TIRAR DESFAZ O QUE O PÔR FEZ (teste de 06/10): a reunião agendada naquele dia sai pelo mesmo
         caminho do Cancelar da ficha (o evento do Google vai junto). A tarefa do HubSpot não se
         conclui por aqui (concluir é toque): o aviso manda fechar na Agenda. */
      /* velocidade: o plano já saiu; a reunião e o evento do Google saem em segundo plano */
      avisarQueOPlanoMudou();
      Toast.mostrar(`${nome} saiu do plano de ${nomeDoDia(antes.dia)}${client.id_hubspot && antes.hora ? ' · a tarefa do HubSpot continua: feche na Agenda' : ''}`, 'ok');
      onFechar();
      const dia = antes.dia;
      void (async () => {
        const ini = new Date(`${dia}T00:00:00-03:00`).toISOString();
        const fim = new Date(`${dia}T23:59:59-03:00`).toISOString();
        const { data: ms, error } = await supabase.from('client_meetings').select('*').eq('client_id', client.id).eq('created_by', uid)
          .eq('status', 'agendada').gte('scheduled_at', ini).lte('scheduled_at', fim);
        if (error) throw error;
        for (const m of (ms ?? []) as ClientMeeting[]) await deleteMeeting.mutateAsync(m);
        if ((ms ?? []).length) avisarQueOPlanoMudou();
      })().catch((e) => Toast.mostrar(`${nome} saiu do plano, mas a reunião desse dia não foi cancelada: ${String((e as Error)?.message ?? e)}`, 'aviso'));
    }
    catch (e) { Toast.mostrar(`Não saiu do plano: ${String((e as Error)?.message ?? e)}`, 'erro'); }
    finally { setEnviando(false); }
  }

  const rotuloBotao = !diaFinal ? 'Nenhum dia com espaço'
    : cheio ? `Marcar para ${nomeDoDia(diaFinal)} · ${contagem[diaFinal] ?? 0} paradas`
      : antes && antes.dia !== escolhido ? `Mover para ${nomeDoDia(escolhido)}`
        : antes && !mudou ? `Já está marcado para ${nomeDoDia(escolhido)}`
          : antes ? `Salvar a mudança para ${nomeDoDia(escolhido)}`
            : `Marcar para ${nomeDoDia(escolhido)}`;
  const inativo = !diaFinal || (!!antes && !mudou && !cheio);

  return (
    <Painel visivel={visivel} aoFechar={onFechar} rotulo="Próximo passo"
      topo={(
        <View style={s.topo}>
          <View style={[s.bola, { backgroundColor: cor }]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.titulo}>{antes ? 'Mudar o próximo passo' : 'Marcar o próximo passo'}</Text>
            <Text style={s.sub} numberOfLines={1}>{nome}</Text>
          </View>
        </View>
      )}
      rodape={(
        <View style={s.rodape}>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: inativo || enviando }} disabled={inativo || enviando} onPress={confirmar}
            style={[s.botao, inativo ? s.botaoInerte : s.botaoPrin]}>
            {enviando ? <ActivityIndicator color="#fff" /> : <Text style={inativo ? s.botaoInerteTexto : s.botaoPrinTexto}>{rotuloBotao}</Text>}
          </Pressable>
          {antes && !antes.feita && !mudou
            ? <Pressable accessibilityRole="button" onPress={tirar} disabled={enviando} style={[s.botaoSec]}><Text style={s.botaoSecTexto}>Tirar do plano</Text></Pressable>
            : <Pressable accessibilityRole="button" onPress={onFechar} disabled={enviando} style={[s.botaoSec]}><Text style={s.botaoSecTexto}>Cancelar</Text></Pressable>}
        </View>
      )}
    >
      <View style={s.corpo}>
        {!uid ? <Text style={s.aviso}>Entre de novo no app para planejar.</Text>
          : erroLeitura ? <Text style={s.aviso}>{`Não consegui ler o seu plano: ${erroLeitura}`}</Text>
            : !plano ? <ActivityIndicator /> : (
              <>
                {antes && (
                  <View style={s.faixaAzul}>
                    <Text style={s.faixaAzulTitulo}>{`Já está marcado para ${nomeDoDia(antes.dia)}, ${rotuloDoDia(antes.dia).slice(4)}`}</Text>
                    <Text style={s.faixaAzulSub}>{`${ordinal(antes.ordem)} parada${antes.acao ? ` · ${rotuloDaAcao(antes.acao, reativacao)}` : ''}${antes.hora ? ` às ${antes.hora} com cadeado` : ''}. Outro dia move, não duplica.`}</Text>
                  </View>
                )}
                <Text style={s.secao}>O que vai fazer</Text>
                <View style={s.chips}>
                  {ACOES.map((x) => {
                    const ativo = x.id === acao;
                    return (
                      <Pressable key={x.id} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={() => setAcao(x.id)} style={[s.chip, ativo && s.chipAtivo]}>
                        <Text style={[s.chipTexto, ativo && s.chipTextoAtivo]}>{rotuloDaAcao(x.id, reativacao)}</Text>
                        {x.id === sugerida.id && <Text style={s.chipSelo}>sugerido</Text>}
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={s.ajuda}>{`Sugerido pela etapa: ${sugerida.motivo}`}</Text>

                <Text style={s.secao}>Quando</Text>
                <View style={s.dias}>
                  {dias.map((d) => {
                    const n = contagem[d.iso] ?? 0;
                    const aqui = antes?.dia === d.iso;
                    const ativo = d.iso === escolhido;
                    const rot = aqui ? 'está aqui' : n ? `${n} ${n === 1 ? 'parada' : 'paradas'}` : 'vazio';
                    return (
                      <Pressable key={d.iso} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={() => setDia(d.iso)} style={[s.dia, ativo && s.diaAtivo]}>
                        {sugestaoDia?.dia === d.iso && !antes && <View style={s.pontoSugerido} />}
                        <Text style={[s.diaCurto, ativo && s.diaTextoAtivo]}>{d.rotulo.slice(0, 3).toUpperCase()} {d.iso.slice(8, 10)}</Text>
                        <Text style={[s.diaNome, ativo && s.diaTextoAtivo]}>{d.hoje ? 'Hoje' : nomeDoDia(d.iso).replace(/^./, (c) => c.toUpperCase())}</Text>
                        <Text style={[s.diaConta, n >= LIMITE_DO_DIA && !aqui && s.tomAviso]}>{rot}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable accessibilityRole="button" accessibilityState={{ selected: foraDaSemana, expanded: outroAberto }} onPress={() => setOutroAberto((v) => !v)}
                  style={[s.outroDia, foraDaSemana && s.diaAtivo]}>
                  <Text style={[s.outroDiaTexto, foraDaSemana && s.diaTextoAtivo]}>{foraDaSemana ? `Outro dia · ${rotuloDoDia(escolhido)}${contagem[escolhido] ? ` · ${contagem[escolhido]} ${contagem[escolhido] === 1 ? 'parada' : 'paradas'}` : ''}` : 'Outro dia · escolher no calendário'}</Text>
                </Pressable>
                {outroAberto && (
                  <View style={{ gap: 4 }}>
                    <CampoData valor={foraDaSemana ? escolhido : ''} minimo={hoje} rotulo="Escolher o dia do próximo passo" aoMudar={(v) => {
                      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
                      /* a grade do Cockpit é de segunda a sexta: sábado e domingo vão para o próximo dia útil.
                         FERIADO (auditoria 01/11/26): o sábado 31/10 ia para a segunda 02/11 (Finados) e o
                         próprio feriado escolhido direto era aceito. Agora rola para o próximo dia útil de verdade. */
                      const dow = new Date(`${v}T12:00:00Z`).getUTCDay();
                      const d = ehDiaUtil(v) ? v : proximoDiaUtil(v, 1);
                      if (d < hoje) return;
                      if (d > ultimoDia) { setAvisoOutro(`Até ${rotuloDoDia(ultimoDia)} (uns 3 meses). Mais longe que isso, marque uma data mais perto e remarque depois.`); return; }
                      setAvisoOutro(d !== v ? `${dow === 0 || dow === 6 ? 'Fim de semana' : 'Feriado'} não entra no plano: ficou para ${rotuloDoDia(d)}.` : null);
                      setDia(d);
                    }} />
                    {!!avisoOutro && <Text style={s.ajuda}>{avisoOutro}</Text>}
                  </View>
                )}
                {sugestaoDia && !antes && !cheio && !foraDaSemana && <Text style={s.sugerido}>{`Sugerido: ${nomeDoDia(sugestaoDia.dia)} ${sugestaoDia.motivo}`}</Text>}
                {cheio && (
                  <View style={s.faixaAmbar}>
                    <Text style={s.faixaAmbarTitulo}>{`${nomeDoDia(escolhido).replace(/^./, (c) => c.toUpperCase())} já tem ${LIMITE_DO_DIA} paradas`}</Text>
                    <Text style={s.faixaAmbarSub}>{alternativo ? 'É o máximo do Planejamento. O botão põe no dia mais perto com espaço.' : 'É o máximo do Planejamento e não há outro dia com espaço nesta semana.'}</Text>
                  </View>
                )}

                <View style={s.horaCab}><Text style={s.secao}>Hora</Text><Text style={s.opcional}>opcional</Text></View>
                <View style={s.chips}>
                  {[null, ...HORAS].map((h) => {
                    const ativo = (hora ?? null) === h;
                    return (
                      <Pressable key={h ?? 'sem'} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={() => { setHora(h); setOutraHora(''); }} style={[s.pilula, ativo && s.pilulaAtiva]}>
                        <Text style={[s.pilulaTexto, ativo && s.pilulaTextoAtivo]}>{h ?? 'Sem hora'}</Text>
                      </Pressable>
                    );
                  })}
                  <TextInput style={[s.pilula, s.outraHora, hora && !HORAS.includes(hora) && s.outraHoraAtiva]} value={outraHora} placeholder="outra" placeholderTextColor="#8B919C" maxLength={5}
                    keyboardType="number-pad" inputMode="numeric"
                    onChangeText={(v) => {
                      /* o teclado numérico do iPhone não tem ':' — 1330 vira 13:30 */
                      const d = v.replace(/[^0-9]/g, '').slice(0, 4);
                      const t = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
                      setOutraHora(t);
                      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) setHora(t);
                    }} accessibilityLabel="Outra hora (HH:MM)" />
                </View>
                <Text style={s.ajuda}>{hora ? `Com cadeado: ${hora} combinado com o cliente. Prende o horário, não a posição.` : 'Sem hora: entra na ordem da rota e a hora é estimada pelo caminho.'}</Text>

                <View style={s.acontece}>
                  <Text style={s.aconteceRot}>O QUE ACONTECE</Text>
                  <Text style={s.linha}>{a.ehParada ? `Entra como ${ordemPrevista ? ordinal(ordemPrevista) : 'nova'} de ${diaFinal ? nomeDoDia(diaFinal) : '—'}${hora ? `, às ${hora} com cadeado` : ''}` : `Ligar não é parada de rua: fica nas Ligações do dia de ${diaFinal ? nomeDoDia(diaFinal) : '—'}`}</Text>
                  <Text style={s.linhaSub}>{a.ehParada ? (hora ? 'A rota se ajusta em volta do horário combinado' : 'A hora sai do caminho') : 'sem posição na rota'}</Text>
                  <Text style={s.linha}>{(vaiAoCockpit(client) || funil.criar) && a.ehParada ? `Planejamento do Cockpit · ${diaFinal ? rotuloDoDia(diaFinal) : '—'} · ${rotuloDaAcao(a.id, reativacao)}` : a.ehParada ? 'Sem negócio nem conta-alvo: fica na rota do app' : `Agenda do app · Ligar · ${diaFinal ? rotuloDoDia(diaFinal) : '—'}`}</Text>
                  {vaiAoCockpit(client) && a.ehParada && <Text style={s.linhaSub}>{`Propósito na grade: ${propositoDaAcao(acao, contaAlvo)}${antes && antes.dia !== escolhido ? ` · sai de ${nomeDoDia(antes.dia)}` : ''}`}</Text>}
                  {funil.criar && <Text style={s.linha}>{reativarEx ? 'Reativação: negócio novo em Prospecção no HubSpot, no seu nome' : 'Negócio novo em Prospecção no HubSpot, no seu nome'}</Text>}
                  {!client.id_hubspot && !funil.criar && !!funil.motivo && <Text style={s.linhaSub}>{`Não entra no funil: ${funil.motivo}`}</Text>}
                  {passo.voltaParaProspeccao && <Text style={s.linha}>{`Volta de ${ROTULO_ETAPA[etapaCodigo ?? ''] ?? 'fora do funil'} para Prospecção no HubSpot`}</Text>}
                  {!!passo.alvo && <Text style={s.linha}>{`Sobe para ${ROTULO_ETAPA[passo.alvo]} · a próxima tela pede o que faltar`}</Text>}
                  <Text style={s.linha}>{passo.semCrm ? `${client.status === 'churn' ? 'Ex-cliente sem negócio no seu funil' : 'Cliente Takeat'}: fica no plano do app, nada novo no HubSpot` : !terNegocio ? 'Sem negócio no HubSpot: fica só no plano' : !hora ? `HubSpot · ${a.hubspot} ${diaFinal ? rotuloDoDia(diaFinal).slice(4) : ''}, marcada às 09:00` : terNegocio ? `HubSpot · ${a.hubspot} ${diaFinal ? rotuloDoDia(diaFinal).slice(4) : ''} ${hora}` : 'Sem negócio no HubSpot: a hora fica só no plano'}</Text>
                  <Text style={s.linhaSub}>{passo.semCrm ? 'o negócio dele é do Onboarding/Sucesso, fora do funil do Field'
                    : antes && antes.dia !== escolhido && client.id_hubspot
                    ? `a tarefa aberta de ${nomeDoDia(antes.dia)}, se houver, vai junto para ${nomeDoDia(escolhido)}`
                    : !hora && terNegocio ? 'sem hora combinada, 09:00 é só a marca: a rota decide a hora de verdade' : 'vira o próximo passo do negócio'}</Text>
                </View>
              </>
            )}
      </View>
    </Painel>
  );
}

const s = StyleSheet.create({
  topo: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  bola: { width: 14, height: 14, borderRadius: 7 },
  titulo: { fontSize: 19, fontWeight: '700', color: 'var(--text)' },
  sub: { fontSize: 13, color: 'var(--text-muted)' },
  corpo: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  secao: { fontSize: 14, fontWeight: '800', color: 'var(--text)', marginTop: 8 },
  ajuda: { fontSize: 12.5, color: 'var(--text-muted)' },
  aviso: { fontSize: 14, color: 'var(--tint-amber-text)', backgroundColor: 'var(--tint-amber)', padding: 12, borderRadius: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipAtivo: { backgroundColor: 'var(--tint-red)', borderColor: 'var(--tint-red-border)' },
  chipTexto: { fontSize: 13.5, fontWeight: '700', color: 'var(--text)' },
  chipTextoAtivo: { color: 'var(--tint-red-text)' },
  chipSelo: { fontSize: 11, fontWeight: '800', color: 'var(--tint-red-text)' },
  dias: { flexDirection: 'row', gap: 6 },
  dia: { flex: 1, minHeight: 64, paddingVertical: 6, paddingHorizontal: 4, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', alignItems: 'center', justifyContent: 'center' },
  diaAtivo: { backgroundColor: 'var(--tint-red)', borderColor: 'var(--tint-red-border)' },
  diaCurto: { fontSize: 10.5, fontWeight: '700', color: 'var(--text-muted)' },
  diaNome: { fontSize: 12.5, fontWeight: '800', color: 'var(--text)' },
  diaTextoAtivo: { color: 'var(--tint-red-text)' },
  diaConta: { fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' },
  outroDia: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  outroDiaTexto: { fontSize: 13.5, fontWeight: '700', color: 'var(--text)', textAlign: 'center' },
  pontoSugerido: { position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: 4, backgroundColor: 'var(--vermelho-acao)' },
  sugerido: { fontSize: 12.5, fontWeight: '700', color: 'var(--tint-red-text)' },
  tomAviso: { color: 'var(--tint-amber-text)' },
  faixaAmbar: { backgroundColor: 'var(--tint-amber)', borderRadius: 12, padding: 12, gap: 2 },
  faixaAmbarTitulo: { fontSize: 14, fontWeight: '800', color: 'var(--tint-amber-text)' },
  faixaAmbarSub: { fontSize: 12.5, color: 'var(--tint-amber-text)' },
  faixaAzul: { backgroundColor: 'var(--tint-blue)', borderRadius: 12, padding: 12, gap: 2, borderWidth: 1, borderColor: 'var(--tint-blue-border)' },
  faixaAzulTitulo: { fontSize: 14, fontWeight: '800', color: 'var(--tint-blue-text)' },
  faixaAzulSub: { fontSize: 12.5, color: 'var(--tint-blue-text)' },
  horaCab: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  opcional: { fontSize: 12, color: 'var(--text-muted)', marginTop: 8 },
  pilula: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', justifyContent: 'center' },
  pilulaAtiva: { backgroundColor: 'var(--text)', borderColor: 'var(--text)' },
  pilulaTexto: { fontSize: 13.5, fontWeight: '700', color: 'var(--text)' },
  pilulaTextoAtivo: { color: 'var(--bg)' },
  // fonte 16: abaixo disso o iPhone dá zoom ao focar; e o selecionado NÃO usa o fundo da cor do texto (ficava um bloco preto, letra e fundo iguais)
  outraHora: { width: 92, fontSize: 16, fontWeight: '700', color: 'var(--text)', textAlign: 'center', backgroundColor: 'var(--surface)' },
  outraHoraAtiva: { backgroundColor: 'var(--tint-red)', borderColor: 'var(--tint-red-border)', color: 'var(--tint-red-text)' },
  acontece: { marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: 'var(--surface-2)', gap: 2 },
  aconteceRot: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, color: 'var(--text-muted)', marginBottom: 4 },
  linha: { fontSize: 13.5, fontWeight: '700', color: 'var(--text)', marginTop: 4 },
  linhaSub: { fontSize: 12, color: 'var(--text-muted)' },
  rodape: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  botao: { minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  botaoPrin: { backgroundColor: 'var(--vermelho-acao)' },
  botaoPrinTexto: { fontSize: 15, fontWeight: '800', color: '#fff' },
  botaoInerte: { backgroundColor: 'var(--surface-2)' },
  botaoInerteTexto: { fontSize: 15, fontWeight: '700', color: 'var(--text-muted)', textAlign: 'center' },
  botaoSec: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'var(--border)' },
  botaoSecTexto: { fontSize: 15, fontWeight: '800', color: 'var(--text)' },
});
