// Cartão do lead do app de campo v4.1 (handoff §6.3).
//
// Espiada: uma ação grande (Cheguei), três secundárias (Ligar/+ Telefone/É
// meu · Ir · Agendar) e "…". Meia: chips de sinal, alertas, o bloco NEGÓCIO,
// dono e origem, e a grade de "mais". As abas Histórico · Agenda · Dados
// continuam as do ClientBottomSheet (ficha cheia). Toda ação chama o MESMO
// handler que o card já usava.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Alert } from '../components/Alert';
import { Toast } from '../components/Toast';
import type { Client } from '../types/client';
import { ORIGEM, origemDoFiltro } from '../utils/lentes';
import { openGoogleMaps, type TravelMode } from '../utils/navigation';
import type { Pino, TempoDoNegocio } from '../utils/pinoP2';
import { useQuery } from '@tanstack/react-query';
import { BlocoParaEntrar } from '../components/ParaEntrar';
import { useArmaDoPino, useFatosDoNegocio } from '../hooks/useArmaDoPino';
import { horarioParaFrase, linhaDeReferencia, type Arma } from '../utils/armasDoMapa';
import { primeiroToque } from '../utils/eventosDoMapa';
import { distanciaTexto, fatosDoCard, sinaisDoCliente, temTelefone } from '../utils/cardNovo';
import { ETAPA, PROPS_OBRIGATORIAS_POR_ETAPA, ROTULO_ETAPA, ROTULO_PROP, pareceNomeDePessoa, valorValido } from '../utils/fichaDeRua';
import { supabase } from '../integrations/supabase/client';
import { IconClose as SiClose } from '../components/icons';
import ArmasDoNegocio from '../components/ArmasDoNegocio';
import { useOndeNoPlano } from '../hooks/useOndeNoPlano';
import { ehReativacao, rotuloDaAcao } from '../utils/acoesDoPlano';
import type { OndeEsta } from '../utils/planoDoPino';

export { distanciaTexto };
import { openWhatsapp, toWhatsappNumber } from '../utils/whatsapp';
import { gravadoAgora } from '../utils/gravadoAgora';
import { useCarteiraRisco } from '../hooks/useCarteiraRisco';

export type AcoesCardNovo = {
  onMarkVisited?: () => void;
  onChangeStage?: () => void;
  onScheduleMeeting?: () => void;
  onAddToRoute?: () => void;
  onDismissContaAlvo?: () => void;
  onEdit?: () => void;
  onClose: () => void;
  /** Peek → ficha completa (abas Histórico · Agenda · Dados). */
  onExpandir?: () => void;
  /** Alerta de cobrança: encerra a tarefa do HubSpot + registra a ligação. */
  onLiguei?: () => void;
  /** "É meu": assume o lead sem dono que está na rota de hoje (assumirLead). */
  onEMeu?: () => void;
  /** "✓ Rota de hoje" tocado: pergunta e tira a parada (29/09/2026). */
  onTirarDaRota?: () => void;
  /** "Mover o pino": abre a edição de localização. */
  onMoverPino?: () => void;
  /** Botão de avanço do bloco NEGÓCIO: abre Mudar etapa já na etapa destino. */
  onAvancar?: (destino: string, preenchido?: Record<string, string>) => void;
  /** Limpar o funil: marcar vários negócios e mandar para Perdido ou Reciclagem (05/10/2026). */
  onLimparFunil?: () => void;
  /** Suas armas pra Demo: "falta · tocar para completar" abre a folha só das armas (06/10/2026). */
  onCompletarArmas?: () => void;
  /** Pôr no plano (Claude Design "um plano só", 06/10/2026): o mapa planeja. */
  onPorNoPlano?: () => void;
  /** "Fala pronta ›" / "Playbook ›" do bloco Para entrar (prancha "Mapa do Executivo", 15/10/26). */
  onFala?: (a: Arma) => void;
  /** Linha "N clientes Takeat a 300 m": mostra só esses pinos por 10 s. */
  onReferencias?: (ids: string[]) => void;
};

export type DadosCardNovo = {
  client: Client;
  pino: Pino;
  planoNumero: number | null;
  naRota: boolean;
  visitadoHoje: boolean;
  distanciaM: number | null;
  responsavelNome: string | null;
  etapaRotulo: string | null;
  /** Código canônico da etapa (etapa_de_para / snapshot). */
  etapaCodigo?: string | null;
  isMarkingVisited: boolean;
  /** Mesma conta do alerta "Localização aproximada" do card. */
  aproximado?: boolean;
  /** Tarefa de cobrança (SLA) aberta no HubSpot para este lead — a MESMA da aba Tarefas. */
  cobranca?: { texto: string; assunto: string } | null;
  /** Quem está logado: o status do plano do pino é o plano DELE. */
  uid?: string | null;
  /** O próximo passo combinado (a tarefa aberta do HubSpot que não é cobrança). `vencido`: a data já passou. */
  combinado?: { texto: string; quando: string | null; vencido?: boolean } | null;
  /** dá para afirmar "sem próximo passo"? (tarefas lidas, sem erro, negócio meu) */
  semPassoConfiavel?: boolean;
  /** Clientes Takeat a até 400 m, o mais perto primeiro (prancha §5). */
  referencias?: { id: string; nome: string; d: number }[];
  /** Tempo do negócio no snapshot do Cockpit (dias na etapa do gatilho "cobrar"). */
  tempo?: TempoDoNegocio | null;
  /** Cliente Takeat: quantos leads meus e recém-abertos estão a 400 m (a referência da conversa). */
  pertoDoCliente?: { leads: number; recem: number } | null;
  /** O mapa na rua (prancha "Mapa na rua" §5, 02/11/26), só no celular: a espiada ganha os blocos
   *  O QUE COBRA · POR QUE AGORA · PRÓXIMO PASSO e os botões Ir · Pôr no plano · Cheguei. */
  naRua?: boolean;
};

const ROTULO_TEMP: Record<string, string> = { Q: 'LEAD QUENTE', M: 'LEAD MORNO', F: 'LEAD FRIO', X: 'PERDIDO', '?': 'ETAPA NÃO RECONHECIDA' };

// O KICKER POR FAMÍLIA (prancha "Mapa do Executivo", §6): caixa alta, na cor da família.
// "LEAD MORNO · SEU · DEMO/PROPOSTA", "COBRAR · LEAD QUENTE…", "RECÉM-ABERTO · HÁ 9 DIAS",
// "MAIS AVALIADO · GOOGLE", "CLIENTE TAKEAT · EM QUEDA", "EX-CLIENTE · RECONQUISTA".
function kicker(d: DadosCardNovo): string {
  const { pino, client } = d;
  const partes: string[] = [];
  const f = pino.familia;
  if (f === 'cli') partes.push(pino.queda ? 'CLIENTE TAKEAT · EM QUEDA' : 'CLIENTE TAKEAT');
  else if (f === 'ex') partes.push('EX-CLIENTE');
  else if (f === 'rec') partes.push(pino.abertoHa === 0 ? 'RECÉM-ABERTO · ABRIU HOJE' : `RECÉM-ABERTO · ${pino.abertoHa} ${pino.abertoHa === 1 ? 'DIA' : 'DIAS'}`);
  else if (f === 'av') partes.push('MAIS AVALIADO · GOOGLE');
  else if (f === 'alvo') partes.push('CONTA-ALVO');
  else {
    if (pino.etiqueta?.texto === 'cobrar') partes.push('COBRAR');
    partes.push(ROTULO_TEMP[pino.temp ?? '?']);
    if (pino.dono === 'meu') partes.push('SEU');
    const etapa = d.etapaCodigo ? ROTULO_ETAPA[d.etapaCodigo] : null;
    // "PERDIDO · SEU · PERDIDO" (visto em 15/10/26): a etapa só entra quando diz algo a mais
    if (etapa && pino.temp !== 'X') partes.push(etapa.toUpperCase());
  }
  if (d.planoNumero) partes.push(`PLANO ${d.planoNumero}`);
  if (!partes.length) partes.push((client.status ?? '').toUpperCase());
  return partes.join(' · ');
}

function corDoKicker(p: Pino): string {
  return p.familia === 'rec' ? 'var(--text)' : p.cor;
}

