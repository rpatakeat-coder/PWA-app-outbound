// Aba Hubia do app de rua (02/12/2026).
//
// A Hubia é a IA do TakeatHub: conhece a wiki, a FAQ, as regras e as lojas. No Cockpit ela já
// era o balão e uma aba; aqui é a mesma conversa, na mão de quem está na porta do restaurante.
// A pergunta vai para a Edge Function `hubia`, a mesma do Cockpit: é ela que guarda a chave,
// confere quem pergunta, aplica o limite por hora e junta o material do Field.
//
// As regras são as do Cockpit, porque moram na função e não na tela: a Hubia é a fonte
// principal, não informa preço, e só informa (não grava nada).
//
// Foto: no celular o botão oferece a câmera ou a galeria. A imagem é reduzida no aparelho
// antes de sair (foto de celular tem vários megas e a rua nem sempre tem sinal).
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import { supabase } from '../integrations/supabase/client';
import { IconCamera, IconCheck, IconClipe, IconClose, IconDocumento, IconCopiar, IconEnviar, IconHubia, IconImagem, IconMicrofone, IconParar, IconSom, useIconColors } from '../components/icons';
import { useKeyboardHeight } from '../components/KeyboardAvoidingView';
import {
  blocosDaResposta, cumprimentoDaHora, miniValida, nomeDaFonte, PERGUNTAS_DA_FOTO, PERGUNTAS_DO_PDF, SUGESTOES, textoLimpo,
  type Foto, type Turno,
} from '../utils/hubia';
import { calar, destravarFala, falar, temFala } from '../utils/falaHubia';
import { useLayout } from '../hooks/useLayout';

const TETO_FOTOS = 3;
const chaveDaConversa = (id: string) => `takeat-hubia:${id}`;

function lerConversa(id: string): { turnos: Turno[]; memoria: unknown[] } {
  try {
    const j = JSON.parse(sessionStorage.getItem(chaveDaConversa(id)) || 'null') as { turnos?: Turno[]; memoria?: unknown[] } | null;
    const turnos = Array.isArray(j?.turnos) ? j.turnos.filter((t) => t && (t.role === 'user' || t.role === 'model') && typeof t.text === 'string') : [];
    return { turnos, memoria: Array.isArray(j?.memoria) ? j.memoria : [] };
  } catch { return { turnos: [], memoria: [] }; }
}

/* A CONVERSA MORA FORA DA TELA. Trocar de aba desmonta a tela, e a resposta da Hubia leva de 20
   segundos a 1 minuto: quem perguntava e ia olhar o mapa voltava para uma pergunta sem resposta.
   Aqui o pedido termina mesmo com a aba fechada, e a tela só lê o que está guardado. */
type Conversa = { turnos: Turno[]; memoria: unknown[]; lendo: boolean; comFoto: boolean; desde: number; erro: string; devolvido: { texto: string; fotos: Foto[] } | null };
const conversas = new Map<string, Conversa>();
const ouvintes = new Set<() => void>();
function conversaDe(id: string): Conversa {
  let c = conversas.get(id);
  if (!c) { c = { ...lerConversa(id), lendo: false, comFoto: false, desde: 0, erro: '', devolvido: null }; conversas.set(id, c); }
  return c;
}
function mudar(id: string, parte: Partial<Conversa>) {
  const c = { ...conversaDe(id), ...parte };
  conversas.set(id, c);
  if (parte.turnos || parte.memoria) {
    try { sessionStorage.setItem(chaveDaConversa(id), JSON.stringify({ turnos: c.turnos.slice(-24), memoria: c.memoria })); } catch { /* sem espaço: vale até fechar */ }
  }
  ouvintes.forEach((f) => f());
}
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };

