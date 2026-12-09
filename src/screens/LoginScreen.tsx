import React, { useState, useEffect } from 'react';
import {
  View,
  TextInput,
  TouchableOpacity,
  Text,
  StyleSheet,
  ActivityIndicator,
  Image,
  ScrollView,
  Keyboard,
  Platform,
} from 'react-native';
import { KeyboardAvoidingView } from '../components/KeyboardAvoidingView';
import { Alert } from '../components/Alert';
import {
  IconLock,
  IconMail,
  useIconColors,
} from '../components/icons';
import { useAuth } from '../context/AuthContext';
import { useLayout } from '../hooks/useLayout';
import { Alert as AlertApp } from '../components/Alert';
import { ds } from './sharedStyles';

export function LoginScreen() {
  const iconColors = useIconColors();
  const layout = useLayout();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const { login, error } = useAuth();

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert('Atenção', 'Preencha e-mail e senha.');
      return;
    }

    try {
      setLoading(true);
      await login(email, password);
    } catch (err) {
      /* A15 (handoff v6): `error` é o estado de ANTES desta tentativa (o setError ainda não
         chegou à tela) — o alerta mostrava o erro velho ou nenhum. A mensagem vem da falha. */
      const bruta = err instanceof Error ? err.message : '';
      const msg = /invalid login credentials/i.test(bruta) ? 'E-mail ou senha incorretos.'
        : /email not confirmed/i.test(bruta) ? 'Este e-mail ainda não foi confirmado.'
        : /network|fetch/i.test(bruta) ? 'Sem conexão. Confira a internet e tente de novo.'
        : bruta || 'Verifique suas credenciais';
      Alert.alert('Erro ao fazer login', msg);
    } finally {
      setLoading(false);
    }
  };

  // O MESMO formulario nas duas composicoes: cartao branco sobre vermelho no
  // celular, bloco de 400px no painel direito no desktop (handoff, tela 8).
  const formulario = (
    <View style={layout.ehDesktop ? styles.webBloco : styles.card}>
      <Text style={[styles.formTitle, layout.ehDesktop && styles.webFormTitle]}>Entrar na conta</Text>

      {layout.ehDesktop && <Text style={styles.webRotulo}>E-mail</Text>}
      <View style={[styles.inputWrap, layout.ehDesktop && styles.webInputWrap, !!error && styles.inputWrapErro]} {...ds({ campo: '1' })}>
        <IconMail width={layout.ehDesktop ? 20 : 16} height={layout.ehDesktop ? 20 : 16} fill={layout.ehDesktop ? iconColors.faint : iconColors.onSurface} />
        <TextInput
          style={styles.input}
          placeholder={layout.ehDesktop ? 'voce@takeat.app' : 'E-mail'}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!loading}
          value={email}
          onChangeText={setEmail}
          placeholderTextColor="var(--text-subtle)"
          accessibilityLabel="E-mail"
        />
      </View>

      {layout.ehDesktop && <Text style={styles.webRotulo}>Senha</Text>}
      <View style={[styles.inputWrap, layout.ehDesktop && styles.webInputWrap, !!error && styles.inputWrapErro]} {...ds({ campo: '1' })}>
        <IconLock width={layout.ehDesktop ? 20 : 16} height={layout.ehDesktop ? 20 : 16} fill={layout.ehDesktop ? iconColors.faint : iconColors.onSurface} />
        <TextInput
          style={styles.input}
          placeholder={layout.ehDesktop ? '••••••••' : 'Senha'}
          secureTextEntry
          editable={!loading}
          value={password}
          onChangeText={setPassword}
          placeholderTextColor="var(--text-subtle)"
          accessibilityLabel="Senha"
        />
      </View>

      {error && <Text style={[styles.errorText, layout.ehDesktop && { fontSize: 12, lineHeight: 16, letterSpacing: 0.4, textAlign: 'left', marginBottom: 0 }]}>{/invalid login credentials/i.test(error) ? 'E-mail ou senha incorretos.' : /email not confirmed/i.test(error) ? 'Este e-mail ainda não foi confirmado.' : /network|fetch/i.test(error) ? 'Sem conexão. Confira a internet e tente de novo.' : error}</Text>}

      <TouchableOpacity
        style={[styles.button, layout.ehDesktop && styles.webBotao, loading && styles.buttonDisabled]}
        onPress={handleLogin}
        disabled={loading}
        activeOpacity={0.8}
        {...ds({ hover: 'darkred', trans: '1' })}
      >
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.buttonText}>Entrar</Text>
        )}
      </TouchableOpacity>

      {(
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() =>
            AlertApp.alert(
              'Redefinir senha',
              'As contas são administradas pela equipe: peça ao administrador para redefinir sua senha — ela pode ser trocada depois em Configurações.',
            )
          }
        >
          <Text style={styles.webEsqueci}>Esqueci minha senha</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  if (layout.ehDesktop) {
    return (
      <View style={styles.webSplit}>
        <View style={styles.webMarca}>
          <Image source={{ uri: '/marca/takeat-logo-branca.png' }} style={styles.webLogo} />
          <View style={{ gap: 12 }}>
            <Text style={styles.webKicker}>Field Sales Outbound</Text>
            <Text style={styles.webFrase}>O campo inteiro numa tela: mapa, rota, agenda e funil.</Text>
          </View>
          <Text style={styles.webNota}>Contas são criadas pelo administrador.</Text>
        </View>
        <View style={styles.webForm}>{formulario}</View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          Platform.OS === 'android' && { paddingBottom: keyboardHeight },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topSection}>
          <Image
            source={require('../../assets/icon.png')}
            style={styles.logo}
          />
          <Text style={styles.title}>Takeat Field Sales</Text>
          <Text style={styles.subtitle}>Mapa, rota, agenda e funil</Text>
        </View>

        <View style={styles.formSection}>
          {formulario}

          <Text style={styles.infoText}>
            Contas são criadas pelo administrador
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  // ---- Login desktop: split panel (handoff, tela 8) ----
  webSplit: { flex: 1, flexDirection: 'row' },
  webMarca: {
    flex: 1,
    backgroundColor: 'var(--vermelho-acao)',
    padding: 64,
    justifyContent: 'space-between',
  },
  webLogo: { width: 152, height: 32, resizeMode: 'contain', alignSelf: 'flex-start' },
  webKicker: {
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 1.3,
    fontWeight: '800',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.7)',
  },
  webFrase: { fontSize: 28, lineHeight: 36, fontWeight: '700', color: '#FFFFFF', maxWidth: 380 },
  webNota: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4, color: 'rgba(255,255,255,0.7)' },
  webForm: {
    flex: 1,
    backgroundColor: 'var(--bg)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 64,
  },
  webBloco: { width: '100%', maxWidth: 400, gap: 16 },
  webEsqueci: { fontSize: 14, lineHeight: 20, letterSpacing: 0.1, fontWeight: '600', color: 'var(--info-text)' },
  webFormTitle: { fontSize: 24, lineHeight: 32, fontWeight: '700', color: 'var(--text)', textAlign: 'left', marginBottom: 16 },
  webRotulo: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.1,
    fontWeight: '600',
    color: 'var(--text-muted)',
    marginBottom: 8,
  },
  inputWrapErro: { borderWidth: 1, borderColor: 'var(--vermelho-acao)' },
  webInputWrap: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'var(--stroke-strong)',
    backgroundColor: 'var(--surface)',
    paddingHorizontal: 16,
    marginBottom: 0,
  },
  webBotao: {
    height: 40,
    borderRadius: 12,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: 24,
    marginTop: 0,
  },
  container: {
    flex: 1,
    backgroundColor: 'var(--vermelho-acao)',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  topSection: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
    paddingBottom: 32,
  },
  logo: {
    width: 80,
    height: 80,
    tintColor: '#fff',
    resizeMode: 'contain',
    marginBottom: 16,
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '500',
  },
  formSection: {
    paddingHorizontal: 24,
    paddingBottom: 40,
  },
  card: {
    backgroundColor: 'var(--surface)',
    borderRadius: 16,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 10,
  },
  formTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: 'var(--text)',
    marginBottom: 20,
    textAlign: 'center',
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'var(--bg)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'var(--border)',
    marginBottom: 12,
    paddingHorizontal: 12,
  },
  inputIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  input: {
    flex: 1,
    paddingVertical: 14,
    fontSize: 16,
    color: 'var(--text)',
  },
  button: {
    backgroundColor: 'var(--vermelho-acao)',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  errorText: {
    color: 'var(--brand-text)',
    fontSize: 13,
    marginBottom: 8,
    textAlign: 'center',
  },
  infoText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
    textAlign: 'center',
    marginTop: 16,
  },
});