const LINHA_DA_VISITA = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const dia = (x: Date) => Math.floor((x.getTime() - 3 * 3600000) / 86400000);
  const n = dia(new Date()) - dia(new Date(iso));
  if (!Number.isFinite(n) || n < 0) return null;
  return n === 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`;
};

/** "54.812.330/0001-07". */
function cnpjTexto(c: string | null | undefined): string | null {
  const n = String(c ?? '').replace(/\D/g, '');
  return n.length === 14 ? `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}` : null;
}

/** O "Para entrar" do cartão: espiada só com o motivo, folha com motivo e fala (prancha §4). */
function ArmaDoCartao({ d, a, compacto }: { d: DadosCardNovo; a: AcoesCardNovo; compacto: boolean }) {
  const ref0 = d.referencias?.[0]?.nome ?? null;
  const { arma } = useArmaDoPino(d.client, d.pino, {
    tempo: d.tempo ?? null, etapaCodigo: d.etapaCodigo ?? null, proximo: d.combinado?.texto?.toLowerCase() ?? null, clientePerto: ref0,
  });
  if (!arma) return null;
  return <BlocoParaEntrar arma={arma} compacto={compacto} aoAbrirFala={a.onFala} />;
}

/** As linhas do topo da folha por família (prancha §6). Nada de campo vazio nem "—". */
function LinhasDaFamilia({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const { pino: p, client: c } = d;
  // a MESMA leitura do "Para entrar" (cache compartilhado pela chave): uma ida ao banco
  const fatos = useFatosDoNegocio(c, p.familia === 'lead').data ?? null;
  const rec = p.familia === 'rec';
  const lp = rec && c.lead_prospeccao_id ? String(c.lead_prospeccao_id) : null;
  const doCnpj = useQuery({
    queryKey: ['recem-aberto', lp],
    enabled: !!lp,
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase.from('leads_prospeccao').select('cnpj, data_abertura').eq('id', lp!).maybeSingle();
      return (data ?? null) as { cnpj: string | null; data_abertura: string | null } | null;
    },
  });
  const linhas: { l: string; v: string }[] = [];
  if (p.familia === 'lead') {
    if (d.combinado) linhas.push({ l: 'Combinado', v: [d.combinado.texto, d.combinado.quando].filter(Boolean).join(' · ') });
    if (fatos?.decisor) {
      const h = horarioParaFrase(fatos.horario);
      linhas.push({ l: 'Decisor', v: `${fatos.decisor}${fatos.papel ? `, ${fatos.papel.toLowerCase()}` : ''}${h ? ` · está ${h}` : ''}` });
    }
    if (fatos?.sistema || fatos?.dor) {
      linhas.push({ l: 'Hoje usa', v: [fatos.sistema || null, fatos.dor ? `reclama de ${fatos.dor.toLowerCase()}` : null].filter(Boolean).join(' · ') });
    }
    const ult = LINHA_DA_VISITA(c.visited_at);
    if (ult) linhas.push({ l: 'Última visita', v: ult });
  }
  if (rec) {
    const ab = doCnpj.data?.data_abertura ? String(doCnpj.data.data_abertura).slice(0, 10) : null;
    if (ab) linhas.push({ l: 'Abriu em', v: `${ab.slice(8, 10)}/${ab.slice(5, 7)}/${ab.slice(0, 4)}` });
    const cn = cnpjTexto(doCnpj.data?.cnpj);
    if (cn) linhas.push({ l: 'CNPJ', v: cn });
  }
  const refs = (d.referencias ?? []).map((r) => ({ id: r.id, nome: r.nome, distanciaM: r.d }));
  const linhaRef = p.familia === 'cli'
    ? (d.pertoDoCliente && (d.pertoDoCliente.leads || d.pertoDoCliente.recem)
      ? `Referência para a conversa: ${[d.pertoDoCliente.leads ? `${d.pertoDoCliente.leads} ${d.pertoDoCliente.leads === 1 ? 'lead seu' : 'leads seus'}` : null, d.pertoDoCliente.recem ? `${d.pertoDoCliente.recem} ${d.pertoDoCliente.recem === 1 ? 'recém-aberto' : 'recém-abertos'}` : null].filter(Boolean).join(' e ')} a 400 m`
      : null)
    : linhaDeReferencia(refs);
  const aproximado = d.aproximado ?? c.geo_approximate;
  return (
    <View style={{ gap: 8 }}>
      {linhas.length > 0 && (
        <View style={s.linhasFam}>
          {linhas.map((x) => (
            <View key={x.l} style={s.linhaFam}>
              <Text style={s.linhaFamRotulo}>{x.l}</Text>
              <Text style={s.linhaFamValor}>{x.v}</Text>
            </View>
          ))}
        </View>
      )}
      {rec && lp && <TelefoneDoCnpj c={c} lp={lp} cnpj={doCnpj.data?.cnpj ? String(doCnpj.data.cnpj).replace(/\D/g, '') : null} />}
      {p.familia === 'av' && p.dono !== 'meu' && <Text style={s.caixaNeutra}>Ninguém do time está com ele. Ao registrar a visita, ele vira seu lead.</Text>}
      {aproximado && <Text style={s.caixaAviso}>{'Posição aproximada, pelo endereço. Confira o número na rua; no Cheguei, "Mover pino" corrige.'}</Text>}
      {linhaRef && (
        p.familia !== 'cli' && a.onReferencias ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${linhaRef}. Mostrar esses clientes no mapa`}
            onPress={() => a.onReferencias!(refs.filter((r) => r.distanciaM <= 400).map((r) => r.id))} style={s.linhaRef}>
            <Text style={s.linhaRefTexto}>{linhaRef}</Text>
            <Text style={s.linhaRefTexto}>›</Text>
          </Pressable>
        ) : <Text style={[s.linhaRefTexto, p.familia === 'cli' && { color: 'var(--text-muted)' }]}>{linhaRef}</Text>
      )}
    </View>
  );
}

export function subtitulo(c: Client): string | null {
  // Munição traz o endereço inteiro do Google ("Av. X, 488 - Bairro, Cidade -
  // RS, CEP, Brasil"): fica só "rua, número"; o bairro vem do campo próprio.
  const enderecoCurto = (c.endereco ?? '').split(' - ')[0].trim();
  const jaTemNumero = !!c.numero && enderecoCurto.includes(String(c.numero).trim());
  // número sem rua não diz nada (o cartão mostrava só "9" embaixo do nome, 02/11/26)
  const rua = enderecoCurto ? [enderecoCurto, jaTemNumero ? null : c.numero?.trim()].filter(Boolean).join(', ') : '';
  const partes = [rua, c.bairro?.trim()].filter(Boolean);
  return partes.length ? partes.join(' · ') : c.cidade?.trim() || null;
}

const CHAVE_IR = 'takeat-mapa-ir';

function abrirPor(modo: 'walking' | 'driving' | 'waze', c: Client) {
  if (c.latitude == null || c.longitude == null) return;
  try { window.localStorage.setItem(CHAVE_IR, modo); } catch { /* sem storage: só não lembra */ }
  if (modo === 'waze') {
    Linking.openURL(`https://waze.com/ul?ll=${c.latitude},${c.longitude}&navigate=yes`);
    return;
  }
  openGoogleMaps({ latitude: c.latitude, longitude: c.longitude, clientName: c.empresa?.trim() || c.nome, travelMode: modo as TravelMode });
}

/** `Ir`: pergunta a pé / carro / Waze e lembra a escolha (o peek do mapa usa direto). */
export function ir(c: Client, perguntar = true) {
  let ultima: string | null = null;
  try { ultima = window.localStorage.getItem(CHAVE_IR); } catch { /* idem */ }
  if (!perguntar && (ultima === 'walking' || ultima === 'driving' || ultima === 'waze')) {
    abrirPor(ultima, c);
    return;
  }
  Alert.alert('Ir até o lead', undefined, [
    { text: 'A pé · Google Maps', onPress: () => abrirPor('walking', c) },
    { text: 'Carro · Google Maps', onPress: () => abrirPor('driving', c) },
    { text: 'Waze', onPress: () => abrirPor('waze', c) },
    { text: 'Cancelar', style: 'cancel' },
  ]);
}

function naoVale(d: DadosCardNovo, a: AcoesCardNovo) {
  const alvo = d.pino.tipo === 'alvo' && !!a.onDismissContaAlvo;
  /* lead sem negócio no HubSpot (cadastro da rua antes do sync): a mudança de etapa abria só "este
     lead ainda não tem negócio" e o motivo se perdia (auditoria 15/10/26). Diz o que fazer. */
  if (!alvo && !d.client.id_hubspot) {
    Alert.alert('Ainda não é negócio', 'Este lead ainda não chegou ao HubSpot, então não dá para marcar Perdido. Use "tentar de novo" no aviso do cartão e depois marque.');
    return;
  }
  // Conta-alvo sai do mapa na hora (o descarte que já existe); lead com
  // negócio vai para a etapa Perdido pelo modal de etapa, que pede o motivo.
  const acao = alvo ? a.onDismissContaAlvo : a.onChangeStage;
  if (!acao) return;
  const texto = alvo ? 'Ela some do mapa e não é sugerida de novo.' : 'Abre a mudança de etapa já em Perdido, com o motivo escrito.';
  // D5 (handoff v6): o motivo escolhido não se perde mais. Lead com negócio abre Mudar
  // etapa já em Perdido, com "Outros" e o motivo no texto (os valores do HubSpot não mudam).
  const porMotivo = (motivo: string) => () => {
    if (!alvo && a.onAvancar) a.onAvancar('1396006164', { motivo_do_perdido: 'Outros', observacao__desqualificado: motivo });
    else acao();
  };
  Alert.alert('Não vale?', texto, [
    { text: 'Fechou', onPress: porMotivo('Fechou') },
    { text: 'Fora do perfil', onPress: porMotivo('Fora do perfil') },
    { text: 'Já é cliente', onPress: porMotivo('Já é cliente') },
    { text: 'Cancelar', style: 'cancel' },
  ]);
}