function perguntarAHubia(id: string, bruto: string, imagens: Foto[]) {
  const c = conversaDe(id);
  const q = bruto.trim() || (imagens.length ? 'Veja o anexo e diga o que importa nele para a venda.' : '');
  if (c.lendo || q.length < 3) return;
  const historico = c.turnos.slice(-8).map((t) => ({ role: t.role, text: t.text }));
  mudar(id, { turnos: [...c.turnos, { role: 'user', text: q, fotos: imagens.filter((f) => f.mini).map((f) => f.mini), docs: imagens.filter((f) => !f.mini).map((f) => f.nome ?? 'documento.pdf') }], lendo: true, comFoto: imagens.length > 0, desde: Date.now(), erro: '', devolvido: null });
  const falhou = (msg?: string) => {
    mudar(id, { turnos: conversaDe(id).turnos.slice(0, -1), lendo: false, erro: msg || 'A Hubia não respondeu agora. Tente de novo.', devolvido: { texto: bruto.trim(), fotos: imagens } });
  };
  supabase.functions.invoke('hubia', {
    body: { pergunta: q, historico, memoria: c.memoria, contexto: 'Está no aplicativo de rua, no celular.', midias: imagens.length ? imagens.map((f) => ({ mimeType: f.mimeType, data: f.data })) : undefined },
  }).then(async ({ data, error }) => {
    if (error) {
      let msg = '';
      try { const j = await (error as { context?: { json?: () => Promise<{ erro?: string }> } }).context?.json?.(); msg = j?.erro ?? ''; } catch { msg = ''; }
      falhou(msg); return;
    }
    const d = data as { ok?: boolean; resposta?: string; erro?: string; fontes?: string[]; apoio?: string[]; aviso?: string; memoria?: unknown[] } | null;
    if (!d?.ok || !d.resposta) { falhou(d?.erro); return; }
    mudar(id, {
      turnos: [...conversaDe(id).turnos, { role: 'model', text: d.resposta, fontes: d.fontes ?? [], apoio: d.apoio ?? [], aviso: d.aviso ?? '', de: q }],
      memoria: Array.isArray(d.memoria) ? d.memoria : [], lendo: false,
    });
  }, () => falhou('Não consegui falar com a Hubia agora. Veja o sinal e tente de novo.'));
}

/** Reduz a foto no aparelho: lado maior de 1600 px, JPEG. Devolve null se não der para abrir. */
function reduzir(arq: File): Promise<Foto | null> {
  return new Promise((ok) => {
    if (!arq || !String(arq.type).startsWith('image/')) { ok(null); return; }
    const url = URL.createObjectURL(arq);
    const img = new window.Image();
    img.onload = () => {
      const desenha = (lado: number, q: number) => {
        const f = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * f));
        c.height = Math.max(1, Math.round(img.naturalHeight * f));
        const x = c.getContext('2d');
        if (!x) return '';
        x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', q);
      };
      let cheia = ''; let mini = '';
      try {
        cheia = desenha(1600, 0.82);
        if (cheia.length > 1_500_000) cheia = desenha(1280, 0.72);
        if (cheia.length > 1_500_000) cheia = desenha(1024, 0.6);
        mini = desenha(220, 0.7);
      } catch { cheia = ''; }
      URL.revokeObjectURL(url);
      const boa = cheia.startsWith('data:image/jpeg;base64,') && cheia.length <= 1_500_000;
      ok(boa ? { mimeType: 'image/jpeg', data: cheia.slice(cheia.indexOf(',') + 1), mini } : null);
    };
    img.onerror = () => { URL.revokeObjectURL(url); ok(null); };
    img.src = url;
  });
}

/* PDF vai como está, até 4 MB. Testado em 02/12: a Hubia lê PDF; planilha chegou e ela não leu. */
const TETO_PDF = 4 * 1024 * 1024;
const ehPdf = (a: File) => a.type === 'application/pdf' || /\.pdf$/i.test(a.name);
function lerPdf(a: File): Promise<Foto | null> {
  return new Promise((ok) => {
    if (!ehPdf(a) || a.size < 1 || a.size > TETO_PDF) { ok(null); return; }
    const r = new FileReader();
    r.onerror = () => ok(null);
    r.onload = () => { const u = String(r.result ?? ''); const v = u.indexOf(','); ok(v > 0 ? { mimeType: 'application/pdf', data: u.slice(v + 1), mini: '', nome: a.name.slice(0, 80) } : null); };
    r.readAsDataURL(a);
  });
}

type Reconhecedor = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null; onend: (() => void) | null };
function criarReconhecedor(): Reconhecedor | null {
  const w = window as unknown as { SpeechRecognition?: new () => Reconhecedor; webkitSpeechRecognition?: new () => Reconhecedor };
  const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Rec) return null;
  try { return new Rec(); } catch { return null; }
}
const temVoz = () => {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return typeof window !== 'undefined' && !!(w.SpeechRecognition || w.webkitSpeechRecognition);
};

