import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MotivoDeTirar } from '../utils/motivoDeTirar';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from '../context/AuthContext';
import type { Client, FieldRoute, FieldRouteStopWithClient } from '../types/client';

// O DIA DE BRASÍLIA (28/09/2026). Era toISOString (UTC): das 21h em diante "hoje" virava
// amanhã — a Agenda mostrava a rota de amanhã como a de hoje, e o "+ Rota de hoje" e o
// "Montar meu dia" gravavam no dia seguinte.
export const todayKey = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

const toRad = (deg: number) => (deg * Math.PI) / 180;

export const distanceMeters = (aLat: number, aLon: number, bLat: number, bLon: number) => {
  const r = 6371000;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(a)));
};

// Bearing (azimute) entre dois pontos em graus (0..360, 0=norte).
// Usado pra calcular pra onde o usuario esta indo a partir do movimento
// — independente de como ele esta segurando o celular.
export const bearingDegrees = (aLat: number, aLon: number, bLat: number, bLon: number) => {
  const φ1 = toRad(aLat);
  const φ2 = toRad(bLat);
  const λ1 = toRad(aLon);
  const λ2 = toRad(bLon);
  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);
  const θ = Math.atan2(y, x);
  return ((θ * 180) / Math.PI + 360) % 360;
};

export const routeEtaMinutes = (meters: number) => Math.max(4, Math.round((meters / 1000 / 22) * 60));

type RoutePayload = {
  routeDate: string;
  title: string;
  source: 'manual' | 'suggested';
  priorityMode: string;
  base?: { latitude: number; longitude: number } | null;
  stops: Array<{ client: Client; distance_meters?: number | null; mandatory_reason?: string | null }>;
};