function ligar(c: Client) {
  const n = (c.telefone ?? '').replace(/\D/g, '');
  if (n) Linking.openURL(`tel:${n}`);
}

/* O TELEFONE DO RECÉM-ABERTO, PELO CNPJ (Julyan, 30/10/26: "quero o telefone dos leads da
   casa dos dados"). A busca em lote da Casa dos Dados não devolve número; a Consulta CNPJ
   devolve (contato_telefonico) e cobra 1 crédito por empresa. Por isso é SOB DEMANDA: o
   crédito só sai quando o executivo pede, e o número fica gravado no lead e no pino — a
   segunda pessoa que abrir já vê, e a rota guarda 90 dias de cache. Nada de Google.
   O aviso fica: o telefone do cadastro do CNPJ muitas vezes é o do contador. */
function TelefoneDoCnpj({ c, lp, cnpj }: { c: Client; lp: string; cnpj: string | null }) {
  const [tel, setTel] = useState<string | null>(c.telefone?.trim() || null);
  const [estado, setEstado] = useState<'livre' | 'buscando' | 'sem' | 'erro'>('livre');
  const [erro, setErro] = useState<string | null>(null);
  async function buscar() {
    if (!cnpj || estado === 'buscando') return;
    setEstado('buscando'); setErro(null);
    try {
      const { data, error } = await supabase.functions.invoke('cockpit-api/novidades-mercado', { body: { cnpj } });
      if (error) throw error;
      const t = String((data as { contato?: { telefone?: string | null } } | null)?.contato?.telefone ?? '').trim();
      if (!t) { setEstado('sem'); return; }
      const so = t.replace(/\D/g, '');
      /* grava nos dois lugares: o lead (a fonte do recém-aberto) e o pino (o que o mapa lê) */
      /* auditoria 11/12/26: o update barrado pela regra de acesso não dá erro e não grava; o crédito já saiu.
         Mostra o número mesmo assim e avisa que não ficou salvo, para ninguém pagar de novo sem saber. */
      const [rLead, rPino] = await Promise.all([
        supabase.from('leads_prospeccao').update({ telefone: t, telefone_normalizado: so }).eq('id', lp).select('id'),
        supabase.from('clients').update({ telefone: t }).eq('id', c.id).select('id'),
      ]);
      setTel(t); setEstado('livre');
      const salvou = !rLead.error && !rPino.error && ((rLead.data?.length ?? 0) > 0 || (rPino.data?.length ?? 0) > 0);
      if (!salvou) Toast.mostrar('O telefone apareceu, mas não ficou salvo no lead. Anote o número.', 'erro');
    } catch (e) {
      setErro(String((e as Error)?.message ?? e)); setEstado('erro');
    }
  }
  if (tel) {
    const zap = toWhatsappNumber(tel);
    return (
      <View style={{ gap: 6 }}>
        <Text style={s.caixaNeutra}>{`Telefone do CNPJ: ${tel}. Pode ser do contador: na porta, confirme o celular do dono.`}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Botao rotulo="Ligar" onPress={() => Linking.openURL(`tel:${tel.replace(/\D/g, '')}`)} estilo={[s.botao48, { flex: 1 }]} acessivel={`Ligar para ${tel}`} />
          <Botao rotulo="WhatsApp" onPress={() => openWhatsapp(tel, { clientId: c.id, dealId: c.id_hubspot ?? null })} desabilitado={!zap} estilo={[s.botao48, s.zapBotao, { flex: 1 }]} texto={s.zapTexto} acessivel="Abrir conversa no WhatsApp" />
        </View>
      </View>
    );
  }
  if (!cnpj) return <Text style={s.caixaNeutra}>Sem telefone: vá na porta e anote o celular do dono no registro.</Text>;
  return (
    <View style={{ gap: 6 }}>
      <Botao rotulo={estado === 'buscando' ? 'Buscando o telefone…' : 'Ver telefone do CNPJ'} onPress={estado === 'buscando' ? undefined : buscar} estilo={s.botao48} tracejado acessivel="Buscar o telefone do CNPJ na Casa dos Dados" />
      <Text style={s.caixaNeutra}>
        {estado === 'sem' ? 'A Casa dos Dados não tem telefone para este CNPJ. Na porta, anote o celular do dono.'
          : estado === 'erro' ? `Não consegui buscar agora (${erro}). Tente de novo ou anote na porta.`
          : 'Busca o telefone do cadastro do CNPJ (1 crédito da Casa dos Dados). Pode ser do contador.'}
      </Text>
    </View>
  );
}

function Botao({ rotulo, onPress, estilo, texto, desabilitado, tracejado, acessivel }: {
  rotulo: string; onPress?: () => void; estilo?: object; texto?: object; desabilitado?: boolean; tracejado?: boolean; acessivel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={acessivel ?? rotulo}
      accessibilityState={{ disabled: !!desabilitado || !onPress }}
      disabled={desabilitado || !onPress}
      onPress={onPress}
      style={({ pressed }) => [s.botao, estilo, tracejado && s.tracejado, (desabilitado || !onPress) && s.desabilitado, pressed && { opacity: 0.8 }]}
    >
      {/* 2 linhas: a 390 px, "Próximo passo" num terço da fileira virava "Próximo pas…" */}
      <Text style={[s.botaoTexto, { textAlign: 'center' }, texto]} numberOfLines={2}>{rotulo}</Text>
    </Pressable>
  );
}

/* O CHEGUEI É A AÇÃO PRINCIPAL DE TODO CARTÃO (Julyan, 06/11/26: "tem que ter o CHEGUEI COMO PRIORIDADE, em
   todas as fichas, é onde ele marca o check-in"). Lead, cliente, ex-cliente, recém-aberto e conta-alvo, perto ou
   longe: o botão grande vermelho é sempre ele. A linha de baixo diz o que o toque faz para aquele pino. Longe do
   pino o check-in não trava: pergunta se está na porta (o pino vem para o GPS) ou pede uma foto. */
function subDoCheguei(d: DadosCardNovo): string {
  if (d.visitadoHoje) return 'visitado hoje · não vira segunda visita';
  if (d.distanciaM != null && d.distanciaM > PERTO_M) return `a ${distanciaTexto(d.distanciaM)} · confere se está na porta ou pede uma foto`;
  if (d.pino.familia === 'cli') return 'abre a visita de relacionamento';
  if (d.pino.familia === 'ex') return 'registra a visita de reconquista';
  return 'abre o registro da visita';
}
function BotaoCheguei({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  // Visitado hoje: o toque abre o registro direto, sem outro check-in.
  const sub = subDoCheguei(d);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Cheguei: fazer check-in"
      disabled={!a.onMarkVisited || d.isMarkingVisited}
      onPress={a.onMarkVisited ? () => { primeiroToque('cheguei'); a.onMarkVisited!(); } : undefined}
      style={({ pressed }) => [s.cheguei, (!a.onMarkVisited || d.isMarkingVisited) && s.desabilitado, pressed && { opacity: 0.85 }]}
    >
      {d.isMarkingVisited ? <ActivityIndicator color="#fff" /> : (
        <>
          <Text style={s.chegueiTexto}>{d.visitadoHoje ? 'Registrar de novo' : 'Cheguei'}</Text>
          {!!sub && <Text style={s.chegueiSub}>{sub}</Text>}
        </>
      )}
    </Pressable>
  );
}

// UM PLANO SÓ (06/10/2026). O status do plano em cima e o Cheguei como ação principal. Até 06/11/26, longe do
// pino (300 m) a principal virava "Marcar o próximo passo" e o Cheguei descia para a grade; agora o Cheguei é
// sempre a principal e o "Próximo passo" fica sempre na grade.
const PERTO_M = 300;
const SEMANA_LONGA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function nomeDoDiaDoPlano(iso: string): string {
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return iso === hoje ? 'hoje' : iso === amanha ? 'amanhã' : SEMANA_LONGA[new Date(`${iso}T12:00:00Z`).getUTCDay()];
}
export function textoDoPlano(onde: OndeEsta | null, reativacao = false): string {
  if (!onde) return 'Ainda não está no plano';
  const a = rotuloDaAcao(onde.acao, reativacao);
  if (onde.feita) return `Feito ${nomeDoDiaDoPlano(onde.dia)}${a ? ` · ${a}` : ''}`;
  return `No plano de ${nomeDoDiaDoPlano(onde.dia)} · ${onde.ordem}ª parada${a ? ` · ${a}` : ''}${onde.hora ? ` ${onde.hora} com cadeado` : ''}`;
}

