// Registro de visita do app de campo v4.1 (handoff §6.4), enxugado em 14/10/26 pelo handoff
// "app menos tela" (design_handoff_app_menos_tela). Folha de baixo depois do Cheguei.
//
// Três toques: 1 · Como foi? → 2 · E agora? → Salvar visita. O que muda desde 14/10:
//   - UM DADO SE PEDE UMA VEZ. Quem decide, papel, celular, maior dor e sistema chegam do
//     negócio (mapa_negocio + leitura ao vivo), da última ficha e do cadastro, e aparecem como
//     fato com a origem e "corrigir". Só a lacuna vira campo.
//   - REGISTRAR NUNCA TRAVA. O que a etapa seguinte exige é aviso embaixo do botão: a visita
//     grava, a etapa fica onde está. Antes o Salvar travava e o time escrevia "." no sistema.
//   - "Apresentei agora" (a demo feita na hora: plano + MRR, reunião = hoje) sobe os degraus
//     até Demo/Proposta no mesmo toque, um por vez como o servidor aceita; e "Reunião hoje,
//     mais tarde" pede só a hora.
//   - Saíram da ficha: horário do decisor, tipo de casa, foto e nome do lugar (o gestor não
//     usa na praça; ficam no cadastro e no Cockpit). A foto de prova do check-in continua.
//
// Salvar manda tudo pela porta única do Cockpit (negocio-acao), 5 s depois, para o Desfazer
// valer; se a página fechar nesse meio-tempo, vai para a fila offline.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { entrarEmProspeccao } from '../utils/assumirLead';
import { decidirProspeccao } from '../utils/entrarEmProspeccao';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Client } from '../types/client';
import { descartar, enfileirar, ehErroDeRede, liberar, novoAcaoId } from '../utils/filaOffline';
import {
  AJUDA_MOTIVO, COMO_FOI, DIAS_VOLTA, ETAPA, FICHA_VAZIA, GARGALOS, GARGALO_OUTRA, HORARIOS, HORAS_REUNIAO_HOJE, MAX_O_QUE_PESOU, MOTIVOS_PERDIDO,
  MOTIVOS_QUE_EXIGEM_TEXTO, PICKLIST, ROTULO_ETAPA, ROTULO_PROP, SISTEMAS,
  PROXIMOS_PARA_NEGOCIACAO, degrausDaFicha, dorDaFicha, ehVolta, escadaAte, etapaSugerida, horaLivre, horarioDaFicha, horarioParaHubspot, notaDaVisita, pedeHorarioDoDono, opcoesAgora, papelDaFicha, papelParaHubspot,
  proximoDiaUtil, proximoPassoDaFicha, rotuloSalvar, valorValido,
  MOTIVOS_RECICLAGEM, MOTIVO_RECICLAGEM_TERCEIRA, VOLTAS_RECICLAGEM, dataDaVolta, ondeFalta,
  ID_FECHOU_DE_VEZ, MOTIVO_RECICLAGEM_BARRADO, TEXTO_FECHOU_DE_VEZ, avisosDeRegra,
  type Ficha, type OndeFalta,
} from '../utils/fichaDeRua';
import { STAGE_COLOR_BY_ID } from '../constants/stages';
import { armasConhecidas, nomeDoSistema, sistemaParaGravar, type FichaArmas } from '../utils/armasDaDemo';
import { ehRecusa, negocioAcao } from '../utils/negocioAcao';
import { telefoneTexto } from '../utils/cardNovo';
import { supabase } from '../integrations/supabase/client';
import { enviarFoto } from '../utils/fotoVisita';
import { gravarFichaNoBanco, linhaDaFicha, type LinhaFicha } from '../utils/fichaNoBanco';
import { enviarConclusao, idDe } from '../utils/concluirTarefa';
import { apagarPendente, marcarGravada, registrarFeita, type SecaoDoFeito } from '../utils/filaFeitas';
import { CampoData } from '../components/CampoData';
import { IconClose as SiClose, IconCheck as SiCheck, IconChevronDown as SiDown, IconPencil as SiLapis } from '../components/icons';
import { gravadoAgora } from '../utils/gravadoAgora';
import { PrevisaoDaDemo } from './PrevisaoDaDemo';

export type CamposCadastro = { empresa?: string; nome?: string; telefone?: string; categoria?: string };

type Props = {
  visivel: boolean;
  client: Client;
  checkinEm: string;           // ISO do check-in
  etapaAtual: string | null;   // código canônico
  primeiraVisita: boolean;
  proxima: { numero: number; nome: string; client: Client } | null;
  onFechar: () => void;
  onProxima: (c: Client) => void;
  /** Grava o telefone no lead (mesmo caminho do cadastro). */
  onSalvarCadastro: (campos: CamposCadastro) => Promise<void>;
  /** Etapa mudou no HubSpot: o app põe o rótulo no lead para a letra do pino mudar na hora. */
  onEtapaMudou: (codigo: string) => void;
  /** "Ver na Agenda": abre a Agenda no dia do próximo passo (ou hoje). */
  onAgenda?: (dia: string | null) => void;
  /** "Fechou" na visita de retorno: depois de salvar, abre Emitir cobrança (o negócio já em Negociação). */
  onEmitirCobranca?: () => void;
  /** Entre portas (2.7): o desfecho foi dado — hora de sugerir a ligação do caminho. */
  onSalvouDesfecho?: (info?: { dealId: string | null; passoEm: string | null; semInteresse: boolean }) => void;
  /** Visita declarada (0109): o chip diz isso, não "GPS confere". */
  declarada?: boolean;
  /** Foto de prova (GPS falhou) que não subiu no check-in: sobe junto com a visita. */
  fotoProva?: Blob | null;
  /** A foto de prova já subiu no check-in: a ficha grava com_foto mesmo sem foto nova. */
  fotoNoCheckin?: boolean;
  /** id_hubspot de quem registra (pasta da foto e dono no Cockpit). */
  ownerId?: string | null;
  /** Negócio de COLEGA: o próximo passo vira tarefa do dono, na Agenda dele (28/09/2026). */
  donoColega?: string | null;
  /** P7 (handoff Tarefas do App): a tarefa aberta deste negócio na fila. Cheguei (GPS) + Como foi
   *  fecha ela sozinha, com origem "cheguei" no Feito hoje; o Desfazer de lá reabre a tarefa e
   *  apaga o próximo passo criado aqui. Visita declarada (sem GPS) não fecha. */
  tarefaDaFila?: { tarefaId: string; negocio: string; secao: SecaoDoFeito; etapaId: string; assunto: string | null } | null;
  /** A ficha que ficou para trás (handoff 3.7): o aviso amarelo do topo. */
  avisoAntes?: string | null;
  /** A ficha foi gravada (passou o Desfazer): o app não a reabre como pendente. */
  onGravou?: (dealId: string) => void;
};

type Resultado = { rotulo: string; estado: 'ok' | 'fila' | 'falhou' | 'pulado'; detalhe?: string };
type Envio = { corpo: Record<string, unknown>; rotulo: string; etapa?: string; rota?: 'hubspot-sync' };
/** O que já se sabe do restaurante, e de onde veio (a origem aparece embaixo do valor). */
type Sabido = {
  negocio: Record<string, unknown>;
  etapa: string | null;
  decisor: string; decisorDe: string; papel: string;
  celular: string; celularDe: string;
  dor: string; dorDe: string;
  sistema: string; sistemaDe: string;
  plano: string; mrr: string;
  /** melhor horário do decisor já sabido (faixa ou texto): a ficha não pergunta mais */
  horario: string;
  /** alguma ficha deste lugar já falou com quem decide (a "terceira visita sem decisor" não vale) */
  jaFalou: boolean;
  /** o negócio foi lido (snapshot ou ao vivo)? sem isso, nada do que se sabia vai ao HubSpot */
  lido: boolean;
  /** a leitura terminou (lida ou estourou o prazo)? antes disso a ficha ainda está lendo */
  carregado: boolean;
};
type Campo = 'decisor' | 'celular' | 'dor' | 'sistema';

const hojeBRT = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const diaMes = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/');
const ddmm = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
const JANELA_DESFAZER_MS = 5000;
/** O rótulo do botão quando falta algo, na voz do handoff (3.2): a primeira coisa que falta, na ordem da tela. */
function faltaRotulo(onde: OndeFalta, proximo: Ficha['proximo']): string {
  switch (onde) {
    case 'comoFoi': return 'Falta dizer quem você encontrou';
    case 'agora': return proximo === 'reuniao' ? 'Falta o dia da demonstração' : 'Falta escolher o que vem agora';
    case 'hora': return 'Falta a hora';
    case 'dia': return proximo === 'retorno' || proximo === 'negociando' ? 'Falta o dia do retorno' : 'Falta o dia da volta';
    case 'motivo': return proximo === 'sem_interesse' ? 'Falta o motivo da perda' : 'Falta o motivo';
    case 'texto': return 'Falta dizer o que pesou';
    case 'volta': return 'Falta quando volta';
  }
}
/** a hora de agora em Brasília, "HH:MM" (reunião de hoje só para frente) */
const agoraHHMM = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(11, 16);
/* rede ruim na rua: o que não chegou em 4 s não segura a ficha — ela abre com o que tem */
const comPrazo = <T,>(p: PromiseLike<T>, ms: number, padrao: T): Promise<T> =>
  Promise.race([Promise.resolve(p).catch(() => padrao), new Promise<T>((r) => setTimeout(() => r(padrao), ms))]);

function montarSabido(client: Client, negocio: Record<string, unknown>, fichas: FichaArmas[], lido = false, carregado = false): Sabido {
  const a = armasConhecidas(negocio, fichas);
  const ord = [...fichas].sort((x, y) => (y.ocorrido_em ?? '').localeCompare(x.ocorrido_em ?? ''));
  const deFicha = (k: keyof FichaArmas, v: string) => {
    const f = ord.find((x) => String(x[k] ?? '').trim() === v);
    return f ? `da ficha de ${ddmm(f.ocorrido_em)}` : 'do negócio';
  };
  const empresa = client.empresa?.trim() ?? '';
  const contato = client.nome?.trim() ?? '';
  /* o "Nome do contato" do cadastro é quem a pessoa encontrou: vale como quem decide até alguém dizer outro */
  const pareceGente = valorValido(contato) && !/ainda|n[aã]o |tenho|sei|verific|teste|\?|^-+$/i.test(contato);
  const decisorCadastro = empresa && contato && pareceGente && contato.toLowerCase() !== empresa.toLowerCase() ? contato : '';
  const decisor = valorValido(a.decisor) ? a.decisor : decisorCadastro;
  const celNeg = valorValido(negocio.celular) ? String(negocio.celular) : '';
  const sistema = valorValido(a.sistema) ? a.sistema : '';
  const dor = valorValido(a.dor) ? a.dor : '';
  const plano = String(negocio.plano_apresentado ?? '');
  return {
    negocio,
    etapa: valorValido(negocio.dealstage) ? String(negocio.dealstage) : null,
    decisor, decisorDe: valorValido(a.decisor) ? (ord.some((f) => String(f.decisor_nome ?? '').trim() === a.decisor) ? deFicha('decisor_nome', a.decisor) : 'do negócio') : 'do cadastro',
    papel: decisor && decisor === a.decisor ? a.papel : '',
    celular: celNeg || client.telefone?.trim() || '', celularDe: celNeg ? 'do negócio' : 'do cadastro',
    dor, dorDe: dor ? deFicha('dor', dor) : '',
    sistema, sistemaDe: sistema ? deFicha('sistema', sistema) : '',
    plano: (PICKLIST.plano_apresentado ?? []).includes(plano) ? plano : '',
    mrr: valorValido(negocio.valor_de_mrr) ? String(negocio.valor_de_mrr) : '',
    horario: a.horario,
    jaFalou: fichas.some((x) => (x as FichaArmas & { como_foi?: string | null }).como_foi === 'falou_com_decisor'),
    lido,
    carregado,
  };
}

