import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Alert } from '../components/Alert';
import { supabase } from '../integrations/supabase/client';
import { useLayout } from '../hooks/useLayout';
import { Avatar } from '../components/Avatar';
import { useTheme, type ThemePref } from '../theme';
import {
  IconBarGraph,
  IconExternalLink,
  IconLock,
  IconLogout,
  IconRefresh,
  IconUserGroup,
  useIconColors,
} from '../components/icons';
import { ds } from './sharedStyles';
import { RouteConfigCard } from './RouteConfigCard';
import { SellerClassificationCard } from './SellerClassificationCard';
import { DismissedContaAlvoCard } from './DismissedContaAlvoCard';
import { SellerGoalsCard } from './SellerGoalsCard';
import { atributosDaGestao } from '../utils/abrirGestao';

// Configuracoes como TELA (prompt 13a/13b do handoff) — antes era o modal da
// engrenagem (isPasswordModalOpen). Toda a logica veio junto sem mudanca:
// updatePassword, o <a href> real pro /gestao e o update em app_force_reload.
interface Props {
  profile: {
    id: string;
    full_name?: string | null;
    email?: string | null;
    id_hubspot?: string | null;
  } | null;
  logout: () => void;
  updatePassword: (nova: string) => Promise<void>;
  canViewGestor: boolean;
  isAdmin: boolean;
  isViewer: boolean;
  /** Switch "Carregar so a area do mapa" — estado compartilhado com o mapa. */
  showOnlyMyArea: boolean;
  onToggleArea: (valor: boolean) => void;
  // ---- Foto de perfil ----
  // Chega por PROPS, e nao de um `useFotoDePerfil()` daqui, porque o hook
  // guarda a imagem em enquadramento: duas instancias teriam dois estados, e o
  // ajuste aberto por esta tela nunca apareceria (a folha e' renderizada no
  // App.tsx). Mesma razao de `logout` e `updatePassword` virem prontos.
  foto: string | null;
  aoTrocarFoto: () => void;
  aoRemoverFoto: () => void;
  enviandoFoto: boolean;
}

const OPCOES_TEMA: Array<{ valor: ThemePref; rotulo: string }> = [
  { valor: 'system', rotulo: 'Automático' },
  { valor: 'light', rotulo: 'Claro' },
  { valor: 'dark', rotulo: 'Escuro' },
];