function AcaoPrincipal({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const { lido, onde } = useOndeNoPlano(d.uid, d.client.id);
  const status = lido ? textoDoPlano(onde, ehReativacao({ etapa: null, tipoPino: d.pino.tipo, status: d.client.status }) || !!d.pino.reciclagem || d.pino.temp === 'X') : null;
  const linha = status ? <Text style={[s.statusPlano, onde && !onde.feita && s.statusPlanoNo]} numberOfLines={2}>{status}</Text> : null;
  return <View style={{ gap: 6 }}>{linha}<BotaoCheguei d={d} a={a} /></View>;
}

function Cabecalho({ d, a, compacto }: { d: DadosCardNovo; a: AcoesCardNovo; compacto: boolean }) {
  const cadastrado = d.client.empresa?.trim() || d.client.nome || 'Sem nome';
  const endereco = subtitulo(d.client);
  // Prancha §7.2: nome de pessoa ("Amanda") não diz qual é o lugar. O endereço
  // vira o título e o nome cadastrado fica na linha de baixo, com Corrigir.
  const ehPessoa = pareceNomeDePessoa(cadastrado) && !!endereco;
  const nome = ehPessoa ? endereco! : cadastrado;
  // prancha §6: a distância vai à direita do kicker; o "aproximado" virou a caixa âmbar da folha
  const distancia0 = distanciaTexto(d.distanciaM)?.replace(/ (k?m)$/, String.fromCharCode(160) + '$1') ?? null;
  // na rua: "240 m · 3 min a pé" (80 m/min), como a folha e a Lista; acima de 2 km o minuto não ajuda
  const distancia = distancia0 && d.naRua && d.distanciaM != null && d.distanciaM <= 2000
    ? `${distancia0} · ${Math.max(1, Math.round(d.distanciaM / 80))} min a pé` : distancia0;
  const sub = ehPessoa ? `cadastrado como "${cadastrado}"` : endereco;
  return (
    <View style={s.cabecalho}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={compacto && a.onExpandir ? 'Abrir ficha completa' : undefined}
        disabled={!compacto || !a.onExpandir}
        onPress={a.onExpandir}
        style={{ flex: 1, minWidth: 0 }}
      >
        <View style={s.kickerLinha}>
          {/* duas linhas: "CLIENTE TAKEAT · EM QUEDA" com a distância ao lado não cabia em 390 e cortava o
              "em queda", que é o motivo da visita (visto logado em 02/11/26) */}
          <Text style={[s.kicker, { color: corDoKicker(d.pino), flexShrink: 1 }]} numberOfLines={2}>{kicker(d)}</Text>
          {!!distancia && <Text style={s.kickerDist} numberOfLines={1}>{distancia}</Text>}
        </View>
        <Text style={[s.titulo, nome.length > 40 && s.tituloLongo]} numberOfLines={compacto ? 1 : 2}>{nome}</Text>
        <Text style={[s.sub, !sub && s.vazio]} numberOfLines={2}>{sub || 'endereço não informado'}</Text>
      </Pressable>
      {ehPessoa && !compacto && a.onEdit && (
        <Pressable accessibilityRole="button" accessibilityLabel="Corrigir o nome do lugar" onPress={a.onEdit} style={s.corrigir}>
          <Text style={s.corrigirTexto}>Corrigir</Text>
        </Pressable>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={a.onClose} style={s.fechar}>
        <SiClose width={20} height={20} fill="var(--text-muted)" />
      </Pressable>
    </View>
  );
}

function Fatos({ d }: { d: DadosCardNovo }) {
  // recém-aberto e mais avaliado: sem telefone, nota, foto, horário nem sócio (prancha §6)
  if (d.pino.familia === 'rec' || d.pino.familia === 'av') return null;
  // Distância e posição já estão no topo; aqui ficam os sinais.
  const sinais = fatosDoCard({ ...d, semPasso: semPassoDoCard(d) }).filter((f) => !f.texto.startsWith('≈') && f.texto !== 'posição exata' && f.texto !== distanciaTexto(d.distanciaM));
  if (!sinais.length) return null;
  return (
    <View style={s.fatos}>
      {sinais.map((f) => (
        <View key={f.texto} style={[s.fato, f.aviso && s.fatoAviso]}>
          <Text style={[s.fatoTexto, f.aviso && s.fatoAvisoTexto]} numberOfLines={1}>{f.texto}</Text>
        </View>
      ))}
    </View>
  );
}

// Cliente e ex-cliente: situação, comandas, última comanda e queda, já na espiada
// (Julyan 27/09). Verde = ativo, vermelho = atenção, rosa = ex-cliente.
const TOM_CLIENTE = {
  ok: { fundo: 'var(--tint-green)', tinta: 'var(--tint-green-text)' }, // A2: funcionava só no escuro
  aviso: { fundo: 'var(--tint-red)', tinta: 'var(--tint-red-text)' },
  ex: { fundo: '#3B1230', tinta: '#F9A8D4' },
} as const;
function LinhaCliente({ d }: { d: DadosCardNovo }) {
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const base = sinaisDoCliente(d.client, d.pino, hoje);
  /* RISCO NA FICHA (10/12/26, Julyan: "na ficha também tem algo falando? nada chamativo, o foco é rua"): um selo
     a mais na fileira do cliente, só para o dono; a mesma lista da aba Hoje (cache de 10 min, sem chamada nova) */
  const ehMeuCliente = d.pino.dono === 'meu' && !!d.client.id_hubspot && d.pino.tipo === 'cliente';
  const risco = useCarteiraRisco(ehMeuCliente, hoje);
  const r = ehMeuCliente ? risco.data?.clientes.find((x) => x.id === String(d.client.id_hubspot)) : undefined;
  const semRiscoVelho = r ? base.filter((x) => !/^Em risco/.test(x.texto)) : base;
  const sinais = r ? [...semRiscoVelho, { texto: `${r.etapa === 'Pré-cancelamento' ? 'Pré-cancelamento' : 'Em risco'} · dia ${r.dia}${r.antesDo90 ? ', conta no score' : ''}`, tom: 'aviso' as const }] : base;
  if (!sinais.length) return null;
  return (
    <View style={s.fatos}>
      {sinais.map((x) => {
        const t = x.tom ? TOM_CLIENTE[x.tom] : null;
        return (
          <View key={x.texto} style={[s.fato, t && { backgroundColor: t.fundo }]}>
            <Text style={[s.fatoTexto, t && { color: t.tinta }]} numberOfLines={1}>{x.texto}</Text>
          </View>
        );
      })}
    </View>
  );
}

/* ÚLTIMO CHECK DO PLANO (10/12/26, Julyan: "na ficha algo que dê o check-in, que fez a reunião online, algo
   pequeno"): uma linha discreta com o último desfecho deste lugar no plano. Só o que o RLS deixa ver (o dono e o
   gestor); uma leitura pelo índice de client_id, guardada 5 min. Sem desfecho, não mostra nada. */
const DESFECHO: Record<string, string> = { feito_online: 'Reunião online', nao_aconteceu: 'Online não aconteceu', resolvido: 'Resolveu sem ir', fechado: 'Não vai: fechado', sem_tempo: 'Não vai: sem tempo', nao_vale: 'Não vai: não vale', perdido: 'Não vai: perdido', descartada: 'Descartada' };
function UltimoCheck({ clientId }: { clientId: string | null | undefined }) {
  const q = useQuery({
    queryKey: ['ultimo_check', clientId], enabled: !!clientId, staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('field_route_stops').select('status, motivo_remocao, created_at, updated_at, mandatory_reason, field_routes!inner(route_date)')
        .eq('client_id', String(clientId)).in('status', ['done', 'removed']).order('updated_at', { ascending: false }).limit(8);
      const l = ((data ?? []) as Array<{ status: string; motivo_remocao: string | null; created_at: string; updated_at: string; mandatory_reason: string | null; field_routes: { route_date: string } | { route_date: string }[] }>)
        .find((x) => (x.status === 'done' && !(x.mandatory_reason == null && x.created_at === x.updated_at)) || (x.status === 'removed' && !!x.motivo_remocao && !!DESFECHO[x.motivo_remocao]));
      if (!l) return null;
      const rr = Array.isArray(l.field_routes) ? l.field_routes[0] : l.field_routes;
      const dia = String(rr?.route_date ?? l.updated_at).slice(0, 10);
      return { texto: l.status === 'done' ? 'Visita com check-in' : DESFECHO[l.motivo_remocao!], dia: `${dia.slice(8, 10)}/${dia.slice(5, 7)}` };
    },
  });
  if (!q.data) return null;
  return <Text style={s.ultimoCheck} numberOfLines={1}>{`✓ Último check: ${q.data.texto} · ${q.data.dia}`}</Text>;
}

function assumir(d: DadosCardNovo, a: AcoesCardNovo) {
  // fora da rota, quem pergunta e põe na rota é o App (assumirDoMapa)
  if (a.onEMeu) a.onEMeu();
}

function GradeEspiada({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const c = d.client;
  // recém-aberto: o telefone do CNPJ costuma ser o do contador; o certo é o celular do dono, pedido na porta
  const temTel = temTelefone(c.telefone) && d.pino.familia !== 'rec';
  const podeAssumir = d.pino.dono === 'sem' && !!a.onEMeu;
  // LIGAR E WHATSAPP À MÃO (Julyan, 26/09): com telefone, uma fileira só de
  // contato, meia largura cada — "WhatsApp" não cabe legível em 64 px na
  // fileira de quatro. Sem telefone, "+ Telefone" fica na fileira de baixo.
  const zap = temTel ? toWhatsappNumber(c.telefone) : null;
  return (
    <View style={{ gap: 8 }}>
      {temTel && (
        <View style={s.grade}>
          <Botao rotulo="Ligar" onPress={() => ligar(c)} estilo={s.botao48} acessivel={`Ligar para ${c.telefone}`} />
          <Botao rotulo="WhatsApp" onPress={() => openWhatsapp(c.telefone, { clientId: c.id, dealId: c.id_hubspot ?? null })} desabilitado={!zap} estilo={[s.botao48, s.zapBotao]} texto={s.zapTexto} acessivel="Abrir conversa no WhatsApp" />
        </View>
      )}
      <View style={s.grade}>
        {podeAssumir
          ? <Botao rotulo="É meu" onPress={() => assumir(d, a)} estilo={[s.botao48, s.eMeuBotao]} texto={s.eMeuTexto} acessivel="É meu: colocar no meu funil" />
          : !temTel && (d.etapaCodigo === ETAPA.pagamento
            /* A6 (handoff v6): em Ag. Pagamento a cobrança já saiu — nenhum dado muda até o Pago */
            ? <Botao rotulo="+ Telefone" desabilitado estilo={s.botao48} tracejado acessivel="Dados travados: cobrança emitida, nada muda até o Pago" />
            : <Botao rotulo="+ Telefone" onPress={a.onEdit} estilo={s.botao48} tracejado acessivel="Adicionar telefone" />)}
        <Botao rotulo="Ir" onPress={() => { primeiroToque('ir'); ir(c); }} desabilitado={c.latitude == null} estilo={s.botao48} />
        {/* Agendar saiu (um plano só): o plano nasce do Pôr no plano. A grade leva a ação que não é a principal. */}
        {!a.onPorNoPlano
          ? <Botao rotulo="Agendar" onPress={a.onScheduleMeeting} estilo={s.botao48} />
          : <Botao rotulo="Próximo passo" onPress={a.onPorNoPlano} estilo={s.botao48} acessivel="Marcar ou mudar o próximo passo" />}
        {a.onExpandir && <Botao rotulo="…" onPress={a.onExpandir} estilo={[s.botao48, s.botaoMais]} acessivel="Mais: abrir o cartão" />}
      </View>
    </View>
  );
}

function GradeMais({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  return (
    <View style={s.grade2}>
      {/* Ag. Pagamento: cobrança emitida, nada muda até o Pago (o servidor também recusa). */}
      {d.etapaCodigo === ETAPA.pagamento
        ? <Botao rotulo="Dados travados" desabilitado estilo={s.botaoMeia} acessivel="Dados travados: cobrança emitida, nada muda até o Pago" />
        : <Botao rotulo="Editar dados" onPress={a.onEdit} estilo={s.botaoMeia} />}
      <Botao
        rotulo={d.naRota ? 'Na rota de hoje' : '+ Rota de hoje'}
        onPress={d.naRota ? (a.onTirarDaRota ?? (() => Toast.mostrar('Já está na rota de hoje', 'ok'))) : a.onAddToRoute}
        estilo={[s.botaoMeia, d.naRota && s.naRota]}
        texto={d.naRota ? s.naRotaTexto : undefined}
        acessivel={d.naRota ? (a.onTirarDaRota ? 'Na rota de hoje: tocar para tirar' : 'Já está na rota de hoje') : 'Adicionar à rota de hoje'}
      />
      {d.etapaCodigo === ETAPA.pagamento
        ? <Botao rotulo="Mover o pino" desabilitado estilo={s.botaoMeia} acessivel="Dados travados: cobrança emitida, o pino não muda até o Pago" />
        : !a.onMoverPino
          // pino de colega (05/11/26): só o dono ou o gestor move
          ? <Botao rotulo="Mover o pino" desabilitado estilo={s.botaoMeia} acessivel="Pino de colega: só o dono ou o gestor move" />
          : <Botao rotulo="Mover o pino" onPress={a.onMoverPino} estilo={s.botaoMeia} />}
      <Botao rotulo="Não vale" onPress={() => naoVale(d, a)} desabilitado={!(d.pino.tipo === 'alvo' ? a.onDismissContaAlvo : a.onChangeStage)} estilo={s.botaoMeia} texto={s.naoValeTexto} />
    </View>
  );
}

// Bloco NEGÓCIO (handoff §7.1): barra das 8 etapas, a etapa atual com uma nota,
// UM botão de avanço (que muda conforme a etapa) e "Outra etapa".
const FUNIL8 = [ETAPA.prospeccao, ETAPA.visita, ETAPA.decisor, ETAPA.demo, ETAPA.negociacao, ETAPA.pagamento, ETAPA.ganho, ETAPA.onboarding];
function pede(destino: string): string {
  const c = PROPS_OBRIGATORIAS_POR_ETAPA[destino] ?? [];
  return c.length ? `Pede ${c.map((k) => ROTULO_PROP[k] ?? k).join(', ')}` : 'Não pede nada novo';
}
function avancoDaEtapa(codigo: string | null | undefined): { botao: string | null; destino: string | null; nota: string } {
  switch (codigo) {
    case ETAPA.prospeccao: return { botao: 'Avançar → Visita', destino: ETAPA.visita, nota: pede(ETAPA.visita) };
    case ETAPA.visita: return { botao: 'Avançar → Decisor', destino: ETAPA.decisor, nota: pede(ETAPA.decisor) };
    case ETAPA.decisor: return { botao: 'Avançar → Demo', destino: ETAPA.demo, nota: pede(ETAPA.demo) };
    case ETAPA.demo: return { botao: 'Avançar → Negociação', destino: ETAPA.negociacao, nota: pede(ETAPA.negociacao) };
    case ETAPA.negociacao: return { botao: 'Emitir cobrança', destino: ETAPA.pagamento, nota: 'O Asaas pede os dados do contrato' };
    case ETAPA.pagamento: return { botao: null, destino: null, nota: 'Cobrança emitida · dados travados até o Pago · sem pagar em 2 dias, o gestor é avisado' };
    case ETAPA.ganho: return { botao: 'Enviar para onboarding', destino: ETAPA.onboarding, nota: 'Pago · o Asaas confirmou' };
    case ETAPA.onboarding: return { botao: null, destino: null, nota: 'Com o time de implantação · as tarefas do negócio foram fechadas' };
    case ETAPA.reciclagem: return { botao: 'Voltar para Visita', destino: ETAPA.visita, nota: 'Lateral do funil' };
    case ETAPA.perdido: return { botao: 'Reabrir em Reciclagem', destino: ETAPA.reciclagem, nota: 'Perda marcada por engano tem volta' };
    default: return { botao: null, destino: null, nota: 'Etapa não reconhecida no funil Field Sales' };
  }
}

/* O QUE FALTA PARA O PRÓXIMO DEGRAU (handoff "app menos tela", E1/E2, 14/10/26): a nota diz só
   o que falta, e o botão diz "pronto · 1 toque" quando o negócio já tem tudo. Lê o snapshot do
   Cockpit (mapa_negocio); a folha confere ao vivo antes de gravar. null = ainda não sabe. */
const ROTULO_CURTO: Record<string, string> = { plano_apresentado: 'o plano apresentado', valor_de_mrr: 'o MRR', data_da_reuniao: 'a data da reunião', celular: 'o celular', gargalo_operacional: 'a maior dor', nome_do_sistema: 'o sistema' };
function useFaltaPara(dealId: string | null, destino: string | null): { falta: string[]; tem: string[] } | null {
  const [r, setR] = useState<{ falta: string[]; tem: string[] } | null>(null);
  useEffect(() => {
    setR(null);
    const pede = destino ? PROPS_OBRIGATORIAS_POR_ETAPA[destino] ?? [] : [];
    if (!dealId || !pede.length) return;
    let vivo = true;
    void Promise.resolve(supabase.rpc('mapa_negocio', { p_deal: dealId }))
      .then(({ data }) => {
        if (!vivo) return;
        const neg = { ...((data as Record<string, unknown>) ?? {}), ...gravadoAgora(dealId) };
        setR({ falta: pede.filter((k) => !valorValido(neg[k])), tem: pede.filter((k) => valorValido(neg[k])) });
      }, () => undefined);
    return () => { vivo = false; };
  }, [dealId, destino]);
  return r;
}
const juntarE = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}` : xs[0] ?? '');

function BlocoNegocio({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  /* hook antes de qualquer return (regra dos hooks) */
  const falta = useFaltaPara(d.client.id_hubspot && d.pino.tipo !== 'cliente' && d.pino.tipo !== 'ex' ? String(d.client.id_hubspot) : null, avancoDaEtapa(d.etapaCodigo ?? null).destino);
  if (d.pino.tipo === 'alvo' && !d.client.id_hubspot) {
    return (
      <View style={s.negocio}>
        <Text style={s.negocioRotulo}>NEGÓCIO · FUNIL FIELD SALES</Text>
        {/* o recém-aberto se apresenta como recém-aberto (o kicker já dizia; aqui dizia "Conta-alvo") */}
        <Text style={s.negocioEtapa}>{d.pino.familia === 'rec' ? 'Recém-aberto' : 'Conta-alvo'}</Text>
        <Text style={s.negocioNota}>{d.pino.familia === 'rec'
          ? 'CNPJ novo da Casa dos Dados · ainda não é negócio de ninguém'
          : `Importada ${d.client.origem_lead === 'casa_dos_dados' ? 'da Casa dos Dados' : 'do Google'} · ainda não é negócio de ninguém`}</Text>
        {a.onEMeu && <Botao rotulo="É meu · entrar em Prospecção" onPress={() => assumir(d, a)} estilo={[s.botao48, s.eMeuBotao]} texto={s.eMeuTexto} />}
      </View>
    );
  }
  /* cliente e ex-cliente não estão no funil Field Sales (o negócio deles é do Onboarding/Sucesso): o bloco dizia
     "Etapa não reconhecida" no ex-cliente (Gol Burger, 06/11/26). A situação deles é a LinhaCliente. */
  if (d.pino.tipo === 'cliente' || d.pino.tipo === 'ex') return null;
  if (!d.client.id_hubspot) {
    return (
      <View style={s.negocio}>
        <Text style={s.negocioRotulo}>NEGÓCIO · FUNIL FIELD SALES</Text>
        <Text style={s.negocioEtapa}>Ainda sem negócio no HubSpot</Text>
        <Text style={s.negocioNota}>O negócio nasce em Prospecção, no seu nome, quando você marca o próximo passo, registra a visita ou toca em É meu.</Text>
      </View>
    );
  }
  const codigo = d.etapaCodigo ?? null;
  const i = codigo ? (FUNIL8 as readonly string[]).indexOf(codigo) : -1;
  const av = avancoDaEtapa(codigo);
  const pedeAlgo = !!av.destino && (PROPS_OBRIGATORIAS_POR_ETAPA[av.destino] ?? []).length > 0 && av.destino !== ETAPA.pagamento;
  const nota = !pedeAlgo || !falta ? av.nota
    : falta.falta.length
      ? `Pede ${juntarE(falta.falta.map((k) => ROTULO_CURTO[k] ?? ROTULO_PROP[k] ?? k))}${falta.tem.length ? ` · ${juntarE(falta.tem.map((k) => (ROTULO_CURTO[k] ?? k).replace(/^(o|a) /, '')))} já no negócio` : ''}`
      : '';
  const pronto = pedeAlgo && !!falta && falta.falta.length === 0;
  const umToque = av.destino === ETAPA.demo || av.destino === ETAPA.negociacao;
  const subBotao = !pedeAlgo || !falta ? null : pronto ? (umToque ? 'pronto · 1 toque' : 'pronto · confirme') : `falta ${(ROTULO_CURTO[falta.falta[0]] ?? falta.falta[0]).replace(/^(o|a) /, '')}${falta.falta.length > 1 ? ` e mais ${falta.falta.length - 1}` : ''} · 2 toques`;
  return (
    <View style={s.negocio}>
      <View style={s.negocioTopo}>
        <Text style={s.negocioRotulo}>NEGÓCIO · FUNIL FIELD SALES</Text>
        <Text style={s.negocioRotulo}>{i >= 0 ? `${i + 1} de 8` : ''}</Text>
      </View>
      <View style={s.barra8}>{FUNIL8.map((e, k) => <View key={e} style={[s.seg, k <= i && s.segFeito]} />)}</View>
      <Text style={s.negocioEtapa}>{codigo ? ROTULO_ETAPA[codigo] ?? d.etapaRotulo : d.etapaRotulo ?? 'Etapa não reconhecida'}</Text>
      {!!nota && <Text style={[s.negocioNota, pedeAlgo && !!falta && falta.falta.length > 0 && s.notaFalta]}>{nota}</Text>}
      {codigo && <ArmasDoNegocio client={d.client} etapa={codigo} onCompletar={a.onCompletarArmas} />}
      <View style={s.grade}>
        {av.botao && av.destino && a.onAvancar && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${av.botao}${subBotao ? ` · ${subBotao}` : ''}`} onPress={() => a.onAvancar!(av.destino!)}
            style={({ pressed }) => [s.botao, s.avancarDuplo, pedeAlgo && !!falta && !pronto ? s.avancarFalta : s.avancar, pressed && { opacity: 0.8 }]}>
            <Text style={[s.botaoTexto, pedeAlgo && !!falta && !pronto ? s.avancarFaltaTexto : s.avancarTexto]} numberOfLines={1}>{av.botao}</Text>
            {!!subBotao && <Text style={[s.avancarSub, !pronto && s.avancarSubFalta]} numberOfLines={1}>{subBotao}</Text>}
          </Pressable>
        )}
        {a.onChangeStage && <Botao rotulo="Outra etapa" onPress={a.onChangeStage} estilo={[s.botao48, av.botao ? s.outra : null]} />}
        {/* vários de uma vez (Julyan, 05/10/26): Ag. Pagamento fica de fora, e fechado não tem o que limpar */}
        {a.onLimparFunil && codigo && [ETAPA.prospeccao, ETAPA.visita, ETAPA.decisor, ETAPA.demo, ETAPA.negociacao].includes(codigo as never) && (
          <Botao rotulo="Vários" onPress={a.onLimparFunil} estilo={[s.botao48, s.outra]} acessivel="Marcar vários negócios e mandar para Perdido ou Reciclagem" />
        )}
      </View>
    </View>
  );
}