// sellerId: de quem carregar a rota. Default = usuario logado. O gestor passa o
// auth uid de OUTRO vendedor pra monitorar a rota dele (o RLS de field_routes
// libera o admin a ler qualquer uma). Sem o filtro por seller_id, o gestor
// (que ve todas via RLS) pegava a rota mais recente de qualquer vendedor.
export function useFieldOps(routeDate = todayKey(), enabled = true, sellerId?: string | null) {
  const queryClient = useQueryClient();
  const { user, isAuthenticated } = useAuth();
  const targetSeller = sellerId ?? user?.id ?? null;

  const routesQuery = useQuery<FieldRoute[]>({
    queryKey: ['field_routes', routeDate, targetSeller],
    queryFn: async () => {
      let q = supabase.from('field_routes').select('*').eq('route_date', routeDate);
      if (targetSeller) q = q.eq('seller_id', targetSeller);
      const { data, error } = await q.order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as FieldRoute[];
    },
    enabled: isAuthenticated && enabled,
    /* O PLANO TAMBÉM MUDA FORA DO APARELHO (06/11/26): o Cockpit grava a semana e o gatilho
       plano_mudou cria a parada na hora, mas o app guardava o plano 5 min e não relia ao voltar
       para a tela (refetchOnWindowFocus desligado no padrão) — o agendado no computador só
       aparecia ao recarregar. Aqui, 60 s de validade e releitura ao voltar ao app: duas
       leituras pequenas, no máximo uma vez por minuto. */
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const route = routesQuery.data?.[0] ?? null;

  const stopsQuery = useQuery<FieldRouteStopWithClient[]>({
    queryKey: ['field_route_stops', route?.id],
    queryFn: async () => {
      if (!route?.id) return [];
      const { data, error } = await supabase
        .from('field_route_stops')
        .select('*, client:clients(*)')
        .eq('route_id', route.id)
        .neq('status', 'removed')
        .order('position', { ascending: true });
      if (error) throw error;
      return (data ?? []) as FieldRouteStopWithClient[];
    },
    enabled: isAuthenticated && enabled && !!route?.id,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const saveRoute = useMutation({
    mutationFn: async (payload: RoutePayload) => {
      if (!user?.id) throw new Error('Usuario nao autenticado');

      const { data: routeRow, error: routeError } = await supabase
        .from('field_routes')
        .upsert({
          seller_id: user.id,
          route_date: payload.routeDate,
          title: payload.title,
          status: 'planned',
          source: payload.source,
          priority_mode: payload.priorityMode,
          base_lat: payload.base?.latitude ?? null,
          base_lon: payload.base?.longitude ?? null,
          created_by: user.id,
        }, { onConflict: 'seller_id,route_date' })
        .select()
        .single();
      if (routeError) throw routeError;

      const savedRoute = routeRow as FieldRoute;
      const { error: clearError } = await supabase
        .from('field_route_stops')
        .delete()
        .eq('route_id', savedRoute.id)
        /* a reunião online não é parada de rua: o remontar não a apaga */
        .or('acao.is.null,acao.neq.online');
      if (clearError) throw clearError;

      if (payload.stops.length > 0) {
        const start = new Date(`${payload.routeDate}T09:00:00`);
        const rows = payload.stops.map((stop, index) => {
          const planned = new Date(start.getTime() + index * 75 * 60_000);
          const meters = stop.distance_meters ?? null;
          return {
            route_id: savedRoute.id,
            client_id: stop.client.id,
            position: index + 1,
            planned_at: planned.toISOString(),
            distance_meters: meters,
            estimated_drive_minutes: meters != null ? routeEtaMinutes(meters) : null,
            mandatory_reason: stop.mandatory_reason ?? null,
          };
        });
        const { error: insertError } = await supabase.from('field_route_stops').insert(rows);
        if (insertError) throw insertError;
      }

      return savedRoute;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['field_routes'] });
      queryClient.invalidateQueries({ queryKey: ['field_route_stops'] });
    },
  });

  const updateStops = useMutation({
    mutationFn: async (stops: FieldRouteStopWithClient[]) => {
      if (!route?.id) throw new Error('Nenhuma rota ativa');
      for (const [index, stop] of stops.entries()) {
        const { error } = await supabase
          .from('field_route_stops')
          .update({ position: index + 1 })
          .eq('id', stop.id);
        if (error) throw error;
      }
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] }); },
  });

  const removeStop = useMutation({
    /* o motivo vai junto (15/11/26): quem chama pergunta antes, ou manda o que já sabe */
    mutationFn: async ({ stop, motivo }: { stop: FieldRouteStopWithClient; motivo?: MotivoDeTirar }) => {
      const { error } = await supabase
        .from('field_route_stops')
        .update(motivo ? { status: 'removed', motivo_remocao: motivo } : { status: 'removed' })
        .eq('id', stop.id);
      if (error) throw error;
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] }); },
  });

  const markStopDone = useMutation({
    mutationFn: async (stop: FieldRouteStopWithClient) => {
      const { error } = await supabase
        .from('field_route_stops')
        .update({ status: 'done' })
        .eq('id', stop.id);
      if (error) throw error;
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] }); },
  });

  // Check-in num lead fora do plano vira parada, já feita, no FIM da rota de
  // hoje (prompt final §5 "Rota = fila viva" e §8.2.4). Insere UMA linha: o
  // saveRoute apaga e regrava todas as paradas, e com isso zerava as já feitas.
  // Sem rota hoje, cria a do dia (mesmo upsert do saveRoute). Só na própria
  // rota: quem monitora a de outro vendedor não mexe nela.
  // Mesmo insert de UMA linha, com o status escolhido: 'done' no check-in fora
  // do plano, 'planned' no "+ Rota de hoje" do mapa novo.
  const inserirParada = async (client: Client, status: 'done' | 'planned') => {
      if (!user?.id || targetSeller !== user.id) return null;
      let rotaId = route?.id ?? null;
      if (!rotaId) {
        const { data: rota, error } = await supabase
          .from('field_routes')
          .upsert({
            seller_id: user.id,
            route_date: routeDate,
            title: 'Rota do dia',
            status: 'planned',
            source: 'manual',
            priority_mode: 'manual',
            created_by: user.id,
          }, { onConflict: 'seller_id,route_date' })
          .select()
          .single();
        if (error) throw error;
        rotaId = (rota as FieldRoute).id;
      }
      const { data: atuais, error: erroAtuais } = await supabase
        .from('field_route_stops')
        .select('client_id, position, status, acao')
        .eq('route_id', rotaId);
      if (erroAtuais) throw erroAtuais;
      const linhas = (atuais ?? []) as Array<{ client_id: string; position: number; status: string; acao?: string | null }>;
      if (linhas.some((l) => l.client_id === client.id && l.status !== 'removed' && l.status !== 'skipped')) return null;
      const posicao = linhas.reduce((m, l) => Math.max(m, l.position ?? 0), 0) + 1;
      // Já esteve na rota e foi tirado: a linha existe (índice único rota + lead), então
      // volta a planejada no fim da fila em vez de um INSERT que daria chave duplicada.
      if (linhas.some((l) => l.client_id === client.id)) {
        const { error: eVolta } = await supabase.from('field_route_stops')
          /* a reunião online que saiu do plano volta como visita (revisão 10/12/26) */
          .update({ status, position: posicao, planned_at: new Date().toISOString(), ...(linhas.some((l) => l.client_id === client.id && l.acao === 'online') ? { acao: null } : {}) })
          .eq('route_id', rotaId).eq('client_id', client.id);
        if (eVolta) throw eVolta;
        return posicao;
      }
      const { error } = await supabase.from('field_route_stops').insert({
        route_id: rotaId,
        client_id: client.id,
        position: posicao,
        planned_at: new Date().toISOString(),
        status,
      });
      if (error) throw error;
      return posicao;
  };
  const invalidarRota = () => {
    queryClient.invalidateQueries({ queryKey: ['field_routes'] });
    queryClient.invalidateQueries({ queryKey: ['field_route_stops'] });
  };
  // MONTAR O DIA (microrrotas, 28/09/2026). Grava a ordem que a montagem calculou
  // SEM apagar nada: as feitas continuam feitas e na frente, as do plano que a
  // montagem não usou continuam no fim, as novas entram, as removidas que voltaram
  // revivem. Diferente do saveRoute, que apaga e regrava (e zerava as feitas).
  const montarDia = useMutation({
    mutationFn: async (ordem: Client[]) => {
      if (!user?.id || targetSeller !== user.id) throw new Error('Só dá para montar a sua própria rota.');
      let rotaId = route?.id ?? null;
      if (!rotaId) {
        const { data: rota, error } = await supabase
          .from('field_routes')
          .upsert({
            seller_id: user.id, route_date: routeDate, title: 'Rota do dia', status: 'planned',
            source: 'suggested', priority_mode: 'microrrotas', created_by: user.id,
          }, { onConflict: 'seller_id,route_date' })
          .select()
          .single();
        if (error) throw error;
        rotaId = (rota as FieldRoute).id;
      }
      const { data: atuais, error: e1 } = await supabase
        .from('field_route_stops').select('id, client_id, position, status, acao').eq('route_id', rotaId);
      if (e1) throw e1;
      const linhas = (atuais ?? []) as Array<{ id: string; client_id: string; position: number; status: string; acao?: string | null }>;
      const porCliente = new Map(linhas.map((l) => [l.client_id, l]));
      const feitas = linhas.filter((l) => l.status === 'done').sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      const naOrdem = ordem.filter((c) => porCliente.get(c.id)?.status !== 'done');
      let novas = 0;
      for (const c of naOrdem) {
        const l = porCliente.get(c.id);
        if (!l) {
          const { data: nova, error } = await supabase.from('field_route_stops')
            .insert({ route_id: rotaId, client_id: c.id, position: 1000 + novas, planned_at: new Date().toISOString(), status: 'planned' })
            .select('id, client_id, position, status').single();
          if (error) throw error;
          porCliente.set(c.id, nova as { id: string; client_id: string; position: number; status: string });
          novas += 1;
        } else if (l.status === 'removed') {
          const { error } = await supabase.from('field_route_stops').update(l.acao === 'online' ? { status: 'planned', acao: null } : { status: 'planned' }).eq('id', l.id);
          if (error) throw error;
          novas += 1;
        }
      }
      const usados = new Set(naOrdem.map((c) => c.id));
      const sobras = linhas.filter((l) => l.status === 'planned' && !usados.has(l.client_id)).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      const final = [...feitas.map((l) => l.id), ...naOrdem.map((c) => porCliente.get(c.id)!.id), ...sobras.map((l) => l.id)];
      for (const [i, id] of final.entries()) {
        const { error } = await supabase.from('field_route_stops').update({ position: i + 1 }).eq('id', id);
        if (error) throw error;
      }
      return { novas, total: final.length };
    },
    onSuccess: () => invalidarRota(),
  });

  const adicionarParadaFeita = useMutation({ mutationFn: (client: Client) => inserirParada(client, 'done'), onSuccess: invalidarRota });
  const adicionarParada = useMutation({ mutationFn: (client: Client) => inserirParada(client, 'planned'), onSuccess: invalidarRota });

  // Alterna status entre 'done' e 'planned' — usado pelo checkbox da lista
  // de stops, pra permitir desfazer um marcado por engano.
  const toggleStopDone = useMutation({
    mutationFn: async (stop: FieldRouteStopWithClient) => {
      const nextStatus = stop.status === 'done' ? 'planned' : 'done';
      const { error } = await supabase
        .from('field_route_stops')
        .update({ status: nextStatus })
        .eq('id', stop.id);
      if (error) throw error;
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['field_route_stops'] }); },
  });

  /* REUNIÃO ONLINE (0314, 10/12/26): mora na rota (é a parada que o Planejamento grava), mas não é porta.
     Sai daqui de toda conta de rua (mapa, ordem, "N de 6", Cheguei) e vem à parte em `online`. */
  const todas = stopsQuery.data;
  const separadas = useMemo(() => {
    const l = todas ?? [];
    const on = (s: FieldRouteStopWithClient) => (s as { acao?: string | null }).acao === 'online';
    return { stops: l.filter((s) => !on(s)), online: l.filter(on) };
  }, [todas]);

  return {
    route,
    stops: separadas.stops,
    online: separadas.online,
    isLoading: routesQuery.isLoading || stopsQuery.isLoading,
    // a leitura do plano falhou: a tela não pode tratar como "sem rota" (auditoria 16/10/26)
    erro: routesQuery.isError || stopsQuery.isError,
    saveRoute,
    updateStops,
    removeStop,
    adicionarParadaFeita,
    montarDia,
    adicionarParada,
    markStopDone,
    toggleStopDone,
  };
}