export function ConfiguracoesScreen({
  profile,
  logout,
  updatePassword,
  canViewGestor,
  isAdmin,
  isViewer,
  showOnlyMyArea,
  onToggleArea,
  foto,
  aoTrocarFoto,
  aoRemoverFoto,
  enviandoFoto,
}: Props) {
  const layout = useLayout();
  const iconColors = useIconColors();
  const { pref: themePref, setPref: setThemePref } = useTheme();

  const [novaSenha, setNovaSenha] = useState('');
  const [confirmaSenha, setConfirmaSenha] = useState('');
  const [salvandoSenha, setSalvandoSenha] = useState(false);

  // SOBRE: o build vem do carimbo do proprio sw.js servido — e' a unica
  // "versao" que o PWA tem (cada deploy reescreve BUILD_VERSION).
  const [buildSw, setBuildSw] = useState<string | null>(null);
  useEffect(() => {
    let cancelado = false;
    if (typeof fetch === 'undefined') return;
    fetch('/sw.js', { cache: 'no-store' })
      .then(r => r.text())
      .then(txt => {
        if (cancelado) return;
        const m = txt.match(/BUILD_VERSION = '([^']+)'/);
        setBuildSw(m ? m[1] : null);
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, []);

  const salvarSenha = async () => {
    if (novaSenha.length < 6) {
      Alert.alert('Senha curta', 'A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (novaSenha !== confirmaSenha) {
      Alert.alert('Confirmação não confere', 'As duas senhas digitadas precisam ser iguais.');
      return;
    }
    try {
      setSalvandoSenha(true);
      await updatePassword(novaSenha);
      setNovaSenha('');
      setConfirmaSenha('');
      Alert.alert('Pronto', 'Senha redefinida com sucesso.');
    } catch (err) {
      console.warn('[senha]', err);
      Alert.alert('A senha não mudou', /should be different|same/i.test(String((err as Error)?.message)) ? 'A senha nova precisa ser diferente da atual.' : /at least|weak|characters/i.test(String((err as Error)?.message)) ? 'Senha fraca: use pelo menos 6 caracteres.' : 'Não foi agora. Confira a internet e tente de novo.');
    } finally {
      setSalvandoSenha(false);
    }
  };

  const forcarAtualizacao = () => {
    Alert.alert(
      'Atualizar o app de todos',
      'Todos os apps abertos vão recarregar agora. Confirmar?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sim, atualizar',
          style: 'destructive',
          onPress: async () => {
            const { error: err } = await supabase
              .from('app_force_reload')
              .update({
                triggered_at: new Date().toISOString(),
                triggered_by: profile?.id ?? null,
                triggered_reason: 'manual-by-admin',
              })
              .eq('id', 1);
            if (err) {
              console.warn('[atualizar todos]', err);
              Alert.alert('Não atualizou', 'Não foi agora. Tente de novo em instantes.');
              return;
            }
            Alert.alert('Pronto', 'Sinal enviado. Seu próprio app vai recarregar em alguns segundos.');
          },
        },
      ],
    );
  };

  const papel = canViewGestor ? 'Gestor' : isViewer ? 'Visualização' : 'Vendedor';

  const linhaLeitura = (chave: string, valor: string | null | undefined, tabular = false) => (
    <View style={[styles.linha, !layout.ehDesktop && styles.linhaMovel]} key={chave}>
      <Text style={styles.linhaChave} numberOfLines={1}>{chave}</Text>
      <Text style={[styles.linhaValor, !layout.ehDesktop && styles.linhaValorMovel, tabular && { fontVariant: ['tabular-nums'] }]} numberOfLines={1}>
        {valor || '—'}
      </Text>
    </View>
  );

  return (
    <ScrollView contentContainerStyle={[styles.pagina, !layout.ehDesktop && styles.paginaMovel]}>
      {/* 1. CONTA */}
      <View>
        <Text style={styles.tituloSecao}>Conta</Text>

        {/* A FOTO TAMBEM VIVE AQUI, e nao so' no toque do avatar.
            No celular da' pra tocar a propria foto no cabecalho e trocar; no
            DESKTOP a folha do perfil nem e' montada (`!layout.ehLargo` no
            App.tsx), e a barra lateral nao abre menu — quem trabalha no
            navegador nao teria nenhum caminho. Configuracoes e' alcancavel nas
            duas larguras, e e' onde se procura por "meus dados". */}
        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel, styles.linhaFoto]}>
          <Avatar
            url={foto}
            nome={profile?.full_name}
            email={profile?.email}
            tamanho={64}
            estilo={[styles.fotoAvatar, enviandoFoto && { opacity: 0.5 }]}
            estiloTexto={styles.fotoAvatarTexto}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={styles.rotuloCampo}>Sua foto</Text>
            <Text style={styles.hint}>
              Aparece no cabeçalho do app e para o time. Sem foto, ficam as suas iniciais.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={enviandoFoto}
                onPress={aoTrocarFoto}
                style={[styles.botaoFoto, enviandoFoto && { opacity: 0.6 }]}
              >
                <Text style={styles.botaoFotoTexto}>
                  {enviandoFoto ? 'Enviando…' : foto ? 'Trocar foto' : 'Adicionar foto'}
                </Text>
              </TouchableOpacity>
              {!!foto && (
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={enviandoFoto}
                  onPress={aoRemoverFoto}
                  style={styles.botaoFotoVazio}
                >
                  <Text style={styles.botaoFotoVazioTexto}>Remover</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>

        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel, { padding: 0, overflow: 'hidden' }]}>
          {linhaLeitura('Nome', profile?.full_name)}
          {linhaLeitura('E-mail', profile?.email)}
          {linhaLeitura('Papel', papel)}
          {linhaLeitura('ID HubSpot', profile?.id_hubspot, true)}
          <Text style={styles.nota}>Nome, e-mail e papel são definidos pelo administrador.</Text>
        </View>
      </View>

      {/* 2. SENHA */}
      <View>
        <Text style={styles.tituloSecao}>Senha</Text>
        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel]}>
          <Text style={styles.hint}>Digite uma nova senha. Mínimo de 6 caracteres.</Text>
          <View style={[styles.gradeSenha, !layout.ehDesktop && { flexDirection: 'column' }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.rotuloCampo}>Nova senha</Text>
              <TextInput
                style={[styles.campo, !layout.ehDesktop && styles.campoMovel]}
                secureTextEntry
                value={novaSenha}
                onChangeText={setNovaSenha}
                editable={!salvandoSenha}
                placeholder="••••••••"
                placeholderTextColor="var(--text-disabled)"
                // 24/11/26: sem isto o Chrome enchia este campo com a senha salva E punha o
                // e-mail do login na busca do mapa (o campo de texto antes da senha). O mapa
                // ficava filtrado por "outbound@takeat.app" e toda lente vinha vazia.
                autoComplete="new-password"
                textContentType="newPassword"
                accessibilityLabel="Nova senha"
              />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.rotuloCampo}>Confirmar nova senha</Text>
              <TextInput
                style={[styles.campo, !layout.ehDesktop && styles.campoMovel]}
                secureTextEntry
                value={confirmaSenha}
                onChangeText={setConfirmaSenha}
                editable={!salvandoSenha}
                placeholder="••••••••"
                placeholderTextColor="var(--text-disabled)"
                autoComplete="new-password"
                textContentType="newPassword"
                accessibilityLabel="Confirmar nova senha"
              />
            </View>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.ctaCheio, !layout.ehDesktop && styles.ctaMovel, salvandoSenha && { opacity: 0.6 }]}
            disabled={salvandoSenha}
            onPress={salvarSenha}
          >
            {salvandoSenha ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <IconLock width={20} height={20} fill="#FFFFFF" />
                <Text style={styles.ctaCheioTexto}>Salvar nova senha</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* 3. APARENCIA */}
      <View>
        <Text style={styles.tituloSecao}>Aparência</Text>
        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel]}>
          <Text style={styles.rotuloCampo}>Tema</Text>
          <Text style={styles.hint}>
            Automático segue o aparelho. A escolha manual vence o aparelho e vale também no mapa.
          </Text>
          <View style={styles.segmentos}>
            {OPCOES_TEMA.map((opt, i) => {
              const ativo = themePref === opt.valor;
              return (
                <TouchableOpacity
                  key={opt.valor}
                  accessibilityRole="button"
                  accessibilityLabel={opt.rotulo}
                  style={[
                    styles.segmento,
                    !layout.ehDesktop && styles.segmentoMovel,
                    !layout.ehDesktop && (i === 0 ? styles.segmentoEsq : i === OPCOES_TEMA.length - 1 ? styles.segmentoDir : null),
                    i === 0 && { borderTopLeftRadius: 12, borderBottomLeftRadius: 12 },
                    i === OPCOES_TEMA.length - 1 && { borderTopRightRadius: 12, borderBottomRightRadius: 12 },
                    i > 0 && { borderLeftWidth: 0 },
                    ativo && styles.segmentoAtivo,
                  ]}
                  onPress={() => setThemePref(opt.valor)}
                >
                  <Text style={[styles.segmentoTexto, !layout.ehDesktop && styles.segmentoTextoMovel, ativo && { color: '#FFFFFF' }]}>{opt.rotulo}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>

      {/* 4. MAPA — item que o modal tinha e a spec nao listou; vem junto. */}
      <View>
        <Text style={styles.tituloSecao}>Mapa</Text>
        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel, { flexDirection: 'row', alignItems: 'center', gap: 16 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.rotuloCampo}>Carregar só a área do mapa</Text>
            <Text style={styles.hint}>
              Traz os clientes da região visível e vai carregando conforme você move o mapa.
              Desligue para carregar a base inteira — é bem mais pesado. Atualiza quando você
              abrir o app de novo.
            </Text>
          </View>
          <Switch value={showOnlyMyArea} onValueChange={onToggleArea} />
        </View>
      </View>

      {/* 5. AREA DO GESTOR */}
      {canViewGestor && (
        <View>
          <Text style={styles.tituloSecao}>Área do gestor</Text>
          <View style={{ gap: 12 }}>
            <TouchableOpacity
              accessibilityRole="link"
              style={[styles.cardLink, !layout.ehDesktop && styles.cardLinkMovel]}
              {...ds({ hover: 'borda', trans: '1' })}
              // Aba nova, menos no iPhone com o app instalado: lá a aba nova cai no
              // Safari, sem a sessão do app, e pede login de novo (utils/abrirGestao).
              {...({ href: '/gestao/', hrefAttrs: atributosDaGestao() } as Record<string, unknown>)}
            >
              <View style={[styles.quadroIcone, !layout.ehDesktop && styles.quadroIconeMovel, { backgroundColor: 'var(--tint-red)' }]}>
                <IconBarGraph width={20} height={20} fill={iconColors.tintRedText} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.cardLinkTitulo, !layout.ehDesktop && styles.cardLinkTituloMovel]}>Abrir painel de gestão</Text>
                <Text style={styles.hint}>Funil do time, travados e gargalo.</Text>
              </View>
              <IconExternalLink width={20} height={20} fill={iconColors.muted} />
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="link"
              style={[styles.cardLink, !layout.ehDesktop && styles.cardLinkMovel]}
              {...ds({ hover: 'borda', trans: '1' })}
              {...({ href: '/gestao/#/time', hrefAttrs: atributosDaGestao() } as Record<string, unknown>)}
            >
              <View style={[styles.quadroIcone, !layout.ehDesktop && styles.quadroIconeMovel, { backgroundColor: 'var(--surface-2)' }]}>
                <IconUserGroup width={20} height={20} fill={iconColors.muted} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.cardLinkTitulo, !layout.ehDesktop && styles.cardLinkTituloMovel]}>Time no cockpit</Text>
                <Text style={styles.hint}>Quem está travado, quem cumpriu e onde agir hoje.</Text>
              </View>
              <IconExternalLink width={20} height={20} fill={iconColors.muted} />
            </TouchableOpacity>
            {/* Os quatro ajustes que o cockpit NAO tem. Eles moravam na aba
                Gestor do app de campo; a aba saiu (o botao passou a levar pro
                /gestao) e eles vieram pra ca' em vez de sumir — sem eles a
                unica forma de mudar cada um seria SQL na producao:

                  route_config ............. o cockpit le' (Prospeccao) e
                                             nunca escreve;
                  seller_classification .... o cockpit so' escreve
                                             'nao_vendedor', dentro do
                                             "Desativar acesso";
                  conta_alvo_dismissed ..... o cockpit nao desfaz descarte;
                  seller_visit_goals ....... o cockpit le' (equipe.ts) e nunca
                                             escreve.

                Ficam aqui, e nao na Rota, porque sao regra do time — valem
                pra todo mundo e mudam raramente. Cada um se abre sozinho;
                fechados, sao quatro linhas.

                O SellerGoalsCard tambem aparece no "Meu desempenho" do
                celular, de onde nao saiu: sem esta copia o gestor no
                COMPUTADOR ficaria sem nenhuma forma de mudar a meta de
                ninguem, porque aquela tela so' monta em tela estreita. */}
            <RouteConfigCard />
            <SellerGoalsCard />
            <SellerClassificationCard />
            <DismissedContaAlvoCard />
          </View>
        </View>
      )}

      {/* 6. ADMINISTRACAO */}
      {isAdmin && (
        <View>
          <Text style={styles.tituloSecao}>Administração</Text>
          <View style={[styles.card, !layout.ehDesktop && styles.cardMovel, styles.cardAdmin, !layout.ehDesktop && styles.cardAdminMovel]}>
            <Text style={styles.rotuloCampo}>Forçar atualização</Text>
            <Text style={[styles.hint, { maxWidth: 560 }]}>
              Recarrega agora o app de todo mundo que está com ele aberto.
              Use com cuidado — usuários no meio de um cadastro perdem o que não foi salvo.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.ctaVazadoNeutro}
              onPress={forcarAtualizacao}
            >
              <IconRefresh width={20} height={20} fill={iconColors.muted} />
              <Text style={styles.ctaVazadoNeutroTexto}>Forçar atualização</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* 7. SOBRE */}
      <View>
        <Text style={styles.tituloSecao}>Sobre</Text>
        <View style={[styles.card, !layout.ehDesktop && styles.cardMovel, { padding: 0, overflow: 'hidden' }]}>
          {linhaLeitura('Versão do app', buildSw, true)}
          <View style={{ padding: 16 }}>
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.ctaSair, !layout.ehDesktop && styles.ctaMovel]}
              {...ds({ hover: 'tintred', trans: '1' })}
              // A15 (handoff v6): os três "Sair" confirmam
              onPress={() => Alert.alert('Sair da conta?', 'Você precisará entrar de novo com e-mail e senha.', [{ text: 'Cancelar', style: 'cancel' }, { text: 'Sair', style: 'destructive', onPress: () => { void logout(); } }])}
            >
              <IconLogout width={20} height={20} fill={iconColors.brandText} />
              <Text style={styles.ctaSairTexto}>Sair da conta</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // ---- Variantes do CELULAR (M7) ----
  // A tela nasceu com valores de desktop (card raio 8 padding 24, campo 40,
  // CTA 40, linhas em duas colunas). Aqui ela COMPOE diferente por largura,
  // como o resto do app — sem duplicar JSX.
  paginaMovel: { padding: 16, paddingBottom: 32, gap: 24, maxWidth: undefined },
  cardMovel: { borderRadius: 16, padding: 16 },
  linhaFoto: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  fotoAvatar: {
    backgroundColor: 'var(--tint-red)',
    borderWidth: 1,
    borderColor: 'var(--border)',
  },
  fotoAvatarTexto: { fontSize: 20, fontWeight: '700', color: 'var(--tint-red-text)' },
  botaoFoto: {
    backgroundColor: 'var(--vermelho-acao)',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
  },
  botaoFotoTexto: { color: '#fff', fontSize: 13, fontWeight: '700' },
  botaoFotoVazio: {
    borderWidth: 1,
    borderColor: 'var(--border)',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
  },
  botaoFotoVazioTexto: { color: 'var(--text-muted)', fontSize: 13, fontWeight: '600' },
  // Conta empilhada: em 390px o par chave-a-esquerda/valor-a-direita quebrava
  // "Rafael Pereira" em duas linhas na coluna estreita.
  linhaMovel: {
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    gap: 2,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  linhaValorMovel: { fontSize: 16, lineHeight: 24, letterSpacing: 0.5, textAlign: 'left' },
  campoMovel: { height: 48, borderRadius: 16, fontSize: 16, lineHeight: 24 },
  ctaMovel: { height: 48, alignSelf: 'stretch', justifyContent: 'center', minWidth: 0 },
  segmentoMovel: { height: 48, borderRadius: 0 },
  segmentoEsq: { borderTopLeftRadius: 12, borderBottomLeftRadius: 12 },
  segmentoDir: { borderTopRightRadius: 12, borderBottomRightRadius: 12 },
  segmentoTextoMovel: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1 },
  cardLinkMovel: { borderRadius: 16, gap: 12 },
  quadroIconeMovel: { borderRadius: 12 },
  cardLinkTituloMovel: { fontSize: 16, lineHeight: 24, letterSpacing: 0.15 },
  cardAdminMovel: { borderLeftWidth: 4 },
  pagina: {
    padding: 24,
    gap: 32,
    maxWidth: 880,
    width: '100%',
    alignSelf: 'center',
    paddingBottom: 120,
  },
  tituloSecao: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    color: 'var(--text-muted)',
    marginBottom: 16,
  },
  card: {
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderColor: 'var(--border)',
    borderRadius: 8,
    padding: 24,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
  },
  linha: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'var(--border)',
  },
  linhaChave: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.5,
    fontWeight: '600',
    color: 'var(--text-faint)',
    flexShrink: 0,
  },
  linhaValor: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.25,
    color: 'var(--text)',
    textAlign: 'right',
    flexShrink: 1,
  },
  nota: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.4,
    color: 'var(--text-faint)',
    padding: 16,
  },
  hint: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4, color: 'var(--text-faint)', marginBottom: 8 },
  rotuloCampo: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.1,
    fontWeight: '600',
    color: 'var(--text-muted)',
    marginBottom: 8,
  },
  gradeSenha: { flexDirection: 'row', gap: 16, maxWidth: 560, marginTop: 8 },
  campo: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'var(--stroke-strong)',
    backgroundColor: 'var(--surface)',
    paddingHorizontal: 16,
    fontSize: 14,
    color: 'var(--text)',
  },
  ctaCheio: {
    marginTop: 16,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'var(--vermelho-acao)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
    minWidth: 220,
  },
  ctaCheioTexto: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1, fontWeight: '600', color: '#FFFFFF' },
  segmentos: { flexDirection: 'row', maxWidth: 360, marginTop: 8 },
  segmento: {
    flex: 1,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: 'var(--stroke-default)',
    backgroundColor: 'var(--surface)',
  },
  segmentoAtivo: { backgroundColor: 'var(--vermelho-acao)', borderColor: 'var(--vermelho-acao)' },
  segmentoTexto: { fontSize: 12, lineHeight: 16, letterSpacing: 0.5, fontWeight: '600', color: 'var(--text-muted)' },
  cardLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 16,
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderColor: 'var(--border)',
    borderRadius: 8,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
  },
  quadroIcone: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  cardLinkTitulo: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1, fontWeight: '600', color: 'var(--text)' },
  cardAdmin: { borderLeftWidth: 3, borderLeftColor: '#CC8C1D' },
  ctaVazadoNeutro: {
    marginTop: 16,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'var(--stroke-default)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
  },
  ctaVazadoNeutroTexto: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1, fontWeight: '600', color: 'var(--text-muted)' },
  ctaSair: {
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'var(--vermelho-acao)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
  },
  ctaSairTexto: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1, fontWeight: '600', color: 'var(--brand-text)' },
});