/* ══ O CARTÃO NA RUA (prancha "Mapa na rua" §3, 5a–5d, 02/11/26) ════════════════════════════
   Tudo o que saiu do mapa mora aqui: os dias sem toque e o passo vencido (o selo ! resumia), a idade
   exata do recém-aberto e a data do CNPJ (o losango só diz a faixa), o próximo passo. */
const DIA_MS = 86400000;
const diaBRTnum = (x: Date) => Math.floor((x.getTime() - 3 * 3600000) / DIA_MS);
const ddmm = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
function diasDesde(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : Math.max(0, diaBRTnum(new Date()) - diaBRTnum(t));
}
type LinhaBloco = { t: string; s?: string | null; cobra?: boolean };
function Bloco({ titulo, linhas }: { titulo: string; linhas: LinhaBloco[] }) {
  if (!linhas.length) return null;
  return (
    <View style={s.bloco}>
      <Text style={s.blocoTitulo}>{titulo}</Text>
      {linhas.map((l) => (
        <View key={l.t}>
          <Text style={[s.blocoLinha, l.cobra && s.blocoCobra]}>{l.t}</Text>
          {!!l.s && <Text style={s.blocoSub}>{l.s}</Text>}
        </View>
      ))}
    </View>
  );
}
/** Dá para afirmar que este negócio está sem próximo passo? Aberto (Prospecção a Negociação), já visitado, meu, com
 *  as tarefas lidas e nenhuma em aberto. A mesma regra no chip do cartão e no bloco PRÓXIMO PASSO. */