export default function FichaDeRua({ visivel, client, checkinEm, etapaAtual, primeiraVisita, proxima, onFechar, onProxima, onSalvarCadastro, onEtapaMudou, onAgenda, onEmitirCobranca, declarada = false, ownerId = null, fotoProva = null, fotoNoCheckin = false, donoColega = null, tarefaDaFila = null, onSalvouDesfecho, avisoAntes = null, onGravou }: Props) {
  const [f, setF] = useState<Ficha>(FICHA_VAZIA);
  const [opcao, setOpcao] = useState<string | null>(null);
  const [completar, setCompletar] = useState(false);
  const [corrigindo, setCorrigindo] = useState<Partial<Record<Campo, boolean>>>({});
  const [outroSistema, setOutroSistema] = useState(false);
  const [outraDataVolta, setOutraDataVolta] = useState(false);
  const [outraHora, setOutraHora] = useState(false);
  const [horaTexto, setHoraTexto] = useState('');
  const [confirmarSaida, setConfirmarSaida] = useState(false);
  /* "Apresentei agora" faltando campo: pergunta uma vez antes de salvar sem mudar a etapa */
  const [confirmarSemEtapa, setConfirmarSemEtapa] = useState(false);
  const [sabido, setSabido] = useState<Sabido | null>(null);
  const [fase, setFase] = useState<'form' | 'desfazer' | 'enviando' | 'salvo'>('form');
  const [resultados, setResultados] = useState<Resultado[]>([]);
  const [passoSalvo, setPassoSalvo] = useState<{ data: string; texto: string; virouTarefa: boolean } | null>(null);
  /* a visita de retorno já abre com "falei com quem decide" marcado; tocou no "Como foi", o app não marca mais */
  const tocouComoFoi = useRef(false);
  const [comoFoiAuto, setComoFoiAuto] = useState(false);
  /* O BOTÃO LEVA AO QUE FALTA (handoff 3.2, 01/12/26): rola até o campo e acende um contorno por 1,6 s */
  const rolagem = useRef<ScrollView | null>(null);
  const nos = useRef<Partial<Record<OndeFalta, unknown>>>({});
  const [destaque, setDestaque] = useState<OndeFalta | null>(null);
  const [outroMotivoRec, setOutroMotivoRec] = useState(false);
  const [avisoSemRetorno, setAvisoSemRetorno] = useState(false);
  const passoCriado = useRef<{ id: string | null; jaExistia: boolean } | null>(null);
  const pendente = useRef<{ campos: CamposCadastro; envios: Envio[]; foto: Blob | null; linha: LinhaFicha | null; notaSemNegocio: string | null; passoSemNegocio: Record<string, unknown> | null; timer: ReturnType<typeof setTimeout> } | null>(null);
  /* LEAD SEM NEGÓCIO ENTRA EM PROSPECÇÃO (16/10/26, Julyan: "coloque colocar em prospecção nas fichas, ele
     só pode selecionar essa etapa"): a ficha oferece UMA etapa, Prospecção, já marcada. O negócio nasce
     depois do Desfazer, com quem registra como dono, e a nota da visita vai nele. */
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const eu = { idHubspot: profile?.id_hubspot ?? ownerId ?? null, nome: profile?.full_name ?? null };
  /* O NEGÓCIO DO PINO PODE NÃO SER DO FIELD (30/11/26). Cliente ativo e ex-cliente guardam o negócio
     de Onboarding/Sucesso; a nota da visita e o próximo passo iam para ele e o servidor recusava
     ("não pertence ao pipeline Field Sales"): a ficha mostrava "falhou" numa visita que estava certa.
     Sem etapa do Field, a ficha trata o pino como SEM negócio: a visita do cliente ativo fica no
     app, e a do ex-cliente cria o negócio de reativação em Prospecção (a mesma regra do "Marcar o
     próximo passo"). */
  const negocioDeFora = (client.status === 'cliente' || client.status === 'churn') && !etapaAtual;
  const reativar = negocioDeFora && client.status === 'churn';
  const funil = decidirProspeccao(client, eu, donoColega, { reativar });
  const [vaiProFunil, setVaiProFunil] = useState(true);

  /*  TROCAR LOJA ↔ CONTATO (Julyan, 28/10/26: "erram o nome da loja e colocam o nome do
      cliente e vice-versa"). O erro quase nunca é de digitação: é de ORDEM, os dois campos
      trocados. Por isso o conserto principal é um botão que inverte os dois de uma vez —
      quem trocou digitando torna a trocar digitando. Os campos livres ficam logo abaixo,
      para o erro que é mesmo de escrita.
      Grava na hora, pela mesma porta do cadastro (updateClient), que já avisa o HubSpot
      quando nome ou empresa mudam: o conserto vale nos dois lados, não só na tela daqui.
      `nomesLocais` existe porque o `client` desta folha é uma cópia: sem ele, o cabeçalho
      continuaria mostrando o nome errado até a folha fechar e reabrir. */
  const [nomesLocais, setNomesLocais] = useState<{ empresa: string; contato: string } | null>(null);
  const [editandoNomes, setEditandoNomes] = useState(false);
  const [rascunhoLoja, setRascunhoLoja] = useState('');
  const [rascunhoContato, setRascunhoContato] = useState('');
  const [salvandoNomes, setSalvandoNomes] = useState(false);
  const [erroNomes, setErroNomes] = useState('');
  const lojaAtual = nomesLocais ? nomesLocais.empresa : (client.empresa?.trim() ?? '');
  const contatoAtual = nomesLocais ? nomesLocais.contato : (client.nome?.trim() ?? '');

  const nome = lojaAtual || contatoAtual || 'Lead';
  const temTelefone = !!client.telefone?.trim();
  const dealId = client.id_hubspot && !negocioDeFora ? String(client.id_hubspot) : null;

  useEffect(() => {
    if (!visivel) return;
    setF(FICHA_VAZIA); setOpcao(null); setCompletar(false); setCorrigindo({}); setOutroSistema(false); setOutraDataVolta(false);
    setOutraHora(false); setHoraTexto(''); setConfirmarSaida(false); setConfirmarSemEtapa(false); setFase('form'); setResultados([]); setPassoSalvo(null); setVaiProFunil(true);
    tocouComoFoi.current = false; setComoFoiAuto(false); setDestaque(null); setOutroMotivoRec(false); setAvisoSemRetorno(false);
    /* O QUE JÁ SE SABE, nas três fontes, cada uma com prazo: o negócio (snapshot do Cockpit e
       leitura ao vivo, que traz a etapa real), as fichas de visita e o cadastro */
    let vivo = true;
    setSabido(montarSabido(client, {}, []));
    const snap = dealId
      ? comPrazo(supabase.rpc('mapa_negocio', { p_deal: dealId }).then(({ data }) => ({ ...((data as Record<string, unknown>) ?? {}), ...gravadoAgora(dealId) })), 4000, {} as Record<string, unknown>)
      : Promise.resolve({} as Record<string, unknown>);
    const aoVivo = dealId && client.vendedor_id_hubspot
      ? comPrazo(supabase.functions.invoke('hubspot-sync', { body: { type: 'ler_negocio', id_hubspot: dealId, owner_id: String(client.vendedor_id_hubspot) } })
        .then(({ data }) => ((data as { propriedades?: Record<string, unknown> } | null)?.propriedades ?? {})), 4000, {} as Record<string, unknown>)
      : Promise.resolve({} as Record<string, unknown>);
    const fichas = client.id
      ? comPrazo(supabase.from('fichas_de_rua').select('ocorrido_em, decisor_nome, decisor_papel, horario_dono, sistema, dor, como_foi')
        .eq('client_id', client.id).order('ocorrido_em', { ascending: false }).limit(10)
        .then(({ data }) => (data ?? []) as FichaArmas[]), 4000, [] as FichaArmas[])
      : Promise.resolve([] as FichaArmas[]);
    void Promise.all([snap, aoVivo, fichas]).then(([sn, av, fs]) => {
      if (vivo) setSabido(montarSabido(client, { ...sn, ...av }, fs, Object.keys(sn).length > 0 || Object.keys(av).length > 0, true));
    });
    return () => { vivo = false; };
  }, [visivel, client.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (x: Partial<Ficha>) => setF((a) => ({ ...a, ...x }));
  const hoje = hojeBRT();
  const etapaReal = sabido?.etapa ?? etapaAtual;

  /* O VALOR QUE VALE de cada campo: o digitado agora, senão o que já se sabia */
  /* quem decide NÃO ESTAVA: o contato do cadastro não é resposta (o alerta "saia com o nome" fica) */
  const decisorSabido = f.comoFoi === 'decisor_ausente' && sabido?.decisorDe === 'do cadastro' ? '' : sabido?.decisor || '';
  const decisorEf = f.decisor.trim() || decisorSabido;
  /* nome corrigido não herda o papel de quem estava antes */
  const papelEf = f.decisor.trim() ? papelDaFicha(f) : (papelDaFicha(f) || (decisorSabido ? sabido?.papel || '' : ''));
  const sistemaEf = f.sistema.trim() || sabido?.sistema || '';
  const dorDigitada = dorDaFicha(f);
  const dorEf = dorDigitada || sabido?.dor || '';
  const dorEnum = (GARGALOS as readonly string[]).includes(dorEf) ? dorEf : '';
  const dorLivre = dorEnum ? '' : dorEf;
  const celularEf = f.telefone.trim() || sabido?.celular || '';
  const planoEf = f.plano;
  const mrrEf = f.mrr.trim();
  const fEf: Ficha = { ...f, decisor: decisorEf, sistema: sistemaEf, dor: (dorEnum || null) as Ficha['dor'], dorOutra: dorLivre ? dorLivre : null,
    papel: (['Dono', 'Gerente', 'Sócio'].includes(papelEf) ? papelEf : (papelEf ? 'Outro' : null)) as Ficha['papel'], papelOutro: ['Dono', 'Gerente', 'Sócio'].includes(papelEf) ? '' : papelEf,
    /* o horário marcado AGORA vence o que já se sabia (13/11/26: antes o sabido passava por cima) */
    ...(f.horario ? {} : sabido?.horario ? (HORARIOS.some((h) => h.hs && h.valor === sabido.horario)
      ? { horario: sabido.horario as Ficha['horario'] } : { horario: 'outro' as Ficha['horario'], horarioOutro: sabido.horario }) : {}) };

  const juntarLista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}` : xs[0] ?? '');
  /* OS DEGRAUS: "Apresentei agora" sobe até Demo, um por vez; o resto, a etapa sugerida de sempre */
  const apresentei = f.proximo === 'apresentei';
  /* "Fechou" e "Negociando" (visita de retorno, negócio em Demo) também pedem plano e MRR: vão a Negociação */
  const paraNegociacao = !!f.proximo && PROXIMOS_PARA_NEGOCIACAO.includes(f.proximo);
  const pedePlano = apresentei || paraNegociacao;
  const alvoFinal = apresentei ? ETAPA.demo : paraNegociacao ? ETAPA.negociacao : null;
  const degraus = useMemo(() => {
    if (!dealId || !f.comoFoi || !f.proximo) return [] as string[];
    /* sem o negócio lido não se sabe a etapa real nem o que ele tem: a visita grava, a etapa espera */
    if (!sabido?.lido) return [] as string[];
    if (alvoFinal) return escadaAte(etapaReal, alvoFinal);
    const sug = etapaSugerida({ atual: etapaReal, comoFoi: f.comoFoi, proximo: f.proximo, primeiraVisita });
    return sug ? [sug] : [];
  }, [dealId, f.comoFoi, f.proximo, alvoFinal, etapaReal, primeiraVisita, sabido?.lido]);
  const digitado = new Set<string>([
    ...(f.telefone.trim() ? ['celular'] : []), ...(dorDigitada ? ['gargalo_operacional'] : []), ...(f.sistema.trim() ? ['nome_do_sistema'] : []),
    /* plano/MRR contam como "dito agora" só se mudaram em relação ao negócio */
    ...(f.plano && f.plano !== sabido?.plano ? ['plano_apresentado'] : []), ...(f.mrr.trim() && f.mrr.trim() !== sabido?.mrr ? ['valor_de_mrr'] : []), 'motivo_do_perdido',
  ]);
  const paraOsDegraus = {
    negocio: sabido?.negocio ?? {}, digitado, dorLivre, hoje, motivoTexto: f.motivoTexto, negocioLido: !!sabido?.lido,
    valores: {
      celular: celularEf, gargalo_operacional: dorEnum, nome_do_sistema: sistemaParaGravar(sistemaEf), motivo_do_perdido: f.motivoPerdido ?? '',
      plano_apresentado: planoEf, valor_de_mrr: mrrEf,
    },
  };
  const plano = degrausDaFicha({ degraus, ...paraOsDegraus });
  /* TUDO o que falta até o alvo, degrau a degrau (a escada para no primeiro que falta; quem lê o aviso
     precisa da lista inteira de uma vez, senão preenche a dor e descobre depois que faltava o MRR) */
  const faltaAteOAlvo = Array.from(new Set(degraus.flatMap((e) => degrausDaFicha({ degraus: [e], ...paraOsDegraus }).falta)));
  const ultimo = plano.vai.length ? plano.vai[plano.vai.length - 1].etapa : null;
  const vaiAoAlvo = !!alvoFinal && ultimo === alvoFinal;
  const faltaTexto = plano.falta.map((k) => ROTULO_PROP[k] ?? k);
  const juntar = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}` : xs[0] ?? '');

  const salvar = rotuloSalvar(f);
  /* quem decide não estava e vai voltar à porta: a ficha pede a hora em que o dono está */
  const pedeHorario = pedeHorarioDoDono(f);
  const horarioEf = horarioDaFicha(fEf);
  const toque = 1 + (f.comoFoi ? 1 : 0) + (f.proximo ? 1 : 0);
  /* TERCEIRA VISITA SEM QUEM DECIDE (handoff 3.4): o check-in de hoje já contou em visit_count */
  const visitas = Number(client.visit_count ?? 0);
  const terceira = visitas >= 3 && (f.comoFoi === 'decisor_ausente' || f.comoFoi === 'sem_interesse')
    && (!etapaReal || etapaReal === ETAPA.prospeccao || etapaReal === ETAPA.visita)
    && !!sabido?.carregado && !sabido.jaFalou;
  /* "Sem retorno" só depois de 3 tentativas em dias diferentes (handoff 3.6): a regra vira trava visível */
  const semRetornoLiberado = visitas >= 3;
  /* os dois avisos de regra (02/12/26): aparecem, não travam */
  const regras = sabido?.carregado ? avisosDeRegra(fEf, { jaFalou: !!sabido.jaFalou, decisorConhecido: !!sabido.decisor }) : [];
  const passoPrevisto = proximoPassoDaFicha(fEf, hoje);
  /* Completar agora: quem decide, celular, dor e sistema — "N de 4 já sabidos" */
  const sabidos = [decisorEf, celularEf, dorEf, sistemaEf].filter(Boolean).length;
  const aviso = !!plano.paraEm && !!f.comoFoi && !!f.proximo;
  /* A DEMO QUE NÃO VAI CONTAR (17/11/26): "Apresentei agora" com campo faltando grava a visita e deixa a etapa
     onde está; no placar a demo só nasce quando o negócio chega a Demo/Proposta. Em 30 dias, 28 de 35
     "Apresentei" saídos de Visita ficaram assim, com "Visita registrada" em verde. */
  /* dois motivos: falta campo que a etapa exige, ou o negócio não pôde ser lido (o HubSpot não respondeu em 4 s) */
  const demoSemLeitura = apresentei && !!dealId && !!f.comoFoi && !!sabido?.carregado && !sabido?.lido;
  const demoNaoConta = (apresentei && aviso) || demoSemLeitura;
  const faltaDaDemo = apresentei && aviso ? juntarLista((faltaAteOAlvo.length ? faltaAteOAlvo : plano.falta).map((k) => ROTULO_PROP[k] ?? k)) : '';
  const porQueNaoConta = demoSemLeitura ? 'não consegui ler o negócio no HubSpot agora' : `falta ${faltaDaDemo}`;
  /* a etapa não vai mudar e a pessoa precisa saber por quê */
  const querSubir = !!dealId && !!f.comoFoi && !!f.proximo && (!!alvoFinal || !!etapaSugerida({ atual: etapaReal, comoFoi: f.comoFoi, proximo: f.proximo, primeiraVisita }));
  const avisoLeitura = querSubir && !sabido?.lido
    ? (sabido?.carregado ? 'Não consegui ler o negócio no HubSpot: a visita grava, a etapa fica onde está' : 'Lendo o negócio no HubSpot…')
    : (!!alvoFinal && !ultimo && !plano.paraEm && !!f.proximo ? `A etapa fica em ${ROTULO_ETAPA[etapaReal ?? ''] ?? 'onde está'}` : null);
  const legenda = !f.comoFoi || !f.proximo
    ? 'Escolha como foi e o que vem agora'
    : avisoLeitura
      ? avisoLeitura
    : demoNaoConta && !demoSemLeitura
      ? `Falta ${faltaDaDemo}: sem isso a etapa não muda e a demo não conta`
    : aviso
      ? `Falta ${juntar(faltaTexto)} para ir a ${ROTULO_ETAPA[alvoFinal ?? plano.paraEm as string]} · salvo a visita mesmo assim`
      : f.proximo === 'reuniao' && f.diasReuniao === 0 && !f.horaReuniao
        ? 'Escolha a hora da reunião'
        : ehVolta(f.proximo) && !f.dataVolta
          ? 'Escolha o dia da volta'
          : f.proximo === 'sem_interesse'
            ? (!f.motivoPerdido ? 'Escolha o motivo'
              : MOTIVOS_QUE_EXIGEM_TEXTO.includes(f.motivoPerdido) && !f.motivoTexto.trim() ? 'Escreva o que pesou' : 'O negócio vai para Perdido, com o motivo')
            : apresentei
              ? (vaiAoAlvo ? 'Grava visita e etapa juntos · Desfazer por 5 s' : 'Grava a visita e o retorno da proposta')
              : f.proximo === 'aguardando_pagamento'
                ? 'Grava a visita · o negócio segue em Ag. Pagamento'
              : f.proximo === 'ja_cliente'
                ? 'Grava a visita · o negócio fica onde está'
              : f.proximo === 'fechou'
                ? (vaiAoAlvo || etapaReal === ETAPA.negociacao ? 'Depois de salvar, a cobrança abre aqui' : 'Grava a visita; a cobrança pede o negócio em Negociação')
              : passoPrevisto
                // negócio de colega: a tarefa é do dono no HubSpot — dizer isso, não "vai para a Agenda"
                ? `${passoPrevisto.texto} ${passoPrevisto.data === hoje ? `hoje${passoPrevisto.hora ? ` às ${passoPrevisto.hora}` : ''}` : `em ${diaMes(passoPrevisto.data)}`} vai para a Agenda ${donoColega ? `de ${donoColega} (dono do negócio)` : ''}`.trim()
                : 'Salva a visita no HubSpot e no Cockpit';

  function escolherComoFoi(id: Ficha['comoFoi']) {
    tocouComoFoi.current = true; setComoFoiAuto(false);
    set({ comoFoi: id, proximo: null, diasReuniao: null, horaReuniao: null, motivoPerdido: null, motivoTexto: '', dataVolta: null, voltaReciclagem: null, motivoReciclagem: '' });
    setOpcao(null); setOutraDataVolta(false); setOutraHora(false); setOutroMotivoRec(false);
    // Maior ralo do funil: visita que não chega em quem decide. Sai com o nome.
    if (id === 'decisor_ausente') setCompletar(true);
  }

  /* A VISITA DE RETORNO (Julyan, 14/10/26): quem decide já é conhecido (do negócio ou de uma
     ficha, nunca só do cadastro) e não é a 1ª visita → o "Como foi" já vem em "Falei com <nome>".
     O executivo troca com um toque se não foi isso. */
  const decisorConhecido = !!sabido?.lido && !!sabido.decisor && sabido.decisorDe !== 'do cadastro';
  useEffect(() => {
    if (!visivel || primeiraVisita || !decisorConhecido || tocouComoFoi.current || f.comoFoi) return;
    set({ comoFoi: 'falou_com_decisor' });
    setComoFoiAuto(true);
  }, [visivel, primeiraVisita, decisorConhecido]); // eslint-disable-line react-hooks/exhaustive-deps

  /* tocou "Apresentei/Fechou/Negociando" antes do negócio carregar: plano e MRR chegam quando ele chega
     (só se a pessoa ainda não escreveu nada) */
  useEffect(() => {
    if (!pedePlano || !sabido?.lido) return;
    if (!f.plano && sabido.plano) set({ plano: sabido.plano });
    if (!f.mrr && sabido.mrr) set({ mrr: sabido.mrr });
  }, [sabido?.lido, pedePlano]); // eslint-disable-line react-hooks/exhaustive-deps

  async function enviar(e: Envio, lista: Resultado[]): Promise<boolean> {
    if (e.rota === 'hubspot-sync') {
      try {
        const { error } = await supabase.functions.invoke('hubspot-sync', { body: e.corpo });
        if (error) throw error;
        lista.push({ rotulo: e.rotulo, estado: 'ok' });
        return true;
      } catch (err) {
        console.warn('[ficha] hubspot-sync', err);
        /* sem sinal: decisor e horário do dono também esperam na fila (antes só o negócio esperava) */
        if (ehErroDeRede(err)) {
          await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: `${e.rotulo} · ${nome}`, payload: { corpo: e.corpo, rota: 'hubspot-sync' } });
          lista.push({ rotulo: e.rotulo, estado: 'fila', detalhe: 'salvo no celular, sobe quando voltar o sinal' });
          return false;
        }
        lista.push({ rotulo: e.rotulo, estado: 'falhou', detalhe: 'não subiu agora, tente de novo' });
        return false;
      }
    }
    try {
      const rp = await negocioAcao(e.corpo);
      if (e.corpo.tipoAcao === 'proximo-passo') passoCriado.current = { id: idDe(rp), jaExistia: !!(rp as { jaExistia?: boolean } | null)?.jaExistia };
      lista.push({ rotulo: e.rotulo, estado: 'ok' });
      return true;
    } catch (err) {
      if (ehErroDeRede(err)) {
        await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: `${e.rotulo} · ${nome}`, payload: { corpo: e.corpo } });
        lista.push({ rotulo: e.rotulo, estado: 'fila', detalhe: 'salvo no celular, sobe quando voltar o sinal' });
      } else {
        lista.push({ rotulo: e.rotulo, estado: 'falhou', detalhe: ehRecusa(err) ? err.message : String((err as Error)?.message ?? err) });
      }
      return false;
    }
  }

  async function executar() {
    const p = pendente.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendente.current = null;
    setFase('enviando');
    const lista: Resultado[] = [];
    /* À PROVA DE FECHAR O APP NO MEIO DO ENVIO (auditoria 03/12/26): com 4G fraco o envio fica pendurado, o
       executivo guarda o celular e o registro da visita sumia sem aviso (o pagehide só cobria os 5 s do
       Desfazer). A linha da ficha entra na fila do aparelho antes de sair, em voo: terminou, sai da fila; o app
       fechou, sobe ao reabrir. O upsert é por acao_id e ignora repetido, então subir duas vezes não duplica. */
    const guardada = p.linha ? p.linha.acao_id : null;
    if (p.linha) {
      await enfileirar({ acaoId: p.linha.acao_id, tipo: 'ficha', rotulo: `Ficha · ${nome}`, payload: p.linha as unknown as Record<string, unknown>,
        naoAntesDe: new Date(Date.now() + 2 * 60_000).toISOString() }).catch(() => undefined);
    }
    if (Object.keys(p.campos).length) {
      try { await onSalvarCadastro(p.campos); lista.push({ rotulo: 'Cadastro do lead', estado: 'ok' }); }
      catch (err) { console.warn('[ficha] cadastro', err); lista.push({ rotulo: 'Cadastro do lead', estado: 'falhou', detalhe: ehErroDeRede(err) ? 'sem sinal: não gravou, edite o lead quando o sinal voltar' : 'não gravou agora, tente de novo' }); }
    }
    if (!dealId && (p.notaSemNegocio || p.passoSemNegocio)) {
      const g = await entrarEmProspeccao(client, eu, donoColega, { reativar });
      if ((g.criado || g.jaTinha) && g.client.id_hubspot) {
        /* jaTinha: o check-in da conta-alvo criou o negócio enquanto a ficha estava aberta; nota e
           passo vão para ele, e a etapa dele (já em Visita) não volta para Prospecção na tela */
        lista.push({ rotulo: g.jaTinha ? 'Negócio no HubSpot' : 'Negócio em Prospecção', estado: 'ok' });
        if (g.criado) onEtapaMudou(ETAPA.prospeccao);
        /* a linha da ficha nasceu sem negócio; o Cockpit liga ficha a negócio por deal_id */
        if (p.linha && !p.linha.deal_id) p.linha = { ...p.linha, deal_id: String(g.client.id_hubspot) };
        void queryClient.invalidateQueries({ queryKey: ['clients'] });
        if (p.notaSemNegocio) {
          try { await negocioAcao({ op: 'nota', dealId: g.client.id_hubspot, texto: p.notaSemNegocio }); lista.push({ rotulo: 'Nota da visita', estado: 'ok' }); }
          catch (err) { lista.push({ rotulo: 'Nota da visita', estado: 'falhou', detalhe: String((err as Error)?.message ?? err) }); }
        }
        if (p.passoSemNegocio) {
          const rot = `Próximo passo em ${String(p.passoSemNegocio.data) === hoje ? 'hoje' : diaMes(String(p.passoSemNegocio.data))}`;
          try { await negocioAcao({ ...p.passoSemNegocio, dealId: g.client.id_hubspot }); lista.push({ rotulo: rot, estado: 'ok' }); }
          catch (err) { lista.push({ rotulo: rot, estado: 'falhou', detalhe: String((err as Error)?.message ?? err) }); }
        }
      } else lista.push({ rotulo: 'Negócio em Prospecção', estado: 'falhou', detalhe: g.aviso ?? 'o HubSpot não criou o negócio' });
    } else if (!dealId) lista.push({ rotulo: 'HubSpot', estado: 'pulado', detalhe: negocioDeFora && client.status === 'cliente' ? 'cliente Takeat: a visita fica registrada no app' : funil.motivo ?? 'este lead ainda não tem negócio no HubSpot' });
    /* os degraus vão em ordem: se um é recusado, os de cima não têm como subir */
    let degrauFalhou = false;
    let degrauNaFila = false;
    let subiuAte: string | null = null;
    for (const e of p.envios) {
      /* sem sinal, a fila sobe em ordem: o degrau de cima entra atrás do de baixo */
      if (e.etapa && degrauNaFila) {
        await enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: `${e.rotulo} · ${nome}`, payload: { corpo: e.corpo } });
        lista.push({ rotulo: e.rotulo, estado: 'fila', detalhe: 'na fila, sobe depois da etapa anterior' });
        subiuAte = e.etapa;
        continue;
      }
      if (e.etapa && degrauFalhou) { lista.push({ rotulo: e.rotulo, estado: 'pulado', detalhe: 'a etapa anterior não subiu' }); continue; }
      const foi = await enviar(e, lista);
      if (foi && e.etapa) { onEtapaMudou(e.etapa); subiuAte = e.etapa; }
      if (!foi && e.etapa) { if (lista[lista.length - 1]?.estado === 'fila') { degrauNaFila = true; subiuAte = e.etapa; } else degrauFalhou = true; }
    }
    /* A TAREFA FECHA SOZINHA (P7): Cheguei + Como foi do mesmo negócio no mesmo dia. Um negócio,
       uma tarefa (a da fila), nunca em lote. Conta como toque no HubSpot, como qualquer conclusão. */
    if (dealId && tarefaDaFila && !declarada && !degrauFalhou) {
      const acaoId = novoAcaoId();
      const b = new Date(Date.now() - 3 * 3600000);
      const hora = `${String(b.getUTCHours()).padStart(2, '0')}:${String(b.getUTCMinutes()).padStart(2, '0')}`;
      const volta = proximoPassoDaFicha(fEf, hoje)?.data ?? null;
      await registrarFeita({ id: null, acaoId, estado: 'pendente', dealId: String(dealId), hora, negocio: tarefaDaFila.negocio, resultado: 'Visita registrada', volta, perdido: null,
        dia: hoje, etapaAnterior: tarefaDaFila.etapaId, tarefaId: tarefaDaFila.tarefaId, origem: 'cheguei', secao: tarefaDaFila.secao });
      try {
        await enviarConclusao({ taskId: tarefaDaFila.tarefaId, nota: null, proximo: null });
        await marcarGravada(acaoId, { proximoId: passoCriado.current?.id ?? null, proximoJaExistia: !!passoCriado.current?.jaExistia, concluiu: true });
        lista.push({ rotulo: `Tarefa da fila concluída sozinha${tarefaDaFila.assunto ? ` · ${tarefaDaFila.assunto}` : ''}`, estado: 'ok' });
        void queryClient.invalidateQueries({ queryKey: ['fila_tarefas'] });
        void queryClient.invalidateQueries({ queryKey: ['fila_feitas'] });
      } catch (err) {
        // a linha do Feito hoje sai (não fica "subindo" para sempre); sem sinal, a conclusão vai para a fila do aparelho
        await apagarPendente(acaoId);
        if (ehErroDeRede(err)) await enfileirar({ acaoId: `tarefa-${tarefaDaFila.tarefaId}-${acaoId}`, tipo: 'tarefa', rotulo: `Tarefa da fila · ${nome}`, payload: { taskId: tarefaDaFila.tarefaId, nota: null, proximo: null } });
        lista.push({ rotulo: 'Tarefa da fila', estado: ehErroDeRede(err) ? 'fila' : 'falhou', detalhe: ehErroDeRede(err) ? 'sobe quando voltar o sinal' : String((err as Error)?.message ?? err) });
      }
    }
    /* o banco diz a etapa que DE FATO subiu (ou entrou na fila), não a que se pretendia */
    if (p.linha) p.linha = { ...p.linha, etapa_depois: subiuAte };
    if (p.foto) {
      try {
        await enviarFoto({
          blob: p.foto, ownerId, dealId, clientId: client.id, tiradaEm: checkinEm,
          lat: client.latitude != null ? Number(client.latitude) : null, lng: client.longitude != null ? Number(client.longitude) : null,
        });
        lista.push({ rotulo: 'Foto da visita · vai para o gestor', estado: 'ok' });
      } catch (err) {
        lista.push({ rotulo: 'Foto da visita', estado: 'falhou', detalhe: String((err as Error)?.message ?? err) });
        // a foto não subiu: a ficha só é "com foto" se a do check-in já tinha subido (auditoria 16/10/26;
        // antes o Cockpit recebia ficha com foto sem foto nenhuma)
        if (p.linha) p.linha = { ...p.linha, com_foto: !!fotoNoCheckin };
      }
    }
    // A ficha no banco (0120): é o que o Cockpit lê para o funil de porta.
    if (p.linha) {
      const r = await gravarFichaNoBanco(p.linha, nome);
      /* gravou (ou o servidor recusou): sai da fila; sem sinal: fica, já com a linha completa e livre para subir */
      if (guardada) {
        if (r === 'fila') await liberar(guardada, p.linha as unknown as Record<string, unknown>).catch(() => undefined);
        else await descartar(guardada).catch(() => undefined);
      }
      lista.push({ rotulo: 'Registro da visita', estado: r, ...(r === 'fila' ? { detalhe: 'salvo no celular, sobe quando voltar o sinal' } : {}) });
    }
    setResultados(lista);
    setFase('salvo');
    if (dealId) onGravou?.(dealId);
  }

  // Página fechando dentro da janela do Desfazer: nada se perde, vai para a fila.
  useEffect(() => {
    const aoSair = () => {
      const p = pendente.current;
      if (!p) return;
      clearTimeout(p.timer);
      pendente.current = null;
      for (const e of p.envios) void enfileirar({ acaoId: novoAcaoId(), tipo: 'negocio', rotulo: `${e.rotulo} · ${nome}`, payload: e.rota ? { corpo: e.corpo, rota: e.rota } : { corpo: e.corpo } });
      if (p.linha) void enfileirar({ acaoId: p.linha.acao_id, tipo: 'ficha', rotulo: `Ficha · ${nome}`, payload: p.linha as unknown as Record<string, unknown> });
    };
    window.addEventListener('pagehide', aoSair);
    return () => window.removeEventListener('pagehide', aoSair);
  }, [nome]);

  function aoSalvar() {
    if (!salvar.pode || fase !== 'form') return;
    /* avisa, não trava: a primeira batida mostra o que falta; a segunda salva assim mesmo */
    if (demoNaoConta && !confirmarSemEtapa) { setConfirmarSemEtapa(true); return; }
    setConfirmarSemEtapa(false);
    const campos: CamposCadastro = {};
    if (!temTelefone && f.telefone.trim()) campos.telefone = f.telefone.trim();
    const envios: Envio[] = [];
    const passo = proximoPassoDaFicha(fEf, hoje);
    /* sem negócio: "Sem interesse" não cria negócio só para perdê-lo (inflaria o funil); o resto nasce em
       Prospecção e o próximo passo vira tarefa no negócio novo (todo lead com próximo passo, 16/10/26) */
    const criaNegocio = !dealId && funil.criar && vaiProFunil && f.proximo !== 'sem_interesse' && f.proximo !== 'reciclagem';
    setPassoSalvo(passo ? { data: passo.data, texto: passo.texto, virouTarefa: !!dealId || criaNegocio } : null);
    if (dealId) {
      envios.push({ corpo: { op: 'nota', dealId, texto: notaDaVisita(fEf, { cliente: nome, ocorridoEm: checkinEm, hoje }) }, rotulo: 'Nota da visita' });
      /* A ETAPA VAI ANTES DA TAREFA: a nota do próximo passo grava sistema e dor de novo
         (qualificacao) e não pode chegar antes do degrau que os exige */
      plano.vai.forEach((d, i) => {
        const esperada = i === 0 ? etapaReal : plano.vai[i - 1].etapa;
        envios.push({ corpo: { op: 'mudar-etapa', dealId, novaEtapa: d.etapa, propriedades: d.propriedades, ...(d.gargaloOutro ? { gargaloOutro: d.gargaloOutro } : {}), ...(esperada ? { etapaEsperada: esperada } : {}) }, rotulo: `Etapa → ${ROTULO_ETAPA[d.etapa]}`, etapa: d.etapa });
      });
      if (passo) {
        const qualificacao: Record<string, string> = {};
        if (f.sistema.trim()) qualificacao.nomeDoSistema = sistemaParaGravar(f.sistema);
        // só a dor da lista: a "Outra" vai na nota (o servidor recusa gargalo fora do enum)
        if (f.dor) qualificacao.gargalo = f.dor;
        envios.push({
          corpo: {
            op: 'nota', tipoAcao: 'proximo-passo', dealId, texto: passo.texto, data: passo.data, tipo: passo.tipo,
            ...(passo.hora ? { hora: passo.hora } : {}),
            ...(Object.keys(qualificacao).length ? { qualificacao } : {}),
          },
          rotulo: `${passo.tipo === 'reuniao' ? 'Reunião' : 'Próximo passo'} em ${passo.data === hoje ? 'hoje' : diaMes(passo.data)}`,
        });
      }
      /* quem decide vira contato do negócio quando o nome ou o papel foi dito agora (a rota
         acha o contato pelo nome e só atualiza o papel: não duplica) */
      /* o horário do dono dito agora vai ao negócio (só as 4 faixas: a propriedade é lista fechada).
         Em Ag. Pagamento não se manda: o servidor recusa e a recusa viraria "Falhou" na tela. */
      const hsHorario = pedeHorario ? horarioParaHubspot(f) : null;
      if (hsHorario && etapaReal !== ETAPA.pagamento && hsHorario !== String(sabido?.negocio?.melhor_horario_do_decisor ?? '')) {
        envios.push({ rota: 'hubspot-sync', corpo: { type: 'qualificar', id_hubspot: dealId, propriedades: { melhor_horario_do_decisor: hsHorario } }, rotulo: 'Horário do dono no negócio' });
      }
      if (f.decisor.trim() || (f.papel && decisorEf)) {
        envios.push({
          rota: 'hubspot-sync',
          // Sem celular: o telefone da ficha é o da CASA, não o de quem decide (auditoria 26/09).
          corpo: { type: 'decisor', id_hubspot: dealId, nome: decisorEf, papel: papelParaHubspot(papelEf), owner_id: client.vendedor_id_hubspot ?? undefined },
          rotulo: 'Quem decide no negócio',
        });
      }
    }
    /* a linha do banco leva o que foi DITO nesta visita (sistema e dor que já se sabiam não viram
       "da ficha de hoje"). Quem decide é exceção: "Falei com quem decide" CONFIRMA a pessoa, e o
       Cockpit mede "ficha com decisor" por essa coluna */
    /* o horário do dono também: na volta, o que já se sabia e ficou na tela foi CONFIRMADO, e o aviso
       das 8h lê o horário da última ficha (voltas_de) */
    const linha = linhaDaFicha(f.comoFoi === 'falou_com_decisor' && decisorEf ? { ...f, decisor: decisorEf, papel: fEf.papel, papelOutro: fEf.papelOutro }
      : pedeHorario ? { ...f, horario: fEf.horario, horarioOutro: fEf.horarioOutro } : f, {
      ownerId, clientId: client.id ?? null, dealId, ocorridoEm: checkinEm, declarada,
      etapaAntes: etapaReal ?? null, etapaDepois: ultimo,
      comFoto: !!fotoProva || fotoNoCheckin, bairro: client.bairro, cidade: client.cidade, hoje,
    });
    const notaSemNegocio = criaNegocio ? notaDaVisita(fEf, { cliente: nome, ocorridoEm: checkinEm, hoje }) : null;
    const passoSemNegocio = criaNegocio && passo ? { op: 'nota', tipoAcao: 'proximo-passo', texto: passo.texto, data: passo.data, tipo: passo.tipo, ...(passo.hora ? { hora: passo.hora } : {}) } : null;
    pendente.current = { campos, envios, foto: fotoProva, linha, notaSemNegocio, passoSemNegocio, timer: setTimeout(() => { void executar(); }, JANELA_DESFAZER_MS) };
    setFase('desfazer');
    /* ENTRE PORTAS (2.7): avisa que o desfecho foi dado. É o gatilho da ligação que cabe no
       caminho — ele acabou de registrar a visita, está de pé na rua e ainda não andou. Avisa
       aqui, na intenção de salvar, e não no `executar`: durante os 5 s do Desfazer ele já está
       guardando o celular, e a sugestão chega atrasada se esperar. Desfazer fecha a ficha de
       qualquer jeito, e aí o bloco some junto. */
    /* Hoje v3 (01/11/26): vai junto o que foi salvo, para o toast pós-ficha do mapa ("Passo em sex 13 ·
       salvo no HubSpot" ou "ficou sem próximo passo" com os chips de 1 toque) */
    onSalvouDesfecho?.({ dealId, passoEm: passo ? passo.data : null, semInteresse: f.proximo === 'sem_interesse' });
  }

  function desfazer() {
    const p = pendente.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendente.current = null;
    setFase('form');
  }

  function fechar() {
    /* Fechar com o desfecho marcado e não salvo descartava tudo em silêncio (auditoria de
       03/10/26). O primeiro toque avisa; o segundo fecha. Avisar, não travar. */
    if (fase === 'form' && (f.comoFoi || f.proximo) && !confirmarSaida) { setConfirmarSaida(true); return; }
    setConfirmarSaida(false);
    // Fechar dentro da janela do Desfazer não cancela: manda na hora.
    if (pendente.current) void executar();
    onFechar();
  }

  /* o toque num chip fecha o teclado na hora: com ele aberto no iPhone, o toque seguinte caía deslocado */
  const fecharTeclado = () => { try { const el = document.activeElement as HTMLElement | null; if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.blur(); } catch { /* fora do navegador */ } };
  const chip = (chave: string, rotulo: string, ativo: boolean, aoTocar: () => void) => (
    <Pressable key={chave} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={() => { fecharTeclado(); aoTocar(); }}
      style={[s.chip, ativo && s.opcaoAtiva]}>
      <Text style={[s.chipTexto, ativo && s.opcaoAtivaTexto]}>{rotulo}</Text>
    </Pressable>
  );
  /* opção que ainda não vale: aparece apagada, com o porquê embaixo; tocar explica */
  const chipDesligado = (chave: string, rotulo: string, sub: string, aoTocar: () => void) => (
    <Pressable key={chave} accessibilityRole="button" accessibilityState={{ disabled: true }} onPress={aoTocar} style={[s.chip, s.chipDesligado]}>
      <Text style={[s.chipTexto, s.chipTextoDesligado]}>{rotulo}</Text>
      <Text style={s.chipSubDesligado}>{sub}</Text>
    </Pressable>
  );
  const marca = (k: OndeFalta) => ({ ref: (n: View | null) => { nos.current[k] = n; } });
  const opcaoGrade = (chave: string, rotulo: string, ativo: boolean, aoTocar: () => void, sub?: string) => (
    <Pressable key={chave} accessibilityRole="button" accessibilityState={{ selected: ativo }} onPress={aoTocar}
      style={[s.opcao, sub ? s.opcaoGrande : null, ativo && s.opcaoAtiva]}>
      <Text style={[s.opcaoTexto, ativo && s.opcaoAtivaTexto]} numberOfLines={2}>{rotulo}</Text>
      {!!sub && <Text style={[s.opcaoSub, ativo && s.opcaoAtivaTexto]} numberOfLines={1}>{sub}</Text>}
    </Pressable>
  );
  /* A LINHA DE FATO: rótulo · valor · de onde veio · corrigir (handoff A4) */
  const fato = (campo: Campo, rotulo: string, valor: string, origem: string, extra?: React.ReactNode) => (
    <View key={campo} style={s.fato}>
      <View style={s.fatoLinha}>
        <Text style={s.fatoRotulo}>{rotulo}</Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.fatoValor} numberOfLines={1}>{valor}</Text>
          {!!origem && <Text style={s.fatoOrigem}>{origem}</Text>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Corrigir ${rotulo}`} onPress={() => setCorrigindo((c) => ({ ...c, [campo]: true }))} style={s.corrigir}>
          <Text style={s.corrigirTexto}>corrigir</Text>
        </Pressable>
      </View>
      {extra}
    </View>
  );
  const papelSeg = (
    <View style={s.segmento}>
      {(['Dono', 'Gerente'] as const).map((p) => (
        <Pressable key={p} accessibilityRole="button" accessibilityState={{ selected: papelEf === p }} onPress={() => set({ papel: f.papel === p ? null : p })}
          style={[s.segItem, papelEf === p && s.segItemAtivo]}>
          <Text style={[s.segTexto, papelEf === p && s.opcaoAtivaTexto]}>{p}</Text>
        </Pressable>
      ))}
    </View>
  );
  const editorSistema = (
    <>
      <View style={s.chips}>
        {SISTEMAS.map((sis) => chip(sis, sis, sis === 'Outro' ? outroSistema : !outroSistema && f.sistema === sis, () => {
          if (sis === 'Outro') { setOutroSistema(true); set({ sistema: '' }); return; }
          setOutroSistema(false); set({ sistema: f.sistema === sis ? '' : sis });
        }))}
      </View>
      {outroSistema && (
        <TextInput style={s.campo} value={f.sistema} onChangeText={(v) => set({ sistema: v })} placeholder="Qual sistema? (ou caderno)" placeholderTextColor="#8B919C" maxLength={120} />
      )}
    </>
  );
  const editorDor = (
    <>
      <View style={s.chips}>
        {GARGALOS.map((g) => chip(g, g, f.dor === g, () => set({ dor: f.dor === g ? null : g, dorOutra: null })))}
        {chip(GARGALO_OUTRA, GARGALO_OUTRA, f.dorOutra != null, () => set({ dor: null, dorOutra: f.dorOutra != null ? null : '' }))}
      </View>
      {f.dorOutra != null && (
        <TextInput style={s.campo} value={f.dorOutra} onChangeText={(v) => set({ dorOutra: v })} placeholder="Qual é a dor?" placeholderTextColor="#8B919C" maxLength={200} />
      )}
    </>
  );
  const editorCelular = (
    <TextInput style={s.campo} value={f.telefone} onChangeText={(v) => set({ telefone: v })} placeholder="(27) 99999-9999" placeholderTextColor="#8B919C" keyboardType="phone-pad" />
  );
  const editorDecisor = (
    <>
      <TextInput style={s.campo} value={f.decisor} onChangeText={(v) => set({ decisor: v })} placeholder="Nome de quem decide" placeholderTextColor="#8B919C" autoComplete="off" textContentType="none" returnKeyType="done" blurOnSubmit />
      {papelSeg}
    </>
  );
  /* um campo: fato quando já se sabe (e não está corrigindo), editor quando falta */
  const campoDe = (campo: Campo, rotulo: string, valor: string, origem: string, editor: React.ReactNode, extraFato?: React.ReactNode) => (
    /* A LETRA QUE PULAVA (Julyan, 03/11/26: 'quando colocam o nome do dono, a letra já pula pra outra tela'): o campo
       virava fato assim que o valor deixava de ser vazio — a 1ª letra digitada em Quem decide (e o 1º número do
       Celular) desmontava o campo no meio da digitação. Digitado, o campo continua editor, como sistema e dor. */
    valor && !corrigindo[campo] && !(campo === 'decisor' && f.decisor) && !(campo === 'celular' && f.telefone) && !(campo === 'sistema' && (f.sistema || outroSistema)) && !(campo === 'dor' && (f.dor || f.dorOutra != null))
      ? fato(campo, rotulo, campo === 'sistema' ? nomeDoSistema(valor) : valor, origem, extraFato)
      : (
        <View key={campo} style={{ gap: 8 }}>
          <Text style={s.rotulo}>{rotulo}</Text>
          {editor}
        </View>
      )
  );
  const problemas = resultados.filter((r) => r.estado !== 'ok');
  const sabidoDe = (campo: Campo) => (campo === 'decisor' ? (f.decisor.trim() ? 'dito agora' : sabido?.decisorDe ?? '')
    : campo === 'celular' ? (f.telefone.trim() ? 'dito agora' : sabido?.celularDe ?? '')
      : campo === 'dor' ? (dorDigitada ? 'dito agora' : sabido?.dorDe ?? '')
        : (f.sistema.trim() ? 'dito agora' : sabido?.sistemaDe ?? ''));
  /* "Apresentei agora": o que falta para passar por Decisor aparece no topo, só o que falta */
  const faltaDecisor = pedePlano && plano.paraEm === ETAPA.decisor ? plano.falta : [];
  const mostrarNoTopo = [
    ...((faltaDecisor.includes('nome_do_sistema') || ((!!f.sistema || outroSistema) && !sabido?.sistema)) ? ['nome_do_sistema'] : []),
    ...((faltaDecisor.includes('gargalo_operacional') || ((!!f.dor || f.dorOutra != null) && !sabido?.dor)) ? ['gargalo_operacional'] : []),
    ...((faltaDecisor.includes('celular') || (!!f.telefone && !sabido?.celular)) ? ['celular'] : []),
  ];
  /* "Falei com a Marta (dono)": o nome de quem decide quando já se sabe */
  const primeiroNome = (sabido?.decisor ?? '').trim().split(/\s+/)[0] ?? '';
  const rotuloFalei = decisorConhecido && primeiroNome ? `Falei com ${primeiroNome}${sabido?.papel ? ` (${sabido.papel.toLowerCase()})` : ''}` : null;
  const rotuloDe = (id: string, padrao: string) => (id === 'falou_com_decisor' && rotuloFalei ? rotuloFalei : padrao);
  const rotuloComoFoi = rotuloDe(f.comoFoi ?? '', COMO_FOI.find((c) => c.id === f.comoFoi)?.rotulo ?? '');
  /* O BOTÃO DIZ O QUE FALTA (29/10/26, "toda visita tem que ter um próximo passo"). Enquanto
     falta, ele é o lembrete — desligado, com a falta escrita nele. Completo, diz para onde a
     etapa vai. */
  const textoSalvar = !salvar.pode ? (ondeFalta(f) ? faltaRotulo(ondeFalta(f) as OndeFalta, f.proximo) : salvar.texto) : vaiAoAlvo && alvoFinal ? `Salvar · vai a ${ROTULO_ETAPA[alvoFinal]}` : demoNaoConta ? (confirmarSemEtapa ? 'Salvar mesmo assim' : 'Salvar · a etapa não muda') : 'Salvar visita';
  /* A LEGENDA SOB O BOTÃO: o executivo precisa saber que a visita já está contada ANTES de ele
     responder qualquer coisa — é isso que tira a pressa de quem acabou de bater o Cheguei. O
     que ela NÃO diz mais é que dá para sair em branco: não dá. */
  const horaDoCheckin = (() => {
    const d = new Date(checkinEm);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  })();

  function irAoQueFalta() {
    const falta = ondeFalta(f);
    if (!falta) return;
    /* "o que pesou" mora no bloco do motivo da perda */
    const onde: OndeFalta = falta === 'texto' ? 'motivo' : falta;
    const no = nos.current[onde] as { scrollIntoView?: (o: object) => void } | null | undefined;
    if (no?.scrollIntoView) no.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else rolagem.current?.scrollTo({ y: 0, animated: true });
    setDestaque(onde);
    setTimeout(() => setDestaque((d) => (d === onde ? null : d)), 1600);
  }
  /* para onde o negócio vai: o último degrau que sobe, ou fica onde está */
  const destinoEtapa = ultimo ?? etapaReal ?? null;
  const destinoTexto = ultimo ? `Vai para ${ROTULO_ETAPA[ultimo]}` : etapaReal ? `Fica em ${ROTULO_ETAPA[etapaReal] ?? 'na etapa'}` : 'A visita grava no app';
  const linhaDoPasso = passoPrevisto
    ? `Próximo passo: ${passoPrevisto.texto} · ${passoPrevisto.data === hoje ? 'hoje' : diaMes(passoPrevisto.data)}${passoPrevisto.hora ? ` às ${passoPrevisto.hora}` : ''}`
    : f.proximo === 'sem_interesse' ? 'Perdido não tem próximo passo' : null;

  return (
    <Modal visible={visivel} transparent animationType="slide" onRequestClose={fechar}>
      <View style={s.fundo}>
        <View style={[s.folha, fase !== 'form' && s.folhaSalvo]}>
          <View style={s.alca}><View style={s.alcaBarra} /></View>

          {fase === 'form' ? (
            <>
              <View style={s.topo}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.titulo}>{apresentei ? 'Apresentei agora' : 'Registrar visita'}</Text>
                  <Text style={s.subtitulo} numberOfLines={2}>
                    {apresentei && etapaReal ? `${nome} · ${ROTULO_ETAPA[etapaReal] ?? ''} → Demo/Proposta` : `${nome} · toque ${toque} de 3`}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Corrigir o nome da loja e do contato"
                  onPress={() => { setRascunhoLoja(lojaAtual); setRascunhoContato(contatoAtual); setErroNomes(''); setEditandoNomes((x) => !x); }}
                  style={[s.lapis, editandoNomes && s.lapisAceso]}>
                  <SiLapis width={18} height={18} fill={editandoNomes ? 'var(--text)' : 'var(--text-muted)'} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={fechar} style={s.fechar}>
                  <SiClose width={20} height={20} fill="var(--text-muted)" />
                </Pressable>
              </View>
              <ScrollView ref={rolagem} contentContainerStyle={s.corpo} keyboardShouldPersistTaps="handled">
                {!!avisoAntes && <Text style={s.aviso}>{avisoAntes}</Text>}
                {editandoNomes && (
                  <View style={s.nomes}>
                    <Text style={s.nomesRotulo}>QUEM É QUEM AQUI</Text>
                    {/* O conserto de um toque vem PRIMEIRO, porque é o erro que acontece. */}
                    <Pressable accessibilityRole="button"
                      accessibilityLabel={`Trocar: a loja passa a ser ${rascunhoContato || 'o contato'} e o contato, ${rascunhoLoja || 'a loja'}`}
                      onPress={() => { setRascunhoLoja(rascunhoContato); setRascunhoContato(rascunhoLoja); }}
                      style={s.trocar}>
                      <Text style={s.trocarTexto}>Estão trocados · inverter os dois</Text>
                    </Pressable>
                    <Text style={s.nomesCampo}>Loja</Text>
                    <TextInput style={s.nomesInput} value={rascunhoLoja} onChangeText={setRascunhoLoja}
                      placeholder="Nome do restaurante" placeholderTextColor="var(--text-faint)" />
                    <Text style={s.nomesCampo}>Contato</Text>
                    <TextInput style={s.nomesInput} value={rascunhoContato} onChangeText={setRascunhoContato}
                      placeholder="Nome da pessoa" placeholderTextColor="var(--text-faint)" />
                    {!!erroNomes && <Text style={s.nomesErro}>{erroNomes}</Text>}
                    <View style={s.nomesBotoes}>
                      <Pressable accessibilityRole="button" onPress={() => setEditandoNomes(false)} style={s.nomesCancelar}>
                        <Text style={s.nomesCancelarTexto}>Deixa como está</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" disabled={salvandoNomes}
                        onPress={async () => {
                          const loja = rascunhoLoja.trim();
                          const contato = rascunhoContato.trim();
                          /* Sem loja o pino perde o nome no mapa: aviso em vez de gravar vazio. */
                          if (!loja && !contato) { setErroNomes('Escreva ao menos o nome da loja.'); return; }
                          setSalvandoNomes(true); setErroNomes('');
                          try {
                            await onSalvarCadastro({ empresa: loja, nome: contato || loja });
                            setNomesLocais({ empresa: loja, contato: contato || loja });
                            setEditandoNomes(false);
                          } catch (e) {
                            setErroNomes('Não consegui gravar agora. Tente de novo em instantes.');
                          } finally { setSalvandoNomes(false); }
                        }}
                        style={[s.nomesSalvar, salvandoNomes && s.nomesSalvando]}>
                        <Text style={s.nomesSalvarTexto}>{salvandoNomes ? 'Gravando…' : 'Gravar'}</Text>
                      </Pressable>
                    </View>
                    <Text style={s.nomesNota}>Corrige também no HubSpot.</Text>
                  </View>
                )}
                {!f.comoFoi && (
                  <View style={[s.gps, declarada && s.gpsDeclarada]}>
                    <Text style={[s.gpsTexto, declarada && s.gpsDeclaradaTexto]}>{declarada ? 'Visita declarada · o gestor vê que foi sem GPS' : 'GPS confere · check-in feito'}</Text>
                  </View>
                )}

                {/* 1 · COMO FOI: respondido, vira uma linha com "trocar" (uma decisão por tela) */}
                {f.comoFoi ? (
                  <View style={s.respondido}>
                    <Text style={s.respondidoRotulo}>1 · COMO FOI</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.respondidoValor} numberOfLines={2}>{rotuloComoFoi}</Text>
                      {comoFoiAuto && <Text style={s.fatoOrigem}>marcado pela última visita · troque se não foi</Text>}
                    </View>
                    <Pressable accessibilityRole="button" onPress={() => escolherComoFoi(null)} style={s.corrigir}>
                      <Text style={s.corrigirTexto}>trocar</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View {...marca('comoFoi')} style={[s.secaoBloco, destaque === 'comoFoi' && s.destaque]}>
                    <Text style={s.secao}>1 · COMO FOI?</Text>
                    <View style={s.grade}>{COMO_FOI.map((c) => opcaoGrade(c.id, rotuloDe(c.id, c.rotulo), false, () => escolherComoFoi(c.id), c.sub))}</View>
                  </View>
                )}

                {/* "Apresentei agora" abre no lugar do resto: a grade vira uma linha com "trocar" */}
                {apresentei && (
                  <View style={s.respondido}>
                    <Text style={s.respondidoRotulo}>2 · E AGORA</Text>
                    <Text style={s.respondidoValor} numberOfLines={1}>Apresentei agora</Text>
                    <Pressable accessibilityRole="button" onPress={() => { setOpcao(null); set({ proximo: null }); }} style={s.corrigir}>
                      <Text style={s.corrigirTexto}>trocar</Text>
                    </Pressable>
                  </View>
                )}
                {!!f.comoFoi && !apresentei && (
                  <View {...marca('agora')} style={[s.secaoBloco, destaque === 'agora' && s.destaque]}>
                    {terceira && (
                      <Text style={s.aviso} accessibilityLiveRegion="polite">{`Visita ${visitas} sem falar com quem decide. Escolha como seguir.`}</Text>
                    )}
                    <Text style={s.secao}>2 · E AGORA?</Text>
                    <View style={s.grade}>
                      {opcoesAgora(f.comoFoi, etapaReal, terceira).map((o) => opcaoGrade(o.id, o.rotulo, opcao === o.id, () => {
                        setOpcao(o.id);
                        setOutraHora(false);
                        setOutroMotivoRec(false);
                        if (o.proximo === 'apresentei' || PROXIMOS_PARA_NEGOCIACAO.includes(o.proximo)) set({ plano: f.plano || sabido?.plano || '', mrr: f.mrr || sabido?.mrr || '' });
                        set({
                          /* "Fechou de vez" já diz o motivo: Outros, com o texto (o HubSpot não tem "Estabelecimento fechou") */
                          proximo: o.proximo, diasReuniao: o.dias ?? null, horaReuniao: null,
                          motivoPerdido: o.id === ID_FECHOU_DE_VEZ ? 'Outros' : o.proximo === 'sem_interesse' ? (f.motivoPerdido === 'Outros' && f.motivoTexto === TEXTO_FECHOU_DE_VEZ ? null : f.motivoPerdido) : null,
                          ...(o.id === ID_FECHOU_DE_VEZ ? { motivoTexto: TEXTO_FECHOU_DE_VEZ } : f.motivoTexto === TEXTO_FECHOU_DE_VEZ ? { motivoTexto: '' } : {}),
                          /* "Voltar amanhã" já diz o dia; as outras voltas esperam o executivo escolher */
                          dataVolta: o.proximo === 'voltar_amanha' ? proximoDiaUtil(hoje, 1) : (ehVolta(o.proximo) ? f.dataVolta : null),
                          /* Reciclagem: 30 dias já vem marcado; na terceira visita o motivo também */
                          voltaReciclagem: o.proximo === 'reciclagem' ? (f.voltaReciclagem ?? 30) : null,
                          motivoReciclagem: o.proximo === 'reciclagem' ? (f.motivoReciclagem || (terceira ? MOTIVO_RECICLAGEM_TERCEIRA : f.comoFoi === 'sem_interesse' ? MOTIVO_RECICLAGEM_BARRADO : '')) : '',
                        });
                        if (o.proximo === 'voltar_amanha') setOutraDataVolta(false);
                      }, o.sub))}
                    </View>
                  </View>
                )}

                {/* REUNIÃO HOJE: só a hora, numa linha de chips logo abaixo */}
                {f.proximo === 'reuniao' && f.diasReuniao === 0 && (
                  <View {...marca('hora')} style={[s.secaoBloco, destaque === 'hora' && s.destaque]}>
                    <Text style={s.secao}>QUE HORAS?</Text>
                    <View style={s.chips}>
                      {HORAS_REUNIAO_HOJE.filter((h) => Number(h.slice(0, 2)) > new Date(Date.now() - 3 * 3600000).getUTCHours()).map((h) => chip(h, h.replace(':00', 'h'), !outraHora && f.horaReuniao === h, () => { setOutraHora(false); set({ horaReuniao: h }); }))}
                      {chip('hora-outra', 'outra', outraHora, () => { setOutraHora(true); set({ horaReuniao: horaLivre(horaTexto) }); })}
                    </View>
                    {outraHora && (
                      <TextInput style={s.campo} value={horaTexto} inputMode="numeric" placeholder="ex.: 18h30" placeholderTextColor="#8B919C" maxLength={6}
                        onChangeText={(v) => { setHoraTexto(v); const h = horaLivre(v); set({ horaReuniao: h && h > agoraHHMM() ? h : null }); }} />
                    )}
                  </View>
                )}

                {/* APRESENTEI AGORA / FECHOU / NEGOCIANDO: o que falta de Decisor (só o que falta), plano, MRR */}
                {pedePlano && (
                  <>
                    {/* o campo escolhido agora continua na tela (para ver e trocar); some só o que já se sabia */}
                    {!!dealId && degraus.includes(ETAPA.decisor) && (mostrarNoTopo.length ? (
                      <View style={faltaDecisor.length ? s.blocoFalta : s.blocoFaltaOk}>
                        <Text style={s.blocoFaltaTitulo}>{faltaDecisor.length
                          ? `Para passar por Decisor falta só · ${juntar(faltaDecisor.map((k) => ROTULO_PROP[k] ?? k))}`
                          : 'Decisor pronto · confira o que você escolheu'}</Text>
                        {mostrarNoTopo.includes('nome_do_sistema') && editorSistema}
                        {mostrarNoTopo.includes('gargalo_operacional') && editorDor}
                        {mostrarNoTopo.includes('celular') && editorCelular}
                      </View>
                    ) : (
                      <View style={s.blocoOk}>
                        <View style={s.okCheck}><SiCheck width={14} height={14} fill="#FFFFFF" /></View>
                        <Text style={s.blocoOkTexto}>Decisor pronto · celular, dor e sistema ok</Text>
                      </View>
                    ))}
                    <Text style={s.rotulo}>{`Plano apresentado${sabido?.plano && !f.plano ? ' · do negócio' : ''}`}</Text>
                    <View style={s.chips}>
                      {(PICKLIST.plano_apresentado ?? []).map((p) => chip(p, p, planoEf === p, () => set({ plano: p })))}
                    </View>
                    <Text style={s.rotulo}>{`MRR mensal (R$)${sabido?.mrr && !f.mrr ? ' · do negócio' : ''}`}</Text>
                    <TextInput style={[s.campo, !mrrEf && s.campoFoco]} value={f.mrr} onChangeText={(v) => set({ mrr: v })}
                      placeholder="R$ por mês" placeholderTextColor="#8B919C" keyboardType="decimal-pad" />
                    {apresentei && (
                      <View style={s.fatoLinha}>
                        <Text style={s.fatoRotulo}>Reunião</Text>
                        <Text style={[s.fatoValor, { flex: 1 }]}>{`Hoje, ${diaMes(hoje)} · agora`}</Text>
                      </View>
                    )}
                    {!dealId && <Text style={s.ajuda}>{funil.criar && vaiProFunil ? 'Sem negócio no HubSpot: ele nasce em Prospecção ao salvar; a etapa sobe depois, no negócio.' : negocioDeFora && client.status === 'cliente' ? 'Cliente Takeat: a visita grava no app; o negócio dele é do Onboarding/Sucesso, fora do funil do Field.' : 'Sem negócio no HubSpot: a visita grava, a etapa fica para quando ele existir.'}</Text>}
                  </>
                )}

                {ehVolta(f.proximo) && (
                  <View {...marca('dia')} style={[s.secaoBloco, destaque === 'dia' && s.destaque]}>
                    <Text style={s.secao}>{f.proximo === 'retorno' || f.proximo === 'negociando' ? 'QUANDO É O RETORNO?' : 'QUANDO VOLTAR?'}</Text>
                    <View style={s.chips}>
                      {DIAS_VOLTA.map((d) => {
                        const dia = proximoDiaUtil(hoje, d.dias);
                        return chip('volta' + d.dias, d.rotulo, !outraDataVolta && f.dataVolta === dia, () => { setOutraDataVolta(false); set({ dataVolta: dia }); });
                      })}
                      {chip('volta-outro', 'Outro dia', outraDataVolta, () => { setOutraDataVolta(true); set({ dataVolta: null }); })}
                    </View>
                    {outraDataVolta && (
                      <CampoData valor={f.dataVolta ?? ''} minimo={hoje} rotulo="Dia da volta"
                        aoMudar={(v) => set({ dataVolta: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null })} />
                    )}
                    {!!f.dataVolta && (
                      <Text style={[s.ajuda, { textAlign: 'center' }]}>
                        {`Volta em ${diaMes(f.dataVolta)} (${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(`${f.dataVolta}T12:00:00Z`).getUTCDay()]})`
                          + ([0, 6].includes(new Date(`${f.dataVolta}T12:00:00Z`).getUTCDay()) ? ' · cai no fim de semana' : '')}
                      </Text>
                    )}
                  </View>
                )}
                {pedeHorario && (
                  <>
                    <Text style={s.secao}>QUE HORAS O DONO ESTÁ?</Text>
                    <View style={s.chips}>
                      {HORARIOS.map((h) => chip('hora-' + h.valor, h.rotulo, fEf.horario === h.valor, () => set(f.horario === h.valor ? { horario: null, horarioOutro: '' } : { horario: h.valor as Ficha['horario'], horarioOutro: h.valor === 'outro' ? fEf.horarioOutro : '' })))}
                    </View>
                    {f.horario === 'outro' && (
                      <TextInput style={s.campo} value={f.horarioOutro} onChangeText={(v) => set({ horarioOutro: v })} maxLength={80}
                        placeholder="Ex.: só sábado de manhã" placeholderTextColor="#8B919C" />
                    )}
                    <Text style={[s.ajuda, !horarioEf && s.completarAlerta]}>
                      {horarioEf
                        ? (f.horario ? 'Vai no próximo passo e no aviso do dia da volta.' : 'Já anotado em outra visita · toque para trocar.')
                        : 'Pergunte a quem atendeu. Sem o horário, a volta é no escuro.'}
                    </Text>
                  </>
                )}
                {regras.map((t) => <Text key={t} style={s.aviso} accessibilityLiveRegion="polite">{t}</Text>)}
                {f.proximo === 'sem_interesse' && (
                  <View {...marca('motivo')} style={[s.secaoBloco, (destaque === 'motivo' || destaque === 'texto') && s.destaque]}>
                    <Text style={s.secao}>MOTIVO DA PERDA</Text>
                    <View style={s.chips}>{MOTIVOS_PERDIDO.map((m) => (m.valor === 'Sem retorno' && !semRetornoLiberado
                      ? chipDesligado(m.valor, m.rotulo, 'pede 3 tentativas', () => setAvisoSemRetorno(true))
                      : chip(m.valor, m.rotulo, f.motivoPerdido === m.valor, () => { setAvisoSemRetorno(false); set({ motivoPerdido: m.valor }); })))}</View>
                    {avisoSemRetorno && <Text style={s.ajuda}>Sem retorno só depois de 3 tentativas em dias diferentes.</Text>}
                    {!!f.motivoPerdido && !!AJUDA_MOTIVO[f.motivoPerdido ?? ''] && <Text style={s.ajuda}>{AJUDA_MOTIVO[f.motivoPerdido ?? '']}</Text>}
                    {/* "O que pesou" (14/10/26): para todo motivo; obrigatório só nos que não se explicam sozinhos */}
                    {!!f.motivoPerdido && (
                      <TextInput style={s.campo} value={f.motivoTexto} onChangeText={(v) => set({ motivoTexto: v })} maxLength={MAX_O_QUE_PESOU}
                        placeholder={MOTIVOS_QUE_EXIGEM_TEXTO.includes(f.motivoPerdido ?? '') ? 'O que pesou (obrigatório)' : 'O que pesou (opcional)'} placeholderTextColor="#8B919C" />
                    )}
                  </View>
                )}

                {/* SEM INTERESSE AGORA → RECICLAGEM (handoff 3.6): volta em 30/60/90 dias (30 marcado) e o motivo */}
                {f.proximo === 'reciclagem' && (
                  <>
                    <View {...marca('volta')} style={[s.secaoBloco, destaque === 'volta' && s.destaque]}>
                      <Text style={s.secao}>VOLTA QUANDO?</Text>
                      <View style={s.chips}>
                        {VOLTAS_RECICLAGEM.map((d) => chip('rec' + d, `${d} dias · volta ${diaMes(dataDaVolta(hoje, d))}`, f.voltaReciclagem === d, () => set({ voltaReciclagem: d })))}
                      </View>
                    </View>
                    <View {...marca('motivo')} style={[s.secaoBloco, destaque === 'motivo' && s.destaque]}>
                      <Text style={s.secao}>POR QUE AGORA NÃO?</Text>
                      <View style={s.chips}>
                        {terceira && chip('rec-terceira', MOTIVO_RECICLAGEM_TERCEIRA, !outroMotivoRec && f.motivoReciclagem === MOTIVO_RECICLAGEM_TERCEIRA, () => { setOutroMotivoRec(false); set({ motivoReciclagem: MOTIVO_RECICLAGEM_TERCEIRA }); })}
                        {f.comoFoi === 'sem_interesse' && !terceira && chip('rec-barrado', MOTIVO_RECICLAGEM_BARRADO, !outroMotivoRec && f.motivoReciclagem === MOTIVO_RECICLAGEM_BARRADO, () => { setOutroMotivoRec(false); set({ motivoReciclagem: MOTIVO_RECICLAGEM_BARRADO }); })}
                        {MOTIVOS_RECICLAGEM.map((m) => chip('recm-' + m, m, !outroMotivoRec && f.motivoReciclagem === m, () => { setOutroMotivoRec(false); set({ motivoReciclagem: m }); }))}
                        {chip('recm-outro', 'Outro', outroMotivoRec, () => { setOutroMotivoRec(true); set({ motivoReciclagem: '' }); })}
                      </View>
                      {outroMotivoRec && (
                        <TextInput style={s.campo} value={f.motivoReciclagem} onChangeText={(v) => set({ motivoReciclagem: v })} maxLength={MAX_O_QUE_PESOU}
                          placeholder="Qual o motivo?" placeholderTextColor="#8B919C" />
                      )}
                      <Text style={s.ajuda}>{dealId
                        ? 'O negócio vai para Reciclagem e volta para você na data, com o passo "Retomar contato".'
                        : 'Sem negócio no HubSpot: a visita grava no app e nada nasce só para ir à Reciclagem.'}</Text>
                    </View>
                  </>
                )}

                {/* A CAIXA DA ETAPA: diz para onde vai, ou o que falta — nunca bloqueia o Salvar */}
                {!apresentei && !!f.proximo && salvar.pode && !ultimo && !!plano.paraEm && (
                  <View style={ultimo ? s.blocoOk : s.blocoAviso}>
                    <View style={[s.okCheck, !ultimo && s.avisoCheck]}><SiCheck width={14} height={14} fill="#FFFFFF" /></View>
                    <Text style={ultimo ? s.blocoOkTexto : s.blocoAvisoTexto}>
                      {ultimo
                        ? `Vai para ${ROTULO_ETAPA[ultimo]}${(PROPS_PEDIDAS[ultimo] ?? '') ? ` · ${PROPS_PEDIDAS[ultimo]} ok` : ''}`
                        : `Mover para ${ROTULO_ETAPA[plano.paraEm as string]} · falta ${juntar(faltaTexto)}`}
                    </Text>
                  </View>
                )}

                {!apresentei && (
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: completar }} onPress={() => setCompletar((v) => !v)} style={s.completarTopo}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.completarTitulo}>Completar agora</Text>
                      {f.comoFoi === 'decisor_ausente' && !decisorEf
                        ? <Text style={s.completarAlerta}>Saia com o nome de quem decide</Text>
                        : <Text style={s.ajuda}>{sabidos === 4 ? '4 de 4 já sabidos · nada a preencher' : `${sabidos} de 4 já sabidos · opcional`}</Text>}
                    </View>
                    <View style={{ transform: [{ rotate: completar ? '180deg' : '0deg' }] }}><SiDown width={18} height={18} fill="var(--text-muted)" /></View>
                  </Pressable>
                )}

                {!apresentei && completar && (
                  <View style={s.completar}>
                    {campoDe('decisor', 'Quem decide', decisorEf, sabidoDe('decisor'), editorDecisor, papelSeg)}
                    {/* "+55-27996183855" na tela (visto no ar, 03/12/26): mostra no formato de gente; o que grava não muda */}
                    {campoDe('celular', 'Celular', celularEf ? telefoneTexto(celularEf) : celularEf, sabidoDe('celular'), editorCelular)}
                    {campoDe('dor', 'Maior dor', dorEf, sabidoDe('dor'), editorDor)}
                    {campoDe('sistema', 'Sistema que usa hoje', sistemaEf, sabidoDe('sistema'), editorSistema)}
                  </View>
                )}
                {!dealId && funil.criar && (
                  <View style={{ gap: 6 }}>
                    <Text style={s.rotulo}>Etapa no funil</Text>
                    <View style={s.chips}>{chip('prospeccao', 'Colocar em Prospecção', vaiProFunil, () => setVaiProFunil((v) => !v))}</View>
                    <Text style={s.ajuda}>{f.proximo === 'sem_interesse' ? 'Sem interesse: não se cria negócio só para perdê-lo; a visita fica registrada no app.' : vaiProFunil ? 'O negócio nasce em Prospecção, no seu nome, com a nota da visita e o próximo passo.' : 'Fora do funil: a visita salva o cadastro, e a nota fica para quando o negócio existir.'}</Text>
                  </View>
                )}
                {!dealId && !funil.criar && <Text style={s.aviso}>{`Este lead ainda não tem negócio no HubSpot: a visita salva o cadastro, e a nota e a etapa ficam para quando o negócio existir.${funil.motivo ? ' (' + funil.motivo + ')' : ''}`}</Text>}
              </ScrollView>
              <View style={s.rodape}>
                {confirmarSaida && (
                  <View style={{ gap: 8 }}>
                    <Text style={[s.ajuda, { color: 'var(--text)', textAlign: 'center' }]}>Sair sem salvar? O check-in fica, mas sem o desfecho nem o próximo passo.</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable accessibilityRole="button" style={s.secundario} onPress={() => setConfirmarSaida(false)}>
                        <Text style={s.secundarioTexto}>Continuar registrando</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" style={s.secundario} onPress={fechar}>
                        <Text style={s.secundarioTexto}>Sair sem salvar</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
                {confirmarSemEtapa && demoNaoConta && (
                  <View style={[s.blocoFalta, { gap: 8 }]}>
                    <Text style={s.blocoFaltaTitulo}>{`A demo não vai contar: ${porQueNaoConta}.`}</Text>
                    <Text style={s.ajuda}>{demoSemLeitura
                      ? 'O negócio fica na etapa em que está e a demo não entra no placar. Salve a visita e mova a etapa depois, no negócio.'
                      : 'Sem isso o negócio não vai a Demo/Proposta e a demo não entra no placar. Preencha aqui em cima, ou salve só a visita.'}</Text>
                    <Pressable accessibilityRole="button" style={[s.secundario, { flex: 0, alignSelf: 'stretch' }]} onPress={() => setConfirmarSemEtapa(false)}>
                      <Text style={s.secundarioTexto}>{demoSemLeitura ? 'Voltar' : 'Preencher agora'}</Text>
                    </Pressable>
                  </View>
                )}
                {/* O DESTINO ANTES DE SALVAR (handoff 3.1): a etapa para onde vai e o próximo passo */}
                {salvar.pode && !!f.proximo && (
                  <View style={s.destino}>
                    <View style={[s.destinoPonto, { backgroundColor: STAGE_COLOR_BY_ID[destinoEtapa ?? ''] ?? 'var(--text-faint)' }]} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.destinoTitulo} numberOfLines={1}>{destinoTexto}</Text>
                      {!!linhaDoPasso && <Text style={s.destinoPasso} numberOfLines={1}>{linhaDoPasso}</Text>}
                    </View>
                  </View>
                )}
                {/* NUNCA DESLIGADO (handoff 3.2): faltando algo, o botão diz o quê e leva até lá */}
                <Pressable accessibilityRole="button" accessibilityHint={salvar.pode ? undefined : 'Leva até o que falta preencher'}
                  style={[s.salvar, !salvar.pode && s.salvarFalta]} onPress={salvar.pode ? aoSalvar : irAoQueFalta}>
                  <Text style={[s.salvarTexto, !salvar.pode && s.salvarTextoFalta]}>{textoSalvar}</Text>
                </Pressable>
                {!salvar.pode && (
                  <Text style={s.legenda} numberOfLines={2}>
                    {horaDoCheckin
                      ? `A visita já contou às ${horaDoCheckin}. Falta só dizer o que vem agora.`
                      : 'A visita já contou. Falta só dizer o que vem agora.'}
                  </Text>
                )}
                {/* com o botão travado, ele mesmo já diz o que falta: a legenda repetia ("Escolha
                    como foi e o que vem agora" mesmo com o como foi escolhido). Volta quando o
                    botão libera, para dizer o que o Salvar vai fazer. */}
                {/* o rodapé já diz destino e passo: a legenda volta só quando acrescenta (aviso, leitura, cobrança, demo agora) */}
                {(!!avisoLeitura || (salvar.pode && (aviso || demoNaoConta || ['apresentei', 'fechou', 'aguardando_pagamento', 'ja_cliente'].includes(f.proximo ?? '')))) && <Text style={[s.legenda, aviso && s.legendaAviso]} numberOfLines={2}>{legenda}</Text>}
              </View>
            </>
          ) : (
            <View style={s.salvo}>
              <View style={s.salvoTopo}>
                <SiCheck width={18} height={18} fill="var(--tint-green-text)" />
                <Text style={[s.salvoTitulo, { flex: 1 }]} numberOfLines={1}>{`Visita registrada · ${nome}`}</Text>
                {fase === 'desfazer' ? (
                  <Pressable accessibilityRole="button" onPress={desfazer} style={s.desfazer}>
                    <Text style={s.desfazerTexto}>Desfazer</Text>
                  </Pressable>
                ) : fase === 'enviando' ? <ActivityIndicator color="#86EFAC" /> : null}
              </View>
              <Text style={s.ajuda}>
                {[ultimo ? `Etapa → ${ROTULO_ETAPA[ultimo]}` : null,
                  passoSalvo
                    ? `${passoSalvo.texto} · ${passoSalvo.data === hoje ? 'hoje' : diaMes(passoSalvo.data)} · ${passoSalvo.virouTarefa ? (donoColega ? `na Agenda de ${donoColega}, dono do negócio` : 'na Agenda e na aba Hoje') : 'sem negócio no HubSpot, não virou tarefa'}`
                    : f.proximo === 'sem_interesse' ? 'Sem interesse: o negócio vai para Perdido.' : 'Sem próximo passo com data.'].filter(Boolean).join('\n')}
              </Text>
              {/* a visita gravou, a demo não: dito com todas as letras, com o que faltou */}
              {demoNaoConta && (
                <Text style={[s.ajuda, { color: 'var(--vermelho-texto)', fontWeight: '600' }]}>
                  {`A etapa não mudou: ${porQueNaoConta}. A demo ainda não conta no placar. Abra o negócio, complete e mova para Demo/Proposta.`}
                </Text>
              )}
              {fase === 'salvo' && (
                <Text style={[s.ajuda, { color: problemas.some((p) => p.estado === 'falhou') ? 'var(--vermelho-texto)' : 'var(--verde-texto)' }]}>
                  {problemas.length === 0
                    ? 'Salvo · HubSpot e Cockpit atualizados'
                    : problemas.map((p) => `${p.estado === 'fila' ? 'Na fila' : p.estado === 'falhou' ? 'Falhou' : 'Pendente'} · ${p.rotulo}${p.detalhe ? `: ${p.detalhe}` : ''}`).join('\n')}
                </Text>
              )}
              {/* 4c (Acelerar v2, 01/11/26): depois da demo salva, a chance de fechar no mês; a ficha não muda e dá para pular */}
              {fase === 'salvo' && apresentei && !!dealId && (ultimo === ETAPA.demo || etapaReal === ETAPA.demo) && (
                <PrevisaoDaDemo dealId={dealId} ownerId={ownerId} />
              )}
              {fase === 'salvo' && f.proximo === 'fechou' && onEmitirCobranca && (ultimo === ETAPA.negociacao || etapaReal === ETAPA.negociacao) && (
                <Pressable accessibilityRole="button" onPress={() => { onEmitirCobranca(); }} style={s.salvar}>
                  <Text style={s.salvarTexto}>Emitir a cobrança agora</Text>
                </Pressable>
              )}
              {proxima && (
                <View style={s.proxima}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.proximaRotulo}>{`PRÓXIMA PORTA · ${proxima.numero} DO PLANO`}</Text>
                    <Text style={s.proximaNome} numberOfLines={1}>{proxima.nome}</Text>
                  </View>
                  <Pressable accessibilityRole="button" onPress={() => { fechar(); onProxima(proxima.client); }} style={s.proximaBotao}>
                    <Text style={s.proximaBotaoTexto}>Abrir</Text>
                  </Pressable>
                </View>
              )}
              <View style={s.salvoAcoes}>
                {onAgenda && (
                  <Pressable accessibilityRole="button" style={s.secundario} onPress={() => { fechar(); onAgenda(passoSalvo?.data ?? null); }}>
                    <Text style={s.secundarioTexto}>{passoSalvo ? 'Ver na Agenda' : 'Abrir a Agenda'}</Text>
                  </Pressable>
                )}
                <Pressable accessibilityRole="button" style={s.secundario} onPress={fechar}>
                  <Text style={s.secundarioTexto}>Voltar ao mapa</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

/* o que cada degrau exige, para a caixa "Vai para X · … já no negócio" */
const PROPS_PEDIDAS: Record<string, string> = {
  [ETAPA.decisor]: 'celular, dor e sistema',
  [ETAPA.demo]: 'plano, MRR e data',
  [ETAPA.negociacao]: 'plano e MRR',
};

const s = StyleSheet.create({
  fundo: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'transparent' },
  folha: {
    height: '76%', backgroundColor: 'var(--surface)', borderTopLeftRadius: 22, borderTopRightRadius: 22,
    borderTopWidth: 1, borderColor: 'var(--border)',
    shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 24, shadowOffset: { width: 0, height: -8 },
  },
  folhaSalvo: { height: 'auto' as unknown as number },
  alca: { height: 18, alignItems: 'center', justifyContent: 'center' },
  alcaBarra: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'var(--stroke-strong)' },
  topo: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingBottom: 6 },
  titulo: { fontSize: 18, fontWeight: '700', color: 'var(--text)' },
  subtitulo: { fontSize: 13, fontWeight: '500', color: 'var(--text-muted)', marginTop: 2 },
  fechar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -8, marginTop: -6 },
  fecharTexto: { fontSize: 18, color: 'var(--text-muted)' },
  lapis: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, marginTop: -6 },
  lapisAceso: { backgroundColor: 'var(--surface-3)' },
  nomes: { gap: 8, padding: 14, borderRadius: 14, backgroundColor: 'var(--surface-2)', borderWidth: 1, borderColor: 'var(--border)' },
  nomesRotulo: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: 'var(--text-muted)' },
  trocar: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--vermelho-acao)', paddingHorizontal: 14 },
  trocarTexto: { fontSize: 14, fontWeight: '700', color: 'var(--vermelho-acao-tinta)' },
  nomesCampo: { fontSize: 12, fontWeight: '700', color: 'var(--text-muted)', marginTop: 2 },
  nomesInput: { minHeight: 48, borderRadius: 12, paddingHorizontal: 12, fontSize: 15, color: 'var(--text)', backgroundColor: 'var(--surface)', borderWidth: 1, borderColor: 'var(--stroke-default)' },
  nomesErro: { fontSize: 13, fontWeight: '600', color: 'var(--vermelho-texto)' },
  nomesBotoes: { flexDirection: 'row', gap: 8, marginTop: 4 },
  nomesCancelar: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'var(--stroke-default)' },
  nomesCancelarTexto: { fontSize: 14, fontWeight: '700', color: 'var(--text-muted)' },
  nomesSalvar: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--text)' },
  nomesSalvando: { opacity: 0.6 },
  nomesSalvarTexto: { fontSize: 14, fontWeight: '700', color: 'var(--bg)' },
  nomesNota: { fontSize: 12, color: 'var(--text-faint)' },
  lapisTraco: { position: 'absolute', backgroundColor: 'var(--text-muted)' },
  lapisTracoAceso: { backgroundColor: 'var(--text)' },
  corpo: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  gps: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'var(--tint-green)' },
  gpsTexto: { fontSize: 12, fontWeight: '600', color: 'var(--tint-green-text)' },
  gpsDeclarada: { backgroundColor: 'var(--tint-amber)' },
  gpsDeclaradaTexto: { color: 'var(--tint-amber-text)' },
  secao: { fontSize: 11, fontWeight: '600', letterSpacing: 0.88, color: 'var(--text-faint)', marginTop: 4 },
  grade: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opcao: {
    width: '48.5%', minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, justifyContent: 'center',
    borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)',
  },
  opcaoTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  opcaoAtiva: { backgroundColor: 'var(--tint-red)', borderColor: 'var(--vermelho-acao)', borderWidth: 1.5 },
  opcaoAtivaTexto: { color: 'var(--tint-red-text)' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', justifyContent: 'center' },
  chipTexto: { fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  etapa: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)' },
  caixa: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: 'var(--stroke-strong)', alignItems: 'center', justifyContent: 'center' },
  caixaMarcada: { backgroundColor: 'var(--vermelho-acao)', borderColor: 'var(--vermelho-acao)' },
  caixaV: { color: '#fff', fontSize: 14, fontWeight: '800' },
  etapaTitulo: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  completarTopo: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: 6, borderTopWidth: 1, borderTopColor: 'var(--border-soft)', marginTop: 4 },
  completarTitulo: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  completarAlerta: { fontSize: 12, fontWeight: '600', color: 'var(--vermelho-texto)' },
  seta: { fontSize: 14, color: 'var(--text-muted)', paddingHorizontal: 6 },
  completar: { gap: 8 },
  fotoLinha: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  fotoMini: { width: 56, height: 56, borderRadius: 10, backgroundColor: 'var(--surface-2)' },
  rotulo: { fontSize: 13, fontWeight: '600', color: 'var(--text)', marginTop: 6 },
  ajuda: { fontSize: 12, fontWeight: '500', color: 'var(--text-muted)' },
  aviso: { fontSize: 13, color: 'var(--tint-amber-text)', backgroundColor: 'var(--tint-amber)', padding: 10, borderRadius: 10 },
  campo: { minHeight: 50, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)', paddingHorizontal: 12, fontSize: 16, color: 'var(--text)' },
  rodape: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 'max(16px, env(safe-area-inset-bottom))' as unknown as number, gap: 6, borderTopWidth: 1, borderTopColor: 'var(--border-soft)' },
  salvar: { height: 56, borderRadius: 16, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center' },
  salvarDesligado: { backgroundColor: 'var(--surface-2)' },
  /* faltando algo: tonal vermelho, texto vermelho (handoff 3.2) — nunca apagado */
  salvarFalta: { backgroundColor: 'var(--tint-red)' },
  salvarTextoFalta: { color: 'var(--tint-red-text)', fontSize: 15 },
  destino: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 4 },
  destinoPonto: { width: 12, height: 12, borderRadius: 6 },
  destinoTitulo: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: 'var(--text)' },
  destinoPasso: { fontSize: 12, lineHeight: 16, color: 'var(--text-muted)' },
  secaoBloco: { gap: 10, borderRadius: 12 },
  destaque: { outlineWidth: 2, outlineStyle: 'solid', outlineColor: 'var(--vermelho-acao)', outlineOffset: 4 } as unknown as object,
  chipDesligado: { backgroundColor: 'transparent', borderColor: 'var(--border-soft)', paddingVertical: 4 },
  chipTextoDesligado: { color: 'var(--text-faint)' },
  chipSubDesligado: { fontSize: 11, color: 'var(--text-faint)' },
  salvarTexto: { fontSize: 16, fontWeight: '700', color: '#fff' },
  salvarTextoDesligado: { color: 'var(--text-muted)', fontSize: 14 },
  legenda: { fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' },
  salvo: { paddingHorizontal: 16, paddingBottom: 'max(16px, env(safe-area-inset-bottom))' as unknown as number, gap: 8 },
  salvoTopo: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  salvoTitulo: { flex: 1, fontSize: 16, fontWeight: '700', color: 'var(--verde-texto)' },
  desfazer: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: 'var(--border)', justifyContent: 'center' },
  desfazerTexto: { fontSize: 14, fontWeight: '700', color: 'var(--text)' },
  proxima: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, backgroundColor: 'var(--surface-2)', marginTop: 4 },
  proximaRotulo: { fontSize: 11, fontWeight: '600', letterSpacing: 0.88, color: 'var(--vermelho-texto)' },
  proximaNome: { fontSize: 16, fontWeight: '600', color: 'var(--text)', marginTop: 2 },
  proximaBotao: { height: 48, paddingHorizontal: 22, borderRadius: 14, backgroundColor: 'var(--vermelho-acao)', alignItems: 'center', justifyContent: 'center' },
  proximaBotaoTexto: { fontSize: 15, fontWeight: '700', color: '#fff' },
  salvoAcoes: { flexDirection: 'row', gap: 8 },
  secundario: { flex: 1, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', alignItems: 'center', justifyContent: 'center' },
  secundarioTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  opcaoGrande: { minHeight: 58 },
  opcaoSub: { fontSize: 11.5, fontWeight: '500', color: 'var(--text-faint)', marginTop: 2 },
  respondido: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)' },
  respondidoRotulo: { fontSize: 11, fontWeight: '600', letterSpacing: 0.88, color: 'var(--text-faint)' },
  respondidoValor: { flex: 1, fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  corrigir: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  corrigirTexto: { fontSize: 13, fontWeight: '600', color: 'var(--text-muted)', textDecorationLine: 'underline' },
  fato: { gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: 'var(--border-soft)' },
  fatoLinha: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  fatoRotulo: { width: 86, fontSize: 12.5, fontWeight: '500', color: 'var(--text-faint)' },
  fatoValor: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  fatoOrigem: { fontSize: 11.5, fontWeight: '500', color: 'var(--text-faint)', marginTop: 1 },
  segmento: { flexDirection: 'row', gap: 8 },
  segItem: { flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', alignItems: 'center', justifyContent: 'center' },
  segItemAtivo: { backgroundColor: 'var(--tint-red)', borderColor: 'var(--vermelho-acao)', borderWidth: 1.5 },
  segTexto: { fontSize: 14, fontWeight: '600', color: 'var(--text)' },
  blocoFalta: { gap: 8, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: 'var(--tint-amber-border)' },
  blocoFaltaOk: { gap: 8, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: 'var(--tint-green-border)' },
  blocoFaltaTitulo: { fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  blocoOk: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: 'var(--tint-green)' },
  blocoOkTexto: { flex: 1, fontSize: 13, fontWeight: '600', color: 'var(--tint-green-text)' },
  blocoAviso: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: 'var(--tint-amber)' },
  blocoAvisoTexto: { flex: 1, fontSize: 13, fontWeight: '600', color: 'var(--tint-amber-text)' },
  okCheck: { width: 22, height: 22, borderRadius: 6, backgroundColor: '#16A34A', alignItems: 'center', justifyContent: 'center' },
  avisoCheck: { backgroundColor: 'var(--vermelho-acao)' },
  campoFoco: { borderWidth: 2, borderColor: 'var(--vermelho-acao)' },
  legendaAviso: { color: 'var(--tint-amber-text)', fontWeight: '600' },
});
