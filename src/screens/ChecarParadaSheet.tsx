// O CHECK DO PLANO (10/12/26): toda parada do plano termina com um desfecho.
//
// Julyan: "precisamos de conseguir dar o check nas tarefas planejadas e elas irem sumir do plano, tanto no app
// e no cockpit" e "faça o recomendado, eu quero perfeito". Antes, só o Cheguei tirava um item do plano: quem
// resolvia por telefone ou desistia deixava o item "para trás" para sempre (475 em 14 dias).
//
// Três saídas, e só a primeira é visita:
//   · Fui lá          → o Cheguei de sempre (abre a porta no mapa). Só ele prova visita.
//   · Resolvi sem ir  → a nota vai ao negócio (client_notes → HubSpot) e a parada sai do plano pela
//                       desfecho_da_parada (0312), contando em "fora da rua". Não conta visita.
//   · Não vou fazer   → o motivo de sempre (pedirMotivoDeTirar), pelo caminho de tirar do plano.
//
// A REUNIÃO ONLINE (0314, 10/12/26) não é visita e tem duas saídas só: "Fiz a reunião" (nota obrigatória, vai ao
// negócio e conta em Fora da rua) e "Não aconteceu". O banco recusa as saídas de visita para ela, e vice-versa.
import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { KeyboardAvoidingView } from '../components/KeyboardAvoidingView';
import { Toast } from '../components/Toast';
import { useLayout } from '../hooks/useLayout';
import { useClientNotes } from '../hooks/useClientNotes';
import { supabase } from '../integrations/supabase/client';

type Props = {
  stopId: string;
  clientId: string;
  nome: string;
  /** a parada é uma reunião online: Fiz a reunião · Não aconteceu */
  online?: boolean;
  /** "Fui lá": abre a porta no mapa, onde mora o Cheguei */
  aoIrLa: () => void;
  /** "Não vou fazer": o tirar do plano com motivo (já pergunta) */
  aoNaoVou: () => void;
  aoFechar: () => void;
};