export function semPassoDoCard(d: DadosCardNovo): boolean {
  const c = d.client;
  return !d.combinado && !!d.semPassoConfiavel && d.pino.familia === 'lead' && !!c.id_hubspot && !!c.visited_at
    && ['1395880469', '1396005401', '1395880470', '1395880471', '1395880472'].includes(String(d.etapaCodigo ?? ''));
}

export function BlocosDaRua({ d }: { d: DadosCardNovo }) {
  const { pino: p, client: c } = d;
  const lp = p.familia === 'rec' && c.lead_prospeccao_id ? String(c.lead_prospeccao_id) : null;
  // a MESMA leitura das linhas da família (mesma chave: uma ida ao banco)
  const doCnpj = useQuery({
    queryKey: ['recem-aberto', lp],
    enabled: !!lp,
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase.from('leads_prospeccao').select('cnpj, data_abertura').eq('id', lp!).maybeSingle();
      return (data ?? null) as { cnpj: string | null; data_abertura: string | null } | null;
    },
  });
  const cobra: LinhaBloco[] = [];
  const parado = /parado/.test(p.etiqueta?.texto ?? '');
  const cobrar = p.etiqueta?.texto === 'cobrar';
  if (p.familia === 'lead' && (cobrar || parado)) {
    const dInt = diasDesde(d.tempo?.ultimaInteracao);
    const dVis = diasDesde(c.visited_at);
    const dias = [dInt, dVis].filter((x): x is number => x != null);
    const sem = dias.length ? Math.min(...dias) : null;
    const ultimo = dVis != null && (dInt == null || dVis <= dInt) && c.visited_at ? `último contato: visita em ${ddmm(c.visited_at)}`
      : d.tempo?.ultimaInteracao ? `último contato em ${ddmm(d.tempo.ultimaInteracao)}` : 'nenhum contato registrado';
    if (sem != null && sem > 0) cobra.push({ t: `${sem} ${sem === 1 ? 'dia' : 'dias'} sem toque`, s: ultimo, cobra: true });
    if (cobrar) cobra.push({ t: 'Prazo da etapa estourou', s: d.tempo?.diasNaEtapa != null ? `${d.tempo.diasNaEtapa} dias na etapa` : null, cobra: !(sem != null && sem > 0) });
  }
  if (d.combinado?.vencido) cobra.push({ t: `Passo vencido: ${d.combinado.texto.charAt(0).toLocaleLowerCase('pt-BR')}${d.combinado.texto.slice(1)}`, s: d.combinado.quando ? `era para ${d.combinado.quando}` : null });
  if (d.cobranca) cobra.push({ t: d.cobranca.texto, s: d.cobranca.assunto });
  if (p.queda) cobra.push({ t: 'Cliente em queda', s: p.queda.motivo, cobra: true });
  const agora: LinhaBloco[] = [];
  if (p.familia === 'rec' && p.abertoHa != null) {
    const ab = doCnpj.data?.data_abertura ? String(doCnpj.data.data_abertura).slice(0, 10) : null;
    const faixa = p.abertoHa <= 30 ? 'faixa até 30 dias' : p.abertoHa <= 60 ? 'faixa de 31 a 60 dias' : 'faixa de 61 a 90 dias';
    agora.push({
      t: ab ? `CNPJ aberto em ${ab.slice(8, 10)}/${ab.slice(5, 7)}/${ab.slice(0, 4)}` : `CNPJ aberto há ${p.abertoHa} ${p.abertoHa === 1 ? 'dia' : 'dias'}`,
      s: `${faixa} · quem abriu há pouco ainda escolhe o sistema`,
    });
  }
  const proximo: LinhaBloco[] = [];
  if (d.combinado && !d.combinado.vencido) proximo.push({ t: d.combinado.texto, s: d.combinado.quando });
  else if (!d.combinado && p.familia !== 'cli' && !c.visited_at) proximo.push({ t: '1ª visita', s: null });
  /* SEM PRÓXIMO PASSO EM VERMELHO (handoff App Field 4.4, 01/12/26): negócio aberto já visitado e sem nada
     marcado de hoje em diante. Diz o que fazer, no mesmo lugar onde o passo apareceria. */
  else if (semPassoDoCard(d))
    proximo.push({ t: 'Sem próximo passo', s: 'marque a data em Pôr no plano, ou mande para Reciclagem ou Perdido em Outra etapa', cobra: true });
  return (
    <>
      <Bloco titulo="O QUE COBRA" linhas={cobra} />
      <Bloco titulo="POR QUE AGORA" linhas={agora} />
      <Bloco titulo="PRÓXIMO PASSO" linhas={proximo} />
    </>
  );
}

