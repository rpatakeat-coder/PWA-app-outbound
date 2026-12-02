// MEU FUNIL NO CELULAR (02/12/26, pacote do design "App Field", 4.8). A carteira do executivo por etapa, na ordem
// do funil, com o próximo passo de cada negócio. Abre pela aba Eu. As regras estão em src/utils/meuFunil.ts.
//
// A fonte é a carteira que a fila de Tarefas já devolve (a mesma leitura da aba Hoje): nada novo no banco.
// Tocar num negócio abre a ficha dele no mapa. A tela só lê: não muda etapa nem cria tarefa.
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { IconClose, useIconColors } from '../components/icons';
import { STAGE_COLOR_BY_ID } from '../constants/stages';
import { opcoesDaFila } from '../utils/dadosDaFila';
import { semProximoPassoDaFila } from '../../supabase/functions/_compartilhado/hojeV3';
import { montarMeuFunil, resumoDoFunil, type CartaoDoFunil, type LinhaDoFunil } from '../utils/meuFunil';

type Props = {
  visivel: boolean;
  aoFechar: () => void;
  /** abre a ficha do negócio no mapa */
  aoAbrirLead: (clientId: string) => void;
};

const hojeBRT = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const mil = (v: number) => `R$ ${Math.round(v).toLocaleString('pt-BR')}`;

export default function MeuFunilCelular({ visivel, aoFechar, aoAbrirLead }: Props) {
  const cores = useIconColors();
  const fila = useQuery({ ...opcoesDaFila(), enabled: visivel });
  const [reciclagemAberta, setReciclagemAberta] = useState(false);
  const hoje = hojeBRT();
  const F = useMemo(() => {
    const d = fila.data as { carteira?: LinhaDoFunil[]; reciclagem?: LinhaDoFunil[]; itens?: Array<{ motivo: string; venceu: boolean; grupo: string; etapaId: string; dealId?: string }> } | undefined;
    const sem = new Set(semProximoPassoDaFila(d?.itens ?? []).ids);
    return montarMeuFunil((d?.carteira ?? []).concat(d?.reciclagem ?? []), hoje, sem);
  }, [fila.data, hoje]);
  const lendo = fila.isLoading && !fila.data;
  const semCarteira = !lendo && !(fila.data as { carteira?: unknown[] } | undefined)?.carteira;

  const cartao = (c: CartaoDoFunil) => (
    <Pressable key={c.dealId} accessibilityRole="button" accessibilityLabel={`${c.negocio}, ${c.passo}`} disabled={!c.clientId}
      onPress={() => { if (c.clientId) { aoFechar(); aoAbrirLead(c.clientId); } }} style={st.cartao}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={st.nome} numberOfLines={1}>{c.negocio}</Text>
        <Text style={[st.passo, c.estado !== 'ok' && st.passoRuim]} numberOfLines={1}>{c.passo}</Text>
      </View>
      {c.mrr != null && c.mrr > 0 && <Text style={st.mrr}>{mil(c.mrr)}</Text>}
    </Pressable>
  );

  return (
    <Modal visible={visivel} animationType="slide" onRequestClose={aoFechar}>
      <View style={st.tela}>
        <View style={st.cab}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.titulo}>Meu funil</Text>
            <Text style={st.sub} numberOfLines={2}>{lendo ? 'lendo a sua carteira…' : semCarteira ? 'a carteira não respondeu agora' : resumoDoFunil(F.abertos, F.semPasso)}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Fechar o Meu funil" onPress={aoFechar} style={st.fechar} hitSlop={8}>
            <IconClose width={20} height={20} fill={cores.onSurface} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={st.corpo}>
          {semCarteira && <Text style={st.vazio}>Não li a sua carteira agora. Feche e abra de novo em instantes; nada foi alterado.</Text>}
          {!lendo && !semCarteira && F.grupos.length === 0 && <Text style={st.vazio}>Nenhum negócio aberto no seu nome.</Text>}
          {F.grupos.map((g) => (
            <View key={g.etapaId} style={st.grupo}>
              <View style={st.grupoCab}>
                <View style={[st.bola, { backgroundColor: STAGE_COLOR_BY_ID[g.etapaId] ?? 'var(--text-faint)' }]}><Text style={st.bolaN}>{g.numero}</Text></View>
                <Text style={st.grupoT} numberOfLines={1}>{g.rotulo}</Text>
                <Text style={st.grupoN}>{g.cartoes.length}</Text>
                {g.semPasso > 0 && <Text style={st.selo}>{`${g.semPasso} sem próximo passo`}</Text>}
              </View>
              {g.cartoes.map(cartao)}
            </View>
          ))}
          {F.reciclagem.length > 0 && (
            <View style={[st.grupo, st.reciclagem]}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: reciclagemAberta }} onPress={() => setReciclagemAberta((v) => !v)} style={st.grupoCab}>
                <Text style={[st.grupoT, { flex: 1 }]}>Reciclagem</Text>
                <Text style={st.grupoN}>{F.reciclagem.length}</Text>
                <Text style={st.sub}>{reciclagemAberta ? 'recolher' : 'voltam numa data · ver'}</Text>
              </Pressable>
              {reciclagemAberta && F.reciclagem.map(cartao)}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  tela: { flex: 1, backgroundColor: 'var(--bg)' },
  cab: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: 'var(--border)', backgroundColor: 'var(--surface)' },
  titulo: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: 'var(--text)' },
  sub: { fontSize: 12, lineHeight: 16, color: 'var(--text-muted)' },
  fechar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--surface-2)' },
  corpo: { padding: 16, gap: 16, paddingBottom: 40 },
  vazio: { fontSize: 14, lineHeight: 20, color: 'var(--text-muted)', textAlign: 'center', paddingVertical: 24 },
  grupo: { gap: 8 },
  grupoCab: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  bola: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  bolaN: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: '#FFFFFF' },
  grupoT: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: 'var(--text)', flexShrink: 1 },
  grupoN: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: 'var(--text-muted)' },
  selo: { marginLeft: 'auto', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, fontSize: 11, lineHeight: 16, fontWeight: '700', color: 'var(--vermelho-texto)', backgroundColor: 'var(--tint-red)' },
  cartao: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: 'var(--surface)', borderWidth: 1, borderColor: 'var(--border)' },
  nome: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: 'var(--text)' },
  passo: { fontSize: 12, lineHeight: 16, color: 'var(--text-muted)' },
  passoRuim: { color: 'var(--vermelho-texto)', fontWeight: '600' },
  mrr: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: 'var(--text-muted)' },
  reciclagem: { padding: 12, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: 'var(--border)' },
});
