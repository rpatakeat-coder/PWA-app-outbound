// Aba Tarefas · "a fila do dinheiro" (docs/10 §1, handoff de 22/10 — 04/10/2026).
//
// A Agenda responde QUANDO e ONDE; esta aba responde QUAL NEGÓCIO PRECISA DE MIM AGORA.
// Um card por negócio, na ordem valor × urgência, vindo pronto do servidor (Edge Function
// fila-tarefas, regra em supabase/functions/_compartilhado/filaDoDinheiro.ts). Resolver
// em 3 toques sem sair da lista: verbo → como foi → Salvar. A gravação é a de sempre
// (concluirTarefa: 5 s de Desfazer, fila sem sinal); Sem interesse vai para Perdido pela
// porta única (op mudar-etapa, o mesmo caminho do kanban).
//
// O que saiu daqui (docs/10 §1.1): a lista por data, "Sugestões do app" e a lista do CRM
// que só abria o lead. Ficou o "Do seu 1:1" (acordos do PDI), que a especificação não tirou.
//
// DIDÁTICA (15/10/26, Julyan: "fica juntando várias coisas, tem que ser didático"): a tela lê
// de cima para baixo em cinco seções — Atrasados, Para hoje, Combinados com o gestor, Sem
// próximo passo e Feito hoje. Saíram daqui o placar e o ranking (moram em Meu desempenho),
// o card "Contrato fechado", a aba interna "Feitas hoje" (virou a última seção) e os termos
// internos ("Proteger/Destravar/Reativar", "N de 4", temperatura em número). O cartão tem um
// botão só e o "Adiar" é visível; arrastar para a direita deixou de discar. A regra e a ordem
// continuam as do servidor (um card por negócio, valor × urgência).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { supabase } from '../integrations/supabase/client';
import { CampoData } from '../components/CampoData';
import { Toast } from '../components/Toast';
import { IconArrowBack, IconCheck } from '../components/icons';
import { useLayout } from '../hooks/useLayout';
import { useMeuPdi } from '../hooks/useMeuPdi';
import { concluirComDesfazer, desfazerConclusao } from '../utils/concluirTarefa';
import { ATRASO_ANTIGO, gruposDoHoje } from '../utils/seloDaFila';
import { ordemPorDinheiro } from '../../supabase/functions/_compartilhado/hojeV3';
import { reais } from '../../supabase/functions/_compartilhado/desenvolvimentoV2';
import { useDesenvolvimentoQuadro } from '../hooks/useDesenvolvimento';
import { useDemosDeHoje } from '../hooks/useDemosDeHoje';
import { etapaIdxDe } from '../utils/diaV3';
import { ASemana, ClientesEmRisco, FraseDoHoje, MetaEmAcao, MeuDinheiro, MissaoESequencia } from './hoje/BlocosDoCockpit';
import { useCarteiraRisco } from '../hooks/useCarteiraRisco';
import * as HC from '../utils/hojeComoCockpit';
import { usePlacarDaSemana } from '../hooks/usePlacarDaSemana';
import { missaoDaSemana, sequencias as sequenciasDoQuadro } from '../../supabase/functions/_compartilhado/desenvolvimentoV2';
import { DEFAULT_SLA, slaForStage, type SlaDays } from '../utils/sla';
import {
  ContagemDoHoje, GrupoDoHoje, LinhaDoHoje, PlacarDoDia, PlanoDoDia, ProximaAcao, RecolhidosDoHoje, rolarAte, type OnlineDoPlano,
  type AcaoDaLinha, type PortaDoPlano, type SeloDoPlacar,
} from './hoje/PecasDoHoje';
import { ehErroDeRede, ehSessaoVencida, enfileirar, novoAcaoId } from '../utils/filaOffline';
import { ehRecusa } from '../utils/negocioAcao';
import { apagarPendente, desfazerFeita, lerFeitas, registrarFeita, type FeitaServidor, type OrigemDoFeito, type SecaoDoFeito } from '../utils/filaFeitas';
import { ETAPAS_QUENTES, ehDiaUtil, feriadosNacionais, proximoDiaUtil, quenteEsfriando, secaoDoItem, type SecaoDaFila } from '../../supabase/functions/_compartilhado/filaDoDinheiro';
import { ETAPA_PAGAMENTO, semProximoPassoDaFila } from '../../supabase/functions/_compartilhado/hojeV3';
import {
  BlocoVazio, CabecalhoDeBloco, CartaoTarefa, DiaLivre, FaixaJanela, FileiraDeDias, LinhaFeitoTarefa, Recolhido,
  type BotaoDoCartao, type DadosCartaoTarefa, type DiaDaFileira,
} from './tarefas/PecasDaTarefa';
import { Aviso } from './agenda/PecasDaAgenda';
import { ForaDaRuaSheet } from './ForaDaRuaSheet';
import { estadoDosAvisos, ligarPush, type EstadoDoPush, type PedidoDaFila } from '../utils/pushDaFila';
import { janelaAtual, janelasDoDia } from '../utils/horaDasLigacoes';
import { porNoDia } from '../utils/paradaDoDia';
import { aoMudarOPlano } from '../utils/planoDoPino';
import { lerSemanaDoPlano, type DiaDoPlano } from '../utils/semanaDoPlano';
import {
  COMO_FOI_FILA, DIAS_FILA, MOTIVOS_SEM_INTERESSE, dataDoChip, diaCurto, diasSugeridos, fraseDaVolta, notaDaFila,
  pedidoDaReciclagem, pedidoDaVolta, rotuloComoFoi, textoDoSalvar, type ComoFoiFila, type DestinoSemInteresse,
} from '../utils/registroDaFila';
import { AJUDA_MOTIVO, MOTIVOS_QUE_EXIGEM_TEXTO, MOTIVOS_RECICLAGEM, VOLTAS_RECICLAGEM, dataDaVolta, rotuloDoMotivo } from '../utils/fichaDeRua';
import { oQueFazer } from '../utils/textoDaTarefa';

// ---- o que o servidor devolve: em ../utils/dadosDaFila (auditoria 02/11/26: a tela carrega sob demanda) ----
import { enviarDaAba, naJanela, opcoesDaFila, type CardDaFila, type ItemProximo, type PedidoDaAba, type RespostaFila } from '../utils/dadosDaFila';
// de onde veio o feito (P7): 'pela fila' não ganha selo
const SELO_ORIGEM: Record<string, string> = { cheguei: 'Cheguei GPS', ligacao_app: 'ligação pelo app', whatsapp_app: 'WhatsApp pelo app', desfecho: 'desfecho no mapa', agenda: 'pela Agenda' };
// os dias da fileira (Tarefas por dia, 20/10/26)
const SEMANA_CURTA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const SEMANA_LONGA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "14h15" / "13h" / "9h30" (o formato do servidor) → "14:15" / "13:00" / "09:30", o mesmo da Agenda. */
const horaHHMM = (h: string) => { const m = h.match(/^(\d{1,2})(?:h|:)(\d{2})?$/); return m ? `${m[1].padStart(2, '0')}:${m[2] ?? '00'}` : h; };
const dowIso = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ddmmIso = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const somaDias = (iso: string, n: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const segundaDe = (iso: string) => { const d = dowIso(iso); return somaDias(iso, d === 0 ? -6 : 1 - d); };
const diasEntreIso = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
type Feita = FeitaServidor;

// Cores de etapa são DADO (docs/10: o STAGE_COLORS do Meu funil) — não cromo.
const ETAPA: Record<string, { rotulo: string; cor: string }> = {
  '1395880469': { rotulo: 'Prospecção', cor: '#7A8494' },
  '1396005401': { rotulo: 'Visita', cor: '#E51A31' },
  '1395880470': { rotulo: 'Conversa com decisor', cor: '#B07C1F' },
  '1395880471': { rotulo: 'Demo/Proposta', cor: '#8E3B5C' },
  '1395880472': { rotulo: 'Negociação', cor: '#2B3440' },
  '1395880473': { rotulo: 'Ag. Pagamento', cor: '#1E9E7B' },
};
const PERDIDO = '1396006164';
const RECICLAGEM = '1398311191';
/* as etapas na ordem e com o nome do Cockpit (PLV3.etapa): 0 Prospecção … 5 Ag. Pagamento */
const ETAPA_COCKPIT = ['Prospecção', 'Visita', 'Conversa com Decisor', 'Demo/Proposta', 'Negociação', 'Ag. Pagamento'];
const soDigitos = (t: string) => t.replace(/\D+/g, '');
const hojeBRT = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const agoraHHMM = () => { const b = new Date(Date.now() - 3 * 3600000); return `${String(b.getUTCHours()).padStart(2, '0')}:${String(b.getUTCMinutes()).padStart(2, '0')}`; };
const duracao = (seg: number) => (seg < 60 ? `${seg} s` : `${Math.floor(seg / 60)} min ${seg % 60} s`);

function useFila() {
  return useQuery<RespostaFila>({
    ...opcoesDaFila(),
    placeholderData: (anterior) => anterior,
  });
}

// Feitas hoje moram em fila_feitas (0155, 04/10/2026): a mesma lista no celular e no
// computador, e com Desfazer até o fim do dia. A linha entra na tela na hora (local) e a
// do servidor a substitui quando chega, casadas pelo acaoId.
function useFeitas(hoje: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['fila_feitas', hoje], queryFn: () => lerFeitas(hoje), staleTime: 30_000 });
  const [locais, setLocais] = useState<Feita[]>([]);
  const doServidor = q.data ?? [];
  const noServidor = new Set(doServidor.map((f) => f.acaoId));
  const feitas = [...locais.filter((l) => !noServidor.has(l.acaoId)), ...doServidor];
  const recarregar = () => qc.invalidateQueries({ queryKey: ['fila_feitas', hoje] });
  return {
    feitas,
    recarregar,
    somar: (f: Feita, extra: { etapaAnterior?: string | null; tarefaId?: string | null; origem?: OrigemDoFeito; secao?: SecaoDoFeito | null }) => {
      setLocais((l) => [f, ...l.filter((x) => x.dealId !== f.dealId)]);
      void registrarFeita({ ...f, dia: hoje, ...extra, origem: extra.origem }).then(recarregar);
    },
    tirar: (dealId: string) => {
      const f = feitas.find((x) => x.dealId === dealId && x.estado === 'pendente');
      setLocais((l) => l.filter((x) => x.dealId !== dealId));
      if (f) void apagarPendente(f.acaoId).then(recarregar);
    },
  };
}

// ---- registro dentro do card (toques 2 e 3) ---------------------------------------------
type DadosRegistro = { comoFoi: ComoFoiFila; volta: string | null; motivo: string | null; detalhe: string; reciclagem?: { motivo: string } | null };