/** Na rua: o Cheguei grande em cima (a ação principal de todo cartão, 06/11/26) e Ir · Pôr no plano embaixo. */
function BotoesDaRua({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const c = d.client;
  const { lido, onde } = useOndeNoPlano(d.uid, d.client.id);
  const status = lido ? textoDoPlano(onde, ehReativacao({ etapa: null, tipoPino: d.pino.tipo, status: d.client.status }) || !!d.pino.reciclagem || d.pino.temp === 'X') : null;
  return (
    <View style={{ gap: 6 }}>
      {status ? <Text style={[s.statusPlano, onde && !onde.feita && s.statusPlanoNo]} numberOfLines={2}>{status}</Text> : null}
      <BotaoCheguei d={d} a={a} />
      <View style={s.botoesRua}>
        <Botao rotulo="Ir" onPress={() => { primeiroToque('ir'); ir(c); }} desabilitado={c.latitude == null} estilo={[s.botao52, { flexGrow: 1 }]} />
        {a.onPorNoPlano && (
          <Botao rotulo={onde && !onde.feita ? 'Mudar no plano' : 'Pôr no plano'} onPress={a.onPorNoPlano} estilo={[s.botao52, { flexGrow: 1.6 }]}
            acessivel={onde && !onde.feita ? 'Mudar o próximo passo no plano' : 'Pôr no plano: o que vai fazer, o dia e a hora'} />
        )}
      </View>
    </View>
  );
}

/** Contato e o resto da espiada, sem o Ir e o Cheguei (que subiram para os botões da rua). */
function ContatoDaRua({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const c = d.client;
  const temTel = temTelefone(c.telefone) && d.pino.familia !== 'rec';
  const podeAssumir = d.pino.dono === 'sem' && !!a.onEMeu;
  const zap = temTel ? toWhatsappNumber(c.telefone) : null;
  return (
    <View style={s.grade}>
      {temTel && <Botao rotulo="Ligar" onPress={() => ligar(c)} estilo={s.botao48} acessivel={`Ligar para ${c.telefone}`} />}
      {temTel && <Botao rotulo="WhatsApp" onPress={() => openWhatsapp(c.telefone, { clientId: c.id, dealId: c.id_hubspot ?? null })} desabilitado={!zap} estilo={[s.botao48, s.zapBotao]} texto={s.zapTexto} acessivel="Abrir conversa no WhatsApp" />}
      {podeAssumir
        ? <Botao rotulo="É meu" onPress={() => assumir(d, a)} estilo={[s.botao48, s.eMeuBotao]} texto={s.eMeuTexto} acessivel="É meu: colocar no meu funil" />
        : !temTel && (d.etapaCodigo === ETAPA.pagamento
          ? <Botao rotulo="+ Telefone" desabilitado estilo={s.botao48} tracejado acessivel="Dados travados: cobrança emitida, nada muda até o Pago" />
          : <Botao rotulo="+ Telefone" onPress={a.onEdit} estilo={s.botao48} tracejado acessivel="Adicionar telefone" />)}
      {!a.onPorNoPlano && <Botao rotulo="Agendar" onPress={a.onScheduleMeeting} estilo={s.botao48} />}
      {a.onExpandir && <Botao rotulo="…" onPress={a.onExpandir} estilo={[s.botao48, s.botaoMais]} acessivel="Mais: abrir o cartão" />}
    </View>
  );
}

/** Estágio 1 (peek): o que decide a visita sem expandir. */
export function PeekCardNovo({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  if (d.naRua) {
    return (
      <View style={s.peek}>
        <Cabecalho d={d} a={a} compacto />
        <BlocosDaRua d={d} />
        <ArmaDoCartao d={d} a={a} compacto />
        <LinhaCliente d={d} /><UltimoCheck clientId={d.client.id} />
        <BotoesDaRua d={d} a={a} />
        <ContatoDaRua d={d} a={a} />
      </View>
    );
  }
  return (
    <View style={s.peek}>
      <Cabecalho d={d} a={a} compacto />
      <ArmaDoCartao d={d} a={a} compacto />
      <LinhaCliente d={d} /><UltimoCheck clientId={d.client.id} />
      <AcaoPrincipal d={d} a={a} />
      <GradeEspiada d={d} a={a} />
    </View>
  );
}

/** Estágio 2 (cheio): a ordem inteira da prancha §7, até o bloco de origem. */
export function TopoCardNovo({ d, a }: { d: DadosCardNovo; a: AcoesCardNovo }) {
  const c = d.client;
  const o = ORIGEM[origemDoFiltro(d.pino)];
  const entrou = c.entrou_em
    ? new Date(c.entrou_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'America/Sao_Paulo' })
    : null;
  const dono = d.pino.dono === 'meu'
    ? 'Você'
    : d.pino.dono === 'colega'
      // sem o nome no time do app (ex.: dono de pós-venda) aparecia "Colega (colega)"
      ? (d.responsavelNome ? `${d.responsavelNome} (colega)` : 'Outra pessoa do time')
      : c.vendedor_id_hubspot ? '? dono não está mais no time' : 'Sem dono';
  return (
    <View style={s.topo}>
      <Cabecalho d={d} a={a} compacto={false} />
      <ArmaDoCartao d={d} a={a} compacto={false} />
      <LinhasDaFamilia d={d} a={a} />
      <LinhaCliente d={d} /><UltimoCheck clientId={d.client.id} />
      {/* Motor (prompt §7.4): a conta-alvo sumiu do Google ou está fechada. Descartar
          tira da rota antes de alguém perder a viagem até uma porta fechada. */}
      {(d.client.motor_status === 'sumiu_google' || d.client.motor_status === 'fechado_temporario' || d.client.motor_status === 'cnpj_baixado') && (
        <View style={s.alerta}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.alertaTitulo} numberOfLines={2}>
              {`Motor (${d.client.motor_conferido_em ? new Date(d.client.motor_conferido_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—'}): ${d.client.motor_status === 'sumiu_google' ? 'sumiu do Google. Pode ter fechado.' : d.client.motor_status === 'cnpj_baixado' ? 'CNPJ baixado na Receita. A empresa pode ter fechado.' : 'fechado temporariamente no Google.'}`}
            </Text>
          </View>
          {a.onDismissContaAlvo && (
            <Pressable accessibilityRole="button" accessibilityLabel="Descartar esta conta-alvo" onPress={a.onDismissContaAlvo} style={({ pressed }) => [s.alertaBotao, pressed && { opacity: 0.8 }]}>
              <Text style={s.alertaBotaoTexto}>Descartar</Text>
            </Pressable>
          )}
        </View>
      )}
      {d.cobranca && (
        <View style={s.alerta}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.alertaTitulo} numberOfLines={1}>{d.cobranca.texto}</Text>
            <Text style={s.alertaSub} numberOfLines={1}>{d.cobranca.assunto}</Text>
          </View>
          {a.onLiguei && (
            <Pressable accessibilityRole="button" accessibilityLabel="Liguei: encerrar a cobrança" onPress={a.onLiguei} style={({ pressed }) => [s.alertaBotao, pressed && { opacity: 0.8 }]}>
              <Text style={s.alertaBotaoTexto}>Liguei</Text>
            </Pressable>
          )}
        </View>
      )}
      <AcaoPrincipal d={d} a={a} />
      {/* a etapa e o mover sobem (Julyan, 10/12/26: "isso tanto no cockpit e no app"): ficavam depois da grade e
          dos fatos, quase no pé da ficha. Mesma ordem da ficha do Cockpit: próximo passo, etapa, o resto. */}
      <BlocoNegocio d={d} a={a} />
      <GradeEspiada d={d} a={{ ...a, onExpandir: undefined }} />
      <Fatos d={d} />
      <View style={s.linhaInfo}>
        <Text style={s.infoRotulo}>DONO</Text>
        <Text style={[s.infoValor, d.pino.dono === 'sem' && { color: 'var(--amarelo-sem-dono-texto)' }]} numberOfLines={1}>{dono}</Text>
      </View>
      <View style={s.linhaInfo}>
        <Text style={s.infoRotulo}>ORIGEM</Text>
        <View style={[s.origem, { backgroundColor: o.fundo }]}>
          <Text style={[s.origemTexto, { color: o.tinta }]}>{o.rotulo}</Text>
        </View>
        <Text style={s.infoValor} numberOfLines={1}>
          {[c.origem_detalhe && c.origem_detalhe !== o.rotulo ? c.origem_detalhe : null, entrou ? `entrou em ${entrou}` : 'entrada desconhecida']
            .filter(Boolean).join(' · ')}
        </Text>
      </View>
      <GradeMais d={d} a={a} />
    </View>
  );
}