export function ChecarParadaSheet({ stopId, clientId, nome, online = false, aoIrLa, aoNaoVou, aoFechar }: Props) {
  const layout = useLayout();
  const queryClient = useQueryClient();
  const { addNote } = useClientNotes(clientId);
  const [semIr, setSemIr] = useState(false);
  const [nota, setNota] = useState('');
  const [gravando, setGravando] = useState(false);
  /* a trava do toque duplo é um ref: dois toques no mesmo instante passavam pelo estado e mandavam a nota duas vezes */
  const travado = useRef(false);
  const pronta = nota.trim().length >= 3;

  const resolver = async (desfecho: 'resolvido' | 'feito_online' | 'nao_aconteceu' = online ? 'feito_online' : 'resolvido') => {
    const comNota = desfecho !== 'nao_aconteceu';
    if ((comNota && !pronta) || travado.current) return;
    travado.current = true;
    setGravando(true);
    const texto = comNota ? nota.trim() : '';
    const { data, error } = await supabase.rpc('desfecho_da_parada' as never, { p_stop: stopId, p_desfecho: desfecho, p_nota: texto || null } as never);
    const erro = error?.message ?? (data as { erro?: string } | null)?.erro ?? null;
    if (erro) { travado.current = false; setGravando(false); Toast.mostrar(`Não gravei: ${erro}`, 'erro'); return; }
    /* já tinha desfecho (outro aparelho, outro toque): sai do plano sem mandar a nota de novo */
    if ((data as { ja?: boolean } | null)?.ja) { aoFechar(); void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] }); return; }
    aoFechar();
    Toast.mostrar(desfecho === 'feito_online' ? `${nome}: reunião online registrada` : desfecho === 'nao_aconteceu' ? `${nome}: reunião não aconteceu, saiu do plano` : `${nome}: resolvido sem visita, saiu do plano`, 'ok');
    void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] });
    if (!comNota) return;
    /* a nota no negócio (e no HubSpot): se falhar, a parada já saiu e a nota fica no plano do gestor */
    void addNote.mutateAsync(`${desfecho === 'feito_online' ? 'Reunião online' : 'Resolvido sem visita (ligação ou WhatsApp)'}: ${texto}`).catch(() => {
      Toast.mostrar('A nota não chegou ao negócio. O desfecho ficou gravado no plano.', 'erro');
    });
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={aoFechar}>
      <View style={[e.fundo, layout.ehLargo && e.fundoWeb]}>
        {/* backdrop IRMÃO do conteúdo (nunca envolvendo o TextInput): ver CLAUDE.md */}
        <Pressable style={StyleSheet.absoluteFill} onPress={aoFechar} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[e.folha, layout.ehLargo && e.folhaWeb]}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <Text style={e.kicker}>COMO FICOU?</Text>
            <Text style={e.titulo} numberOfLines={2}>{nome}</Text>

            {online ? (
              <>
                <Text style={e.selo}>REUNIÃO ONLINE · NÃO CONTA COMO PORTA</Text>
                <Text style={[e.opcaoT, { marginBottom: 6 }]}>Fiz a reunião</Text>
                <TextInput style={e.campo} placeholder="Como foi? Ex.: apresentei, pediu proposta até sexta" placeholderTextColor="var(--text-subtle)"
                  value={nota} onChangeText={setNota} multiline maxLength={500} autoFocus />
                <TouchableOpacity accessibilityRole="button" onPress={() => { void resolver('feito_online'); }} disabled={!pronta || gravando}
                  style={[e.salvar, { minHeight: layout.alvo, marginBottom: 14 }, (!pronta || gravando) && { opacity: 0.4 }]}>
                  <Text style={e.salvarT}>{gravando ? 'Gravando…' : 'Registrar a reunião'}</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" onPress={() => { void resolver('nao_aconteceu'); }} disabled={gravando}
                  style={[e.opcao, { minHeight: layout.alvo }, gravando && { opacity: 0.4 }]}>
                  <Text style={e.opcaoT}>Não aconteceu</Text>
                  <Text style={e.opcaoSub}>Sai do plano. Remarque no Planejamento</Text>
                </TouchableOpacity>
              </>
            ) : (<>
            <TouchableOpacity accessibilityRole="button" onPress={() => { aoFechar(); aoIrLa(); }}
              style={[e.opcao, e.opcaoPrincipal, { minHeight: layout.alvo }]}>
              <Text style={e.opcaoPrincipalT}>Fui lá · dar o Cheguei</Text>
              <Text style={e.opcaoSubClaro}>Só o Cheguei conta como visita</Text>
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: semIr }} onPress={() => setSemIr((v) => !v)}
              style={[e.opcao, { minHeight: layout.alvo }, semIr && e.opcaoAtiva]}>
              <Text style={[e.opcaoT, semIr && { color: 'var(--brand-text)' }]}>Resolvi sem ir</Text>
              <Text style={e.opcaoSub}>Ligação ou WhatsApp. Sai do plano, não conta visita</Text>
            </TouchableOpacity>
            {semIr ? (
              <View style={{ marginTop: 4, marginBottom: 6 }}>
                <TextInput style={e.campo} placeholder="Como resolveu? Ex.: liguei, marcou demo quinta" placeholderTextColor="var(--text-subtle)"
                  value={nota} onChangeText={setNota} multiline maxLength={500} autoFocus />
                <TouchableOpacity accessibilityRole="button" onPress={() => { void resolver('resolvido'); }} disabled={!pronta || gravando}
                  style={[e.salvar, { minHeight: layout.alvo }, (!pronta || gravando) && { opacity: 0.4 }]}>
                  <Text style={e.salvarT}>{gravando ? 'Gravando…' : 'Registrar e tirar do plano'}</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <TouchableOpacity accessibilityRole="button" onPress={() => { aoFechar(); aoNaoVou(); }}
              style={[e.opcao, { minHeight: layout.alvo }]}>
              <Text style={e.opcaoT}>Não vou fazer</Text>
              <Text style={e.opcaoSub}>Fechado, sem tempo, outro dia ou não vale</Text>
            </TouchableOpacity>
            </>)}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const e = StyleSheet.create({
  fundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  fundoWeb: { justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.32)' },
  folha: { backgroundColor: 'var(--surface)', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '92%' },
  folhaWeb: { width: '100%', maxWidth: 480, borderRadius: 8, maxHeight: '88%', shadowColor: '#000', shadowOpacity: 0.14, shadowOffset: { width: 0, height: 10 }, shadowRadius: 25 },
  kicker: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: 'var(--text-muted)' },
  selo: { alignSelf: 'flex-start', fontSize: 11, fontWeight: '700', letterSpacing: 0.4, color: 'var(--tint-blue-text)', backgroundColor: 'var(--tint-blue)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 12, overflow: 'hidden' },
  titulo: { fontSize: 20, fontWeight: '700', color: 'var(--text)', marginTop: 2, marginBottom: 14 },
  opcao: { borderRadius: 12, borderWidth: 1.5, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10, marginBottom: 8 },
  /* tema escuro (auditoria 10/12/26): #222 sumia no fundo escuro; o botão forte é a tinta do tema */
  opcaoPrincipal: { backgroundColor: 'var(--text)', borderColor: 'var(--text)' },
  opcaoPrincipalT: { fontSize: 15, fontWeight: '700', color: 'var(--surface)' },
  opcaoSubClaro: { fontSize: 12, color: 'var(--surface)', opacity: 0.75, marginTop: 2 },
  opcaoAtiva: { borderColor: 'var(--brand-text)', backgroundColor: 'var(--tint-red)' },
  opcaoT: { fontSize: 15, fontWeight: '600', color: 'var(--text)' },
  opcaoSub: { fontSize: 12, color: 'var(--text-muted)', marginTop: 2 },
  campo: { backgroundColor: 'var(--bg)', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: 'var(--text)', borderWidth: 1, borderColor: 'var(--border)', minHeight: 64, textAlignVertical: 'top' },
  salvar: { backgroundColor: 'var(--text)', borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginTop: 10 },
  salvarT: { color: 'var(--surface)', fontSize: 15, fontWeight: '700' },
});