function RegistroInline({ item, hoje, feriados, grande = false, discouEm, aoSalvar, aoSair, inicial = null }: {
  item: CardDaFila; hoje: string; feriados: string[]; grande?: boolean; discouEm: string | null;
  /** "Sem interesse" da linha da aba Hoje: o registro abre com a opção marcada */
  inicial?: ComoFoiFila | null;
  aoSalvar: (d: DadosRegistro) => void; aoSair: () => void;
}) {
  const [comoFoi, setComoFoi] = useState<ComoFoiFila | null>(inicial);
  const [dias, setDias] = useState<number | null>(null);
  const [outroDia, setOutroDia] = useState(false);
  const [volta, setVolta] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  /* sem interesse: agora não (Reciclagem) ou não vai comprar (Perdido). 02/12/26 */
  const [destino, setDestino] = useState<DestinoSemInteresse | null>(null);
  const [diasRec, setDiasRec] = useState<number>(30);
  const [motivoRec, setMotivoRec] = useState('');
  const [outroMotivoRec, setOutroMotivoRec] = useState(false);
  const algoMarcado = !!comoFoi;
  // O X do card e o verbo de outro card perguntam aqui se podem fechar (avisa, nunca trava).
  const marcadoRef = useRef(false);
  marcadoRef.current = algoMarcado;
  useEffect(() => {
    const fn = () => { if (marcadoRef.current) { setConfirmar(true); return false; } return true; };
    pedidoDeSaidaAtual = fn;
    return () => { if (pedidoDeSaidaAtual === fn) pedidoDeSaidaAtual = null; };
  }, []);
  const voltaRec = destino === 'reciclagem' ? dataDaVolta(hoje, diasRec) : null;
  const salvar = textoDoSalvar({ comoFoi, volta: comoFoi === 'sem_interesse' ? voltaRec : volta, outroDia, motivo, detalhe, destino: comoFoi === 'sem_interesse' ? destino : undefined, motivoRec });
  const alturaChip = grande ? 52 : 44;

  const escolherComoFoi = (c: ComoFoiFila) => {
    setComoFoi(c); setConfirmar(false);
    const sug = diasSugeridos(c);
    setOutroDia(false); setMotivo(null); setDetalhe('');
    setDestino(null); setDiasRec(30); setMotivoRec(''); setOutroMotivoRec(false);
    if (sug) { setDias(sug); setVolta(dataDoChip(hoje, sug, feriados)); } else { setDias(null); setVolta(null); }
  };
  const chip = (chave: string, rotulo: string, ativo: boolean, aoTocar: () => void, largo = false) => (
    <Pressable key={chave} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={aoTocar}
      style={[s.chipRegistro, { minHeight: alturaChip }, largo && s.chipLargo, ativo && s.chipRegistroAtivo]}>
      <Text style={[s.chipRegistroTexto, ativo && s.chipRegistroTextoAtivo]} numberOfLines={2}>{rotulo}</Text>
    </Pressable>
  );

  // calendário de 3 semanas (seg–sex); hoje, passado e feriado bloqueados
  const semanas = useMemo(() => {
    const t = new Date(hoje + 'T12:00:00Z'); const w = t.getUTCDay();
    t.setUTCDate(t.getUTCDate() - ((w + 6) % 7));
    const linhas: string[][] = [];
    for (let s = 0; s < 3; s++) {
      const l: string[] = [];
      for (let d = 0; d < 5; d++) { const x = new Date(t); x.setUTCDate(t.getUTCDate() + s * 7 + d); l.push(x.toISOString().slice(0, 10)); }
      linhas.push(l);
    }
    return linhas;
  }, [hoje]);

  return (
    <View style={s.registro}>
      {!!discouEm && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: 'var(--verde-acao)' }} />
          <Text style={[s.discou, { flex: 1 }]}>{discouEm}</Text>
        </View>
      )}
      <Text style={s.rotuloSecao}>COMO FOI?</Text>
      <View style={s.grade2}>{COMO_FOI_FILA.filter((c) => !(item.etapaId === '1395880473' && c.id === 'sem_interesse')).map((c) => chip(c.id, c.rotulo, comoFoi === c.id, () => escolherComoFoi(c.id), true))}</View>

      {comoFoi === 'sem_interesse' && (
        <>
          <Text style={s.rotuloSecao}>E AGORA?</Text>
          <View style={s.grade2}>
            {chip('rec', 'Agora não · Reciclagem', destino === 'reciclagem', () => { setDestino('reciclagem'); setConfirmar(false); }, true)}
            {chip('per', 'Não vai comprar · Perdido', destino === 'perdido', () => { setDestino('perdido'); setConfirmar(false); }, true)}
          </View>
        </>
      )}
      {comoFoi === 'sem_interesse' && destino === 'reciclagem' ? (
        <>
          <Text style={s.rotuloSecao}>QUANDO VOLTA?</Text>
          <View style={s.linhaChips}>{VOLTAS_RECICLAGEM.map((d) => chip('v' + d, `${d} dias`, diasRec === d, () => setDiasRec(d)))}</View>
          <Text style={s.rotuloSecao}>MOTIVO</Text>
          <View style={s.linhaChips}>
            {MOTIVOS_RECICLAGEM.map((m) => chip('mr' + m, m, !outroMotivoRec && motivoRec === m, () => { setOutroMotivoRec(false); setMotivoRec(m); }))}
            {chip('mr-outro', 'Outro', outroMotivoRec, () => { setOutroMotivoRec(true); setMotivoRec(''); })}
          </View>
          {outroMotivoRec && (
            <TextInput value={motivoRec} onChangeText={setMotivoRec} placeholder="Qual o motivo?" placeholderTextColor="var(--text-faint)" style={s.campoTexto} maxLength={120} />
          )}
          <Text style={s.ajuda}>{`O negócio vai para Reciclagem e volta em ${voltaRec ? diaCurto(voltaRec) : ''}, com o passo "Retomar contato".`}</Text>
        </>
      ) : comoFoi === 'sem_interesse' && destino === null ? null : comoFoi === 'sem_interesse' ? (
        <>
          <Text style={s.rotuloSecao}>MOTIVO</Text>
          <View style={s.linhaChips}>{MOTIVOS_SEM_INTERESSE.map((m) => chip(m, rotuloDoMotivo(m), motivo === m, () => setMotivo(m)))}</View>
          {!!motivo && !!AJUDA_MOTIVO[motivo ?? ''] && <Text style={s.ajudaMiuda}>{AJUDA_MOTIVO[motivo ?? '']}</Text>}
          {/* aberto para todo motivo (14/10/26); obrigatório só em Outros/Funcionalidade */}
          {!!motivo && (
            <TextInput value={detalhe} onChangeText={setDetalhe} placeholder={MOTIVOS_QUE_EXIGEM_TEXTO.includes(motivo ?? '') ? 'O que pesou (obrigatório)' : 'O que pesou (opcional)'}
              placeholderTextColor="var(--text-faint)" style={s.campoTexto} maxLength={200} />
          )}
          <Text style={s.ajuda}>O negócio vai para Perdido com o motivo, sem próximo passo.</Text>
        </>
      ) : comoFoi ? (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={s.rotuloSecao}>PRÓXIMO PASSO</Text>
            <Text style={s.ajudaMiuda}>dias úteis</Text>
          </View>
          <View style={s.linhaChips}>
            {DIAS_FILA.map((d) => d.dias != null
              ? chip(String(d.dias), d.rotulo, !outroDia && dias === d.dias, () => { setOutroDia(false); setDias(d.dias); setVolta(dataDoChip(hoje, d.dias!, feriados)); })
              : chip('outro', d.rotulo, outroDia, () => { setOutroDia(true); setDias(null); setVolta(null); }))}
          </View>
          {outroDia && (
            <View style={s.calendario}>
              <View style={s.calLinha}>{['seg', 'ter', 'qua', 'qui', 'sex'].map((d) => <Text key={d} style={s.calCab}>{d}</Text>)}</View>
              {semanas.map((l, i) => (
                <View key={i} style={s.calLinha}>
                  {l.map((d) => {
                    const bloqueado = d <= hoje || !ehDiaUtil(d, feriados);
                    const ativo = volta === d;
                    return (
                      <Pressable key={d} disabled={bloqueado} accessibilityRole="button" accessibilityState={{ disabled: bloqueado, selected: ativo }}
                        accessibilityLabel={`${d.slice(8, 10)}/${d.slice(5, 7)}${feriados.includes(d) ? ' feriado' : ''}`}
                        onPress={() => setVolta(d)} style={[s.calDia, bloqueado && s.calDiaBloq, ativo && s.chipRegistroAtivo]}>
                        <Text style={[s.calDiaTexto, bloqueado && { color: 'var(--text-faint)' }, ativo && s.chipRegistroTextoAtivo]}>{Number(d.slice(8, 10))}</Text>
                        {feriados.includes(d) && <Text style={s.calFeriado}>feriado</Text>}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
              {/* MAIS LONGE QUE 3 SEMANAS (19/10/26): o cliente pede "me liga daqui a um mês" e o
                  calendário parava em 15 dias úteis. O calendário do aparelho aceita qualquer dia útil. */}
              <Text style={s.ajudaMiuda}>Mais longe: escolha no calendário</Text>
              <CampoData valor={volta && !semanas.some((l) => l.includes(volta)) ? volta : ''} minimo={proximoDiaUtil(hoje, 1, feriados)} rotulo="Escolher outro dia para o próximo passo"
                aoMudar={(v) => {
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v <= hoje) return;
                  // fim de semana ou feriado vai para o próximo dia útil
                  setVolta(ehDiaUtil(v, feriados) ? v : proximoDiaUtil(v, 1, feriados));
                }} />
            </View>
          )}
          {!!volta && (() => {
            const f = fraseDaVolta(hoje, volta, feriados);
            return (
              <View style={{ alignItems: 'center', gap: 2, paddingVertical: 4 }}>
                <Text style={[s.fraseVolta, grande && { fontSize: 19 }]}>{f.frase}</Text>
                <Text style={s.ajudaMiuda}>{f.pulo}</Text>
              </View>
            );
          })()}
        </>
      ) : null}

      <Pressable accessibilityRole="button" disabled={!salvar.pode} onPress={() => comoFoi && aoSalvar(comoFoi === 'sem_interesse' && destino === 'reciclagem' ? { comoFoi, volta: voltaRec, motivo: null, detalhe: '', reciclagem: { motivo: motivoRec.trim() } } : { comoFoi, volta, motivo, detalhe })}
        style={[s.salvar, { minHeight: grande ? 56 : 50 }, !salvar.pode && s.salvarFalta]}>
        <Text style={[s.salvarTexto, !salvar.pode && s.salvarFaltaTexto]}>{salvar.texto}</Text>
      </Pressable>

      {confirmar && (
        <View style={s.avisoSair}>
          <Text style={s.avisoSairTexto}>Sair sem salvar? O que você marcou se perde.</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable accessibilityRole="button" style={s.botaoSec} onPress={() => setConfirmar(false)}><Text style={s.botaoSecTexto}>Continuar</Text></Pressable>
            <Pressable accessibilityRole="button" style={s.botaoSec} onPress={aoSair}><Text style={s.botaoSecTexto}>Sair sem salvar</Text></Pressable>
          </View>
        </View>
      )}
    </View>
  );
}
// O X do card (e o verbo de outro card) pergunta ao registro aberto se pode sair.
let pedidoDeSaidaAtual: (() => boolean) | null = null;
const podeSair = () => (pedidoDeSaidaAtual ? pedidoDeSaidaAtual() : true);

// a regra das seções mora no módulo da fila, junto do robô do push (17/10/26)
const secaoDe = (i: CardDaFila): SecaoDaFila => secaoDoItem(i);
// o texto da tarefa (assuntoLimpo, oQueFazer) é o mesmo da Agenda: src/utils/textoDaTarefa.ts

// ---- a tela -----------------------------------------------------------------------------
type Props = {
  ownerId: string | null;
  aoAbrirLead: (clientId: string) => void;
  /** depois = 'passo': assim que o pino entra no mapa, abre o "Marcar o próximo passo" (02/11/26). */
  aoPosicionar?: (dealId: string, nome: string, depois?: 'passo') => void;
  aoRegistrarVisita: (clientId: string) => void;
  /** A4: abre o cadastro do lead no campo telefone. */
  aoEditarTelefone?: (clientId: string) => void;
  /** Abre a folha "Marcar o próximo passo" do app (a mesma do pino): tipo, dia, hora e HubSpot. */
  aoMarcarProximoPasso?: (clientId: string) => void;
  /** O id do executivo no app (field_routes.seller_id), para o Pôr no plano. */
  sellerId?: string | null;
  /** GPS atual; "Perto de mim" = até 1 km (D13, Julyan 04/10/26). */
  posicao: { latitude: number; longitude: number } | null;
  /** O que o aviso da fila pediu (P6): abrir a fila, ou o cartão de um negócio pronto para ligar. */
  pedido?: PedidoDaFila | null;
  /** P4: "‹ Agenda" e a volta sozinha depois do Salvar, quando o cartão veio da Agenda. */
  aoVoltarAgenda?: () => void;
  /** Dia livre: "Montar o plano de sexta na Agenda" abre a Agenda naquele dia. */
  aoAbrirAgendaNoDia?: (dia: string) => void;
  /** O plano de hoje (Hoje enxuta, 04/11/26): as paradas de field_route_stops × visitas_com_prova, montadas no App. */
  dia?: DiaDoHoje | null;
  /** "Ir": o Mapa já na porta. */
  aoIrPorta?: (clientId: string) => void;
  /** O check do plano (10/12/26): o círculo da porta abre "Como ficou?". */
  aoChecarPorta?: (clientId: string) => void;
  /** "Montar o dia ›" sem plano. */
  aoMontarDia?: () => void;
  /** Os selos do placar abrem a aba Eu. */
  aoAbrirEu?: () => void;
  /** As regras de todas as seções (o modal "Como as tarefas funcionam"). */
  aoComoFunciona?: () => void;
  /** A régua de cada etapa (route_config), para "N parados" e a etapa com acúmulo do Hoje do Cockpit. */
  slaDays?: SlaDays;
};

export type DiaDoHoje = {
  /** null = o plano não respondeu */
  portas: PortaDoPlano[] | null;
  /** as visitas com prova do DIA (as do plano + as de fora), a meta do dia */
  comProva: number | null; meta: number;
  /** "O app sugere 6 portas perto de Madureira." (sem plano) */
  sugestao: string | null;
  /** as reuniões online de hoje ainda sem desfecho (0314): fora das portas */
  online?: OnlineDoPlano[];
};

export default function FilaTarefasScreen({ ownerId, aoPosicionar, aoRegistrarVisita, aoEditarTelefone, aoMarcarProximoPasso, sellerId, pedido, aoVoltarAgenda, aoAbrirAgendaNoDia, dia, aoIrPorta, aoChecarPorta, aoMontarDia, aoAbrirEu, aoComoFunciona, slaDays }: Props) {
  const layout = useLayout();
  const queryClient = useQueryClient();
  const q = useFila();
  const hoje = q.data?.hoje ?? hojeBRT();
  const feriados = q.data?.feriados ?? [];
  const { feitas, somar, tirar, recarregar: recarregarFeitas } = useFeitas(hoje);
  const [desfazendo, setDesfazendo] = useState<{ id: string; fase: 'confirmar' | 'indo' } | null>(null);
  const [escondidos, setEscondidos] = useState<Set<string>>(new Set());
  const [aberto, setAberto] = useState<string | null>(null);
  const [discou, setDiscou] = useState<Record<string, string>>({});
  // o dia da fileira ('hoje', um iso ou 'depois'), os recolhidos e o Remarcar (Tarefas por dia)
  const [diaSel, setDiaSel] = useState<string>('hoje');
  const [recemFeita, setRecemFeita] = useState<string | null>(null);
  const [mostrarMais, setMostrarMais] = useState<Record<string, number>>({});
  const [semanasAbertas, setSemanasAbertas] = useState<Record<string, boolean>>({});
  const [remarcando, setRemarcando] = useState<string | null>(null);
  const [remarcados, setRemarcados] = useState<Record<string, string>>({});
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  // ---- a aba Hoje enxuta (04/11/26): linha aberta, "?" de cada grupo, recolhido aberto, "ver as N" ----
  const [linhaAberta, setLinhaAberta] = useState<string | null>(null);
  const [registroInicial, setRegistroInicial] = useState<Record<string, ComoFoiFila>>({});
  const [ajudas, setAjudas] = useState<Record<string, boolean>>({});
  const [recAberto, setRecAberto] = useState<string | null>(null);
  /* fora da rua (10/12/26): reunião online, indicação, WhatsApp. Link miúdo no pé, nunca o foco */
  const [foraDaRua, setForaDaRua] = useState(false);
  const [planoTodas, setPlanoTodas] = useState(false);
  const [spTodos, setSpTodos] = useState(false);
  /* "✓ Desfazer 5s" NA LINHA: a ação feita fica 5 s na linha com o Desfazer (o mesmo do toast) e só
     então sai; a contagem do topo cai junto. */
  const [saindo, setSaindo] = useState<Record<string, { ate: number; desfazer: () => void }>>({});
  const saindoRef = useRef(saindo);
  saindoRef.current = saindo;
  const [, setTique] = useState(0);
  const temSaindo = Object.keys(saindo).length > 0;
  useEffect(() => { if (!temSaindo) return; const t = setInterval(() => setTique((x) => x + 1), 500); return () => clearInterval(t); }, [temSaindo]);
  const quadro = useDesenvolvimentoQuadro(!!ownerId);
  /* O HOJE DO COCKPIT NO CELULAR (24/11/26): o placar da semana (a leitura do Cockpit, guardada 2 min), as demos
     do mês (a conta de portas e demos da meta) e a chave da hora, que troca na mão como lá */
  const placarDaSemana = usePlacarDaSemana(!!ownerId && !!dia);
  /* os meus clientes em risco no pós-venda (09/12/26): leve, só os meus, cache de 10 min */
  const carteiraRisco = useCarteiraRisco(!!ownerId && !!dia, hoje);
  const [horaManual, setHoraManual] = useState<{ dia: string; hora: HC.Hora } | null>(null);
  // a demo FEITA hoje: o livro de pontos (pontos_eventos demo_realizada), a régua do Cockpit e da Agenda
  const nDemoHoje = useDemosDeHoje(ownerId);
  const { pdi, marcar: marcarAcordo } = useMeuPdi(true);
  const acordos = (pdi?.compromissos ?? []).filter((c) => c.estado !== 'validado');
  // o relógio da hora das ligações (P1): a faixa aparece e some sozinha
  const [relogio, setRelogio] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setRelogio(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // os avisos no aparelho (P6)
  const [estadoPush, setEstadoPush] = useState<EstadoDoPush | null>(null);
  const [ligandoPush, setLigandoPush] = useState(false);
  useEffect(() => { void estadoDosAvisos().then(setEstadoPush).catch(() => setEstadoPush('sem_suporte')); }, []);
  // de onde veio o cartão em foco (o aviso) e o tempo fora do app depois de Ligar ou WhatsApp (0.2b)
  const [veioDe, setVeioDe] = useState<{ deal: string; de: 'push' | 'agenda'; rotulo?: string | null } | null>(null);
  const saida = useRef<{ deal: string; canal: 'ligacao' | 'whatsapp'; em: number; viaPush: boolean } | null>(null);
  const [fora, setFora] = useState<Record<string, { segundos: number; canal: 'ligacao' | 'whatsapp' }>>({});
  // os combinados do 1:1 entram no denominador do % que o gestor vê (fila_do_dia, 0217)
  useEffect(() => {
    if (!sellerId || !pdi) return;
    void supabase.from('fila_do_dia').upsert({ user_id: sellerId, dia: hojeBRT(), combinados: acordos.length }, { onConflict: 'user_id,dia' }).then(() => {}, () => {});
  }, [sellerId, pdi, acordos.length]);
  // A4: o plano desta semana e da próxima (o mesmo planos_semanais do Planejamento do Cockpit),
  // para saber se o negócio já está no plano e qual é o próximo dia de Rua.
  const plano = useQuery<DiaDoPlano[]>({
    queryKey: ['plano_semana_fila', ownerId, hoje],
    enabled: !!ownerId,
    staleTime: 60_000,
    queryFn: async () => {
      const seguinte = proximoDiaUtil(hoje, 5, []);
      const [a, b] = await Promise.all([lerSemanaDoPlano(ownerId!, hoje), lerSemanaDoPlano(ownerId!, seguinte)]);
      return [...a, ...b];
    },
  });
  // a folha "Marcar o próximo passo" grava fora daqui: o selo "próximo passo · dia" relê quando o plano muda
  useEffect(() => aoMudarOPlano(() => { void queryClient.invalidateQueries({ queryKey: ['plano_semana_fila'] }); }), [queryClient]);
  // Decisão 4 do handoff: o próximo dia de Rua do plano; sem Rua marcada, o próximo dia útil.
  const proximoDiaDeRua = (): string => {
    const rua = (plano.data ?? []).find((x) => x.iso > hoje && ehDiaUtil(x.iso, feriados) && x.proposito === 'rua');
    return rua ? rua.iso : proximoDiaUtil(hoje, 1, feriados);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  // o que o servidor já não manda (gravou e a fila recarregou) sai de "escondidos"
  useEffect(() => {
    if (!q.data) return;
    const ids = new Set(q.data.itens.map((i) => i.dealId));
    setEscondidos((e) => new Set([...e].filter((d) => ids.has(d))));
  }, [q.data]);

  const fila = useMemo(() => (q.data?.itens ?? []).filter((i) => !escondidos.has(i.dealId)), [q.data, escondidos]);
  // o aviso abriu o app (P6): o cartão daquele negócio em destaque, pronto para ligar num toque
  useEffect(() => {
    if (!pedido || !q.data) return;
    setDiaSel('hoje');
    if (pedido.acao === 'fila' || !pedido.deal) return;
    const daAgenda = pedido.origem === 'agenda';
    const i = q.data.itens.find((x) => x.dealId === pedido.deal);
    // a tarefa de outro dia (a Agenda mostra a semana): abre o dia dela na fileira, em destaque
    const p = i ? null : (q.data.proximos ?? []).find((x) => x.dealId === pedido.deal);
    if (p) {
      const uteis = [1, 2, 3, 4].map((k) => proximoDiaUtil(q.data!.hoje, k, q.data!.feriados));
      setDiaSel(uteis.find((d) => d >= p.dia) ?? 'depois');
      if (pedido.discouEm && !saida.current) {
        const canalP = pedido.canal ?? 'ligacao';
        saida.current = { deal: p.dealId, canal: canalP, em: pedido.discouEm, viaPush: false };
        setDiscou((d) => ({ ...d, [p.dealId]: `${canalP === 'whatsapp' ? 'WhatsApp aberto' : 'Discou'} às ${agoraHHMM()} · ${p.telefone ?? ''}` }));
      }
      setSelecionado(p.dealId); setVeioDe({ deal: p.dealId, de: daAgenda ? 'agenda' : 'push', rotulo: pedido.rotulo ?? null });
      setTimeout(() => { try { document.getElementById(`fila-${p.dealId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* sem DOM */ } }, 300);
      return;
    }
    if (!i) { Toast.mostrar('Este negócio já saiu da fila: foi registrado ou mudou de etapa.', 'ok'); return; }
    // a ligação já saiu de outra tela (Antes da rua): a volta conta o tempo fora do app daqui
    if (pedido.discouEm && !saida.current) {
      const canalP = pedido.canal ?? 'ligacao';
      saida.current = { deal: i.dealId, canal: canalP, em: pedido.discouEm, viaPush: false };
      setDiscou((d) => ({ ...d, [i.dealId]: `${canalP === 'whatsapp' ? 'WhatsApp aberto' : 'Discou'} às ${agoraHHMM()} · ${i.telefone ?? ''}` }));
    }
    setSelecionado(i.dealId); setVeioDe({ deal: i.dealId, de: daAgenda ? 'agenda' : 'push', rotulo: pedido.rotulo ?? null });
    setTimeout(() => { try { document.getElementById(`fila-${i.dealId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* sem DOM */ } }, 300);
  }, [pedido?.n, !!q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // voltou da ligação ou do WhatsApp: o tempo fora do app e o Como foi daquele negócio aberto
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const aoVoltar = () => {
      if (document.visibilityState !== 'visible' || !saida.current) return;
      const s0 = saida.current; saida.current = null;
      const segundos = Math.round((Date.now() - s0.em) / 1000);
      setFora((m) => ({ ...m, [s0.deal]: { segundos, canal: s0.canal } }));
      setDiscou((d) => ({ ...d, [s0.deal]: `${s0.canal === 'whatsapp' ? 'WhatsApp' : 'Ligou'} · fora do app ${duracao(segundos)}${s0.viaPush ? ' · pela notificação' : ''}` }));
      setSelecionado(s0.deal); setAberto(s0.deal);
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => document.removeEventListener('visibilitychange', aoVoltar);
  }, []);
  // UM NEGÓCIO, UMA FEITA (auditoria 16/10/26): duas ações no mesmo negócio (ou a mesma registrada
  // duas vezes) contavam duas; e o negócio que já está nas feitas e voltou para a fila (gravação na
  // fila offline + recarga) entrava duas vezes no total do anel.
  const dealsFeitos = new Set(feitas.map((x) => x.dealId));
  const nFeitas = dealsFeitos.size;
  // sem a fila lida (erro do HubSpot ou ainda carregando) o topo não diz "0 faltam"
  const filaMedida = !!q.data;

  // fila zerada: grava o dia (conquista "Fila zerada 5 dias"), uma vez por dia.
  // Auditoria 02/11/26: (a) a fila medida é a do servidor, não a da tela — o item escondido na
  // janela de 5 s do Desfazer não conta como feito (desfeito, a fila não estava zerada);
  // (b) a chave do dia só é gravada depois que o banco aceitou: erro ou sem sinal, tenta de novo.
  // isFetchedAfterMount: a fila guardada no aparelho (initialData) pode ser de mais cedo — mede a lida agora
  const zeradaNoServidor = q.isFetchedAfterMount && !!q.data && !q.data.semMedicao && (q.data.itens ?? []).length === 0;
  useEffect(() => {
    if (!zeradaNoServidor) return;
    const chave = `fila-zerada-gravada-${hoje}`;
    try { if (window.localStorage.getItem(chave)) return; } catch { /* sem armazenamento: grava no banco, que é idempotente no dia */ }
    let vivo = true;
    void Promise.resolve(supabase.rpc('registrar_fila_zerada')).then(({ error }) => {
      if (!vivo || error) return;
      try { window.localStorage.setItem(chave, '1'); } catch { /* sem armazenamento */ }
    }, () => undefined);
    return () => { vivo = false; };
  }, [zeradaNoServidor, hoje]);

  const esconder = (d: string) => setEscondidos((e) => new Set(e).add(d));
  const mostrar = (d: string) => setEscondidos((e) => { const n = new Set(e); n.delete(d); return n; });
  /** A ação feita: 5 s na linha com "✓ Desfazer", depois sai. desfazer é o mesmo do toast. */
  function sairComDesfazer(dealId: string, desfazer: () => void) {
    const ate = Date.now() + 5000;
    const tirarDaLinha = () => setSaindo((s) => { if (!s[dealId]) return s; const n = { ...s }; delete n[dealId]; return n; });
    setSaindo((s) => ({ ...s, [dealId]: { ate, desfazer: () => { tirarDaLinha(); desfazer(); } } }));
    setLinhaAberta((l) => (l === dealId ? null : l));
    setRegistroInicial((r) => { if (!r[dealId]) return r; const n = { ...r }; delete n[dealId]; return n; });
    setTimeout(() => { try { document.getElementById(`fila-${dealId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* sem DOM */ } }, 80);
    setTimeout(() => {
      if (saindoRef.current[dealId]?.ate !== ate) return; // desfeito, ou outra ação no mesmo negócio
      tirarDaLinha(); esconder(dealId);
    }, 5000);
  }
  /** O desfazer pelo toast também tira o "✓ Desfazer" da linha. */
  const semSaida = (dealId: string) => setSaindo((s) => { if (!s[dealId]) return s; const n = { ...s }; delete n[dealId]; return n; });

  /* ✓ da linha: já falou por fora, registra sem discar (o Como foi + o próximo passo de sempre) */
  function jaFiz(i: CardDaFila) {
    if (aberto === i.dealId) return;
    if (aberto && !podeSair()) return;
    pedidoDeSaidaAtual = null;
    setSelecionado(i.dealId); setLinhaAberta(i.dealId);
    setRegistroInicial((r) => { if (!r[i.dealId]) return r; const n = { ...r }; delete n[i.dealId]; return n; });
    setAberto(i.dealId);
  }
  function discar(i: CardDaFila, canal: 'ligacao' | 'whatsapp') {
    if (aberto && aberto !== i.dealId && !podeSair()) return;
    setSelecionado(i.dealId);
    const fone = i.telefone ? soDigitos(i.telefone) : '';
    if (!fone) { if (i.clientId) aoEditarTelefone?.(i.clientId); else Toast.mostrar('Este negócio não tem telefone no CRM.', 'erro'); return; }
    const com55 = fone.length <= 11 ? `55${fone}` : fone;
    saida.current = { deal: i.dealId, canal, em: Date.now(), viaPush: veioDe?.deal === i.dealId && veioDe.de === 'push' };
    void Linking.openURL(canal === 'whatsapp' ? `https://wa.me/${com55}` : `tel:+${com55}`);
    setDiscou((d) => ({ ...d, [i.dealId]: `${canal === 'whatsapp' ? 'WhatsApp aberto' : 'Discou'} às ${agoraHHMM()} · ${i.telefone}` }));
    pedidoDeSaidaAtual = null; setRegistroInicial((r) => { if (!r[i.dealId]) return r; const n = { ...r }; delete n[i.dealId]; return n; });
    setAberto(i.dealId);
  }
  /* DE ONDE VEIO O FEITO (P7): ligação pelo app com 30 s ou mais fora dele, ou WhatsApp aberto pelo
     app, vira "sozinha"; o resto é "pela fila". A duração é o tempo FORA DO APP: o navegador não
     sabe quanto durou a ligação (item 0.2b do handoff). */
  function origemDe(i: CardDaFila, canal: 'ligacao' | 'whatsapp'): OrigemDoFeito {
    const fo = fora[i.dealId];
    if (fo && fo.canal === canal && canal === 'ligacao' && fo.segundos >= 30) return 'ligacao_app';
    if (fo && fo.canal === canal && canal === 'whatsapp') return 'whatsapp_app';
    // o cartão veio da Agenda (2.6): o Feito hoje mostra "pela Agenda"
    if (veioDe?.deal === i.dealId && veioDe.de === 'agenda') return 'agenda';
    return 'fila';
  }
  const secaoDoFeito = (i: CardDaFila): SecaoDoFeito => secaoDe(i);
  function fecharCard() {
    if (!podeSair()) return;
    pedidoDeSaidaAtual = null; setAberto(null);
  }

  function salvar(i: CardDaFila, d: DadosRegistro) {
    const canal = fora[i.dealId]?.canal ?? (i.verbo === 'WhatsApp' ? 'whatsapp' as const : 'ligacao' as const);
    const em = new Date().toISOString();
    const hora = agoraHHMM();
    const acaoId = novoAcaoId();
    pedidoDeSaidaAtual = null;
    setAberto(null);
    if (veioDe?.deal === i.dealId) {
      const voltarAgenda = veioDe.de === 'agenda';
      setVeioDe(null);
      if (voltarAgenda) setTimeout(() => aoVoltarAgenda?.(), 900);
    }
    if (d.comoFoi === 'sem_interesse') {
      setRecemFeita(acaoId);
      /* agora não = Reciclagem, com volta e passo; não vai comprar = Perdido (02/12/26) */
      const rec = d.reciclagem && d.volta ? { motivo: d.reciclagem.motivo, volta: d.volta } : null;
      const destinoTxt = rec ? 'Reciclagem' : 'Perdido';
      somar({ id: null, acaoId, estado: 'pendente', dealId: i.dealId, hora, negocio: i.negocio, resultado: rec ? `Agora não · ${rec.motivo}` : `Sem interesse · ${d.motivo}`, volta: rec ? rec.volta : null, perdido: rec ? null : d.motivo },
        { etapaAnterior: i.etapaId, tarefaId: i.tarefaId ?? null, origem: origemDe(i, canal), secao: secaoDoFeito(i) });
      const corpo = rec ? { op: 'mudar-etapa', dealId: i.dealId, novaEtapa: RECICLAGEM, propriedades: {} } : { op: 'mudar-etapa', dealId: i.dealId, novaEtapa: PERDIDO,
        // "O que pesou" vai sempre que escrito (14/10/26), não só no Outros
        propriedades: { motivo_do_perdido: d.motivo, ...(d.detalhe.trim() ? { observacao__desqualificado: d.detalhe.trim().slice(0, 200) } : {}) } };
      const pedido: PedidoDaAba = { op: 'perdido', corpo, feitaAcaoId: acaoId, ...(rec ? { antes: pedidoDaReciclagem({ dealId: i.dealId, volta: rec.volta, motivo: rec.motivo }) } : {}),
        contato: { canal, acaoId, clientId: i.clientId, dealId: i.dealId, ownerId, resultado: 'sem_interesse', em } };
      const rotulo = `${destinoTxt} · ${i.negocio}`;
      let desfeito = false;
      const timer = setTimeout(async () => {
        naJanela.delete(acaoId);
        if (desfeito) return;
        try {
          await enviarDaAba(pedido);
          void recarregarFeitas();
          void queryClient.invalidateQueries({ queryKey: ['fila_tarefas'] });
        } catch (e) {
          if (ehErroDeRede(e) || ehSessaoVencida(e)) {
            await enfileirar({ acaoId, tipo: 'aba-tarefas', rotulo, payload: pedido as unknown as Record<string, unknown> });
            return;
          }
          mostrar(i.dealId); tirar(i.dealId);
          Toast.mostrar(ehRecusa(e) ? `Não foi para ${destinoTxt}: ${(e as Error).message}` : `Não consegui mover para ${destinoTxt}. Tente de novo.`, 'erro');
        }
      }, 5000);
      naJanela.set(acaoId, { timer, rotulo, pedido });
      const desfazerPerdido = () => {
        if (desfeito) return;
        desfeito = true; clearTimeout(timer); naJanela.delete(acaoId); mostrar(i.dealId); tirar(i.dealId); semSaida(i.dealId);
      };
      sairComDesfazer(i.dealId, desfazerPerdido);
      Toast.mostrar(rec ? `Feito · ${i.negocio} · foi para Reciclagem, volta ${diaCurto(rec.volta)}` : `Feito · ${i.negocio} · foi para Perdido`, 'ok', { rotulo: 'Desfazer', onPress: desfazerPerdido });
      return;
    }
    const volta = d.volta!;
    /* REUNIÃO OU VISITA REGISTRADA POR TELEFONE NÃO VOLTA (15/10/26): a tarefa presencial não
       se conclui por ligação (visita só se prova pelo Cheguei) e, vencida, trazia o card de volta
       em "Agora" a cada abertura. Agora ela é REMARCADA para o dia combinado — e é ela o próximo
       passo, sem nascer um segundo. */
    const remarcarPresencial = !!i.tarefaId && i.presencial;
    // o registro abre o Feito hoje com o "agora" no que acabou de entrar
    setRecemFeita(acaoId);
    somar({ id: null, acaoId, estado: 'pendente', dealId: i.dealId, hora, negocio: i.negocio, resultado: rotuloComoFoi(d.comoFoi), volta },
      { etapaAnterior: i.etapaId, tarefaId: i.tarefaId ?? null, origem: origemDe(i, canal), secao: secaoDoFeito(i) });
    const taskIdDaConclusao = i.tarefaId ?? `negocio-${i.dealId}`;
    const voltarDaConclusao = () => { mostrar(i.dealId); tirar(i.dealId); semSaida(i.dealId); };
    sairComDesfazer(i.dealId, () => { desfazerConclusao(taskIdDaConclusao, voltarDaConclusao); });
    concluirComDesfazer({
      pedido: {
        taskId: i.tarefaId ?? `negocio-${i.dealId}`,
        nota: { dealId: i.dealId, texto: notaDaFila({ canal, comoFoi: d.comoFoi, volta, assunto: null }) },
        proximo: remarcarPresencial ? null : pedidoDaVolta({ dealId: i.dealId, volta, pessoa: i.pessoa, canal }),
        // sem tarefa aberta (quente sem passo…) ou tarefa de visita: não conclui nada
        manterAberta: !i.tarefaId || i.presencial,
        contato: { canal, acaoId, clientId: i.clientId, dealId: i.dealId, ownerId, resultado: d.comoFoi === 'decisor' ? 'decisor' : d.comoFoi, em },
      },
      rotulo: `Registro · ${i.negocio}`,
      // o item de ligar ou WhatsApp de hoje também está na lista da Agenda (2.6): o toast diz que saiu de lá
      textoToast: online ? `Salvou · ${i.negocio} · volta ${diaCurto(volta)}${i.prazo === hoje && (i.verbo === 'Ligar' || i.verbo === 'WhatsApp') ? ' · saiu da Agenda também' : ''}` : 'Salvo no aparelho · sobe quando o sinal voltar',
      aoVoltar: voltarDaConclusao,
      extrasNaFila: remarcarPresencial
        ? [{ tipo: 'aba-tarefas', rotulo: `Remarcar · ${i.negocio}`, payload: { op: 'adiar', tarefaId: i.tarefaId!, amanha: volta, corpo: null } }]
        : [],
      aoGravar: () => {
        if (remarcarPresencial) {
          const pedidoRemarcar: PedidoDaAba = { op: 'adiar', tarefaId: i.tarefaId!, amanha: volta, corpo: null };
          void enviarDaAba(pedidoRemarcar).catch((e) => {
            if (ehErroDeRede(e) || ehSessaoVencida(e)) return enfileirar({ acaoId: novoAcaoId(), tipo: 'aba-tarefas', rotulo: `Remarcar · ${i.negocio}`, payload: pedidoRemarcar as unknown as Record<string, unknown> });
            Toast.mostrar(`Não consegui remarcar a tarefa no HubSpot: ${String((e as Error)?.message ?? e)}`, 'erro');
            return undefined;
          });
        }
        void queryClient.invalidateQueries({ queryKey: ['fila_tarefas'] });
        void queryClient.invalidateQueries({ queryKey: ['tarefas_crm'] });
        void recarregarFeitas();
      },
    });
  }

  // Desfazer depois dos 5 s (mesmo dia): dois toques, porque arquiva a nota no HubSpot.
  async function desfazerDepois(f: Feita) {
    if (!f.id) return;
    if (!desfazendo || desfazendo.id !== f.id) {
      const id = f.id;
      setDesfazendo({ id, fase: 'confirmar' });
      setTimeout(() => setDesfazendo((x) => (x && x.id === id && x.fase === 'confirmar' ? null : x)), 5000);
      return;
    }
    if (desfazendo.fase === 'indo') return;
    setDesfazendo({ id: f.id, fase: 'indo' });
    try {
      const r = await desfazerFeita(f.id);
      mostrar(f.dealId);
      Toast.mostrar(r.falhou.length ? `Desfeito em parte · ${f.negocio} · confira no HubSpot: ${r.falhou.join(', ')}` : `Desfeito · ${f.negocio} voltou para a fila`, r.falhou.length ? 'erro' : 'ok');
      void queryClient.invalidateQueries({ queryKey: ['fila_tarefas'] });
      void queryClient.invalidateQueries({ queryKey: ['tarefas_crm'] });
    } catch (e) {
      Toast.mostrar((e as Error).message, 'erro');
    } finally {
      setDesfazendo(null);
      void recarregarFeitas();
    }
  }

  // A4: Pôr no plano. Grava na rota do dia (field_route_stops), que o espelho 0150 leva ao
  // planos_semanais do Planejamento do Cockpit. 5 s de Desfazer antes de gravar, como o Adiar.
  function porNoPlano(i: CardDaFila) {
    /* sem pino: o mapa posiciona o negócio primeiro e, ao colocar, abre o próximo passo. Antes o
       caminho parava no "no mapa" e o passo nunca era marcado (auditoria 02/11/26: "registrei o
       passo e diz que estou sem"). */
    if (!i.clientId) { if (aoPosicionar) aoPosicionar(i.dealId, i.negocio, 'passo'); else Toast.mostrar('Este negócio ainda não tem pino no mapa.', 'erro'); return; }
    /* A MESMA FOLHA DO PINO (06/10/26): aqui o botão punha no próximo dia de rua sem tipo, sem
       hora e sem HubSpot. Agora abre o "Marcar o próximo passo"; o atalho antigo só sobra sem ela. */
    if (aoMarcarProximoPasso) { aoMarcarProximoPasso(i.clientId); return; }
    if (!sellerId) return;
    const dia = proximoDiaDeRua();
    let desfeito = false;
    const timer = setTimeout(async () => {
      if (desfeito) return;
      try {
        await porNoDia(sellerId, dia, i.clientId!);
        void queryClient.invalidateQueries({ queryKey: ['plano_semana_fila'] });
      } catch {
        Toast.mostrar('Não consegui pôr no plano. Tente de novo.', 'erro');
      }
    }, 5000);
    Toast.mostrar(`No plano · ${i.negocio} · ${diaCurto(dia)}`, 'ok', { rotulo: 'Desfazer', onPress: () => {
      desfeito = true; clearTimeout(timer);
    } });
  }

  // ---- o desenho do handoff "Tarefas por dia" (20/10/26): a fileira de dias, Hoje em 3 blocos
  // numerados com linha de fim, o cartão único, os próximos dias e o "Depois" por semana ----
  const janela = fila.length > 0 ? janelaAtual(relogio, feriados) : null;
  /* ATRASADO ANTIGO NÃO EMPURRA O DIA (Julyan, 20/10/26: "ele corrompe mais e confunde e tira as tarefas que
     precisam fazer"): até 3 dias de atraso fica em Atrasados; o resto vai para o recolhido "Antigos", só com
     Remarcar ou Sem interesse. Negócio quente (Decisor, Demo, Negociação) nunca vai para o recolhido (22/10/26).
     A regra mora em gruposDoHoje (src/utils/seloDaFila.ts): a mesma do selo da aba e do chip Hoje. */
  const grupos = gruposDoHoje(fila, hoje);
  /* Atrasados por dinheiro (Hoje enxuta: quentes primeiro, a mesma ordemPorDinheiro da folha da manhã) */
  const atrasadosRecentes = ordemPorDinheiro(grupos.atrasados.map((i) => ({ i, nome: i.negocio, etapaIdx: etapaIdxDe(i.etapaId), dias: i.prazo ? diasEntreIso(i.prazo, hoje) : 0, venc: 'venceu' })))
    .map((x) => x.i);
  const atrasadosAntigos = grupos.antigos;
  // P7: o Cheguei sem Como foi vai para o TOPO de Ligar hoje (no servidor ele conta como atrasado)
  const hojeLista = grupos.ligar;
  const semPassoLista = grupos.semPasso;
  /* "SEM PRÓXIMO PASSO" É UM NÚMERO SÓ NO APP E NO COCKPIT (auditoria 01/11/26): negócio aberto sem nada
     marcado de hoje em diante = o passo que venceu (bloco 2) + o que nunca teve passo (bloco 3). Ag.
     Pagamento fica fora, como no Cockpit (quem age ali é o financeiro). O Cockpit mostra a mesma quebra. */
  /* HOJE v3 (01/11/26): a conta mora em semProximoPassoDaFila (_compartilhado/hojeV3.ts), a mesma da folha
     da manhã e do push das 8h; a suíte hojeV3.teste.ts prova que acha os mesmos negócios que o
     GV2.semProximoPasso do Cockpit */
  const contaSemPasso = semProximoPassoDaFila(fila);
  const passoVencidoN = contaSemPasso.vencido;
  const semPassoTotal = contaSemPasso.total;
  /* O NÚMERO E AS LINHAS SE EXPLICAM (visto na conta de um executivo, 03/12/26): o título dizia 1 e o bloco
     mostrava 2 linhas, porque Ag. Pagamento aparece na lista e fica fora da conta (lá quem age é o financeiro).
     O número segue o do Cockpit; a nota diz de onde vem a linha a mais. */
  const emPagamentoN = semPassoLista.filter((i) => i.etapaId === ETAPA_PAGAMENTO).length;
  /* ONDE ESTÃO OS VENCIDOS (auditoria 03/11/26): a legenda dizia "4 com passo vencido (em Atrasados)" com
     o bloco Atrasados mostrando 2 — os outros 2 estavam no recolhido "Atrasados antigos". O texto aponta
     para os dois lugares quando há antigos. */
  const ondeVencidos = atrasadosAntigos.length ? 'em Atrasados e em Antigos' : 'em Atrasados';
  // o cartão aberto, destacado ou que veio do push/Agenda nunca fica atrás do "Mostrar mais"
  const alvoSemPasso = semPassoLista.findIndex((i) => i.dealId === veioDe?.deal || i.dealId === aberto || i.dealId === selecionado);
  const acordosAbertosN = acordos.filter((c) => !c.feito).length;
  const noAparelho = feitas.filter((f) => f.estado === 'pendente').length;
  const proximaJanela = janelasDoDia(relogio).find((j) => j.estado !== 'feita')?.de ?? null;

  // OS DIAS DA FILEIRA: hoje, os 4 dias úteis seguintes e o Depois. A tarefa de um dia que não é
  // útil (sábado) cai no primeiro dia da fileira de depois dela.
  // remarcado nesta sessão: já aparece no dia novo (a fila relida confirma depois)
  const proximos = (q.data?.proximos ?? []).filter((p) => !escondidos.has(p.dealId)).map((p) => (remarcados[p.dealId] ? { ...p, dia: remarcados[p.dealId], hora: null } : p));
  const diasUteis = [1, 2, 3, 4].map((k) => proximoDiaUtil(hoje, k, feriados));
  const slotDe = (dia: string): string => diasUteis.find((d) => d >= dia) ?? 'depois';
  const porSlot = new Map<string, ItemProximo[]>();
  for (const p of proximos) { const k = slotDe(p.dia); porSlot.set(k, [...(porSlot.get(k) ?? []), p]); }
  const depoisDe = diasUteis[3];
  const rotuloDoSlot = (iso: string, idx: number) => (idx === 0 && diasEntreIso(hoje, iso) === 1 ? 'AMANHÃ' : SEMANA_CURTA[dowIso(iso)].toUpperCase());
  const diasDaFileira: DiaDaFileira[] = [
    // o MESMO número do selo da aba e da contagem do topo: atrasados + ligar hoje (contagemDoHoje)
    { chave: 'hoje', rotulo: 'HOJE', n: filaMedida ? atrasadosRecentes.length + hojeLista.length : null, data: ddmmIso(hoje), atrasado: atrasadosRecentes.length > 0, hoje: true },
    ...diasUteis.map((iso, idx) => ({ chave: iso, rotulo: rotuloDoSlot(iso, idx), n: filaMedida ? (porSlot.get(iso)?.length ?? 0) : null, data: ddmmIso(iso) })),
    { chave: 'depois', rotulo: 'DEPOIS', n: filaMedida ? (porSlot.get('depois')?.length ?? 0) : null, data: `${ddmmIso(proximoDiaUtil(depoisDe, 1, feriados))}+` },
  ];
  const escolherDia = (k: string) => { setDiaSel(k); setVeioDe(null); setMostrarMais({}); };
  const irAoGrupo = (id: string) => { if (diaSel !== 'hoje') { escolherDia('hoje'); setTimeout(() => rolarAte(id), 250); } else rolarAte(id); };

  // ---- o cartão único (2.3) ----
  const contatoDe = (pessoa: string | null, papel: string | null) => (pessoa ? (papel ? `${pessoa}, ${papel.toLowerCase()}` : pessoa) : null);
  const etapaDe = (id: string) => ETAPA[id] ?? { rotulo: 'Etapa', cor: 'var(--text-subtle)' };
  const ehVerboDeConversa = (v: string) => v === 'Ligar' || v === 'WhatsApp';
  /** Os três botões: o verbo combinado primeiro (cheio), o outro verbo, a terceira ação. */
  function botoesDe(i: CardDaFila, terceira: BotaoDoCartao): BotaoDoCartao[] {
    const ligar: BotaoDoCartao = { rotulo: 'Ligar', icone: 'ligar', onPress: () => discar(i, 'ligacao') };
    const whats: BotaoDoCartao = { rotulo: 'WhatsApp', icone: 'whatsapp', onPress: () => discar(i, 'whatsapp') };
    if (!ehVerboDeConversa(i.verbo) || i.presencial) return [ligar, whats, { ...terceira, cheio: true }];
    return i.verbo === 'WhatsApp' ? [{ ...whats, cheio: true }, ligar, terceira] : [{ ...ligar, cheio: true }, whats, terceira];
  }
  const notaPresencial = (i: CardDaFila) => (i.presencial || i.verbo === 'Registrar' ? 'Visita só conclui com o Cheguei. A ligação não conclui esta tarefa.' : null);
  const destaqueDe = (dealId: string) => veioDe?.deal === dealId || (layout.ehDesktop && selecionado === dealId);
  const registroAberto = (i: CardDaFila) => (aberto === i.dealId ? (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar o registro" onPress={fecharCard} style={[s.botaoSec, { alignSelf: 'flex-end' }]}><Text style={s.botaoSecTexto}>Fechar</Text></Pressable>
      <RegistroInline key={i.dealId + (registroInicial[i.dealId] ?? '')} item={i} hoje={hoje} feriados={feriados} grande={false} discouEm={discou[i.dealId] ?? null} inicial={registroInicial[i.dealId] ?? null}
        aoSalvar={(d) => salvar(i, d)} aoSair={() => { pedidoDeSaidaAtual = null; setAberto(null); }} />
    </View>
  ) : null);
  /** O próximo de outro dia vira um card da fila para os mesmos 3 toques (adiantar). */
  const comoCard = (p: ItemProximo): CardDaFila => ({
    dealId: p.dealId, clientId: p.clientId, grupo: 'agora', motivo: 'vence_hoje', porque: '', verbo: p.verbo, pessoa: p.pessoa, papel: p.papel,
    negocio: p.negocio, etapaId: p.etapaId, temperatura: p.temperatura, mrr: p.mrr, ultimoContato: null, ultimoContatoTexto: '', contatos: 0,
    prazo: p.dia, prazoTexto: '', venceu: false, agendaHoje: null, temTelefone: p.temTelefone, telefone: p.telefone, tarefaId: p.tarefaId,
    presencial: p.presencial, lat: null, lng: null, assunto: p.assunto, diasNaEtapa: p.diasNaEtapa, horaPrazo: p.hora, titulo: p.titulo,
  });
  function cartaoDeOutroDia(p: ItemProximo) {
    const i = comoCard(p);
    const et = etapaDe(p.etapaId);
    const remarcar: BotaoDoCartao = { rotulo: 'Remarcar', icone: 'remarcar', onPress: () => setRemarcando((r) => (r === p.dealId ? null : p.dealId)) };
    const d: DadosCartaoTarefa = {
      id: p.dealId, nome: p.negocio, quente: (ETAPAS_QUENTES as string[]).includes(p.etapaId), etapaRotulo: et.rotulo, etapaCor: et.cor,
      contato: contatoDe(p.pessoa, p.papel), destaque: destaqueDe(p.dealId),
      quando: { texto: `${diaCurto(p.dia)}${p.hora ? ` · ${horaHHMM(p.hora)}` : ' · sem hora'}`, tom: 'mute', icone: 'relogio' },
      rotuloCaixa: 'o que fazer', textoCaixa: oQueFazer(p.assunto, p.negocio, p.titulo), nota: notaPresencial(i), botoes: botoesDe(i, remarcar),
    };
    return (
      <CartaoTarefa key={p.dealId} d={d}>
        {remarcando === p.dealId && painelRemarcar({ dealId: p.dealId, tarefaId: p.tarefaId, negocio: p.negocio }, p.dia, false)}
        {registroAberto(i)}
      </CartaoTarefa>
    );
  }
  type AlvoRemarcar = { dealId: string; tarefaId: string | null; negocio: string };
  /** As opções do Remarcar: Amanhã, os dias da fileira e Outra data. daFila = tarefa de hoje (atrasada). */
  function painelRemarcar(p: AlvoRemarcar, diaAtual: string | null, daFila: boolean) {
    return (
      <View style={{ gap: 8 }}>
        <Text style={s.rotuloSecao}>REMARCAR PARA</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {[proximoDiaUtil(hoje, 1, feriados), ...diasUteis.slice(1)].filter((x, k, a) => a.indexOf(x) === k && x !== diaAtual).map((x) => (
            <Pressable key={x} accessibilityRole="button" onPress={() => remarcarPara(p, x, daFila)} style={s.chipFiltro}><Text style={s.chipFiltroTexto}>{diasEntreIso(hoje, x) === 1 ? 'Amanhã' : diaCurto(x)}</Text></Pressable>
          ))}
        </View>
        <CampoData valor="" rotulo="Outra data" minimo={proximoDiaUtil(hoje, 1, feriados)} aoMudar={(v) => { if (v) remarcarPara(p, v, daFila); }} />
        <Text style={s.ajudaMiuda}>Remarcar muda só a data no HubSpot: não registra contato e não conta como feito.</Text>
      </View>
    );
  }
  /** Remarcar (2.4): 5 s de Desfazer; depois a data da tarefa muda no HubSpot (op adiar). A tarefa de
      hoje (atrasada) sai da fila na hora e volta se desfizer; a de outro dia muda de dia na fileira. */
  function remarcarPara(p: AlvoRemarcar, dia: string, daFila = false) {
    setRemarcando(null);
    if (!p.tarefaId) { Toast.mostrar('Este negócio não tem tarefa aberta no HubSpot para remarcar. Use Marcar o passo.', 'erro'); return; }
    const tirarRemarcado = () => { if (daFila) { mostrar(p.dealId); semSaida(p.dealId); } else setRemarcados((r) => { const n = { ...r }; delete n[p.dealId]; return n; }); };
    if (!daFila) setRemarcados((r) => ({ ...r, [p.dealId]: dia }));
    const pedidoR: PedidoDaAba = { op: 'adiar', tarefaId: p.tarefaId, amanha: dia, corpo: null };
    let desfeito = false;
    const timer = setTimeout(async () => {
      if (desfeito) return;
      try {
        await enviarDaAba(pedidoR);
        void queryClient.invalidateQueries({ queryKey: ['fila_tarefas'] });
      } catch (e) {
        if (ehErroDeRede(e) || ehSessaoVencida(e)) { await enfileirar({ acaoId: novoAcaoId(), tipo: 'aba-tarefas', rotulo: `Remarcar · ${p.negocio}`, payload: pedidoR as unknown as Record<string, unknown> }); return; }
        tirarRemarcado();
        Toast.mostrar(`Não consegui remarcar no HubSpot: ${String((e as Error)?.message ?? e)}`, 'erro');
      }
    }, 5000);
    const desfazerRemarcar = () => { if (desfeito) return; desfeito = true; clearTimeout(timer); tirarRemarcado(); };
    if (daFila) sairComDesfazer(p.dealId, desfazerRemarcar);
    Toast.mostrar(`Remarcou · ${diaCurto(dia)}`, 'ok', { rotulo: 'Desfazer', onPress: desfazerRemarcar });
  }
  const listaComMais = (chave: string, lista: ItemProximo[]) => {
    const n = mostrarMais[chave] ?? 10;
    return (
      <>
        {lista.slice(0, n).map(cartaoDeOutroDia)}
        {lista.length > n && (
          <Pressable accessibilityRole="button" onPress={() => setMostrarMais((m) => ({ ...m, [chave]: n + 10 }))} style={s.botaoSec}>
            <Text style={s.botaoSecTexto}>{`Mostrar mais ${Math.min(10, lista.length - n)}`}</Text>
          </Pressable>
        )}
      </>
    );
  };

  // ---- os recolhidos (Combinados com o gestor e Feito hoje) ----
  const listaAcordos = (
    <View style={{ gap: 8 }}>
      {acordos.length === 0 ? <BlocoVazio texto="nenhum combinado aberto" /> : acordos.map((c) => (
        <Pressable key={c.id} accessibilityRole="checkbox" accessibilityState={{ checked: c.feito, disabled: marcarAcordo.isPending }} disabled={marcarAcordo.isPending}
          onPress={() => marcarAcordo.mutate({ id: c.id, feito: !c.feito })} style={s.acordo}>
          <View style={[s.circulo, c.feito && s.circuloFeito]}>{c.feito && <IconCheck width={14} height={14} fill="#FFFFFF" />}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.feitaNegocio, c.feito && { textDecorationLine: 'line-through', color: 'var(--text-muted)' }]} numberOfLines={3}>{c.texto}</Text>
            <Text style={s.feitaVolta}>{c.estado === 'devolvido' ? `devolvido: ${c.devolvidoMotivo ?? 'fale com o gestor'}` : c.estado === 'feito' ? 'feito · o gestor valida' : 'combinado com o gestor · visita só conclui com o Cheguei'}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
  const listaFeitas = (
    <View style={{ gap: 8 }}>
      {feitas.length === 0 ? <BlocoVazio texto="nada ainda" /> : feitas.map((f) => (
        <LinhaFeitoTarefa key={f.acaoId} hora={f.hora} negocio={f.negocio} perdido={!!f.perdido} agora={f.acaoId === recemFeita}
          resultado={`${f.resultado}${f.perdido ? ' → Perdido' : f.volta ? ` → volta ${diaCurto(f.volta)}` : ''}`}
          selos={[...(f.origem && SELO_ORIGEM[f.origem] ? [SELO_ORIGEM[f.origem]] : []), ...(f.acaoId === recemFeita ? ['agora'] : [])]}
          noAparelho={f.estado === 'pendente' && !online}
          acao={f.estado === 'gravada' && f.id && f.origem !== 'desfecho' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Desfazer o registro de ${f.negocio}`} onPress={() => void desfazerDepois(f)}
              disabled={desfazendo?.id === f.id && desfazendo.fase === 'indo'} style={[s.botaoSec, desfazendo?.id === f.id && { borderColor: 'var(--vermelho-acao)' }]}>
              <Text style={[s.botaoSecTexto, desfazendo?.id === f.id && { color: 'var(--vermelho-acao)' }]}>
                {desfazendo?.id === f.id ? (desfazendo.fase === 'indo' ? 'Desfazendo…' : 'Confirmar') : 'Desfazer'}
              </Text>
            </Pressable>
          ) : f.estado === 'pendente' && online ? <Text style={s.feitaVolta}>subindo</Text> : undefined} />
      ))}
    </View>
  );

  // o cartão de ligar os avisos (P6): só enquanto não estão ligados, e some se a pessoa fechar
  const [cartaoPushFechado, setCartaoPushFechado] = useState(() => { try { return window.localStorage.getItem('fila-push-cartao-fechado') === '1'; } catch { return false; } });
  const cartaoPush = !cartaoPushFechado && (estadoPush === 'desligado' || estadoPush === 'precisa_instalar') ? (
    <View style={s.cartaoPush}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={s.cartaoPushT}>Avisos da fila no celular</Text>
        <Text style={s.ajudaMiuda}>{estadoPush === 'precisa_instalar'
          ? 'No iPhone os avisos só chegam com o app na tela de início: Compartilhar › Adicionar à Tela de Início.'
          : 'Até 4 por dia: quente esfriando, hora das ligações e o fim do dia. Nada depois das 19h.'}</Text>
      </View>
      <View style={{ gap: 6 }}>
        {estadoPush === 'desligado' && (
          <Pressable accessibilityRole="button" disabled={ligandoPush} onPress={async () => {
            setLigandoPush(true);
            try { const e = await ligarPush(); setEstadoPush(e); Toast.mostrar(e === 'ligado' ? 'Avisos ligados · mandei um de teste' : e === 'negado' ? 'O celular recusou os avisos. Libere nas configurações do navegador.' : 'Os avisos não ligaram.', e === 'ligado' ? 'ok' : 'erro'); }
            catch (err) { Toast.mostrar((err as Error).message, 'erro'); }
            finally { setLigandoPush(false); }
          }} style={s.cartaoPushBotao}><Text style={s.cartaoPushBotaoT}>{ligandoPush ? 'Ligando…' : 'Ligar'}</Text></Pressable>
        )}
        <Pressable accessibilityRole="button" onPress={() => { setCartaoPushFechado(true); try { window.localStorage.setItem('fila-push-cartao-fechado', '1'); } catch { /* sem armazenamento */ } }} style={s.botaoSec}><Text style={s.botaoSecTexto}>Agora não</Text></Pressable>
      </View>
    </View>
  ) : null;

  /* O ESTADO DOS AVISOS FICA SEMPRE NO FIM DA ABA (iPhone, 17/10/26): fechado o cartão, não havia
     mais como ligar, e nada dizia por que o aviso não chegava. */
  const linhaDosAvisos = estadoPush && estadoPush !== 'ligado' ? (
    <View style={s.linhaAvisos}>
      <Text style={[s.ajudaMiuda, { flex: 1 }]}>{estadoPush === 'desligado' ? 'Avisos da fila neste celular: desligados.'
        : estadoPush === 'precisa_instalar' ? 'Avisos no iPhone: abra pelo ícone do app na tela de início (Compartilhar › Adicionar à Tela de Início).'
        : estadoPush === 'negado' ? 'O celular bloqueou os avisos do app. No iPhone: Ajustes › Notificações › APP Field Sales; no Android: configurações do site no Chrome.'
        : 'Este navegador não recebe avisos. No iPhone, precisa do iOS 16.4 ou mais novo e do app aberto pela tela de início.'}</Text>
      {estadoPush === 'desligado' && (
        <Pressable accessibilityRole="button" disabled={ligandoPush} onPress={async () => {
          setLigandoPush(true);
          try { const e = await ligarPush(); setEstadoPush(e); Toast.mostrar(e === 'ligado' ? 'Avisos ligados · mandei um de teste' : e === 'negado' ? 'O celular recusou os avisos.' : 'Os avisos não ligaram.', e === 'ligado' ? 'ok' : 'erro'); }
          catch (err) { Toast.mostrar((err as Error).message, 'erro'); }
          finally { setLigandoPush(false); }
        }} style={s.cartaoPushBotao}><Text style={s.cartaoPushBotaoT}>{ligandoPush ? 'Ligando…' : 'Ligar'}</Text></Pressable>
      )}
    </View>
  ) : null;

  const barraDaAgenda = veioDe?.de === 'agenda' ? (
    <Pressable accessibilityRole="button" accessibilityLabel="Voltar para a Agenda" onPress={() => { setVeioDe(null); aoVoltarAgenda?.(); }} style={s.barraAgenda}>
      <IconArrowBack width={18} height={18} fill="var(--vermelho-texto)" />
      <Text style={s.barraAgendaT}>Voltar para a Agenda</Text>
      <Text style={s.barraAgendaR} numberOfLines={1}>{veioDe.rotulo ?? fila.find((x) => x.dealId === veioDe.deal)?.negocio ?? ''}</Text>
    </Pressable>
  ) : null;

  // ---- o corpo do dia escolhido ----
  let corpo: React.ReactNode;
  const vazioDoDia = (d: string) => SEMANA_LONGA[dowIso(d)];
  if (q.isLoading && !q.data) {
    corpo = (
      <View style={{ gap: 10 }}>
        <Text style={s.ajuda}>Lendo seus negócios no HubSpot…</Text>
        {[0, 1, 2, 3, 4].map((k) => <View key={k} style={s.esqueleto} />)}
      </View>
    );
  } else if (q.isError && !q.data) {
    corpo = (
      <View style={s.estadoCaixa}>
        <Text style={s.estadoTitulo}>Não consegui ler suas tarefas agora</Text>
        <Text style={s.ajuda}>{online ? 'O HubSpot não respondeu. Puxe para baixo para tentar de novo.' : 'Sem sinal. As tarefas voltam quando o sinal voltar.'}</Text>
        <Pressable accessibilityRole="button" style={s.botaoSec} onPress={() => q.refetch()}><Text style={s.botaoSecTexto}>Tentar de novo</Text></Pressable>
      </View>
    );
  } else if (q.data?.semMedicao) {
    corpo = <View style={s.estadoCaixa}><Text style={s.ajuda}>{q.data.semMedicao}</Text></View>;
  } else if (diaSel === 'hoje') {
    /* A ABA HOJE ENXUTA (handoff "Hoje e Eu", 04/11/26): placar, plano e próxima ação acima da dobra; os
       grupos com 1 verbo por linha (o resto ao abrir); as regras no "?"; os recolhidos lado a lado. Os gestos
       e o que eles gravam são os de antes. */
    const mrrDe = (i: CardDaFila) => (Number(i.mrr) > 0 ? reais(Number(i.mrr)) : null);
    const vencTexto = (i: CardDaFila) => {
      if (!i.prazo) return 'sem data';
      const n = diasEntreIso(i.prazo, hoje);
      if (n <= 0) return 'vence hoje';
      if (n === 1) return 'venceu ontem';
      return n > ATRASO_ANTIGO ? `venceu ${diaCurto(i.prazo)}` : `venceu há ${n} dias`;
    };
    const juntar = (xs: Array<string | null | undefined | false>) => xs.filter(Boolean).join(' · ');
    type Tipo = 'atr' | 'lig' | 'sp' | 'ant';
    const noPlanoHoje = new Set((dia?.portas ?? []).filter((p) => !p.feita).map((p) => String(p.id)));
    const acoesDe = (i: CardDaFila, tipo: Tipo): { verbo: AcaoDaLinha; outras: AcaoDaLinha[] } => {
      const ligar: AcaoDaLinha = { rotulo: 'Ligar', onPress: () => discar(i, 'ligacao') };
      const whats: AcaoDaLinha = { rotulo: 'WhatsApp', onPress: () => discar(i, 'whatsapp') };
      const plano: AcaoDaLinha = { rotulo: 'Pôr no plano', onPress: () => porNoPlano(i) };
      const remarcar: AcaoDaLinha | null = i.tarefaId ? { rotulo: 'Remarcar', onPress: () => setRemarcando((r) => (r === i.dealId ? null : i.dealId)) } : null;
      const semInteresse: AcaoDaLinha = { rotulo: 'Sem interesse', onPress: () => { if (aberto && aberto !== i.dealId && !podeSair()) return; pedidoDeSaidaAtual = null; setRegistroInicial((r) => ({ ...r, [i.dealId]: 'sem_interesse' })); setAberto(i.dealId); } };
      /* Ag. Pagamento é do pagamento (automação e Asaas): a fila não oferece tirar o negócio dali (auditoria 02/12/26) */
      const sem = i.etapaId === '1395880473' ? [] : [semInteresse];
      if (i.motivo === 'visita_sem_registro') return { verbo: { rotulo: 'Registrar', onPress: () => { if (i.clientId) aoRegistrarVisita(i.clientId); } }, outras: [ligar, whats] };
      if (tipo === 'sp') return { verbo: { rotulo: 'Dar o passo', onPress: () => porNoPlano(i) }, outras: [ligar, whats, ...sem] };
      if (tipo === 'ant') return { verbo: remarcar ?? plano, outras: [ligar, ...sem] };
      /* AUDITORIA DA ABA HOJE (03/12/26): a visita que JÁ está no plano de hoje não pede "Pôr no plano" (estava no
         plano e, mais abaixo, em Ligar hoje com Pôr no plano). Ela pede "Ir", como a linha do plano. */
      const jaNoPlano = i.presencial && !!i.clientId && !!aoIrPorta && noPlanoHoje.has(String(i.clientId));
      const ir: AcaoDaLinha = { rotulo: 'Ir', onPress: () => { if (i.clientId) aoIrPorta?.(String(i.clientId)); } };
      const verbo = jaNoPlano ? ir : i.presencial ? plano : i.verbo === 'WhatsApp' ? whats : ligar;
      const outras = [ligar, whats, jaNoPlano ? null : plano, remarcar, ...sem].filter((a): a is AcaoDaLinha => !!a && a.rotulo !== verbo.rotulo);
      return { verbo, outras };
    };
    const subDe = (i: CardDaFila, tipo: Tipo) => {
      const et = etapaDe(i.etapaId).rotulo;
      if (i.motivo === 'visita_sem_registro') return juntar(['Cheguei sem o Como foi', et]);
      if (tipo === 'lig') {
        const noPlano = i.presencial && !!i.clientId && noPlanoHoje.has(String(i.clientId));
        return juntar([noPlano ? 'no plano de hoje' : null, i.horaPrazo ? horaHHMM(i.horaPrazo) : proximaJanela && ehVerboDeConversa(i.verbo) ? `janela ${proximaJanela}` : noPlano ? null : 'hoje', et, mrrDe(i)]);
      }
      if (tipo === 'sp') return juntar([et, mrrDe(i), i.prazo ? `venceu ${diaCurto(i.prazo)}` : 'nunca marcado']);
      return juntar([et, mrrDe(i), vencTexto(i)]);
    };
    const quenteDe = (i: CardDaFila, tipo: Tipo) => (tipo === 'atr' || tipo === 'lig') && quenteEsfriando(i, hoje);
    const linhaAbertaDe = (id: string) => linhaAberta === id || aberto === id || remarcando === id;
    const linhaDe = (i: CardDaFila, tipo: Tipo, idx: number) => {
      const { verbo, outras } = acoesDe(i, tipo);
      const sai = saindo[i.dealId];
      const combinado = tipo === 'atr' || tipo === 'lig' || tipo === 'ant'
        ? juntar([oQueFazer(i.assunto, i.negocio, i.titulo), notaPresencial(i)]) : null;
      return (
        <LinhaDoHoje key={i.dealId} id={i.dealId} primeira={idx === 0} destaque={destaqueDe(i.dealId)} nome={i.negocio} sub={subDe(i, tipo)} quente={quenteDe(i, tipo)}
          verbo={verbo.rotulo} aoVerbo={verbo.onPress} aberta={linhaAbertaDe(i.dealId)}
          aoCheck={(tipo === 'atr' || tipo === 'lig' || tipo === 'ant') && !i.presencial && i.motivo !== 'visita_sem_registro' ? () => jaFiz(i) : undefined}
          aoAbrir={() => {
            if (linhaAbertaDe(i.dealId)) {
              if (aberto === i.dealId && !podeSair()) return;
              if (aberto === i.dealId) { pedidoDeSaidaAtual = null; setAberto(null); }
              setLinhaAberta(null); setRemarcando((r) => (r === i.dealId ? null : r));
            } else { setLinhaAberta(i.dealId); setSelecionado(i.dealId); }
          }}
          combinado={combinado || null} acoes={outras}
          saindo={sai ? { segundos: Math.max(1, Math.ceil((sai.ate - Date.now()) / 1000)), aoDesfazer: sai.desfazer } : null}>
          {remarcando === i.dealId && painelRemarcar({ dealId: i.dealId, tarefaId: i.tarefaId, negocio: i.negocio }, i.prazo, true)}
          {registroAberto(i)}
        </LinhaDoHoje>
      );
    };

    // ---- a próxima ação: 1º atrasado (quentes primeiro) → 1º de Ligar hoje → a próxima porta → Montar o dia ----
    const portasPlano = dia?.portas ?? null;
    const pendentes = (portasPlano ?? []).filter((p) => !p.feita && !p.semProva);
    const feitasPlano = (portasPlano ?? []).filter((p) => p.feita);
    /* o item na janela do Desfazer (5 s) não é mais a próxima ação: um 2º toque no cartão criaria outro passo */
    const atrLivre = atrasadosRecentes.find((i) => !saindo[i.dealId]);
    const ligLivre = hojeLista.find((i) => !saindo[i.dealId]);
    const proxItem: { i: CardDaFila; tipo: Tipo; grupo: string } | null = atrLivre
      ? { i: atrLivre, tipo: 'atr', grupo: 'g-atr' } : ligLivre ? { i: ligLivre, tipo: 'lig', grupo: 'g-lig' } : null;
    const proxId = proxItem?.i.dealId ?? null;
    let proxima: React.ReactNode = null;
    if (proxItem) {
      const { i, tipo, grupo } = proxItem;
      const { verbo } = acoesDe(i, tipo);
      proxima = (
        <ProximaAcao nome={i.negocio} sub={juntar([etapaDe(i.etapaId).rotulo, mrrDe(i), tipo === 'atr' ? vencTexto(i) : subDe(i, 'lig').split(' · ')[0], quenteEsfriando(i, hoje) ? 'quente' : null])}
          combinado={tipo === 'atr' || tipo === 'lig' ? oQueFazer(i.assunto, i.negocio, i.titulo) || null : null}
          verbo={verbo.rotulo} aoVerbo={() => { setLinhaAberta(i.dealId); verbo.onPress(); setTimeout(() => rolarAte(`fila-${i.dealId}`), 200); }}
          aoNome={() => { setLinhaAberta(i.dealId); setTimeout(() => rolarAte(grupo), 50); }}
          aoCheck={!i.presencial && i.motivo !== 'visita_sem_registro' ? () => { jaFiz(i); setTimeout(() => rolarAte(`fila-${i.dealId}`), 200); } : undefined} />
      );
    } else if (pendentes[0]) {
      const p = pendentes[0];
      proxima = (
        <ProximaAcao nome={p.nome} sub={juntar(['próxima porta', p.hora, p.tipo])} combinado={null} verbo="Ir"
          aoVerbo={() => aoIrPorta?.(p.id)} aoNome={() => rolarAte('g-plano')} />
      );
    } else if (portasPlano && portasPlano.length === 0 && aoMontarDia) {
      proxima = <ProximaAcao nome="Montar o dia" sub="sem plano e fila zerada" combinado={null} verbo="Montar o dia" aoVerbo={aoMontarDia} aoNome={null} />;
    }

    // ---- o placar ----
    const Q = quadro.data && !quadro.data.erro ? quadro.data : null;
    const selos: SeloDoPlacar[] = [];
    if (Q?.semana && Q.semana.pos != null) selos.push({ texto: `${Q.semana.pts} pts · ${Q.semana.pos}º na semana`, lider: Q.semana.pos === 1 && Q.semana.pts > 0 });
    if (Q?.sequencias) selos.push({ texto: `Na rua ${Q.sequencias.rua.atual} ${Q.sequencias.rua.atual === 1 ? 'dia' : 'dias'}` });
    if (Q?.missao) selos.push({ texto: Q.missao.cumpridaEm ? 'Missão cumprida' : `Missão ${Q.missao.n} de ${Q.missao.alvo}` });
    const demoMarcada = pendentes.find((p) => p.tipo === 'Demo');
    const nDemo = nDemoHoje;

    // ---- o plano ----
    const listaPlano = planoTodas ? (portasPlano ?? []) : pendentes.slice(0, 3);
    /* a frase de cima conta o que falta para a META com prova; o título contava só o que falta visitar e
       escondia a visitada sem prova ("faltam 3" em cima, "2 faltam" embaixo, visto em 03/12/26) */
    const semProvaPlano = (portasPlano?.length ?? 0) - pendentes.length - feitasPlano.length;
    const tituloPlano = !portasPlano || !portasPlano.length ? 'PLANO'
      : `PLANO · ${pendentes.length ? `${pendentes.length} ${pendentes.length === 1 ? 'FALTA' : 'FALTAM'}` : 'TODAS FEITAS'}${semProvaPlano > 0 ? ` · ${semProvaPlano} SEM PROVA` : feitasPlano.length && pendentes.length ? ` · ${feitasPlano.length} COM PROVA` : ''}`; // um dos dois: os três juntos cortavam a 390 px (o "3 de 6 com prova" já está logo acima)

    // ---- os grupos ----
    const regraAtr = `Passo vencido há até ${ATRASO_ANTIGO} dias, e negócio quente de qualquer data. Mais de ${ATRASO_ANTIGO} dias e não quente vai para "Antigos", lá embaixo.`;
    const regraLig = ehDiaUtil(hoje, feriados)
      ? 'O que vence hoje. Ligação sem hora entra na hora das ligações: 12:30 e 17:30, quando o dono costuma atender. Visita só conclui com o Cheguei.'
      : 'O que vence hoje. Hoje não tem hora das ligações: fim de semana ou feriado.';
    const regraSp = 'Passo vencido ou nunca marcado. Cada um precisa de um passo datado, ou do Sem interesse com o motivo. Ag. Pagamento fica fora. A meta é zero.';
    const alternarAjuda = (k: string) => () => setAjudas((a) => ({ ...a, [k]: !a[k] }));
    /* o escolhido da próxima ação não se repete no grupo: vira "↑ fulano está na próxima ação". Aberto (o
       toque no nome, a ligação, o registro) ele aparece no grupo, com as outras ações. */
    /* o cartão pedido pelo push ou pela Agenda aparece no grupo (destacado) mesmo sendo a próxima ação */
    const visivelNoGrupo = (id: string) => linhaAbertaDe(id) || !!saindo[id] || veioDe?.deal === id;
    const semProx = (l: CardDaFila[]) => l.filter((i) => i.dealId !== proxId || visivelNoGrupo(i.dealId));
    const naProx = (l: CardDaFila[], grupo: string) => (proxItem && proxItem.grupo === grupo && l.some((i) => i.dealId === proxId) && !visivelNoGrupo(proxId!)
      ? { nome: proxItem.i.negocio, aoTocar: () => rolarAte('g-plano') } : null);
    const atrLinhas = semProx(atrasadosRecentes);
    const ligLinhas = semProx(hojeLista);
    const limiteSp = spTodos ? semPassoLista.length : Math.max(3, alvoSemPasso + 1);
    const seqFila = Q?.sequencias?.fila?.medido ? Q.sequencias.fila.atual : null;
    const recolhidos = [
      { chave: 'antigos', rotulo: 'Antigos', n: atrasadosAntigos.length },
      { chave: 'combinados', rotulo: 'Com o gestor', n: acordosAbertosN },
      { chave: 'feito', rotulo: 'Feito hoje', n: nFeitas },
    ];
    const recVisivel = recAberto ?? (!online && noAparelho ? 'feito' : null);

    /* ---- O HOJE DO COCKPIT (GV2.H5) no celular, 24/11/26: os mesmos blocos e os mesmos números ----
       o dia (as paradas e as visitas com prova que o App montou), o dinheiro e a meta (quadro.variavel), a
       missão e a sequência (as funções do Cockpit sobre o mesmo quadro), o que cobrar (a fila, pela regra do
       sem próximo passo) e a semana (placar_da_semana). As contas estão em src/utils/hojeComoCockpit.ts. */
    let blocosCockpit: React.ReactNode = null;
    let fraseCockpit: React.ReactNode = null;
    let rodapeDoDia: { rot: string; tom: 'av' | 'nd'; t: string } | null = null;
    if (dia) {
      const agoraBR = new Date(relogio - 3 * 3600000);
      const minAgora = agoraBR.getUTCHours() * 60 + agoraBR.getUTCMinutes();
      const plano = (portasPlano ?? []).map((p) => ({ id: p.id, nome: p.nome, sub: '', feita: p.feita, hora: p.hora }));
      const visitasHoje = Math.max(dia.comProva ?? 0, feitasPlano.length);
      const horaAuto = HC.horaAuto(minAgora, visitasHoje);
      const hora = horaManual && horaManual.dia === hoje ? horaManual.hora : horaAuto;
      const ps = HC.paradas(plano, hora, minAgora);
      const din = Q ? HC.dinheiro(Q.variavel) : undefined;
      /* os dias úteis do mês inteiro: os feriados que já passaram contam (a fila só manda os de hoje em diante) */
      const feriadosDoMes = feriadosNacionais(Number(hoje.slice(0, 4)));
      const metaMes = Q?.variavel ? HC.mes(Number(Q.variavel.vendas) || 0, Number(Q.variavel.meta) || 0, hoje, feriadosDoMes) : null;
      const portasMes = Q?.habilidade?.total?.atual?.p ?? null;
      const J = metaMes ? HC.projecao(portasMes, q.data?.demosDoMes ?? null, metaMes.cli, metaMes.meta) : null;
      const tMeta = metaMes ? HC.textoDaMeta(metaMes, J, !!Q) : { l1: '', l2: '', legenda: '' };
      const frase = HC.frase(hora, { visitas: visitasHoje, meta: dia.meta, demos: nDemo ?? 0, metaDemo: HC.META_DEMO, semPlano: !plano.length, paradas: ps },
        metaMes ?? HC.mes(0, 0, hoje, feriadosDoMes), din ?? null);
      const S = HC.semana(placarDaSemana.placar);
      const M = Q ? missaoDaSemana(Q) : null;
      const SQ = Q ? sequenciasDoQuadro(Q) : null;
      const rua = SQ && !SQ.fora ? SQ.itens.find((x) => x.id === 'rua') : null;
      const filaSq = SQ && !SQ.fora ? SQ.itens.find((x) => x.id === 'fila') : null;
      const linhasMissao: Array<{ t: string; s: string }> = [];
      if (M && !M.fora) linhasMissao.push({ t: (M.cumprida ? 'Missão cumprida: ' : 'Missão: ') + M.titulo.charAt(0).toLowerCase() + M.titulo.slice(1), s: M.contagem + ' ' + (M.alvo === 1 ? 'dia' : 'dias') + ' · ' + M.prazo + ' · vale o selo ' + M.selo });
      if (rua) linhasMissao.push({ t: rua.titulo, s: rua.sub.replace(/^recorde [^·]*· /, '') + (filaSq ? ' · ' + filaSq.titulo.charAt(0).toLowerCase() + filaSq.titulo.slice(1) : '') });
      /* o que cobrar: os negócios sem próximo passo (o passo que venceu + o que nunca teve), por etapa; os
         parados e a etapa com acúmulo saem da carteira inteira, pela régua (passou dela sem data combinada) */
      const sla = slaDays ?? DEFAULT_SLA;
      const reguaDoIdx = (idx: number) => { const r = slaForStage(ETAPA_COCKPIT[idx], sla); return r >= 999 ? null : r; };
      /* a carteira vem na mesma resposta da fila (a Lista do computador e o Limpar funil já a leem) */
      const carteira = q.data?.carteira ?? null;
      /* sem os dias na etapa nem o travado (quem está fora do time, como o gestor, não tem linha no robô) não há
         "parados": a etapa com acúmulo cala em vez de dizer "nenhuma entupida". O prazo de cada etapa continua. */
      const temParados = !!carteira && carteira.some((n) => n.diasNaEtapa != null || typeof n.travado === 'boolean');
      const E = carteira ? HC.etapas(carteira.map((n) => { const idx = etapaIdxDe(n.etapaId); return { etapaIdx: idx, dias: n.diasNaEtapa, regua: idx >= 0 ? reguaDoIdx(idx) : null, combinadoFuturo: !!n.proximoPasso && n.proximoPasso.slice(0, 10) >= hoje, travado: n.travado ?? null }; })) : null;
      const verSemPasso = () => { setSpTodos(true); irAoGrupo('g-sp'); };
      fraseCockpit = <FraseDoHoje frase={frase} hora={hora} aoHora={(h) => setHoraManual({ dia: hoje, hora: h })} />;
      blocosCockpit = (
        <>
          <MeuDinheiro din={din} mesIso={hoje} bonus={HC.textoDoBonus(S)} lendoBonus={placarDaSemana.placar === undefined}
            aoComissao={() => aoAbrirEu?.()} aoBonus={() => aoAbrirEu?.()} />
          {/* sem meta no mês (gestor, quem não está na planilha), o bloco só dizia "0 clientes · sem meta": sai */}
          {!(Q && metaMes && !(metaMes.meta > 0)) && (
            <MetaEmAcao m={Q ? metaMes ?? HC.mes(0, 0, hoje, feriadosDoMes) : null} l1={tMeta.l1} l2={tMeta.l2} legenda={tMeta.legenda} aoTocar={() => aoAbrirEu?.()} />
          )}
          <MissaoESequencia linhas={linhasMissao} lendo={!Q && !quadro.isError} fora={!Q && quadro.isError} aoTocar={() => aoAbrirEu?.()} />
          <ASemana S={S} lendo={placarDaSemana.placar === undefined} acumulo={E && temParados ? HC.textoDoAcumulo(E, (idx) => ETAPA_COCKPIT[idx]) : null}
            aoBonus={() => aoAbrirEu?.()} aoAcumulo={verSemPasso} aoTentar={placarDaSemana.recarregar} />
          <ClientesEmRisco carteira={carteiraRisco.data} lendo={carteiraRisco.isLoading}
            aoAbrir={(id) => { void Linking.openURL('https://app.hubspot.com/contacts/24373118/record/0-3/' + encodeURIComponent(id)); }} />
        </>
      );
      // o rodapé do dia (vence hoje / para fechar) vai no pé do plano
      /* "vence hoje · Nenhum horário fixo hoje." dizia que nada vence: sem horário fixo, o pé não aparece */
      const pe = plano.length ? HC.rodape(ps, hora) : null;
      rodapeDoDia = pe && !(pe.rot === 'vence hoje' && !ps.some((p) => !p.feita && p.fixa)) ? pe : null;
    }

    corpo = (
      <View style={{ gap: 8 }}>
        {fraseCockpit}
        <PlacarDoDia portas={dia ? dia.comProva : null} meta={dia?.meta ?? 6}
          demo={{ n: nDemo, sub: nDemo ? 'feita ✓' : demoMarcada ? `marcada · ${demoMarcada.hora ?? 'sem hora'}` : 'nenhuma marcada' }}
          selos={dia ? [] : selos} aoSelo={() => aoAbrirEu?.()} />
        <PlanoDoDia titulo={tituloPlano} portas={listaPlano} verTodas={planoTodas} aoAlternar={() => setPlanoTodas((v) => !v)}
          temMais={!!portasPlano && (portasPlano.length > listaPlano.length || planoTodas)} rotuloMais={`ver as ${portasPlano?.length ?? 0} ›`}
          aoIr={(p) => aoIrPorta?.(p.id)}
          aoAbrir={aoIrPorta ? (p) => aoIrPorta(p.id) : undefined}
          aoChecar={aoChecarPorta ? (p) => aoChecarPorta(p.id) : undefined}
          online={dia?.online}
          aoChecarOnline={aoChecarPorta ? (o) => aoChecarPorta(o.clientId) : undefined}
          vazio={portasPlano == null
            ? { titulo: 'O plano de hoje não respondeu', texto: 'Abra o Mapa para ver as paradas.', botao: null, aoMontar: () => undefined }
            : !portasPlano.length
              ? { titulo: 'Sem plano para hoje', texto: dia?.sugestao ?? 'Monte o dia com as portas perto de você.', botao: aoMontarDia ? 'Montar o dia ›' : null, aoMontar: () => aoMontarDia?.() }
              : null}
          pe={rodapeDoDia} />
        {/* FORA DA RUA À VISTA (Julyan, 10/12/26): no pé da página ninguém achava ("é melhor colocar isso em hoje? ...
            no app está aonde?"). Fica logo abaixo do plano, onde ele olha o dia; contornado e cinza, nunca vermelho,
            porque a rua continua sendo o foco ("eles não podem perder a rua, mas tem que ter essa contagem"). */}
        <Pressable accessibilityRole="button" accessibilityLabel="Registrar algo que fez fora da rua: reunião online, ligação, WhatsApp ou indicação"
          onPress={() => setForaDaRua(true)} style={s.botaoForaDaRua}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.botaoForaDaRuaT} numberOfLines={1}>Fez algo fora da rua?</Text>
            <Text style={s.ajudaMiuda} numberOfLines={1}>Reunião online, ligação, WhatsApp, indicação</Text>
          </View>
          <Text style={s.botaoForaDaRuaT}>Registrar ›</Text>
        </Pressable>
        {proxima}
        <View style={{ gap: 14, marginTop: 6 }}>
          <GrupoDoHoje id="g-atr" titulo="Atrasados" n={atrasadosRecentes.length} alerta regra={regraAtr} ajudaAberta={!!ajudas.atr} aoAjuda={alternarAjuda('atr')}
            mais={null} naProxima={naProx(atrasadosRecentes, 'g-atr')} vazio={atrasadosRecentes.length ? null : 'Nada atrasado.'}>
            {atrLinhas.map((i, k) => linhaDe(i, 'atr', k + (naProx(atrasadosRecentes, 'g-atr') ? 1 : 0)))}
          </GrupoDoHoje>
          <GrupoDoHoje id="g-lig" titulo="Ligar hoje" n={hojeLista.length} regra={regraLig} ajudaAberta={!!ajudas.lig} aoAjuda={alternarAjuda('lig')}
            mais={null} naProxima={naProx(hojeLista, 'g-lig')} vazio={hojeLista.length ? null : 'Nenhuma ligação para hoje.'}>
            {janela && <FaixaJanela ate={janela.ate} faltamMin={janela.faltamMin} decorrido={janela.decorrido} />}
            {ligLinhas.map((i, k) => linhaDe(i, 'lig', k + (naProx(hojeLista, 'g-lig') ? 1 : 0)))}
          </GrupoDoHoje>
          <GrupoDoHoje id="g-sp" titulo="Sem próximo passo" n={semPassoTotal} regra={regraSp} ajudaAberta={!!ajudas.sp} aoAjuda={alternarAjuda('sp')}
            mais={semPassoLista.length > 3 ? { rotulo: spTodos ? 'menos' : 'ver todos ›', aoTocar: () => setSpTodos((v) => !v) } : null}
            naProxima={null}
            vazio={semPassoTotal || semPassoLista.length ? null : `Fila zerada ✓${seqFila ? ` · sequência ${seqFila} ${seqFila === 1 ? 'dia' : 'dias'}` : ''}`}
            nota={[passoVencidoN ? `+ ${passoVencidoN} com passo vencido ${ondeVencidos}.` : null, emPagamentoN ? `${emPagamentoN} em Ag. Pagamento ${emPagamentoN === 1 ? 'aparece' : 'aparecem'} aqui e não ${emPagamentoN === 1 ? 'entra' : 'entram'} na conta.` : null].filter(Boolean).join(' ') || null}>
            {semPassoLista.slice(0, limiteSp).map((i, k) => linhaDe(i, 'sp', k))}
          </GrupoDoHoje>
          <RecolhidosDoHoje itens={recolhidos} aberto={recVisivel} aoEscolher={(k) => setRecAberto((r) => (r === k ? null : k))}>
            {recVisivel === 'antigos' && (
              <View style={{ gap: 6 }}>
                <Text style={s.ajudaMiuda}>{`Mais de ${ATRASO_ANTIGO} dias: remarque com o cliente ou encerre com o motivo.`}</Text>
                {atrasadosAntigos.length ? (
                  <View style={s.blocoLinhas}>{atrasadosAntigos.map((i, k) => linhaDe(i, 'ant', k))}</View>
                ) : <BlocoVazio texto="nenhum atrasado antigo" />}
              </View>
            )}
            {recVisivel === 'combinados' && listaAcordos}
            {recVisivel === 'feito' && (
              <View style={{ gap: 6 }}>
                {feitas.length > 0 && <Text style={s.ajudaMiuda}>Cada um com o próximo passo que ficou · Desfazer até o fim do dia.</Text>}
                {listaFeitas}
              </View>
            )}
          </RecolhidosDoHoje>
          {/* TAREFAS PRIMEIRO (Julyan, 03/12/26): o dinheiro, a meta, a missão e a semana do Hoje do Cockpit vêm
              depois das listas; o O que cobrar saiu (repetia o Sem próximo passo, os mesmos negócios por etapa) */}
          {blocosCockpit}
          {/* as regras de todas as seções (a antiga lâmpada do cabeçalho): o "?" de cada grupo mostra só a dele */}
          {!!aoComoFunciona && (
            <Pressable accessibilityRole="button" onPress={aoComoFunciona} style={{ minHeight: 40, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={[s.ajudaMiuda, { fontWeight: '700' }]}>Como as tarefas funcionam ›</Text>
            </Pressable>
          )}
          {foraDaRua && <ForaDaRuaSheet aoFechar={() => setForaDaRua(false)} />}
        </View>
      </View>
    );
  } else if (diaSel === 'depois') {
    const doDia = porSlot.get('depois') ?? [];
    const semanas = new Map<string, ItemProximo[]>();
    for (const p of doDia) { const k = segundaDe(p.dia); semanas.set(k, [...(semanas.get(k) ?? []), p]); }
    const chaves = [...semanas.keys()].sort();
    const vistas = chaves.slice(0, 3);
    const adiante = chaves.slice(3).flatMap((k) => semanas.get(k) ?? []);
    const nomeSemana = (seg: string) => `Semana de ${ddmmIso(seg)} a ${ddmmIso(somaDias(seg, 4))}`;
    const legendaSemana = (l: ItemProximo[]) => { const nq = l.filter((p) => (ETAPAS_QUENTES as string[]).includes(p.etapaId)).length; return `próxima: ${diaCurto(l[0].dia)}${nq ? ` · ${nq} ${nq === 1 ? 'quente' : 'quentes'}` : ''}`; };
    corpo = (
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Text style={s.diaTitulo}>{`Depois de ${SEMANA_LONGA[dowIso(depoisDe)]}`}</Text>
          <Text style={s.ajuda}>{doDia.length ? `${doDia.length} ${doDia.length === 1 ? 'tarefa' : 'tarefas'}, agrupadas por semana. Abre a semana que vem primeiro.` : 'Nada marcado para depois.'}</Text>
        </View>
        {vistas.map((k, idx) => {
          const l = semanas.get(k) ?? [];
          const abertaS = semanasAbertas[k] ?? idx === 0;
          return (
            <Recolhido key={k} titulo={nomeSemana(k)} legenda={legendaSemana(l)} n={l.length} aberto={abertaS}
              aoAlternar={() => setSemanasAbertas((m) => ({ ...m, [k]: !abertaS }))}>
              <View style={{ gap: 10 }}>{listaComMais(k, l)}</View>
            </Recolhido>
          );
        })}
        {adiante.length > 0 && (
          <Recolhido titulo="Mais adiante" legenda={`a partir de ${diaCurto(adiante[0].dia)}`} n={adiante.length}
            aberto={!!semanasAbertas.adiante} aoAlternar={() => setSemanasAbertas((m) => ({ ...m, adiante: !m.adiante }))}>
            <View style={{ gap: 10 }}>{listaComMais('adiante', adiante)}</View>
          </Recolhido>
        )}
      </View>
    );
  } else {
    const doDia = porSlot.get(diaSel) ?? [];
    const amanha = diaSel === diasUteis[0] && diasEntreIso(hoje, diaSel) === 1;
    const nomeLongo = SEMANA_LONGA[dowIso(diaSel)];
    const doEvento = doDia.filter((p) => /evento/i.test(p.assunto ?? '')).length;
    // visita e reunião não se adiantam por telefone: o aviso só fala das de ligar e WhatsApp
    const nConversa = doDia.filter((p) => !p.presencial && (p.verbo === 'Ligar' || p.verbo === 'WhatsApp')).length;
    corpo = doDia.length ? (
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Text style={s.diaTitulo}>{`${nomeLongo.charAt(0).toUpperCase()}${nomeLongo.slice(1)}, ${ddmmIso(diaSel)}`}</Text>
          <Text style={s.ajuda}>{`${doDia.length} ${doDia.length === 1 ? 'tarefa vence' : 'tarefas vencem'} ${amanha ? 'amanhã' : `na ${nomeLongo}`}, na ordem da fila.`}</Text>
        </View>
        {nConversa > 0 && (
          <Aviso nivel="info" titulo="Dá para adiantar"
            texto={`${doEvento >= 3 ? `${doEvento} são leads de evento. ` : ''}${nConversa === doDia.length ? 'Ligar' : `As ${nConversa} de ligar ou WhatsApp: ligar`} hoje resolve pelos mesmos 3 toques e a tarefa sai de ${nomeLongo}.${nConversa < doDia.length ? ' Visita e reunião só concluem com o Cheguei.' : ''}`} />
        )}
        {listaComMais(diaSel, doDia)}
      </View>
    ) : (
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Text style={s.diaTitulo}>{`${nomeLongo.charAt(0).toUpperCase()}${nomeLongo.slice(1)}, ${ddmmIso(diaSel)}`}</Text>
          <Text style={s.ajuda}>Dia livre de tarefas.</Text>
        </View>
        <DiaLivre nomeDia={vazioDoDia(diaSel)} />
        {semPassoLista.length > 0 && (
          <View style={{ gap: 10 }}>
            <CabecalhoDeBloco numero={3} titulo="Sem próximo passo" n={semPassoLista.length} legenda={`marque o passo para ${nomeLongo}: o negócio volta para a fila`} alerta />
            {semPassoLista.map((i) => {
              const et = etapaDe(i.etapaId);
              return (
                <CartaoTarefa key={i.dealId} d={{ id: i.dealId, nome: i.negocio, quente: quenteEsfriando(i, hoje), etapaRotulo: et.rotulo, etapaCor: et.cor,
                  contato: contatoDe(i.pessoa, i.papel), quando: { texto: `Sem próximo passo · ${i.ultimoContatoTexto}`, tom: 'erro', icone: 'alerta' },
                  rotuloCaixa: 'o que falta', textoCaixa: 'Um próximo passo datado, ou o Sem interesse com o motivo',
                  botoes: [{ rotulo: `Passo p/ ${SEMANA_LONGA[dowIso(diaSel)]}`, icone: 'passo', cheio: true, onPress: () => porNoPlano(i) },
                    { rotulo: 'Ligar', icone: 'ligar', onPress: () => discar(i, 'ligacao') }, { rotulo: 'WhatsApp', icone: 'whatsapp', onPress: () => discar(i, 'whatsapp') }] }}>
                  {registroAberto(i)}
                </CartaoTarefa>
              );
            })}
          </View>
        )}
        {aoAbrirAgendaNoDia && (
          <Pressable accessibilityRole="button" onPress={() => aoAbrirAgendaNoDia(diaSel)} style={s.botaoSec}>
            <Text style={s.botaoSecTexto}>{`Montar o plano de ${nomeLongo} na Agenda`}</Text>
          </Pressable>
        )}
      </View>
    );
  }

  // a barra da Agenda fica FORA da rolagem: o cartão em destaque está no meio da lista e a volta tem de estar à vista
  const lista = (
    <View style={[{ flex: 1 }, layout.ehDesktop && { width: '100%', maxWidth: 720 }]}>
    {!!barraDaAgenda && <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>{barraDaAgenda}</View>}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.lista}
      refreshControl={<RefreshControl refreshing={q.isFetching && !!q.data} onRefresh={() => q.refetch()} />}>
      {!online && (
        <Aviso nivel="atencao" titulo="Sem sinal"
          texto={`Pode seguir. O registro fica guardado no aparelho e sobe sozinho para o HubSpot quando o sinal voltar.${noAparelho ? ` ${noAparelho} ${noAparelho === 1 ? 'registro guardado' : 'registros guardados'}.` : ''}`} />
      )}
      {/* H2 · a contagem única: cada chip rola até o seu grupo (no outro dia, volta para Hoje antes).
          A "Minha rampa" (Acelerar v2, 1d) saiu daqui para o cartão Carreira da aba Eu. */}
      {filaMedida && !q.data?.semMedicao && (
        <ContagemDoHoje chips={[
          { chave: 'atr', rotulo: `${atrasadosRecentes.length} ${atrasadosRecentes.length === 1 ? 'atrasado' : 'atrasados'}`, quente: atrasadosRecentes.some((i) => quenteEsfriando(i, hoje)), aoTocar: () => irAoGrupo('g-atr') },
          { chave: 'lig', rotulo: `${hojeLista.length} ligar hoje`, aoTocar: () => irAoGrupo('g-lig') },
          { chave: 'sp', rotulo: `${semPassoTotal} sem passo`, aoTocar: () => irAoGrupo('g-sp') },
        ]} />
      )}
      {!q.data?.semMedicao && <FileiraDeDias dias={diasDaFileira} ativo={diaSel} aoEscolher={escolherDia} compacta />}
      {/* o cartão de ligar os avisos vai depois do dia (Hoje enxuta): o placar, o plano e a próxima ação ficam acima da dobra */}
      {corpo}
      {cartaoPush}
      {linhaDosAvisos}
    </ScrollView>
    </View>
  );

  // PC (2.8): a coluna de 320 px com a semana e as horas das ligações
  const semHoraHoje = hojeLista.filter((i) => !i.horaPrazo && ehVerboDeConversa(i.verbo)).length;
  const colunaDireita = (
    <ScrollView style={s.colunaDireita} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <View style={s.blocoPainel}>
        <Text style={s.rotuloSecao}>A SEMANA</Text>
        {diasDaFileira.map((d) => (
          <Pressable key={d.chave} accessibilityRole="button" accessibilityState={{ selected: diaSel === d.chave }} onPress={() => escolherDia(d.chave)}
            style={[s.semanaLinha, diaSel === d.chave && { backgroundColor: 'var(--text)' }]}>
            <Text style={[s.feitaNegocio, { flex: 1 }, diaSel === d.chave && { color: 'var(--bg)' }]}>{`${d.rotulo.charAt(0)}${d.rotulo.slice(1).toLowerCase()} · ${d.data}`}</Text>
            {d.atrasado && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: 'var(--vermelho-acao)' }} />}
            <Text style={[s.feitaNegocio, diaSel === d.chave && { color: 'var(--bg)' }]}>{d.n == null ? '—' : d.n}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.blocoPainel}>
        <Text style={s.rotuloSecao}>HORAS DAS LIGAÇÕES</Text>
        {!ehDiaUtil(hoje, feriados) ? <Text style={s.ajudaMiuda}>Hoje não tem hora das ligações: fim de semana ou feriado.</Text> : janelasDoDia(relogio).map((j) => (
          <View key={j.de} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
            <Text style={[s.feitaNegocio, { width: 104 }]}>{`${j.de} – ${j.ate}`}</Text>
            <Text style={[s.ajudaMiuda, j.estado === 'agora' && { color: 'var(--vermelho-texto)', fontWeight: '700' }, j.estado === 'feita' && { color: 'var(--ok-texto)' }]}>
              {j.estado === 'agora' ? `agora · faltam ${j.faltamMin} min` : j.estado === 'feita' ? 'passou' : `${j.de === proximaJanela ? semHoraHoje : 0} ${j.de === proximaJanela && semHoraHoje === 1 ? 'tarefa' : 'tarefas'}`}
            </Text>
          </View>
        ))}
        <Text style={s.ajudaMiuda}>Tarefa com hora fica na hora dela; sem hora, entra na primeira janela. As mesmas aparecem na lista da Agenda.</Text>
      </View>
    </ScrollView>
  );

  return (
    <View style={s.tela}>
      {layout.ehDesktop ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ flex: 1, alignItems: 'center' }}>{lista}</View>
          {colunaDireita}
        </View>
      ) : lista}
    </View>
  );
}

const s = StyleSheet.create({
  linhaAvisos: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', padding: 12 },
  cartaoPush: { borderRadius: 16, backgroundColor: 'var(--surface)', borderWidth: 1, borderColor: 'var(--border)', padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  cartaoPushT: { fontSize: 14, fontWeight: '700', color: 'var(--text)' },
  cartaoPushBotao: { minHeight: 40, paddingHorizontal: 16, borderRadius: 12, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center' },
  cartaoPushBotaoT: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
  barraAgenda: { minHeight: 48, borderRadius: 12, backgroundColor: 'var(--tint-red)', borderWidth: 1, borderColor: 'var(--tint-red-border)', paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  barraAgendaT: { fontSize: 14, fontWeight: '700', color: 'var(--vermelho-texto)', flexShrink: 0 },
  barraAgendaR: { fontSize: 12.5, color: 'var(--text-muted)', flex: 1, minWidth: 0, textAlign: 'right' },
  diaTitulo: { fontSize: 20, fontWeight: '700', color: 'var(--text)' },
  semanaLinha: { minHeight: 44, borderRadius: 10, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  colunaDireita: { width: 320, flexGrow: 0, borderLeftWidth: 1, borderLeftColor: 'var(--border-soft)' },
  tela: { flex: 1, backgroundColor: 'var(--bg)' },
  colunaFila: { width: 440, borderRightWidth: 1, borderRightColor: 'var(--border-soft)' },
  painel: { flex: 1 },
  topo: { paddingHorizontal: 16, paddingTop: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: 'var(--border-soft)', backgroundColor: 'var(--bg)' },
  topoA: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  topoTitulo: { fontSize: 20, fontWeight: '700', color: 'var(--text)' },
  topoSub: { fontSize: 12, color: 'var(--text-muted)' },
  topoPlacar: { fontSize: 16, fontWeight: '700', color: 'var(--text)', flexShrink: 1 },
  topoSubPulso: { color: 'var(--vermelho-acao)', transform: [{ scale: 1.08 }] },
  botaoForaDaRua: { minHeight: 52, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  botaoForaDaRuaT: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  botaoFoco: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', justifyContent: 'center' },
  botaoFocoTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  topoB: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 22 },
  mrr: { fontSize: 13, color: 'var(--text-muted)', flexShrink: 1 },
  abaAlvo: { minHeight: 44, justifyContent: 'center' },
  abaTexto: { fontSize: 13, color: 'var(--text-muted)' },
  abaAtiva: { color: 'var(--text)', fontWeight: '700', textDecorationLine: 'underline', textDecorationColor: 'var(--vermelho-acao)' },
  chipsFiltro: { gap: 8, paddingBottom: 10 },
  /* a célula cresce a partir do rótulo (não quatro iguais): o "WhatsApp" cortava em "WhatsA…" a 390 px */
  filtrosGrade: { flexDirection: 'row', gap: 6 },
  filtroCelula: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, height: 52, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  filtroRotulo: { fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  filtroN: { fontSize: 12, fontWeight: '500', color: 'var(--text-muted)', marginTop: 1 },
  cardTituloPorque: { fontSize: 12, color: 'var(--text-faint)' },
  botaoTelefone: { minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: 'var(--border)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 10 },
  botaoTelefoneTexto: { fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  chipFiltro: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: 'var(--border)', justifyContent: 'center', backgroundColor: 'var(--surface-2)' },
  chipFiltroAtivo: { borderColor: 'var(--text)', backgroundColor: 'var(--text)' },
  chipFiltroTexto: { fontSize: 13.5, fontWeight: '700', color: 'var(--text)' },
  chipFiltroTextoAtivo: { color: 'var(--bg)' },
  chipFiltroN: { color: 'var(--text-muted)', fontWeight: '500' },
  lista: { padding: 16, gap: 8, paddingBottom: 120 },
  semSinal: { borderRadius: 12, padding: 12, backgroundColor: 'var(--tint-amber)', borderWidth: 1, borderColor: 'var(--tint-amber-border)' },
  semSinalTexto: { fontSize: 13, color: 'var(--tint-amber-text)', fontWeight: '600' },
  grupoCab: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grupoRotulo: { fontSize: 11, fontWeight: '700', letterSpacing: 1, color: 'var(--text-muted)' },
  grupoN: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: 'var(--surface-3)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  grupoNTexto: { fontSize: 11, fontWeight: '700', color: 'var(--text)' },
  grupoLinha: { flex: 1, height: 1, backgroundColor: 'var(--border-soft)' },
  grupoExtra: { fontSize: 12, fontWeight: '600', color: 'var(--text-muted)' },
  grupoAjuda: { fontSize: 12, color: 'var(--text-faint)' },
  secaoRecolhida: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  botaoAdiar: { minHeight: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: 'var(--border)', justifyContent: 'center', marginLeft: 'auto' },
  botaoAdiarTexto: { fontSize: 12, fontWeight: '600', color: 'var(--text-muted)' },
  cardCaixa: { position: 'relative' },
  fundoGesto: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: 14, justifyContent: 'center', paddingHorizontal: 18 },
  fundoGestoTexto: { fontSize: 14, fontWeight: '700' },
  card: { minHeight: 96, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', padding: 12, gap: 4 },
  cardAberto: { borderColor: 'var(--vermelho-acao)' },
  cardSelecionado: { borderColor: 'var(--text)' },
  cardTopo: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitulo: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: 'var(--text)' },
  /* o nome, a etapa e a temperatura quebram linha em vez de espremer o nome em "Oda…" (390 px) */
  cardLinha2: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 3, minWidth: 0 },
  cardNegocio: { fontSize: 12, color: 'var(--text-muted)', flexShrink: 1, maxWidth: '100%' },
  pilulaEtapa: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, height: 20, borderRadius: 10, backgroundColor: 'var(--surface-3)', flexShrink: 0 },
  pilulaTexto: { fontSize: 11, fontWeight: '600', color: 'var(--text)' },
  ponto: { width: 7, height: 7, borderRadius: 4 },
  temp: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 0 },
  tempTexto: { fontSize: 11, fontWeight: '600', color: 'var(--text-muted)' },
  cardPorque: { fontSize: 13, color: 'var(--text)', fontWeight: '500' },
  botaoVerbo: { minHeight: 44, minWidth: 44, paddingHorizontal: 14, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  botaoVerboTexto: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  botaoX: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'var(--surface-3)', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  rodape: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  rodapeTexto: { fontSize: 11, color: 'var(--text-muted)', flexShrink: 1 },
  rodapeFixo: { fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 },
  prazo: { fontWeight: '600', color: 'var(--text)' },
  segmentos: { flexDirection: 'row', gap: 2, flexShrink: 0 },
  segmento: { width: 7, height: 4, borderRadius: 2, backgroundColor: 'var(--border)' },
  seloAgenda: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, height: 18, borderRadius: 9, backgroundColor: 'var(--tint-green)', flexShrink: 0 },
  seloAgendaTexto: { fontSize: 11, fontWeight: '700', color: 'var(--tint-green-text)' },
  registro: { gap: 10, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: 'var(--border-soft)' },
  discou: { fontSize: 13, color: 'var(--text)' },
  rotuloSecao: { fontSize: 11, fontWeight: '700', letterSpacing: 1, color: 'var(--text-muted)' },
  grade2: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  linhaChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipRegistro: { paddingHorizontal: 14, borderRadius: 12, backgroundColor: 'var(--surface-3)', borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  chipLargo: { flexBasis: '47%', flexGrow: 1 },
  chipRegistroAtivo: { borderColor: 'var(--vermelho-acao)', backgroundColor: 'var(--tint-red)' },
  chipRegistroTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)', textAlign: 'center' },
  chipRegistroTextoAtivo: { color: 'var(--tint-red-text)' },
  calendario: { gap: 6, padding: 10, borderRadius: 12, backgroundColor: 'var(--surface-2)' },
  calLinha: { flexDirection: 'row', gap: 6 },
  calCab: { flex: 1, textAlign: 'center', fontSize: 11, color: 'var(--text-muted)' },
  calDia: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--surface)', borderWidth: 1, borderColor: 'transparent' },
  calDiaBloq: { backgroundColor: 'transparent' },
  calDiaTexto: { fontSize: 15, fontWeight: '700', color: 'var(--text)' },
  calFeriado: { fontSize: 9, color: 'var(--text-faint)' },
  fraseVolta: { fontSize: 17, fontWeight: '700', color: 'var(--text)', textAlign: 'center' },
  ajuda: { fontSize: 13, color: 'var(--text-muted)' },
  ajudaMiuda: { fontSize: 11, color: 'var(--text-muted)' },
  campoTexto: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', paddingHorizontal: 12, fontSize: 15, color: 'var(--text)', backgroundColor: 'var(--surface)' },
  salvar: { borderRadius: 14, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, minHeight: 50 },
  salvarFalta: { backgroundColor: 'var(--surface-3)' },
  salvarTexto: { fontSize: 16, fontWeight: '700', color: '#FFFFFF', textAlign: 'center' },
  salvarFaltaTexto: { color: 'var(--text-muted)' },
  avisoSair: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: 'var(--tint-amber)', borderWidth: 1, borderColor: 'var(--tint-amber-border)' },
  avisoSairTexto: { fontSize: 13, fontWeight: '600', color: 'var(--tint-amber-text)' },
  botaoSec: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--surface)' },
  botaoSecTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  esqueleto: { height: 96, borderRadius: 14, backgroundColor: 'var(--surface-2)' },
  blocoLinhas: { borderRadius: 16, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', paddingHorizontal: 12, paddingVertical: 2 },
  estadoCaixa: { alignItems: 'center', gap: 12, padding: 24 },
  estadoTitulo: { fontSize: 16, fontWeight: '700', color: 'var(--text)' },
  zeradaTitulo: { fontSize: 22, fontWeight: '700', color: 'var(--text)', textAlign: 'center' },
  vazio: { fontSize: 13, color: 'var(--text-muted)' },
  feita: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  feitaHora: { fontSize: 12, color: 'var(--text-muted)', width: 40 },
  feitaNegocio: { fontSize: 14, fontWeight: '700', color: 'var(--text)' },
  feitaResultado: { fontSize: 12, color: 'var(--text)' },
  feitaVolta: { fontSize: 11, color: 'var(--text-muted)' },
  acordo: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  circulo: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: 'var(--stroke-strong)', alignItems: 'center', justifyContent: 'center' },
  circuloFeito: { backgroundColor: 'var(--verde-acao)', borderColor: 'var(--verde-acao)' },
  blocoPainel: { gap: 10, padding: 16, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  contrato: { gap: 2, padding: 14, borderRadius: 14, backgroundColor: 'var(--tint-green)', borderWidth: 1, borderColor: 'var(--tint-green-border)' },
  contratoTitulo: { fontSize: 15, fontWeight: '700', color: 'var(--tint-green-text)' },
  contratoTexto: { fontSize: 13, color: 'var(--tint-green-text)' },
  caixaFato: { flex: 1, padding: 10, borderRadius: 10, backgroundColor: 'var(--surface-2)', gap: 2 },
});