const s = StyleSheet.create({
  peek: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8, gap: 10 },
  /* o cartão na rua (5a–5d): blocos com o título em caixa alta e um traço em cima */
  bloco: { gap: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: 'var(--border)' },
  blocoTitulo: { fontSize: 11, fontWeight: '700', letterSpacing: 0.88, color: 'var(--text-subtle)' },
  blocoLinha: { fontSize: 14.5, lineHeight: 20, fontWeight: '600', color: 'var(--text)' },
  blocoCobra: { color: 'var(--ambar-texto)' },
  blocoSub: { fontSize: 12.5, lineHeight: 17, fontWeight: '500', color: 'var(--text-muted)' },
  botoesRua: { flexDirection: 'row', gap: 8 },
  botao52: { minHeight: 52, flexBasis: 0, borderRadius: 14 },
  topo: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 10 },
  eMeu: { marginLeft: 'auto', minHeight: 44, paddingHorizontal: 14, borderRadius: 10, backgroundColor: '#FACC15', alignItems: 'center', justifyContent: 'center' },
  eMeuForaDaRota: { backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: '#FACC15' },
  eMeuTexto: { fontSize: 14, fontWeight: '700', color: 'var(--amarelo-sem-dono-texto)' },
  eMeuTextoForaDaRota: { color: 'var(--amarelo-sem-dono-texto)' },
  alerta: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12, paddingRight: 6, paddingVertical: 6,
    borderRadius: 10, backgroundColor: 'var(--tint-red)', borderWidth: 1, borderColor: 'var(--tint-red-border)',
  },
  alertaTitulo: { fontSize: 13, fontWeight: '800', color: 'var(--tint-red-text)' },
  alertaSub: { fontSize: 13, color: 'var(--tint-red-text)', opacity: 0.85 },
  alertaBotao: { minHeight: 44, minWidth: 72, paddingHorizontal: 12, borderRadius: 8, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center' },
  alertaBotaoTexto: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  cabecalho: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  kicker: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.69 },
  kickerLinha: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  kickerDist: { fontSize: 12.5, fontWeight: '600', color: 'var(--text-muted)', flexShrink: 0 },
  linhasFam: { gap: 6 },
  linhaFam: { flexDirection: 'row', gap: 10, alignItems: 'baseline' },
  linhaFamRotulo: { width: 96, flexShrink: 0, fontSize: 12.5, fontWeight: '600', color: 'var(--text-muted)' },
  linhaFamValor: { flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 19, fontWeight: '600', color: 'var(--text)' },
  caixaNeutra: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: 'var(--text)', backgroundColor: 'var(--arma-fundo)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, overflow: 'hidden' },
  caixaAviso: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: 'var(--tint-amber-text)', backgroundColor: 'var(--tint-amber)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, overflow: 'hidden' },
  linhaRef: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  linhaRefTexto: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: 'var(--ok-texto)' },
  titulo: { fontSize: 20, lineHeight: 24, fontWeight: '700', color: 'var(--text)', marginTop: 2 },
  tituloLongo: { fontSize: 18, lineHeight: 22 },
  sub: { fontSize: 13, color: 'var(--text-muted)', marginTop: 2 },
  vazio: { fontStyle: 'italic' },
  corrigir: { minHeight: 44, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: 'var(--tint-amber-border)', backgroundColor: 'var(--tint-amber)', alignItems: 'center', justifyContent: 'center' },
  corrigirTexto: { fontSize: 13, fontWeight: '800', color: 'var(--tint-amber-text)' },
  fechar: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  fecharTexto: { fontSize: 18, color: 'var(--text-muted)' },
  fatos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  fato: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: 'var(--surface-2)' },
  fatoTexto: { fontSize: 12, fontWeight: '700', color: 'var(--text)' },
  ultimoCheck: { fontSize: 12, color: 'var(--text-muted)', marginTop: 2 },
  fatoAviso: { backgroundColor: 'var(--tint-amber)' },
  fatoAvisoTexto: { color: 'var(--tint-amber-text)' },
  cheguei: { minHeight: 56, borderRadius: 16, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center', paddingVertical: 6 },
  chegueiTexto: { fontSize: 16, fontWeight: '700', color: '#fff' },
  statusPlano: { fontSize: 13, fontWeight: '600', color: 'var(--text-muted)' },
  statusPlanoNo: { color: 'var(--tint-blue-text)' },
  chegueiSub: { fontSize: 13, fontWeight: '500', color: 'rgba(255,255,255,.85)', marginTop: 1 },
  // flex:0 no RN web vira '0 1 0%' e espreme o botão a 9 px: base e encolhimento explícitos.
  botaoMais: { flexGrow: 0, flexShrink: 0, flexBasis: 56, width: 56 },
  eMeuBotao: { backgroundColor: 'transparent', borderColor: '#FACC15', borderWidth: 1.5 },
  grade2: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  botaoMeia: { flexGrow: 0, flexShrink: 0, flexBasis: '48.5%', width: '48.5%', minHeight: 48 },
  negocio: { gap: 6, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)' },
  negocioRotulo: { fontSize: 11, fontWeight: '600', letterSpacing: 0.88, color: 'var(--text-faint)' },
  negocioTopo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  barra8: { flexDirection: 'row', gap: 3 },
  seg: { flex: 1, height: 6, borderRadius: 3, backgroundColor: 'var(--border)' },
  segFeito: { backgroundColor: 'var(--vermelho-acao)' },
  // pisos de largura + grade que quebra linha: a 390 px os três dividiam 326 px e "Outra etapa" virava "Outra e…"
  avancar: { flexGrow: 2, minWidth: 150, backgroundColor: 'var(--vermelho-acao)', borderColor: 'var(--vermelho-acao)' },
  avancarTexto: { color: '#FFFFFF', fontWeight: '700' },
  avancarDuplo: { minHeight: 50, flexDirection: 'column', paddingVertical: 4 },
  avancarFalta: { flexGrow: 2, minWidth: 150, backgroundColor: 'var(--tint-red)', borderColor: 'var(--vermelho-acao)', borderWidth: 1.5 },
  avancarFaltaTexto: { color: 'var(--tint-red-text)', fontWeight: '700' },
  avancarSub: { fontSize: 11.5, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  avancarSubFalta: { color: 'var(--text-muted)' },
  notaFalta: { color: 'var(--tint-amber-text)', backgroundColor: 'var(--tint-amber)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, overflow: 'hidden' },
  outra: { flexGrow: 1, minWidth: 104 },
  negocioEtapa: { fontSize: 16, fontWeight: '600', color: 'var(--text)' },
  negocioNota: { fontSize: 13, fontWeight: '500', color: 'var(--text-muted)' },
  grade: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  botao: {
    flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 12,
    borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', paddingHorizontal: 4,
  },
  botao64: { minHeight: 64 },
  botao48: { minHeight: 48 },
  zapBotao: { backgroundColor: '#128C4A', borderColor: '#128C4A' },
  zapTexto: { color: '#FFFFFF' },
  botaoTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  tracejado: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  desabilitado: { opacity: 0.45 },
  naoValeTexto: { color: 'var(--brand-text)' },
  naRota: { backgroundColor: 'var(--tint-green)', borderColor: 'var(--tint-green-border)' },
  naRotaTexto: { color: 'var(--tint-green-text)' },
  linhaInfo: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  infoRotulo: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, color: 'var(--text-muted)', width: 56 },
  infoValor: { flex: 1, fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  origem: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  expandir: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  expandirTexto: { fontSize: 13, fontWeight: '700', color: 'var(--info-text)' },
  origemTexto: { fontSize: 12, fontWeight: '800' },
});
export { subtitulo as enderecoDoPino };