export default function HubiaScreen({ pessoaId, nome, alturaRodape }: { pessoaId: string; nome?: string | null; alturaRodape: number }) {
  const cores = useIconColors();
  const teclado = useKeyboardHeight();
  const conversa = useSyncExternalStore(assinar, () => conversaDe(pessoaId));
  const { turnos, lendo, comFoto } = conversa;
  const [texto, setTexto] = useState('');
  const [fotos, setFotos] = useState<Foto[]>([]);
  const [menuFoto, setMenuFoto] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [erroDaTela, setErro] = useState('');
  const erro = erroDaTela || conversa.erro;
  const [ouvindo, setOuvindo] = useState(false);
  /* depois de falar, a pergunta segue sozinha em instantes; tocar no campo ou em Corrigir segura */
  const [vaiSozinha, setVaiSozinha] = useState(false);
  const envioEm = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dito = useRef('');
  const [alturaCampo, setAlturaCampo] = useState(48);
  const campoRef = useRef<TextInput>(null);
  const segurar = useCallback(() => { if (envioEm.current) clearTimeout(envioEm.current); envioEm.current = null; setVaiSozinha(false); }, []);
  useEffect(() => () => { if (envioEm.current) clearTimeout(envioEm.current); }, []);
  /* o texto falado é longo: o campo rola até o fim para a última palavra ficar à vista */
  useEffect(() => {
    if (!ouvindo && !vaiSozinha) return;
    const no = campoRef.current as unknown as { scrollTop?: number; scrollHeight?: number } | null;
    if (no && typeof no.scrollHeight === 'number') no.scrollTop = no.scrollHeight;
  }, [texto, ouvindo, vaiSozinha]);
  const [copiado, setCopiado] = useState<number | null>(null);
  /* no celular, Ouvir e Copiar são só o ícone: com o rótulo, os votos caíam para uma segunda linha (medido em 390 px) */
  const comRotulo = useLayout().ehDesktop;
  /* a voz dela: qual resposta está sendo lida, e se a pergunta em curso veio pelo microfone */
  const [falando, setFalando] = useState<number | null>(null);
  const porVoz = useRef(false);
  const lidos = useRef(turnos.length);
  const calarTudo = useCallback(() => { calar(); setFalando(null); }, []);
  const ouvirResposta = useCallback((i: number, texto: string) => {
    if (falar(texto, () => { if (vivo.current) setFalando(null); })) setFalando(i); else setFalando(null);
  }, []);
  /* saiu da aba: ela se cala */
  useEffect(() => () => { calar(); }, []);
  /* a resposta de uma pergunta falada chega falada. A conversa que já estava na tela ao abrir a aba não é lida. */
  useEffect(() => {
    const antes = lidos.current; lidos.current = turnos.length;
    const ultimo = turnos[turnos.length - 1];
    if (turnos.length <= antes || !ultimo || ultimo.role !== 'model') return;
    if (!porVoz.current) return;
    porVoz.current = false;
    ouvirResposta(turnos.length - 1, ultimo.text);
  }, [turnos, ouvirResposta]);
  useEffect(() => { if (erro) porVoz.current = false; }, [erro]);
  const [apoioAberto, setApoioAberto] = useState<number | null>(null);
  const rolagem = useRef<ScrollView>(null);
  const rec = useRef<Reconhecedor | null>(null);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; try { rec.current?.stop(); } catch { /* já parado */ } }; }, []);

  /* a pergunta que falhou volta para o campo, com as fotos, para a pessoa tentar de novo */
  useEffect(() => {
    if (!conversa.devolvido) return;
    setTexto(conversa.devolvido.texto); setFotos(conversa.devolvido.fotos);
    mudar(pessoaId, { devolvido: null });
  }, [conversa.devolvido, pessoaId]);

  useEffect(() => {
    if (!lendo) return;
    const conta = () => setSegundos(Math.max(0, Math.round((Date.now() - conversa.desde) / 1000)));
    conta();
    const t = setInterval(conta, 1000);
    return () => clearInterval(t);
  }, [lendo, conversa.desde]);

  const descer = useCallback(() => { setTimeout(() => rolagem.current?.scrollToEnd({ animated: true }), 60); }, []);
  useEffect(() => { descer(); }, [turnos.length, lendo, erro, descer]);

  const perguntar = useCallback((bruto: string, imagens: Foto[]) => {
    const q = bruto.trim();
    if (lendo || (q.length < 3 && !imagens.length)) return;
    segurar(); setTexto(''); setAlturaCampo(48); setFotos([]); setMenuFoto(false); setErro('');
    calarTudo();
    perguntarAHubia(pessoaId, bruto, imagens);
  }, [lendo, pessoaId, segurar, calarTudo]);

  const entrarFotos = useCallback((lista: File[]) => {
    const imagens = lista.filter((a) => String(a.type).startsWith('image/') || ehPdf(a));
    setMenuFoto(false);
    if (!lista.length) return;
    if (!imagens.length) { setErro('A Hubia lê foto, print e PDF. Outro tipo de arquivo ainda não.'); return; }
    const cabem = Math.max(0, TETO_FOTOS - fotos.length);
    if (!cabem) { setErro('São até 3 anexos por pergunta.'); return; }
    setPreparando(true); setErro('');
    const grande = imagens.slice(0, cabem).some((a) => ehPdf(a) && a.size > TETO_PDF);
    void Promise.all(imagens.slice(0, cabem).map((a) => (ehPdf(a) ? lerPdf(a) : reduzir(a)))).then((prontas) => {
      if (!vivo.current) return;
      const lidas = prontas.filter((f): f is Foto => !!f);
      /* o servidor lê até 8 MB somados por pergunta e descarta o resto calado: aqui o anexo que passaria fica de fora, com aviso (auditoria 02/12/26) */
      const ja = fotos.reduce((n, f) => n + (f.data?.length ?? 0), 0);
      let soma = ja; const boas = lidas.filter((f) => { const t = f.data?.length ?? 0; if (soma + t > 8_000_000) return false; soma += t; return true; });
      const passou = boas.length < lidas.length;
      setFotos((fs) => [...fs, ...boas].slice(0, TETO_FOTOS));
      setPreparando(false);
      setErro(passou ? 'Os anexos juntos passaram do limite desta pergunta: fiquei com os que cabem. Mande o resto numa próxima.' : grande ?'PDF acima de 4 MB não vai. Mande um menor ou só as páginas que importam.' : boas.length < prontas.length ? 'Não consegui abrir um dos arquivos. Tente outro.' : imagens.length > cabem ? 'São até 3 anexos por pergunta: fiquei com os primeiros.' : '');
    });
  }, [fotos]);

  /* o campo de arquivo é criado na hora do toque: o clique precisa sair do gesto da pessoa */
  const abrirArquivo = (modo: 'camera' | 'galeria' | 'pdf') => {
    const c = document.createElement('input');
    c.type = 'file'; c.accept = modo === 'pdf' ? 'application/pdf,.pdf' : 'image/*';
    if (modo === 'camera') c.setAttribute('capture', 'environment'); else c.multiple = true;
    c.onchange = () => entrarFotos(Array.from(c.files ?? []));
    c.click();
    setMenuFoto(false);
  };

  const ouvir = () => {
    if (ouvindo) { try { rec.current?.stop(); } catch { /* já parado */ } return; }
    segurar();
    const r = criarReconhecedor();
    if (!r || lendo) return;
    /* ela se cala para ouvir; o toque no microfone já libera a resposta falada */
    calarTudo(); destravarFala();
    dito.current = '';
    r.lang = 'pt-BR'; r.interimResults = true; r.continuous = false;
    r.onresult = (ev) => {
      let ouvido = '';
      for (let k = 0; k < ev.results.length; k++) ouvido += ev.results[k][0].transcript;
      dito.current = ouvido.slice(0, 600);
      setTexto(dito.current);
    };
    r.onerror = (ev) => {
      if (ev?.error === 'no-speech' || ev?.error === 'aborted') return;
      const negou = ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed';
      setErro(negou ? 'O microfone está bloqueado para o app. Libere nas permissões do navegador ou digite a pergunta.' : 'Não consegui ouvir agora. Tente de novo ou digite a pergunta.');
    };
    r.onend = () => {
      rec.current = null;
      if (!vivo.current) return;
      setOuvindo(false);
      const fala = dito.current.trim();
      if (fala.length < 3) return;
      setVaiSozinha(true);
      envioEm.current = setTimeout(() => { envioEm.current = null; if (!vivo.current) return; setVaiSozinha(false); porVoz.current = true; perguntarRef.current(fala); }, 1800);
    };
    rec.current = r; setErro(''); setOuvindo(true);
    try { r.start(); } catch { rec.current = null; setOuvindo(false); }
  };

  /* o envio que sai do temporizador precisa das fotos e do perguntar de agora, não dos de quando a fala começou */
  const perguntarRef = useRef<(fala: string) => void>(() => undefined);
  perguntarRef.current = (fala: string) => { if (lendo) porVoz.current = false; perguntar(fala, fotos); };

  const votar = (i: number, qual: 'sim' | 'nao') => {
    const t = turnos[i];
    if (!t || t.voto) return;
    mudar(pessoaId, { turnos: turnos.map((x, k) => (k === i ? { ...x, voto: qual } : x)) });
    void supabase.from('conhecimento_eventos')
      .insert({ tipo: 'cartao', cartao: qual === 'sim' ? 'hubia-ajudou' : 'hubia-nao-ajudou', termo: String(t.de ?? '').slice(0, 80), achou: qual === 'sim' } as never)
      .then(() => { /* gravado, ou fica só na tela */ }, () => { /* sem sinal */ });
  };
  const copiar = (i: number) => {
    const t = turnos[i];
    if (!t || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(textoLimpo(t.text)).then(() => {
      setCopiado(i);
      setTimeout(() => { if (vivo.current) setCopiado((c) => (c === i ? null : c)); }, 1800);
    }, () => { /* sem permissão de copiar */ });
  };

  const vazio = !turnos.length && !lendo;
  const podeEnviar = !lendo && !preparando && (texto.trim().length >= 3 || fotos.length > 0);
  /* com o teclado aberto, a barra de abas fica atrás dele: o campo sobe só o que falta */
  const folga = Math.max(0, teclado - alturaRodape);

  return (
    <View style={[s.tela, { paddingBottom: folga }]} testID="aba-hubia">
      <ScrollView ref={rolagem} style={s.rolagem} contentContainerStyle={s.conteudo} keyboardShouldPersistTaps="handled">
        {vazio && (
          <View style={s.abre}>
            <View style={s.selo}><IconHubia width={30} height={30} fill="#FFFFFF" /></View>
            <Text style={s.abreTitulo}>{cumprimentoDaHora(nome)}</Text>
            <Text style={s.abreTexto}>Aqui é a Hubia. Pergunte do jeito que você fala, ou anexe pelo clipe: foto do cardápio, print do sistema que o dono usa ou um PDF.</Text>
            <View style={s.sugestoes}>
              {SUGESTOES.map((g) => (
                <TouchableOpacity key={g.pergunta} accessibilityRole="button" style={s.sugestao} onPress={() => perguntar(g.pergunta, [])}>
                  <Text style={s.sugestaoKicker}>{g.assunto}</Text>
                  <Text style={s.sugestaoTexto}>{g.pergunta}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
        {turnos.map((t, i) => t.role === 'user' ? (
          <View key={i} style={s.minha}>
            {(t.fotos ?? []).filter(miniValida).length > 0 && (
              <View style={s.minhaFotos}>
                {(t.fotos ?? []).filter(miniValida).map((m, k) => (
                  <Image key={k} source={{ uri: m }} style={s.minhaFoto} accessibilityLabel={`Imagem ${k + 1} que você enviou`} />
                ))}
              </View>
            )}
            {(t.docs ?? []).map((d, k) => (
              <View key={k} style={s.minhaDoc}><IconDocumento width={16} height={16} fill="#FFFFFF" /><Text style={s.minhaDocTexto} numberOfLines={1}>{d}</Text></View>
            ))}
            <Text style={s.minhaTexto}>{t.text}</Text>
          </View>
        ) : (
          <View key={i} style={s.dela}>
            {blocosDaResposta(t.text).map((b, k) => (
              <View key={k} style={b.tipo === 'citacao' ? s.citacao : b.tipo === 'item' ? s.item : undefined}>
                {b.tipo === 'item' && <Text style={s.marcador}>•</Text>}
                <Text style={[s.delaTexto, b.tipo === 'titulo' && s.delaTitulo, b.tipo === 'item' && s.itemTexto]}>
                  {b.partes.map((p, n) => p.link ? (
                    <Text key={n} style={s.link} accessibilityRole="link" onPress={() => { void Linking.openURL(p.link as string); }}>{p.texto}</Text>
                  ) : (
                    <Text key={n} style={p.forte ? s.forte : undefined}>{p.texto}</Text>
                  ))}
                </Text>
              </View>
            ))}
            <View style={s.fontes}>
              <Text style={s.fontesRotulo}>{(t.fontes?.length || t.apoio?.length) ? 'CONSULTOU' : 'HUBIA'}</Text>
              {(t.fontes ?? []).map((f) => <View key={f} style={s.fonte}><Text style={s.fonteTexto}>{nomeDaFonte(f)}</Text></View>)}
              {!!t.apoio?.length && (
                <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: apoioAberto === i }} style={[s.fonte, s.fonteField]} onPress={() => setApoioAberto(apoioAberto === i ? null : i)}>
                  <Text style={[s.fonteTexto, s.fonteFieldTexto]}>Material do Field · {t.apoio.length}</Text>
                </TouchableOpacity>
              )}
            </View>
            {apoioAberto === i && (t.apoio ?? []).map((a) => <Text key={a} style={s.apoio}>{a}</Text>)}
            {!!t.aviso && <Text style={s.aviso}>{t.aviso}</Text>}
            <View style={s.acoes}>
              <View style={s.acoesLado}>
              {temFala() && (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={falando === i ? 'Parar a leitura' : 'Ouvir a resposta'} style={[s.acao, !comRotulo && s.acaoSoIcone]} onPress={() => { if (falando === i) calarTudo(); else ouvirResposta(i, t.text); }}>
                  {falando === i ? <IconParar width={18} height={18} fill={cores.brand} /> : <IconSom width={18} height={18} fill={cores.muted} />}
                  {comRotulo && <Text style={s.acaoTexto}>{falando === i ? 'Parar' : 'Ouvir'}</Text>}
                </TouchableOpacity>
              )}
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={copiado === i ? 'Copiado' : 'Copiar a resposta'} style={[s.acao, !comRotulo && s.acaoSoIcone]} onPress={() => copiar(i)}>
                {copiado === i ? <IconCheck width={18} height={18} fill={cores.brand} /> : <IconCopiar width={18} height={18} fill={cores.muted} />}
                {comRotulo && <Text style={s.acaoTexto}>{copiado === i ? 'Copiado' : 'Copiar'}</Text>}
              </TouchableOpacity>
              </View>
              <View style={s.votos}>
                {t.voto ? (
                  <Text style={s.votoFeito}>{t.voto === 'sim' ? 'Você marcou que ajudou' : 'Você marcou que não ajudou'}</Text>
                ) : (
                  <>
                    <TouchableOpacity accessibilityRole="button" style={s.voto} onPress={() => votar(i, 'sim')}><Text style={s.votoTexto}>Ajudou</Text></TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button" style={s.voto} onPress={() => votar(i, 'nao')}><Text style={s.votoTexto}>Não ajudou</Text></TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          </View>
        ))}
        {lendo && (
          <View style={s.dela} accessibilityRole="progressbar" accessibilityLabel="A Hubia está consultando as fontes">
            <View style={s.fontes}>
              {[...(comFoto ? ['Imagem'] : []), 'Wiki', 'Regras', 'Lojas', 'Field'].map((f) => <View key={f} style={s.fonte}><Text style={s.fonteTexto}>{f}</Text></View>)}
            </View>
            <Text style={s.lendoTexto}>Consultando as fontes · {segundos} s</Text>
            <Text style={s.lendoNota}>A resposta completa leva de 20 segundos a 1 minuto.</Text>
          </View>
        )}
        {!!erro && <View style={s.erro}><Text style={s.erroTexto}>{erro}</Text></View>}
        {turnos.length > 0 && !lendo && (
          <TouchableOpacity accessibilityRole="button" style={s.nova} onPress={() => { calarTudo(); mudar(pessoaId, { turnos: [], memoria: [], erro: '' }); setErro(''); setFotos([]); setApoioAberto(null); }}>
            <Text style={s.novaTexto}>Nova conversa</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {(fotos.length > 0 || preparando) && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.faixaFotos} contentContainerStyle={s.faixaFotosDentro} keyboardShouldPersistTaps="handled">
          {fotos.map((f, k) => (
            <View key={k} style={[s.foto, !f.mini && s.fotoDoc]}>
              {f.mini ? (
                <Image source={{ uri: f.mini }} style={s.fotoImg} accessibilityLabel={`Imagem ${k + 1} anexada`} />
              ) : (
                <><IconDocumento width={20} height={20} fill={cores.brand} /><Text style={s.fotoDocTexto} numberOfLines={1}>{f.nome}</Text></>
              )}
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Tirar o anexo ${k + 1}`} hitSlop={10} style={s.fotoX} onPress={() => setFotos((fs) => fs.filter((_, n) => n !== k))}>
                <IconClose width={14} height={14} fill="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ))}
          {preparando && <View style={[s.foto, s.fotoPreparando]}><Text style={s.fotoPreparandoTexto}>Preparando</Text></View>}
          {fotos.length > 0 && !lendo && (fotos.some((f) => !f.mini) ? PERGUNTAS_DO_PDF : PERGUNTAS_DA_FOTO).map((q) => (
            <TouchableOpacity key={q} accessibilityRole="button" style={s.chip} onPress={() => perguntar(q, fotos)}>
              <Text style={s.chipTexto}>{q}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
      {(ouvindo || vaiSozinha) && (
        <View style={s.escuta} accessibilityLiveRegion="polite">
          <View style={s.escutaTopo}>
            <View style={[s.escutaPonto, !ouvindo && s.escutaPontoParado]} />
            <Text style={s.escutaRotulo}>{ouvindo ? 'OUVINDO' : 'ENVIANDO EM INSTANTES'}</Text>
            {vaiSozinha && (
              <TouchableOpacity accessibilityRole="button" style={s.escutaCorrigir} onPress={() => { segurar(); campoRef.current?.focus(); }}>
                <Text style={s.escutaCorrigirTexto}>Corrigir antes</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={s.escutaTexto}>{texto || 'Pode falar. Toque no microfone quando terminar.'}</Text>
        </View>
      )}
      {menuFoto && !lendo && (
        <View style={s.menuFoto}>
          <TouchableOpacity accessibilityRole="button" style={s.opcaoFoto} onPress={() => abrirArquivo('camera')}>
            <IconCamera width={20} height={20} fill={cores.brand} /><Text style={s.opcaoFotoTexto}>Câmera</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={s.opcaoFoto} onPress={() => abrirArquivo('galeria')}>
            <IconImagem width={20} height={20} fill={cores.brand} /><Text style={s.opcaoFotoTexto}>Galeria</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={s.opcaoFoto} onPress={() => abrirArquivo('pdf')}>
            <IconDocumento width={20} height={20} fill={cores.brand} /><Text style={s.opcaoFotoTexto}>PDF</Text>
          </TouchableOpacity>
        </View>
      )}
      <View style={s.barra}>
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel="Anexar foto ou PDF" accessibilityState={{ expanded: menuFoto, disabled: lendo }}
          disabled={lendo} style={[s.redondo, fotos.length > 0 && s.redondoAtivo, lendo && s.apagado]}
          onPress={() => { if (fotos.length >= TETO_FOTOS) setErro('São até 3 anexos por pergunta.'); else setMenuFoto((m) => !m); }}
        >
          <IconClipe width={20} height={20} fill={fotos.length > 0 ? cores.brand : cores.muted} />
        </TouchableOpacity>
        {temVoz() && (
          <TouchableOpacity
            accessibilityRole="button" accessibilityLabel={ouvindo ? 'Parar de ouvir' : 'Falar em vez de digitar'} accessibilityState={{ selected: ouvindo, disabled: lendo }}
            disabled={lendo} style={[s.redondo, ouvindo && s.redondoOuvindo, lendo && s.apagado]} onPress={ouvir}
          >
            <IconMicrofone width={20} height={20} fill={ouvindo ? '#FFFFFF' : cores.muted} />
          </TouchableOpacity>
        )}
        <TextInput
          testID="hubia-campo"
          ref={campoRef} multiline
          value={ouvindo || vaiSozinha ? '' : texto} onChangeText={(v) => { segurar(); setTexto(v); if (!v) setAlturaCampo(48); }} editable={!lendo} maxLength={600}
          placeholder={ouvindo ? 'Ouvindo…' : vaiSozinha ? 'Enviando…' : fotos.length ? 'Pergunte sobre o anexo' : 'Pergunte à Hubia'}
          placeholderTextColor={cores.muted} style={[s.campo, { height: ouvindo || vaiSozinha ? 48 : alturaCampo }]} enterKeyHint="send"
          onContentSizeChange={(e) => setAlturaCampo(Math.max(48, Math.min(124, Math.ceil(e.nativeEvent.contentSize.height) + 2)))}
          onKeyPress={(e) => {
            const ev = e as unknown as { nativeEvent: { key: string; shiftKey?: boolean }; preventDefault?: () => void };
            if (ev.nativeEvent.key === 'Enter' && !ev.nativeEvent.shiftKey) { ev.preventDefault?.(); if (podeEnviar) perguntar(texto, fotos); }
          }}
          onFocus={() => { segurar(); descer(); }}
        />
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel="Enviar" accessibilityState={{ disabled: !podeEnviar }}
          disabled={!podeEnviar} style={[s.enviar, !podeEnviar && s.enviarApagado]} onPress={() => perguntar(texto, fotos)}
        >
          <IconEnviar width={20} height={20} fill="#FFFFFF" />
        </TouchableOpacity>
      </View>
      <Text style={s.nota}>A Hubia só informa. Confira antes de prometer ao cliente.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  tela: { flex: 1, backgroundColor: 'var(--bg)' },
  rolagem: { flex: 1 },
  conteudo: { padding: 16, paddingBottom: 20, gap: 12 },
  abre: { alignItems: 'center', gap: 10, paddingTop: 12 },
  selo: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--vermelho-acao)' },
  abreTitulo: { fontSize: 22, lineHeight: 28, fontWeight: '800', color: 'var(--text)', textAlign: 'center' },
  abreTexto: { fontSize: 14, lineHeight: 21, color: 'var(--text-muted)', textAlign: 'center', maxWidth: 420 },
  sugestoes: { alignSelf: 'stretch', gap: 8, marginTop: 8 },
  sugestao: { minHeight: 60, justifyContent: 'center', gap: 2, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  sugestaoKicker: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8, color: 'var(--vermelho-texto)' },
  sugestaoTexto: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: 'var(--text)' },
  minha: { alignSelf: 'flex-end', maxWidth: '88%', gap: 8, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: 'var(--vermelho-acao)' },
  minhaTexto: { fontSize: 15, lineHeight: 22, color: '#FFFFFF' },
  minhaDoc: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.18)' },
  minhaDocTexto: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: '#FFFFFF' },
  minhaFotos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  minhaFoto: { width: 92, height: 92, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.2)' },
  dela: { alignSelf: 'flex-start', maxWidth: '94%', gap: 8, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 18, borderBottomLeftRadius: 6, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  delaTexto: { fontSize: 15, lineHeight: 23, color: 'var(--text)' },
  delaTitulo: { fontWeight: '800' },
  forte: { fontWeight: '800' },
  link: { color: 'var(--vermelho-texto)', textDecorationLine: 'underline', fontWeight: '600' },
  item: { flexDirection: 'row', gap: 8, paddingLeft: 2 },
  marcador: { fontSize: 15, lineHeight: 23, color: 'var(--text-muted)' },
  itemTexto: { flex: 1, minWidth: 0 },
  citacao: { paddingVertical: 8, paddingHorizontal: 12, borderLeftWidth: 3, borderLeftColor: 'var(--vermelho-acao)', borderRadius: 8, backgroundColor: 'var(--bg)' },
  fontes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2 },
  fontesRotulo: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, color: 'var(--text-muted)' },
  fonte: { minHeight: 24, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 999, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)' },
  fonteTexto: { fontSize: 11.5, fontWeight: '600', color: 'var(--text-muted)' },
  fonteField: { minHeight: 32, borderColor: 'var(--vermelho-acao)' },
  fonteFieldTexto: { color: 'var(--vermelho-texto)' },
  apoio: { fontSize: 12.5, lineHeight: 18, color: 'var(--text-muted)' },
  aviso: { fontSize: 12.5, lineHeight: 18, color: 'var(--ambar-texto)' },
  acoes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  acao: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 8 },
  acaoSoIcone: { minWidth: 44, justifyContent: 'center', paddingRight: 0 },
  acaoTexto: { fontSize: 13, fontWeight: '600', color: 'var(--text-muted)' },
  acoesLado: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  votos: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  voto: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: 'var(--border)' },
  votoTexto: { fontSize: 12.5, fontWeight: '600', color: 'var(--text-muted)' },
  votoFeito: { fontSize: 12.5, color: 'var(--text-muted)' },
  lendoTexto: { fontSize: 15, fontWeight: '700', color: 'var(--text)' },
  lendoNota: { fontSize: 12.5, lineHeight: 18, color: 'var(--text-muted)' },
  erro: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: 'var(--tint-red-border)', backgroundColor: 'var(--tint-red)' },
  erroTexto: { fontSize: 14, lineHeight: 20, color: 'var(--tint-red-text)' },
  nova: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  novaTexto: { fontSize: 13.5, fontWeight: '700', color: 'var(--vermelho-texto)', textDecorationLine: 'underline' },
  faixaFotos: { flexGrow: 0, borderTopWidth: 1, borderTopColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  faixaFotosDentro: { alignItems: 'center', gap: 8, paddingTop: 10, paddingHorizontal: 12 },
  foto: { width: 64, height: 64, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)' },
  fotoDoc: { width: 'auto', maxWidth: 190, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 36 } as never,
  fotoDocTexto: { flexShrink: 1, fontSize: 12.5, fontWeight: '600', color: 'var(--text)' },
  fotoImg: { width: '100%', height: '100%' },
  fotoX: { position: 'absolute', top: 3, right: 3, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(17,17,17,0.72)' },
  fotoPreparando: { alignItems: 'center', justifyContent: 'center' },
  fotoPreparandoTexto: { fontSize: 9.5, fontWeight: '700', color: 'var(--text-muted)' },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)' },
  chipTexto: { fontSize: 13, fontWeight: '600', color: 'var(--text)' },
  menuFoto: { flexDirection: 'row', gap: 8, paddingTop: 10, paddingHorizontal: 12, backgroundColor: 'var(--surface)' },
  opcaoFoto: { flex: 1, minWidth: 0, minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)' },
  opcaoFotoTexto: { fontSize: 14, fontWeight: '700', color: 'var(--text)' },
  escuta: { gap: 6, paddingTop: 12, paddingHorizontal: 16, backgroundColor: 'var(--surface)', borderTopWidth: 1, borderTopColor: 'var(--border)' },
  escutaTopo: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  escutaPonto: { width: 10, height: 10, borderRadius: 5, backgroundColor: 'var(--vermelho-acao)' },
  escutaPontoParado: { backgroundColor: 'var(--text-faint)' },
  escutaRotulo: { flex: 1, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, color: 'var(--text-muted)' },
  escutaCorrigir: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: 'var(--vermelho-acao)' },
  escutaCorrigirTexto: { fontSize: 12.5, fontWeight: '700', color: 'var(--vermelho-texto)' },
  escutaTexto: { fontSize: 17, lineHeight: 25, fontWeight: '600', color: 'var(--text)' },
  barra: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingTop: 10, paddingHorizontal: 12, backgroundColor: 'var(--surface)' },
  redondo: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)' },
  redondoAtivo: { borderColor: 'var(--vermelho-acao)', backgroundColor: 'var(--tint-red)' },
  redondoOuvindo: { borderColor: 'var(--vermelho-acao)', backgroundColor: 'var(--vermelho-acao)' },
  apagado: { opacity: 0.5 },
  campo: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, lineHeight: 22, borderRadius: 24, borderWidth: 1, borderColor: 'var(--border)', backgroundColor: 'var(--bg)', fontSize: 16, color: 'var(--text)', outlineStyle: 'none' } as never,
  enviar: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--vermelho-acao)' },
  enviarApagado: { backgroundColor: 'var(--border)' },
  nota: { paddingTop: 6, paddingBottom: 8, paddingHorizontal: 14, textAlign: 'center', fontSize: 11.5, lineHeight: 16, color: 'var(--text-muted)', backgroundColor: 'var(--surface)' },
});
