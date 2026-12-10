// O que o executivo fez FORA DA RUA (10/12/26): reunião online, indicação recebida, contato que fez o
// negócio andar (WhatsApp ou ligação).
//
// Julyan: "hoje a gente só consegue metrificar por visita... só que eles recebem indicação, fazem reunião
// online e etc" e "nunca sendo o foco.. eles não podem perder a rua, mas tem que ter essa contagem também".
// Por isso a porta é um link miúdo no pé da aba Hoje, e não um botão perto do Cheguei. Não conta visita
// nem mexe em placar, meta ou bônus: vai para atividades_fora_da_rua (0311), e o gestor vê a contagem na
// página da pessoa no Cockpit. Grava pela registrar_fora_da_rua; o acao_id impede registro em dobro.
import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from '../components/KeyboardAvoidingView';
import { Toast } from '../components/Toast';
import { useLayout } from '../hooks/useLayout';
import { supabase } from '../integrations/supabase/client';
import { novoAcaoId } from '../utils/filaOffline';

export type TipoForaDaRua = 'reuniao_online' | 'indicacao' | 'contato';
export const TIPOS_FORA_DA_RUA: { valor: TipoForaDaRua; rotulo: string }[] = [
  { valor: 'reuniao_online', rotulo: 'Reunião online' },
  { valor: 'indicacao', rotulo: 'Indicação recebida' },
  { valor: 'contato', rotulo: 'WhatsApp ou ligação' },
];

/** tenta 3 vezes (o celular na rua perde sinal por instantes); o acao_id faz a repetição não duplicar */
async function gravar(args: Record<string, unknown>, tentativa = 0): Promise<void> {
  const { data, error } = await supabase.rpc('registrar_fora_da_rua' as never, args as never);
  const erro = error?.message ?? (data as { erro?: string } | null)?.erro ?? null;
  if (!erro) return;
  if (error && tentativa < 2) {
    await new Promise((r) => setTimeout(r, 8000));
    return gravar(args, tentativa + 1);
  }
  throw new Error(erro);
}

export function ForaDaRuaSheet({ aoFechar }: { aoFechar: () => void }) {
  const layout = useLayout();
  const [tipo, setTipo] = useState<TipoForaDaRua | null>(null);
  const [restaurante, setRestaurante] = useState('');
  const [telefone, setTelefone] = useState('');
  const [nota, setNota] = useState('');
  const pronto = !!tipo && restaurante.trim().length >= 2;

  /* fecha só depois de gravar: antes fechava na hora e, se as tentativas falhassem, o que ele escreveu se perdia */
  const [gravando, setGravando] = useState(false);
  const travado = useRef(false);
  const acaoId = useRef(novoAcaoId());
  const salvar = () => {
    if (!tipo || !pronto || travado.current) return;
    travado.current = true;
    setGravando(true);
    const nome = restaurante.trim();
    const rotulo = TIPOS_FORA_DA_RUA.find((t) => t.valor === tipo)?.rotulo ?? '';
    void gravar({
      p_tipo: tipo, p_restaurante: nome, p_client_id: null,
      p_telefone: tipo === 'indicacao' ? telefone.replace(/\D/g, '') || null : null,
      p_nota: nota.trim() || null, p_acao_id: acaoId.current,
    }).then(
      () => { aoFechar(); Toast.mostrar(`${rotulo} registrada · ${nome}`, 'ok'); },
      (e) => { travado.current = false; setGravando(false); Toast.mostrar(`Não gravei: ${(e as Error).message}. O que você escreveu continua aqui.`, 'erro'); },
    );
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={aoFechar}>
      <View style={[e.fundo, layout.ehLargo && e.fundoWeb]}>
        {/* backdrop IRMÃO do conteúdo (nunca envolvendo o TextInput): ver CLAUDE.md */}
        <Pressable style={StyleSheet.absoluteFill} onPress={aoFechar} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[e.folha, layout.ehLargo && e.folhaWeb]}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <Text style={e.kicker}>FORA DA RUA</Text>
            <Text style={e.titulo}>O que você fez?</Text>
            <View style={e.opcoes}>
              {TIPOS_FORA_DA_RUA.map((o) => (
                <TouchableOpacity
                  key={o.valor}
                  onPress={() => setTipo(o.valor)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: tipo === o.valor }}
                  style={[e.opcao, { minHeight: layout.alvo }, tipo === o.valor && e.opcaoAtiva]}
                >
                  <Text style={[e.opcaoTexto, tipo === o.valor && e.opcaoTextoAtiva]}>{o.rotulo}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {tipo ? (
              <View style={{ marginTop: 16 }}>
                <Text style={e.rotulo}>{tipo === 'indicacao' ? 'Restaurante indicado' : 'Restaurante'}</Text>
                <TextInput style={e.campo} placeholder="Nome do restaurante" placeholderTextColor="var(--text-subtle)"
                  value={restaurante} onChangeText={setRestaurante} autoCapitalize="words" maxLength={120} />
                {tipo === 'indicacao' ? (
                  <>
                    <Text style={[e.rotulo, { marginTop: 12 }]}>Telefone <Text style={e.opcional}>  opcional</Text></Text>
                    <TextInput style={e.campo} placeholder="Telefone com DDD" placeholderTextColor="var(--text-subtle)"
                      value={telefone} onChangeText={setTelefone} keyboardType="phone-pad" maxLength={20} />
                  </>
                ) : null}
                <Text style={[e.rotulo, { marginTop: 12 }]}>Como foi <Text style={e.opcional}>  opcional</Text></Text>
                <TextInput style={[e.campo, { minHeight: 64, textAlignVertical: 'top' }]} placeholder="Uma linha basta"
                  placeholderTextColor="var(--text-subtle)" value={nota} onChangeText={setNota} multiline maxLength={500} />
                <TouchableOpacity onPress={salvar} disabled={!pronto || gravando} accessibilityRole="button"
                  style={[e.salvar, { minHeight: layout.alvo }, (!pronto || gravando) && { opacity: 0.4 }]}>
                  <Text style={e.salvarTexto}>{gravando ? 'Gravando…' : 'Registrar'}</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <Text style={e.nota}>Conta à parte para o seu gestor. Não substitui a visita: a rua continua sendo o seu dia.</Text>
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
  titulo: { fontSize: 20, fontWeight: '700', color: 'var(--text)', marginTop: 2, marginBottom: 12 },
  opcoes: { gap: 8 },
  opcao: { borderRadius: 12, borderWidth: 1.5, borderColor: 'var(--border)', backgroundColor: 'var(--surface)', justifyContent: 'center', paddingHorizontal: 14 },
  opcaoAtiva: { borderColor: 'var(--brand-text)', backgroundColor: 'var(--tint-red)' },
  opcaoTexto: { fontSize: 15, fontWeight: '600', color: 'var(--text)' },
  opcaoTextoAtiva: { color: 'var(--brand-text)' },
  rotulo: { fontSize: 12, fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 8 },
  opcional: { fontWeight: '500', textTransform: 'none', color: 'var(--text-subtle)' },
  campo: { backgroundColor: 'var(--bg)', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: 'var(--text)', borderWidth: 1, borderColor: 'var(--border)' },
  salvar: { backgroundColor: 'var(--text)', borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginTop: 14 },
  salvarTexto: { color: 'var(--surface)', fontSize: 15, fontWeight: '700' },
  nota: { fontSize: 12, color: 'var(--text-subtle)', textAlign: 'center', marginTop: 16 },
});
