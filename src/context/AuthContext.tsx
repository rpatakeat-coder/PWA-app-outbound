import React, { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { supabase } from '../integrations/supabase/client';
import type { Profile } from '../integrations/supabase/types';
import { definirDonoDaFila } from '../utils/filaOffline';

interface AuthContextType {
  user: any | null;
  profile: Profile | null;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  /** Reflete a foto nova no perfil em memoria depois do upload.
   *
   *  Estreito de proposito: quem escreve em `profiles` e' o hook da foto, e
   *  aqui so' entra o que a tela precisa redesenhar. Um `setProfile` aberto no
   *  contexto convidaria qualquer tela a inventar um perfil. */
  definirFotoDoPerfil: (url: string | null) => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<any | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadingProfileFor = useRef<string | null>(null);
  /* O PERFIL NAO SE REBAIXA A CADA EVENTO DE SESSAO (auditoria de velocidade, 03/12/26). Medido na abertura: o
     perfil era lido 4 vezes em 8 s (o supabase-js avisa SIGNED_IN a cada volta de foco e a cada token renovado),
     e cada leitura trocava o objeto do perfil, redesenhava o app inteiro e rebaixava os leads da area. Agora a
     mesma pessoa so relê depois de 5 min, e o perfil igual ao que ja esta na tela nao troca nada. */
  const perfilLidoEm = useRef<{ id: string; quando: number } | null>(null);

  useEffect(() => {
    /* A SESSÃO NÃO CAI POR INTERNET RUIM (26/10/26, Julyan: "toda hora que eles tão abrindo tá pedindo
       pra logar novamente"). Ao abrir depois de um tempo, o token vencido é renovado no servidor
       (Oregon). Se a rede da rua falha nessa hora, o getSession devolve sessão nula com erro de REDE,
       mas a sessão continua guardada e válida — e o app mostrava o login. Medido: o Bruno entrou com
       senha 5 vezes na sexta (23/10) sem nenhuma recusa do servidor no meio. Agora, com sessão guardada
       e erro de rede, o app espera e tenta de novo (até ~1 min); o login só aparece sem sessão guardada
       ou quando o servidor recusa de verdade (aí o próprio supabase-js apaga a sessão). */
    let vivo = true;
    const temSessaoGuardada = () => {
      try { return typeof window !== 'undefined' && Object.keys(window.localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { return false; }
    };
    const restaurar = async (tentativa: number) => {
      const { data: { session }, error: erroSessao } = await supabase.auth.getSession();
      if (!vivo) return;
      if (session?.user) {
        definirDonoDaFila(session.user.id);
        setUser(session.user);
        loadProfile(session.user.id);
        setLoading(false);
        return;
      }
      const deRede = !!erroSessao && (erroSessao.name === 'AuthRetryableFetchError' || !(erroSessao as { status?: number }).status);
      if (deRede && tentativa < 8 && temSessaoGuardada()) {
        setTimeout(() => { void restaurar(tentativa + 1); }, Math.min(2000 * (tentativa + 1), 10000));
        return;
      }
      setLoading(false);
    };
    void restaurar(0);

    // Listen for auth changes. Skip INITIAL_SESSION — getSession above already handled it.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'INITIAL_SESSION') return;
        // a fila offline sabe de quem é a sessão (auditoria 01/11/26): o que outro usuário deixou
        // na fila deste aparelho não sobe com a sessão de quem entrou depois
        definirDonoDaFila(session?.user?.id ?? null);
        if (session?.user) {
          setUser((atual: any) => (atual?.id === session.user.id ? atual : session.user)); // mesma pessoa: mesmo objeto, sem redesenhar o app a cada token renovado
          loadProfile(session.user.id);
          setLoading(false); // a renovação em segundo plano conseguiu antes da nova tentativa
        } else {
          setUser(null);
          setProfile(null);
        }
      }
    );

    return () => { vivo = false; subscription?.unsubscribe(); };
  }, []);

  /* O PERFIL DA ÚLTIMA VEZ ABRE NA HORA (auditoria de velocidade, 05/10/26). Medido como Sandro:
     o perfil levava ~2 s, as regras do setor esperavam por ele, e só então saía a busca dos leads
     da área — pinos aos ~6,4 s. O perfil guardado no aparelho (por pessoa) destrava tudo isso de
     imediato; o do banco chega por trás e substitui. Sair da conta apaga a cópia. */
  const CHAVE_PERFIL = 'takeat-perfil';
  const perfilGuardado = (userId: string): Profile | null => {
    try { const p = JSON.parse(window.localStorage.getItem(CHAVE_PERFIL) ?? 'null'); return p && p.id === userId ? (p as Profile) : null; } catch { return null; }
  };
  const guardarPerfil = (p: Profile | null) => {
    try { if (p) window.localStorage.setItem(CHAVE_PERFIL, JSON.stringify(p)); else window.localStorage.removeItem(CHAVE_PERFIL); } catch { /* sem armazenamento */ }
  };

  const loadProfile = async (userId: string, tentativa = 0) => {
    // Coalesce concurrent calls for the same user into a single request.
    if (loadingProfileFor.current === userId) return;
    if (tentativa === 0 && perfilLidoEm.current?.id === userId && Date.now() - perfilLidoEm.current.quando < 5 * 60_000) return;
    loadingProfileFor.current = userId;
    const guardado = typeof window !== 'undefined' ? perfilGuardado(userId) : null;
    if (guardado) setProfile((atual) => atual ?? guardado);
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (err) {
        if (err.code === 'PGRST116') {
          const { data: authUser } = await supabase.auth.getUser();
          if (authUser.user) {
            const { data: created } = await supabase
              .from('profiles')
              .insert({
                id: userId,
                email: authUser.user.email || '',
                full_name: authUser.user.user_metadata?.full_name || null,
              })
              .select()
              .single();

            if (created) setProfile(created);
          }
        } else if (tentativa < 5) {
          /* O PERFIL QUE FALHA POR REDE TENTA DE NOVO (auditoria 03/12/26): no primeiro login do aparelho com
             sinal ruim, o erro era engolido, o perfil ficava nulo e o mapa abria vazio, sem aviso e sem nova
             tentativa (as regras do setor e os leads esperam o perfil). Agora volta em 2, 4, 6, 8 e 10 s. */
          setTimeout(() => {
            // só se a mesma pessoa ainda está na sessão (não recarrega o perfil de quem saiu)
            void supabase.auth.getSession().then(({ data }) => { if (data.session?.user?.id === userId) void loadProfile(userId, tentativa + 1); });
          }, 2000 * (tentativa + 1));
        }
      } else {
        perfilLidoEm.current = { id: userId, quando: Date.now() };
        setProfile((atual) => (atual && JSON.stringify(atual) === JSON.stringify(data) ? atual : data));
        if (typeof window !== 'undefined') guardarPerfil(data);
      }
    } catch (err) {
      console.error('[AUTH] Erro loadProfile:', err);
    } finally {
      loadingProfileFor.current = null;
    }
  };

  const login = async (email: string, password: string) => {
    try {
      setLoading(true);
      setError(null);
      console.log('[AUTH] Login tentativa:', email);

      const { data, error: err } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (err) throw err;

      if (data.session?.user) {
        definirDonoDaFila(data.session.user.id);
        setUser(data.session.user);
        await loadProfile(data.session.user.id);
      }
      console.log('[AUTH] Login OK');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao fazer login';
      console.log('[AUTH] Login erro:', message);
      setError(message);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Redefinição direta: usa a sessão ativa como prova de identidade
  // (Supabase exige usuário autenticado pra updateUser). Não pede senha antiga
  // nem envia email de verificação — fluxo "esqueci a senha" continua sendo
  // por email/reset link na tela de login, isso aqui é só pra trocar logado.
  const updatePassword = async (newPassword: string) => {
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password: newPassword });
    if (err) {
      const message = err.message || 'Erro ao redefinir senha';
      setError(message);
      throw err;
    }
  };

  const logout = async () => {
    try {
      setLoading(true);
      await supabase.auth.signOut();
      definirDonoDaFila(null);
      setUser(null);
      setProfile(null);
      perfilLidoEm.current = null;
      if (typeof window !== 'undefined') guardarPerfil(null);
      console.log('[AUTH] Logout OK');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao fazer logout';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthContext.Provider value={{
      user,
      profile,
      loading,
      error,
      login,
      logout,
      updatePassword,
      definirFotoDoPerfil: (url) =>
        setProfile((atual) => (atual ? { ...atual, avatar_url: url } : atual)),
      isAuthenticated: !!user,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }
  return context;
}
