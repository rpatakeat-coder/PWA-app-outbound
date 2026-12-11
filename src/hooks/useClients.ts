import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../integrations/supabase/client';
import { origemDoLeadHs } from '../utils/origemDoLead';
import { gravacaoSemMapa } from '../utils/precisaoDoPino';
import { useAuth } from '../context/AuthContext';
import type { Client, ClientFormData } from '../types/client';
import { bboxAround, boundsKey, roundCoordsForKey, type Bounds } from '../utils/area';
import { concluirTarefaHubspot, createVisitTask, sendHubspotEvent } from '../utils/hubspotSync';
import { FUNNEL_STAGE_IDS, STAGES, VISITA_STAGE_ID, VISITA_STAGE_LABEL } from '../constants/stages';
import { Toast } from '../components/Toast';

const mapRow = (row: any): Client => row as Client;

// Colunas trazidas na listagem, explicitas em vez de `*`.
//
// A tabela tem 59 colunas e ~5.5k linhas: em JSON isso da' ~8,6 MB, baixados
// e parseados na thread principal a cada carga — no celular esse parse e' o
// que trava a abertura do app.
//
// As 11 ausentes daqui (categoria, complemento, data_primeiro_contato,
// data_ultimo_contato, faturamento_anual, import_batch_id, is_archived, pais,
// precision_meters, tags, tipo_negocio) nao sao lidas em nenhum ponto do app.
// Cortam pouco em VALOR — quase todas estao vazias — mas o JSON repete o NOME
// da coluna em toda linha, entao 11 chaves x 5.5k linhas ja' evitam ~1,5 MB
// de `"coluna":null`.
//
// ATENCAO ao adicionar coluna nova que a tela use: ela precisa entrar aqui. O
// tipo Client continua declarando o campo, entao o TypeScript NAO acusa a
// ausencia — o valor simplesmente chega undefined em runtime.
export const CLIENT_LIST_COLUMNS = [
  'id', 'nome', 'empresa', 'email', 'telefone',
  'endereco', 'numero', 'bairro', 'cidade', 'estado', 'cep',
  'latitude', 'longitude', 'geo_source', 'geo_approximate',
  'status', 'etapa', 'origem', 'observacoes',
  'created_at', 'created_by', 'updated_at', 'updated_by',
  'visited_at', 'visited_at_lat', 'visited_at_lon', 'visited_by', 'visit_count',
  'id_hubspot', 'url_hubspot', 'vendedor_id_hubspot', 'won_at',
  'hs_etapa_uso', 'hs_situacao', 'hs_qtd_comandas', 'hs_ultima_comanda_em',
  'hs_uso_sincronizado_em', 'hs_cancelamento_solicitado_em',
  'hs_stage_entered_at', 'hs_last_activity_at',
  // 0221: o motivo do cancelamento (só o cartão lê; fora da carga do mapa)
  'hs_churn_motivo_macro', 'hs_churn_motivo_micro', 'hs_churn_motivo_texto', 'hs_churn_setor',
  // 0254: o plano contratado e a assinatura do cliente (só o cartão lê; fora da carga do mapa)
  'hs_plano', 'hs_assinatura',
  // 0309: o faturamento do mês e o mês (só o cartão lê; fora da carga do mapa)
  'hs_faturamento', 'hs_faturamento_ref',
  'conta_alvo_place_id', 'conta_alvo_rating', 'conta_alvo_reviews',
  'conta_alvo_dismissed', 'conta_alvo_dismissed_at',
  'conta_alvo_dismissed_by', 'conta_alvo_dismissed_by_name',
  'atualizacao_diaria',
  // 0102: de onde o lead veio (etiqueta de origem do mapa novo).
  'origem_lead', 'origem_detalhe', 'entrou_em', 'lead_prospeccao_id',
  // 0106: lead de teste (some do mapa para quem não é admin).
  'is_teste',
  // 0110: motor das contas-alvo (alerta "sumiu do Google" no card).
  'motor_status', 'motor_conferido_em',
  // Ficha de rua: "Tipo de lugar" só aparece quando falta.
  'categoria',
].join(',');

// CARGA DO MAPA ENXUTA (auditoria de velocidade, 28/09/2026). A consulta em massa (a área
// da tela; para o gestor, a base inteira de 9 mil linhas em 10 páginas) baixava as 56
// colunas acima para cada pino. Saem daqui:
//   - as que o app não lê em lugar nenhum: origem, created_by, updated_by, visited_at_lat,
//     visited_at_lon, won_at, conta_alvo_dismissed_at/_by/_by_name, atualizacao_diaria;
//   - as que só o CARTÃO lê (ele relê a linha inteira ao abrir, App.tsx): created_at,
//     updated_at, hs_etapa_uso, hs_ultima_comanda_em, hs_uso_sincronizado_em,
//     hs_cancelamento_solicitado_em, hs_stage_entered_at, hs_last_activity_at,
//     origem_detalhe, entrou_em, motor_conferido_em.
// FICAM, de propósito, numero/cep/email/observacoes/geo_source/url_hubspot/categoria: há
// caminhos que GRAVAM de volta o objeto do mapa (editar, telefone, mover pino, ficha de
// rua, create_pin do "É meu") e um campo ausente viraria NULL no banco e no HubSpot.
// Inventário completo por coluna: auditoria de 28/09 (memória velocidade-banco-em-oregon).
const SO_DO_CARTAO_OU_SEM_USO = new Set([
  'origem', 'created_by', 'updated_by', 'visited_at_lat', 'visited_at_lon', 'won_at',
  'conta_alvo_dismissed_at', 'conta_alvo_dismissed_by', 'conta_alvo_dismissed_by_name', 'atualizacao_diaria',
  'created_at', 'updated_at', 'hs_etapa_uso', 'hs_ultima_comanda_em', 'hs_uso_sincronizado_em',
  'hs_cancelamento_solicitado_em', 'hs_stage_entered_at', 'hs_last_activity_at',
  'origem_detalhe', 'entrou_em', 'motor_conferido_em',
  'hs_churn_motivo_macro', 'hs_churn_motivo_micro', 'hs_churn_motivo_texto', 'hs_churn_setor',
  'hs_plano', 'hs_assinatura', 'hs_faturamento', 'hs_faturamento_ref',
]);
export const CLIENT_MAP_COLUMNS = CLIENT_LIST_COLUMNS.split(',').filter((c) => !SO_DO_CARTAO_OU_SEM_USO.has(c)).join(',');

export type AreaFilter = { lat: number; lon: number; radiusKm: number };

/**
 * Busca clientes por NOME/EMPRESA/CIDADE direto no banco.
 *
 * Existe porque a listagem principal passou a trazer só a área visível do
 * mapa: sem isto, procurar um cliente que está a 80 km não acharia nada. O
 * filtro em memória continua valendo pro que já está carregado; este hook
 * cobre o resto da base.
 */
export function useClientSearch(term: string) {
  const { isAuthenticated } = useAuth();
  const limpo = term.trim();

  return useQuery<Client[]>({
    // Termo na chave: cada busca tem seu próprio cache.
    queryKey: ['clients-search', limpo],
    enabled: isAuthenticated && limpo.length >= 2,
    // Resultado de busca envelhece rápido, mas não a ponto de refazer a
    // consulta a cada tecla que reabre o mesmo termo.
    staleTime: 60 * 1000,
    queryFn: async () => {
      // Escapa os curingas do LIKE pra uma busca por "100%" não virar
      // "qualquer coisa" e varrer a tabela inteira.
      const escapado = limpo.replace(/[%_\\]/g, (m) => `\\${m}`);
      const alvo = `%${escapado}%`;

      const { data, error } = await supabase
        .from('clients')
        .select(CLIENT_LIST_COLUMNS)
        .eq('is_archived', false)
        // `or` com ilike: mesmos campos que o filtro em memória usa.
        .or(
          [
            `nome.ilike.${alvo}`,
            `empresa.ilike.${alvo}`,
            `cidade.ilike.${alvo}`,
            `bairro.ilike.${alvo}`,
            `endereco.ilike.${alvo}`,
          ].join(','),
        )
        // Teto baixo de propósito: é uma lista de sugestões, não um relatório.
        // Sem ele, buscar "a" traria a base inteira e desfaria o ganho.
        .limit(50);

      if (error) throw error;
      return (data ?? []).map(mapRow);
    },
  });
}

/** Corpo do `create_pin`. Extraido pra o REENVIO usar exatamente o mesmo que o
 *  cadastro — dois formatos divergindo seria a proxima surpresa silenciosa.
 *
 *  `ownerId` e' parametro em vez de sair do profile: no cadastro o dono e' quem
 *  esta criando; no reenvio o lead ja' tem dono, e recriar o deal em nome de
 *  quem clicou "tentar de novo" roubaria o lead (foi o incidente "Acaraje da
 *  Pri", 29/07/2026). */
function payloadCreatePin(c: Client, ownerId: string, ownerNome: string): Record<string, unknown> {
  return {
    type: 'create_pin',
    // uuid do pin no app — a edge grava como id_pin_app_outbound e DEDUPLICA
    // por ele. E' o que torna o reenvio seguro: nao nasce um segundo deal.
    id: c.id,
    bairro: c.bairro,
    celular: c.telefone,
    cep: c.cep,
    cidade: c.cidade,
    dealname: c.empresa ?? c.nome,
    email: c.email,
    estado_uf: c.estado,
    id_hubspot: c.id_hubspot,
    latitude: c.latitude !== null ? String(c.latitude) : null,
    logradouro: c.endereco,
    longitude: c.longitude !== null ? String(c.longitude) : null,
    nome: c.nome,
    numero_do_local: c.numero,
    observacoes: c.observacoes,
    url: c.url_hubspot,
    vendedor_id: ownerId,
    vendedor_nome: ownerNome,
    origem_do_lead: origemDoLeadHs(c),
  };
}

export function useClients(
  opts: {
    areaFilter?: AreaFilter | null;
    /**
     * Caixa da área VISÍVEL do mapa. Quando presente, manda no recorte e o
     * `areaFilter` (raio fixo em volta do GPS) é ignorado — carregar o que
     * está na tela é mais direto que um raio de 200 km em volta do vendedor.
     */
     bounds?: Bounds | null;
    enabled?: boolean;
  } = {},
) {
  const { areaFilter = null, bounds = null, enabled: callerEnabled = true } = opts;
  const queryClient = useQueryClient();
  const { isAuthenticated, user, profile } = useAuth();

  // Viewer (somente leitura) enxerga TODOS os status, de qualquer setor e de
  // qualquer vendedor — ignora o recorte de sector_visibility. A UI dele filtra
  // por multi-selecao de chips; o corte por setor nao faz sentido pra um perfil
  // de visao ampla (marketing/onboarding acompanhando o mapa inteiro).
  const isViewer = profile?.role === 'view';

  // Load visibility rules for user's sector
  // As regras do setor da última vez destravam a busca dos leads na hora (05/10/26); a leitura
  // nova sai junto e, se mudou, a busca refaz com ela.
  const chaveVis = `takeat-visibilidade:${profile?.sector || 'Geral'}`;
  const visibilidadeGuardada = (() => { try { const v = JSON.parse(window.localStorage.getItem(chaveVis) ?? 'null'); return Array.isArray(v) ? (v as string[]) : undefined; } catch { return undefined; } })();
  const visibilityQuery = useQuery<string[]>({
    queryKey: ['visibility', profile?.sector],
    queryFn: async () => {
      const sector = profile?.sector || 'Geral';
      const { data, error } = await supabase
        .from('sector_visibility')
        .select('status_slug')
        .eq('sector', sector);
      // falha não pode virar "[]" guardado: lista vazia desliga o recorte por setor
      if (error) throw error;
      const lista = (data || []).map((r: any) => r.status_slug);
      try { window.localStorage.setItem(`takeat-visibilidade:${sector}`, JSON.stringify(lista)); } catch { /* sem armazenamento */ }
      return lista;
    },
    initialData: visibilidadeGuardada,
    initialDataUpdatedAt: 0,
    // Viewer ignora sector_visibility, entao nem busca as regras.
    enabled: isAuthenticated && !!profile && !isViewer,
  });

  // Load dynamic statuses
  const statusesQuery = useQuery({
    queryKey: ['client_statuses'],
    queryFn: async () => {
      const { data } = await supabase
        .from('client_statuses')
        .select('*')
        .eq('is_active', true)
        .order('sort_order');
      return data || [];
    },
    enabled: isAuthenticated,
  });

  /* GANHO NO MAPA DO EXECUTIVO (05/11/26). A venda do Field Sales fica com status `ganho_fs` até o
     onboarding, e o setor Outbound só libera cliente, churn e lead em sector_visibility: os pinos das
     vendas do próprio time sumiam do mapa dele (36 pinos, e os 34 pinos juntados da 0251 ficaram
     nesses). Ganho é cliente: quem vê cliente vê ganho. */
  const allowedStatuses = useMemo(() => {
    const v = visibilityQuery.data;
    if (!Array.isArray(v) || !v.includes('cliente') || v.includes('ganho_fs')) return v;
    return [...v, 'ganho_fs'];
  }, [visibilityQuery.data]);

  // Chave de cache: usa coords arredondadas pra não invalidar a cada
  // metro de jitter de GPS. A query em si usa lat/lon raw pra precisão.
  // Com `bounds` a chave vem da própria caixa, que já chega encaixada na
  // grade — arrastar o mapa um pouco reaproveita o cache em vez de rebuscar.
  const recorteCacheKey = bounds
    ? `bounds:${boundsKey(bounds)}`
    : areaFilter
      ? `area:${JSON.stringify({ ...roundCoordsForKey(areaFilter.lat, areaFilter.lon), r: areaFilter.radiusKm })}`
      : null;
  // O CACHE TEM DONO (auditoria 01/11/26): a chave não tinha o usuário e o `placeholderData`
  // segurava a lista anterior — depois de trocar de conta no mesmo aparelho, quem entrava via
  // por um instante os leads de quem saiu. O uid vai no fim da chave (o prefixo ['clients']
  // das invalidações continua casando) e a lista anterior só fica se for do mesmo usuário.
  const donoDoCache: string | null = user?.id ?? null;

  const query = useQuery<Client[]>({
    queryKey: ['clients', allowedStatuses, recorteCacheKey, donoDoCache],
    queryFn: async () => {
      // PostgREST capa em 1000 linhas por padrão. Pagina em blocos pra trazer
      // todos os clientes do setor sem precisar mexer no max-rows do servidor.
      const PAGE_SIZE = 1000;
      // Monta a consulta de UMA pagina. ORDER BY estavel e OBRIGATORIO com
      // paginacao por .range(): sem ele o PostgREST/Postgres nao garante a
      // mesma ordem entre as paginas, entao linhas na fronteira podem ser
      // PULADAS ou duplicadas — o lead "some" da lista de forma intermitente.
      const pagina = (from: number, contar: boolean) => {
        let q = supabase
          .from('clients')
          .select(CLIENT_MAP_COLUMNS, contar ? { count: 'exact' } : undefined)
          // Pino ARQUIVADO (juntado com outro, ver pinos_juntados) não vai para o mapa: ficava
          // empilhado em cima do pino certo e o Cheguei gravava a visita nele (14/10/26).
          .eq('is_archived', false)
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);

        // Viewer nao filtra por status aqui (ve tudo); os demais respeitam o
        // recorte de sector_visibility.
        if (!isViewer && allowedStatuses && allowedStatuses.length > 0) {
          q = q.in('status', allowedStatuses);
        }

        // Filtro espacial via bounding box. Clientes sem lat/lon ficam de
        // fora porque .gte/.lte em NULL nunca casa — desejável: cliente
        // sem geo não tem como entrar no raio mesmo.
        //
        // `bounds` (área visível do mapa) tem precedência sobre o raio fixo
        // em volta do GPS: quando o mapa manda, é o que está na tela que
        // interessa, não onde o vendedor está parado.
        const bbox = bounds
          ? bounds
          : areaFilter
            ? bboxAround(areaFilter.lat, areaFilter.lon, areaFilter.radiusKm)
            : null;

        if (bbox) {
          q = q
            .gte('latitude', bbox.latMin)
            .lte('latitude', bbox.latMax)
            .gte('longitude', bbox.lonMin)
            .lte('longitude', bbox.lonMax);
        }
        return q;
      };

      // PAGINAS EM PARALELO (26/09/2026). A base inteira sao ~9 mil linhas; o
      // laco antigo pedia uma pagina so' depois da anterior chegar e o app
      // ficava 12 s em "Carregando..." com a rede ociosa. Agora a primeira
      // pagina traz o total e as demais saem todas juntas: ~3 s.
      // SEM CONTAGEM NA CAIXA DO MAPA (auditoria 16/10/26): o count=exact custava 215 ms contra
      // 30 ms sem ele, na mesma consulta. A caixa mais cheia tem ~950 pinos, então quase sempre
      // vem numa página só; se vier cheia, as próximas seguem por id (keyset), sem OFFSET.
      // A base inteira (sem caixa) continua contando para buscar as páginas em paralelo.
      const temCaixa = !!(bounds || areaFilter);
      if (temCaixa) {
        const all: any[] = [];
        let ultimo: string | null = null;
        for (let k = 0; k < 50; k++) {
          let q = pagina(0, false);
          if (ultimo) q = q.gt('id', ultimo);
          const r = await q;
          if (r.error) throw r.error;
          const linhas = r.data ?? [];
          all.push(...linhas);
          if (linhas.length < PAGE_SIZE) break;
          ultimo = String((linhas[linhas.length - 1] as any).id);
        }
        return all.map(mapRow);
      }
      const primeira = await pagina(0, true);
      if (primeira.error) throw primeira.error;
      const all: any[] = [...(primeira.data ?? [])];
      const total = primeira.count ?? all.length;
      if (all.length === PAGE_SIZE && total > PAGE_SIZE) {
        const inicios: number[] = [];
        for (let from = PAGE_SIZE; from < total; from += PAGE_SIZE) inicios.push(from);
        const resto = await Promise.all(inicios.map((from) => pagina(from, false)));
        for (const r of resto) {
          if (r.error) throw r.error;
          all.push(...(r.data ?? []));
        }
        // Se entrou linha entre a contagem e as paginas, a ultima vem cheia:
        // continua em serie ate' vir uma pagina curta (o comportamento antigo).
        let from = PAGE_SIZE * (inicios.length + 1);
        let cheia = (resto[resto.length - 1]?.data ?? []).length === PAGE_SIZE;
        while (cheia) {
          const r = await pagina(from, false);
          if (r.error) throw r.error;
          all.push(...(r.data ?? []));
          cheia = (r.data ?? []).length === PAGE_SIZE;
          from += PAGE_SIZE;
        }
      }
      return all.map(mapRow);
    },
    // Quando a queryKey muda (ex.: vendedor andou ~1km e o areaCacheKey
    // rotacionou), mantem a lista ANTERIOR na tela enquanto a nova area
    // carrega — sem isso o app inteiro vira "Carregando..." no meio do uso
    // (isLoading fica true por nao haver cache pra key nova).
    placeholderData: (prev: Client[] | undefined, anterior) => (anterior?.queryKey[3] === donoDoCache ? prev : undefined),
    /* A ÁREA NÃO SE REBAIXA AO VOLTAR PARA O APP (05/11/26). O padrão do app (5 min + rebuscar ao voltar
       à tela) baixava a área inteira toda vez que o executivo voltava do WhatsApp ou do Waze: ~7.500 cargas
       num dia, no dia em que o banco Nano travou e o plano gratuito estourou o tráfego. A área já se mantém
       em dia sozinha pela releitura de 60 s logo abaixo (só o que mudou, por updated_at); então ela vale
       30 min e não rebusca no foco. Trocar de área (arrastar o mapa) continua buscando. */
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    // Viewer nao espera o sector_visibility (desabilitado pra ele); os demais
    // so disparam depois que as regras de visibilidade chegaram.
    enabled: callerEnabled && isAuthenticated && (isViewer || visibilityQuery.isFetched || visibilityQuery.data !== undefined),
  });

  /* O MAPA RELÊ SOZINHO (prancha "Mapa do Executivo", decisão 8, 15/10/26): ao voltar para a
     tela e a cada 60 s com sinal. Recarregar a área inteira a cada minuto seria baixar milhares
     de linhas no 4G; aqui vem só o que mudou (updated_at depois da última leitura), dentro da mesma
     caixa, e entra no cache por cima — o que o Cockpit mudou aparece no mapa em até 60 s. Pino
     arquivado no meio do caminho sai do cache. */
  const ultimaLeituraRef = useRef<{ chave: string; em: string } | null>(null);
  useEffect(() => {
    const chaveAtual = JSON.stringify(['clients', allowedStatuses, recorteCacheKey, donoDoCache]);
    if (query.dataUpdatedAt && ultimaLeituraRef.current?.chave !== chaveAtual) {
      ultimaLeituraRef.current = { chave: chaveAtual, em: new Date(query.dataUpdatedAt - 5000).toISOString() };
    }
  }, [query.dataUpdatedAt, allowedStatuses, recorteCacheKey, donoDoCache]);
  useEffect(() => {
    if (!callerEnabled || !isAuthenticated) return;
    let rodando = false;
    const reler = async () => {
      const marca = ultimaLeituraRef.current;
      if (rodando || !marca || document.visibilityState !== 'visible' || !navigator.onLine) return;
      rodando = true;
      const agora = new Date(Date.now() - 5000).toISOString();
      try {
        const bbox = bounds ?? (areaFilter ? bboxAround(areaFilter.lat, areaFilter.lon, areaFilter.radiusKm) : null);
        let q = supabase.from('clients').select(`${CLIENT_MAP_COLUMNS},is_archived,updated_at`).gt('updated_at', marca.em).order('updated_at').limit(500);
        if (!isViewer && allowedStatuses && allowedStatuses.length > 0) q = q.in('status', allowedStatuses);
        if (bbox) q = q.gte('latitude', bbox.latMin).lte('latitude', bbox.latMax).gte('longitude', bbox.lonMin).lte('longitude', bbox.lonMax);
        const { data, error } = await q;
        if (error || !data) return;
        // veio o teto (500): a marca vai só até a última linha lida, a próxima volta busca o resto (antes o resto ficava velho)
        if (ultimaLeituraRef.current?.chave === marca.chave ) ultimaLeituraRef.current = { chave: marca.chave, em: data.length < 500 ? agora : String((data[data.length - 1] as { updated_at?: string }).updated_at ?? agora) };
        if (!data.length) return;
        const linhas = data as unknown as Record<string, unknown>[];
        const vivos = linhas.filter((r) => !r.is_archived).map((r) => mapRow(r));
        const mortos = new Set(linhas.filter((r) => r.is_archived).map((r) => String(r.id)));
        queryClient.setQueryData<Client[]>(['clients', allowedStatuses, recorteCacheKey, donoDoCache], (lista) => {
          if (!lista) return lista;
          const porId = new Map(vivos.map((c) => [c.id, c]));
          const nova = lista.filter((c) => !mortos.has(c.id)).map((c) => (porId.has(c.id) ? { ...c, ...porId.get(c.id)! } : c));
          const ja = new Set(nova.map((c) => c.id));
          for (const c of vivos) if (!ja.has(c.id)) nova.push(c);
          return nova;
        });
      } finally { rodando = false; }
    };
    const t = setInterval(() => { void reler(); }, 60 * 1000);
    const aoVoltar = () => { if (document.visibilityState === 'visible') void reler(); };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('online', aoVoltar);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', aoVoltar); window.removeEventListener('online', aoVoltar); };
  }, [callerEnabled, isAuthenticated, isViewer, allowedStatuses, recorteCacheKey, donoDoCache]); // eslint-disable-line react-hooks/exhaustive-deps

  // SALVAR NAO ESPERA A BASE RECARREGAR (26/09/2026). O onSuccess devolvia a
  // promessa do invalidateQueries, e o mutateAsync so' resolvia depois do
  // refetch inteiro: "Salvando..." por 10 s no cadastro (a base do gestor sao
  // ~9 mil linhas). Agora a linha gravada entra direto no cache e o refetch
  // corre por baixo, sem ninguem esperar.
  const mexerNoCache = (fn: (lista: Client[]) => Client[]) => {
    queryClient.setQueriesData<Client[]>({ queryKey: ['clients'] }, (lista) => (lista ? fn(lista) : lista));
  };
  const trocarNoCache = (c: Client) => mexerNoCache((lista) => {
    const i = lista.findIndex((x) => x.id === c.id);
    if (i < 0) return [...lista, c];
    const nova = lista.slice(); nova[i] = { ...lista[i], ...c }; return nova;
  });
  const recarregarPorBaixo = () => { void queryClient.invalidateQueries({ queryKey: ['clients'] }); };

  const addClient = useMutation({
    mutationFn: async (form: ClientFormData) => {
      const insertPayload: Record<string, unknown> = {
        nome: form.nome,
        empresa: form.empresa ?? null,
        endereco: form.endereco ?? null,
        numero: form.numero ?? null,
        cep: form.cep ?? null,
        cidade: form.cidade ?? null,
        estado: form.estado ?? null,
        bairro: form.bairro ?? null,
        telefone: form.telefone ?? null,
        email: form.email ?? null,
        status: form.status,
        latitude: form.latitude,
        longitude: form.longitude,
        observacoes: form.observacoes ?? null,
        created_by: user?.id,
        // O criador eh o responsavel inicial do lead. Salva o id_hubspot
        // dele em vendedor_id_hubspot pra alimentar o filtro "meus leads"
        // e a opcao "somente meus leads" na rota. Se o perfil nao tiver
        // id_hubspot, fica NULL ("sem responsavel").
        vendedor_id_hubspot: profile?.id_hubspot ?? null,
        // Cadastros via pin no mapa/coords têm lat/lon preciso (o usuário aponta
        // o lugar). Via CEP, porém, o geocoding pode cair no centroide da rua
        // quando o OSM não tem o número — nesse caso o CEPStep manda
        // geo_approximate=true e a gente respeita (raio de check-in maior).
        // 02/11/26: o cadastro do mapa diz a origem ('checkin'/'mapa' na porta, 'geocode' pelo
        // endereço); quem não diz (cadastro outbound) segue 'coords', como antes.
        geo_source: form.geo_source ?? 'coords',
        geo_approximate: form.geo_approximate ?? false,
        ...(form.origem_lead ? { origem_lead: form.origem_lead } : {}),
        ...(form.conta_alvo_place_id ? { conta_alvo_place_id: form.conta_alvo_place_id } : {}),
        ...(form.conta_alvo_rating != null ? { conta_alvo_rating: form.conta_alvo_rating, conta_alvo_reviews: form.conta_alvo_reviews ?? null } : {}),
      };

      let { data, error } = await supabase
        .from('clients')
        .insert(insertPayload)
        .select()
        .single();
      // Banco sem a 0247 recusando 'mapa' (check): grava 'coords' APROXIMADO, nunca exato (02/11/26).
      if (error && (error as { code?: string }).code === '23514' && insertPayload.geo_source === 'mapa') {
        ({ data, error } = await supabase.from('clients')
          .insert({ ...insertPayload, ...gravacaoSemMapa({ geo_source: 'mapa', geo_approximate: insertPayload.geo_approximate === true }) })
          .select().single());
      }
      if (error) throw error;
      const client = mapRow(data);

      // Roda em background: a edge function hubspot-sync cria contato+deal no
      // HubSpot e ja grava clients.id_hubspot/url_hubspot server-side (deduped
      // por id do pin, entao um retry nao cria deal duplicado). Isso destrava o
      // botão "Mover para etapa" pro pin recém-criado sem fechar/abrir o app.
      //
      // A mutation principal retorna assim que o INSERT no Supabase termina —
      // o usuário vê o pin na hora. O enriquecimento chega em ~1-3s.
      //
      // Se o sendHubspotEvent LANCAR (erro ambiguo de rede num create_pin — que
      // NAO cai pro n8n justamente pra nao duplicar), a edge pode ter criado o
      // deal e gravado o id server-side mesmo assim. Por isso, em erro, a gente
      // re-consulta o Supabase algumas vezes: se o id apareceu, foi sucesso.
      (async () => {
        const applyIdFromResponse = async (body: unknown): Promise<boolean> => {
          // Aceita { id_hubspot } (edge/n8n), { deal_id }, { id }, ou "123" cru.
          const asObj = (typeof body === 'object' && body ? body : null) as Record<string, unknown> | null;
          const idHubspot =
            typeof body === 'string' ? body :
            (asObj?.id_hubspot ?? asObj?.deal_id ?? asObj?.id ?? null);
          if (!idHubspot) return false;
          const urlHubspot = (asObj?.url_hubspot ?? asObj?.url ?? null) as string | null;
          const updatePayload: Record<string, unknown> = { id_hubspot: String(idHubspot) };
          if (urlHubspot) updatePayload.url_hubspot = urlHubspot;
          // O create_pin sempre abre o negocio em Prospeccao (CREATE_PIN_STAGE_ID
          // da hubspot-sync). Sem gravar aqui, o lead ficava sem etapa — fora do
          // funil no app e no Cockpit — ate' a sincronizacao da noite.
          if (!client.etapa) updatePayload.etapa = 'Prospecção';
          const { error: updErr } = await supabase
            .from('clients')
            .update(updatePayload)
            .eq('id', client.id);
          if (updErr) {
            console.warn('[WEBHOOK] update id_hubspot falhou:', updErr.message);
            return false;
          }
          trocarNoCache({ ...client, ...(updatePayload as Partial<Client>) });
          return true;
        };

        // Re-le clients.id_hubspot do banco (a edge grava server-side). Usado
        // como confirmacao quando a resposta HTTP se perdeu.
        const pollIdFromDb = async (): Promise<boolean> => {
          for (let attempt = 1; attempt <= 5; attempt++) {
            const { data: row } = await supabase
              .from('clients')
              .select('id_hubspot')
              .eq('id', client.id)
              .maybeSingle();
            if (row?.id_hubspot) return true;
            await new Promise((r) => setTimeout(r, 2000));
          }
          return false;
        };

        try {
          const body = await sendHubspotEvent(
            // No cadastro o dono e' quem esta criando o pin.
            payloadCreatePin(client, profile?.id_hubspot ?? '', profile?.full_name ?? ''),
          );

          const applied = await applyIdFromResponse(body);
          if (!applied) {
            // Resposta sem id (ex.: fallback n8n sem corpo) — confirma pelo banco.
            await pollIdFromDb();
            recarregarPorBaixo();
          }
        } catch (err) {
          // Erro ambiguo: a edge pode ter criado o deal e gravado o id. Confirma
          // pelo banco antes de dar por perdido (nao reenvia — evita duplicar).
          console.warn('[WEBHOOK] cadastro manual: erro no sync, confirmando pelo banco:', err);
          await pollIdFromDb();
          queryClient.invalidateQueries({ queryKey: ['clients'] });
        }
      })();

      trocarNoCache(client);
      return client;
    },
    onSuccess: recarregarPorBaixo,
  });

  const updateClient = useMutation({
    mutationFn: async ({ id, ...form }: ClientFormData & { id: string }) => {
      // Snapshot do estado anterior pra decidir, depois do UPDATE, se algum
      // campo "monitorado" pelo consumidor externo mudou — sem isso o sync
      // de update dispararia mesmo em edicoes que so mexem em status/etapa,
      // gerando ruido no HubSpot. Le do BANCO (nao do cache): edicao de lead e'
      // rara e nao e' o gargalo de que o usuario reclama, e um snapshot
      // defasado do cache poderia concluir "nada mudou" por cima de uma edicao
      // feita em outro device, silenciando o sync e deixando HubSpot divergir.
      const { data: prevRow } = await supabase
        .from('clients')
        .select('*')
        .eq('id', id)
        .single();
      const prev = prevRow ? mapRow(prevRow) : null;

      const { data, error } = await supabase
        .from('clients')
        .update({
          nome: form.nome,
          empresa: form.empresa ?? null,
          endereco: form.endereco ?? null,
          numero: form.numero ?? null,
          cep: form.cep ?? null,
          cidade: form.cidade ?? null,
          estado: form.estado ?? null,
          telefone: form.telefone ?? null,
          email: form.email ?? null,
          status: form.status,
          latitude: form.latitude,
          longitude: form.longitude,
          observacoes: form.observacoes ?? null,
          // bairro/geo_source/geo_approximate so vao no update quando vierem
          // definidos (fluxo "editar localizacao" preenche esses). Edicao de
          // texto os deixa undefined -> nao sobrescreve o valor atual no banco
          // (o form de edicao de texto nem popula bairro, entao gravar ?? null
          //  aqui zeraria o bairro existente — por isso condicional).
          ...(form.bairro !== undefined ? { bairro: form.bairro } : {}),
          ...(form.geo_source !== undefined ? { geo_source: form.geo_source } : {}),
          ...(form.geo_approximate !== undefined ? { geo_approximate: form.geo_approximate } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      const client = mapRow(data);

      // Webhook outbound type=update — mesmo formato do cadastro manual,
      // disparado so quando um dos campos replicados no HubSpot muda.
      if (prev) {
        const changed =
          prev.nome !== client.nome ||
          prev.empresa !== client.empresa ||
          prev.email !== client.email ||
          prev.telefone !== client.telefone ||
          prev.cep !== client.cep ||
          prev.bairro !== client.bairro ||
          prev.cidade !== client.cidade ||
          prev.estado !== client.estado ||
          prev.endereco !== client.endereco ||
          prev.numero !== client.numero ||
          prev.latitude !== client.latitude ||
          prev.longitude !== client.longitude ||
          prev.observacoes !== client.observacoes ||
          prev.id_hubspot !== client.id_hubspot;

        if (changed) {
          const dealname = client.empresa ?? client.nome;
          // Fire-and-forget: edge function hubspot-sync (fallback n8n).
          sendHubspotEvent({
              type: 'update',
              id: client.id,
              bairro: client.bairro,
              celular: client.telefone,
              cep: client.cep,
              cidade: client.cidade,
              dealname,
              email: client.email,
              estado_uf: client.estado,
              id_hubspot: client.id_hubspot,
              latitude: client.latitude !== null ? String(client.latitude) : null,
              logradouro: client.endereco,
              longitude: client.longitude !== null ? String(client.longitude) : null,
              nome: client.nome,
              numero_do_local: client.numero,
              observacoes: client.observacoes,
              url: client.url_hubspot,
              vendedor_id: profile?.id_hubspot ?? '',
              vendedor_nome: profile?.full_name ?? '',
          }).catch((err) => console.warn('[WEBHOOK] update falhou:', err));
        }
      }

      trocarNoCache(client);
      return client;
    },
    onSuccess: recarregarPorBaixo,
  });

  const deleteClient = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('clients').delete().eq('id', id);
      if (error) throw error;
      mexerNoCache((lista) => lista.filter((x) => x.id !== id));
    },
    onSuccess: recarregarPorBaixo,
  });

  /* a sequência do HubSpot de um check-in (tarefa + Visita) já rodou neste aparelho? */
  const CHAVE_HS = (acaoId: string) => `checkin-hs:${acaoId}`;
  const hubspotJaRodou = (acaoId: string): boolean => { try { return window.localStorage.getItem(CHAVE_HS(acaoId)) === '1'; } catch { return false; } };
  const marcarHubspotRodou = (acaoId: string) => { try { window.localStorage.setItem(CHAVE_HS(acaoId), '1'); } catch { /* sem armazenamento: segue */ } };

  const markAsVisited = useMutation({
    mutationFn: async ({
      clientId,
      latitude,
      longitude,
      accuracyM = null,
      acaoId = null,
      feitoEm = null,
      corrigirPino = false,
      declarada = false,
    }: {
      // 0115: nulos só em visita declarada sem GPS (a RPC recusa o resto).
      clientId: string; latitude: number | null; longitude: number | null;
      // 0102: precisão do GPS no toque, ID idempotente da fila offline e a
      // hora real do toque (check-in que esperou sinal).
      accuracyM?: number | null; acaoId?: string | null; feitoEm?: string | null;
      // 0104: "Estou na porta" — o pino nunca confirmado vai para o GPS e o check-in entra.
      corrigirPino?: boolean;
      // 0109: fora do raio, o executivo declara que esteve lá. Conta como
      // visita; client_visits.declarada separa na medição (GPS × declarada).
      declarada?: boolean;
    }) => {
      // Fila offline: se esta ação já foi gravada (a resposta se perdeu na volta), a visita não
      // se repete. MAS O HUBSPOT SIM, SE NÃO RODOU (auditoria 14/10/26): a tarefa da visita e a ida
      // para Visita rodam aqui no aparelho DEPOIS da RPC; com a resposta perdida elas nunca
      // aconteciam, e o negócio ficava em Prospecção. A marca no aparelho diz se já rodaram.
      let repeticao: Record<string, unknown> | null = null;
      if (acaoId) {
        const { data: ja } = await supabase
          .from('client_visits').select('id').eq('acao_id', acaoId).limit(1);
        if (ja && ja.length > 0) {
          const { data: row, error: e2 } = await supabase
            .from('clients').select(CLIENT_LIST_COLUMNS).eq('id', clientId).single();
          if (e2) throw e2;
          if (hubspotJaRodou(acaoId)) return mapRow(row);
          repeticao = row as unknown as Record<string, unknown>;
        }
      }
      let { data, error } = repeticao ? { data: repeticao as unknown, error: null as { code?: string; message?: string } | null } : await supabase.rpc('mark_client_as_visited', {
        p_client_id: clientId,
        p_user_lat: latitude,
        p_user_lon: longitude,
        ...(acaoId ? { p_acao_id: acaoId } : {}),
        ...(accuracyM != null ? { p_accuracy_m: accuracyM } : {}),
        ...(feitoEm ? { p_feito_em: feitoEm } : {}),
        ...(corrigirPino ? { p_corrigir_pino: true } : {}),
        ...(declarada ? { p_declarada: true } : {}),
      });
      // Banco sem a 0102 (função de 3 argumentos): grava do jeito antigo.
      if (!repeticao && error && error.code === 'PGRST202') {
        ({ data, error } = await supabase.rpc('mark_client_as_visited', {
          p_client_id: clientId, p_user_lat: latitude, p_user_lon: longitude,
        }));
      }
      if (error) throw error;
      let client = mapRow(data);
      // "Estou na porta" moveu o pino: a coordenada nova vai ao HubSpot pelo
      // mesmo evento `update` da edição de cadastro — que NÃO manda dono (caso
      // "Acarajé da Pri", 29/07) — com TODOS os campos do lead como estão no
      // banco, porque o update grava o corpo inteiro no negócio.
      if (corrigirPino && client.geo_source === 'checkin' && client.id_hubspot) {
        sendHubspotEvent({
          type: 'update',
          id: client.id,
          bairro: client.bairro,
          celular: client.telefone,
          cep: client.cep,
          cidade: client.cidade,
          dealname: client.empresa ?? client.nome,
          email: client.email,
          estado_uf: client.estado,
          id_hubspot: client.id_hubspot,
          latitude: client.latitude !== null ? String(client.latitude) : null,
          logradouro: client.endereco,
          longitude: client.longitude !== null ? String(client.longitude) : null,
          nome: client.nome,
          numero_do_local: client.numero,
          observacoes: client.observacoes,
          url: client.url_hubspot,
        }).catch((err) => console.warn('[HUBSPOT] coordenada corrigida não subiu:', err));
      }

      // REPETIÇÃO NO MESMO DIA (S11, handoff v6; depois do pino corrigido, que a RPC grava antes): a RPC não grava segunda visita do mesmo
      // autor no mesmo lead no mesmo dia (0113) e devolve o lead como está — mas daqui para
      // baixo saía uma SEGUNDA tarefa COMPLETED no HubSpot, que o Cockpit conta como visita.
      // Visita nova é a que tem o nosso acao_id; sem ela, nada vai ao HubSpot.
      if (acaoId) {
        // AUDITORIA 11/12/26: com sinal fraco esta leitura falhava, vinha vazia e o código saía como "repetição":
        // a visita ficava no banco, mas a tarefa e a etapa Visita nunca iam ao HubSpot. Agora erro de leitura tenta de
        // novo e, falhando outra vez, lança: a fila repete a chamada (o acaoId não duplica a visita).
        let leitura = await supabase.from('client_visits').select('id').eq('acao_id', acaoId).limit(1);
        if (leitura.error) {
          await new Promise((r) => setTimeout(r, 1500));
          leitura = await supabase.from('client_visits').select('id').eq('acao_id', acaoId).limit(1);
          if (leitura.error) throw new TypeError('Failed to fetch (confirmação da visita: ' + leitura.error.message + ')');
        }
        const gravou = leitura.data;
        if (!gravou || gravou.length === 0) return client;
        // daqui para baixo vai ao HubSpot: marca antes, para a repetição pela fila não duplicar
        marcarHubspotRodou(acaoId);
      }

      // Conta Alvo: o lead foi materializado localmente pela Rota do dia
      // (tem conta_alvo_place_id) e o deal no HubSpot so' nasce NA VISITA. Cria
      // agora (mesmo create_pin do cadastro), grava o id_hubspot e segue o
      // fluxo normal de visita (Task + mover pra "Visita"). AWAITADO: o id
      // precisa existir antes das chamadas abaixo. A edge dedupe por id do pin,
      // entao um retry nao duplica o deal.
      if (client.conta_alvo_place_id && !client.id_hubspot) {
        try {
          const body = await sendHubspotEvent({
            type: 'create_pin',
            id: client.id,
            bairro: client.bairro,
            celular: client.telefone,
            cep: client.cep,
            cidade: client.cidade,
            dealname: client.empresa ?? client.nome,
            email: client.email,
            estado_uf: client.estado,
            id_hubspot: null,
            latitude: client.latitude !== null ? String(client.latitude) : null,
            logradouro: client.endereco,
            longitude: client.longitude !== null ? String(client.longitude) : null,
            nome: client.nome,
            numero_do_local: client.numero,
            observacoes: client.observacoes,
            url: client.url_hubspot,
            vendedor_id: profile?.id_hubspot ?? '',
            vendedor_nome: profile?.full_name ?? '',
          });
          const asObj = (typeof body === 'object' && body ? body : null) as Record<string, unknown> | null;
          const raw0 = typeof body === 'string' ? body : (asObj?.id_hubspot ?? asObj?.deal_id ?? asObj?.id ?? null);
          let idHubspot = raw0 ? String(raw0) : null;
          let urlHubspot = (asObj?.url_hubspot ?? asObj?.url ?? null) as string | null;
          if (idHubspot) {
            await supabase
              .from('clients')
              .update({ id_hubspot: idHubspot, ...(urlHubspot ? { url_hubspot: urlHubspot } : {}) })
              .eq('id', client.id);
          } else {
            // Resposta sem id (a edge grava server-side) — confirma pelo banco.
            for (let attempt = 1; attempt <= 3 && !idHubspot; attempt++) {
              await new Promise((r) => setTimeout(r, 1500));
              const { data: row } = await supabase
                .from('clients').select('id_hubspot, url_hubspot').eq('id', client.id).maybeSingle();
              if (row?.id_hubspot) { idHubspot = row.id_hubspot; urlHubspot = (row.url_hubspot as string | null) ?? urlHubspot; }
            }
          }
          if (idHubspot) client = { ...client, id_hubspot: idHubspot, url_hubspot: urlHubspot ?? client.url_hubspot };
        } catch (err) {
          console.warn('[CONTA ALVO] criar deal no check-in falhou:', err);
        }
      }

      // CLIENTE/CHURN nao entram no FUNIL em nenhuma hipotese no check-in.
      // Visitar um cliente e' pos-venda (relacionamento/suporte), nao evento
      // de funil: nem etapa nem propriedade do deal dele podem ser tocadas —
      // dai o isLead travar o webhook e o change_stage abaixo. (A Task de
      // visita e' criada pra todos: e' atividade na timeline, nao funil.)
      // A visita fica registrada 100% do lado do app (client_visits +
      // visited_at + visit_count), que e' o que alimenta o mapa e as metricas.
      const isLead = client.status === 'lead';

      // Webhook outbound: notifica com type=visited pra que o consumidor
      // (n8n / HubSpot) saiba diferenciar criacao de visita. type=visited nao
      // tem rota na edge function — o helper manda direto pro n8n.
      // Manda todos os campos do cliente + metadata da visita (coords/quando/quem).
      const raw = (data ?? {}) as Record<string, unknown>;
      const dealname = client.empresa ?? client.nome;

      // Toda visita vira uma Task JA CONCLUIDA no deal — os dois botoes
      // ("Marcar como visitado" e "Re-marcar visita") caem aqui, entao cada
      // check-in gera a sua. Diferente do webhook/etapa abaixo, vale TAMBEM pra
      // CLIENTE/CHURN: aqui so' criamos uma atividade, o funil fica intocado.
      //
      // AWAITADO de proposito: o bottom sheet fecha logo apos o check-in e uma
      // Promise solta morria junto (mesma licao do agendamento). Erro NAO
      // quebra a visita — ela ja esta registrada no banco.
      // O CHEGUEI CUMPRE A VISITA PENDENTE (28/09/2026, auditoria na rua): havia tarefa
      // "Visita - Voltar no horário do dono" vencida de ontem, o check-in de hoje criava OUTRA
      // tarefa "Visita - X" concluída e a pendente ficava atrasada para sempre em Tarefas.
      // Agora, se o negócio tem tarefa de visita aberta vencendo até hoje (a lista que o app
      // já tem carregada), o check-in conclui ESSA — continua sendo uma COMPLETED por visita,
      // e o Cockpit não conta a mesma visita duas vezes. Sem pendente, cria como antes.
      // O CHEGUEI NÃO ESPERA O HUBSPOT (auditoria de velocidade, 05/10/26): a ficha só abria
      // depois da tarefa da visita criada/concluída no HubSpot — 1 a 3 s parado na porta. A
      // visita já está no banco (a RPC acima); a tarefa termina em segundo plano enquanto o
      // executivo preenche a ficha (10 s ou mais). No PWA a promessa não morre quando a folha
      // fecha; o risco que sobra é fechar o app antes de ~2 s, e o Cockpit conta a visita pelo
      // client_visits de qualquer jeito. Erro continua não quebrando a visita.
      const visitaCli = client;
      const tarefaDaVisita = async () => {
        const pendente = (() => {
          if (!visitaCli.id_hubspot) return null;
          const fim = Date.parse(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) + 'T23:59:59-03:00');
          const achadas: Array<{ id: string; venceEm: string | null }> = [];
          for (const [, d] of queryClient.getQueriesData<{ tarefas?: Array<{ id: string; dealId?: string | null; tipo: string; assunto: string; venceEm: string | null }> }>({ queryKey: ['tarefas_crm'] })) {
            (d?.tarefas ?? []).forEach((t) => {
              if (String(t.dealId ?? '') === String(visitaCli.id_hubspot) && t.tipo === 'visita' && !/reuni|demo/i.test(t.assunto)
                && (!t.venceEm || Date.parse(t.venceEm) <= fim)) achadas.push(t);
            });
          }
          achadas.sort((a, b) => Date.parse(a.venceEm ?? '1970-01-01') - Date.parse(b.venceEm ?? '1970-01-01'));
          return achadas[0] ?? null;
        })();
        let cumpriuPendente = false;
        if (pendente) {
          try {
            await concluirTarefaHubspot(pendente.id);
            cumpriuPendente = true;
            queryClient.setQueriesData<{ tarefas?: Array<{ id: string }> }>({ queryKey: ['tarefas_crm'] }, (d) =>
              d && Array.isArray(d.tarefas) ? { ...d, tarefas: d.tarefas.filter((t) => t.id !== pendente.id) } : d);
          } catch (err) {
            console.warn('[HUBSPOT] concluir a visita pendente falhou, cria a do check-in:', err);
          }
        }
        if (visitaCli.id_hubspot && !cumpriuPendente) {
          try {
            await createVisitTask({
              id_hubspot: visitaCli.id_hubspot,
              lead_nome: visitaCli.empresa?.trim() || visitaCli.nome,
              visited_at: (raw.visited_at as string | undefined) ?? new Date().toISOString(),
              visita_numero: visitaCli.visit_count ?? null,
              vendedor_nome: profile?.full_name ?? null,
              owner_id: profile?.id_hubspot ?? null,
            });
          } catch (err) {
            console.warn('[HUBSPOT] criar Task de visita falhou:', err);
          }
        }
      };
      void tarefaDaVisita();

      if (isLead) {
        sendHubspotEvent({
          type: 'visited',
          id: client.id,
          bairro: client.bairro,
          celular: client.telefone,
          cep: client.cep,
          cidade: client.cidade,
          dealname,
          email: client.email,
          empresa: client.empresa,
          endereco_completo: [client.endereco, client.numero, client.bairro, client.cidade, client.estado, client.cep]
            .filter(Boolean)
            .join(', '),
          estado_uf: client.estado,
          id_hubspot: client.id_hubspot,
          latitude: client.latitude !== null ? String(client.latitude) : null,
          logradouro: client.endereco,
          longitude: client.longitude !== null ? String(client.longitude) : null,
          nome: client.nome,
          numero_do_local: client.numero,
          observacoes: client.observacoes,
          status: client.status,
          status_anterior: raw.status_anterior ?? null,
          url: client.url_hubspot,
          visited_at: raw.visited_at ?? new Date().toISOString(),
          visited_at_lat: raw.visited_at_lat ?? latitude,
          visited_at_lon: raw.visited_at_lon ?? longitude,
          visited_by: raw.visited_by ?? user?.id ?? null,
          visited_by_email: user?.email ?? null,
          visited_by_name: profile?.full_name ?? null,
          visited_by_sector: profile?.sector ?? null,
          // Numero da visita (1 = primeira). Vem do contador que a RPC
          // incrementa; permite o HubSpot/relatorio ver revisitas.
          visita_numero: client.visit_count ?? null,
        }).catch((err) => console.warn('[WEBHOOK] marcar como visitado falhou:', err));
      }

      // Check-in move o lead pra etapa "Visita" automaticamente — mas SO se
      // ele ainda nao passou desse ponto do funil. Um lead em Negociacao que
      // recebe uma revisita nao pode regredir pra Visita.
      // 26/10/26: o espelho grava o rótulo do HubSpot ("Ag. Pagamento", "Enviado Onboarding"), que não
      // casava com o rótulo do app ("Pagamento", "Onboarding"): a etapa virava "desconhecida" e o
      // check-in do Marco no Bar da Leia (23/10) tirou o negócio de Ag. Pagamento e pôs em Visita.
      const APELIDO: Record<string, string> = {
        'AG. PAGAMENTO': 'PAGAMENTO', 'AGUARDANDO PAGAMENTO': 'PAGAMENTO', 'ENVIADO ONBOARDING': 'ONBOARDING',
        'DIAGNÓSTICO': 'CONVERSA COM DECISOR', 'CONVERSA COM O DECISOR': 'CONVERSA COM DECISOR',
      };
      const etapaCrua = (client.etapa ?? '').trim().toUpperCase();
      const etapaAtual = APELIDO[etapaCrua] ?? etapaCrua;
      const idxAtual = FUNNEL_STAGE_IDS.indexOf(
        STAGES.find(s => s.label.toUpperCase() === etapaAtual)?.id ?? '',
      );
      const idxVisita = FUNNEL_STAGE_IDS.indexOf(VISITA_STAGE_ID);
      // idxAtual === -1: etapa desconhecida/vazia (Backlog, Reciclagem, lead
      // sem etapa) — esses entram no funil pela Visita normalmente.
      //
      // isLead e' obrigatorio aqui pelo mesmo motivo do webhook acima: sem ele
      // o check-in num CLIENTE empurrava o deal de volta pra "Visita",
      // regredindo quem ja fechou (Tiny Cafe, Arena 262, Partei Steak & Beer e
      // Kitanda Gastrobar, entre 31/07 e 04/08 de 2026).
      const podeMover = isLead && idxAtual < idxVisita;

      if (podeMover && client.id_hubspot) {
        const etapaAntes = client.etapa ?? null;
        const idDoLead = client.id;
        // Registra no historico local (mesma tabela do modal de etapa) e
        // dispara o change_stage. Fire-and-forget: o check-in ja sucedeu.
        (async () => {
          try {
            await supabase.from('client_stage_changes').insert({
              client_id: client.id,
              from_stage: client.etapa,
              to_stage: VISITA_STAGE_LABEL,
              to_stage_id: VISITA_STAGE_ID,
              // Marca que foi automatico (nao veio do modal do vendedor).
              sub_values: { origem: 'check_in_visita', visita_numero: client.visit_count ?? null },
              created_by: user?.id ?? null,
              created_by_name: profile?.full_name ?? null,
              created_by_email: user?.email ?? profile?.email ?? null,
            });
          } catch (err) {
            console.warn('[VISITA] historico de etapa falhou:', err);
          }

          try {
            await sendHubspotEvent({
              type: 'change_stage',
              id: client.id,
              id_hubspot: client.id_hubspot,
              stage_id: VISITA_STAGE_ID,
              stage_label: VISITA_STAGE_LABEL,
              sub_values: {},
              vendedor_id: profile?.id_hubspot ?? null,
              vendedor_nome: profile?.full_name ?? null,
            });
            // A etapa canonica volta do HubSpot via reconcileStageChange
            // (edge function) direto no banco; o sinal ao vivo do pino relê esta
            // linha (useAoVivo). Recarregar ['clients'] aqui baixava a base inteira
            // do gestor (10 páginas) a cada check-in (auditoria de velocidade, 28/09).
          } catch (err) {
            console.warn('[VISITA] change_stage automatico falhou:', err);
            // O HUBSPOT RECUSOU (auditoria 16/10/26): o lead já tinha virado Visita no banco e na tela, e
            // ficava assim com o negócio parado na etapa antiga. Desfaz a troca local (só se ninguém mudou
            // depois) e avisa, em vez de mostrar uma etapa que o HubSpot não tem.
            void supabase.from('clients').update({ etapa: etapaAntes }).eq('id', idDoLead).eq('etapa', VISITA_STAGE_LABEL)
              .then(({ error }) => { if (error) console.warn('[VISITA] desfazer etapa:', error.message); });
            /* 01/12/26: a recusa agora pode ser regra (negócio de colega, negócio já fechado) e o aviso diz qual */
            const motivo = String((err as Error)?.message ?? '').trim();
            Toast.mostrar('O check-in valeu, mas a etapa continua ' + (etapaAntes || 'como estava') + '.' + (motivo && motivo.length < 200 ? ' ' + motivo : ' O HubSpot não aceitou mudar para Visita.'), 'aviso');
          }
        })();
        // O lead volta JÁ em Visita: a ficha de rua abre sabendo a etapa (e oferece
        // avançar), e o cartão mostra o botão certo. Antes voltava com a etapa antiga
        // — vazia na conta-alvo que acabou de virar negócio — e o cartão dizia "etapa
        // não reconhecida" sem botão de avançar (auditoria 27/09). O espelho do
        // servidor confirma a etapa real no lead segundos depois.
        client = { ...client, etapa: VISITA_STAGE_LABEL };
        void supabase.from('clients').update({ etapa: VISITA_STAGE_LABEL }).eq('id', client.id)
          .then(({ error }) => { if (error) console.warn('[VISITA] etapa no lead:', error.message); });
      }

      return client;
    },
    // O check-in já devolve a linha: entra direto no cache, sem recarregar a área
    // inteira (o gestor baixava as 9 mil linhas a cada visita). Auditoria 28/09.
    onSuccess: (client) => {
      if (client) trocarNoCache(client);
      void queryClient.invalidateQueries({ queryKey: ['client_visits'] });
      // a meta "x/5 recém-abertos" muda com o check-in (antes só recarregando o app)
      void queryClient.invalidateQueries({ queryKey: ['novos-visitados-semana'] });
      /* o placar do dia, o Desenvolvimento e a daily de quem fez a visita (revisão de 02/11/26): o
         sinal ao vivo de pino sem dono (conta-alvo, recém-aberto) não relê mais o que é pessoal, e o
         check-in pela fila offline só passava por aqui */
      void queryClient.invalidateQueries({ queryKey: ['dia_v3'] });
      void queryClient.invalidateQueries({ queryKey: ['desenvolvimento_quadro'] });
      void queryClient.invalidateQueries({ queryKey: ['minha_daily'] });
    },
  });

  // Cria o deal no HubSpot pra um lead SEM id_hubspot (conta-alvo antes do
  // check-in, ou pin cujo webhook de criacao falhou/atrasou). Dispara create_pin
  // (a edge dedupe por id do pin, entao nao duplica), grava clients.id_hubspot e
  // retorna o id. null se nao conseguiu. Usado pelo "Mover para etapa" pra
  // destravar a mudanca de etapa de quem ainda nao virou deal.
  const ensureHubspotDeal = async (c: Client): Promise<string | null> => {
    if (c.id_hubspot) return c.id_hubspot;
    try {
      const body = await sendHubspotEvent({
        type: 'create_pin',
        id: c.id,
        bairro: c.bairro,
        celular: c.telefone,
        cep: c.cep,
        cidade: c.cidade,
        dealname: c.empresa ?? c.nome,
        email: c.email,
        estado_uf: c.estado,
        id_hubspot: null,
        latitude: c.latitude !== null ? String(c.latitude) : null,
        logradouro: c.endereco,
        longitude: c.longitude !== null ? String(c.longitude) : null,
        nome: c.nome,
        numero_do_local: c.numero,
        observacoes: c.observacoes,
        url: c.url_hubspot,
        vendedor_id: profile?.id_hubspot ?? '',
        vendedor_nome: profile?.full_name ?? '',
      });
      const asObj = (typeof body === 'object' && body ? body : null) as Record<string, unknown> | null;
      const raw0 = typeof body === 'string' ? body : (asObj?.id_hubspot ?? asObj?.deal_id ?? asObj?.id ?? null);
      let idHubspot = raw0 ? String(raw0) : null;
      let urlHubspot = (asObj?.url_hubspot ?? asObj?.url ?? null) as string | null;
      if (idHubspot) {
        await supabase
          .from('clients')
          .update({ id_hubspot: idHubspot, ...(urlHubspot ? { url_hubspot: urlHubspot } : {}) })
          .eq('id', c.id);
      } else {
        // Resposta sem id (edge grava server-side) — confirma pelo banco.
        for (let attempt = 1; attempt <= 5 && !idHubspot; attempt++) {
          await new Promise((r) => setTimeout(r, 2000));
          const { data: row } = await supabase
            .from('clients').select('id_hubspot, url_hubspot').eq('id', c.id).maybeSingle();
          if (row?.id_hubspot) { idHubspot = row.id_hubspot; urlHubspot = (row.url_hubspot as string | null) ?? urlHubspot; }
        }
      }
      if (idHubspot) queryClient.invalidateQueries({ queryKey: ['clients'] });
      return idHubspot;
    } catch (err) {
      console.warn('[ensureHubspotDeal] falhou:', err);
      return null;
    }
  };

  // Conta Alvo "Não interessa": marca dismissed + QUEM/QUANDO dispensou (rastro
  // pro gestor). O app esconde; a edge nao reusa.
  const dismissContaAlvo = useMutation({
    mutationFn: async (clientId: string) => {
      const { error } = await supabase
        .from('clients')
        .update({
          conta_alvo_dismissed: true,
          conta_alvo_dismissed_by: user?.id ?? null,
          conta_alvo_dismissed_by_name: profile?.full_name ?? null,
          conta_alvo_dismissed_at: new Date().toISOString(),
        })
        .eq('id', clientId);
      if (error) throw error;
    },
    onSuccess: recarregarPorBaixo,
  });

  /** Reenvia um lead que nao chegou ao HubSpot.
   *
   *  SEGURO DE REPETIR: a edge deduplica pelo uuid do pin, entao um lead que
   *  na verdade JA' tem deal recebe de volta o mesmo id, nao um segundo.
   *
   *  Em erro NAO desiste na hora: a edge pode ter criado o deal e gravado o id
   *  server-side com a resposta se perdendo no caminho. Quem decide se deu
   *  certo e' o BANCO, nao o retorno HTTP — mesmo raciocinio do cadastro. */
  async function reenviarParaHubspot(
    client: Client,
    ownerNome: string,
  ): Promise<{ ok: boolean; erro?: string }> {
    let erro: string | undefined;
    try {
      await sendHubspotEvent(
        // O dono e' o do LEAD, nunca quem clicou: reenviar nao pode reatribuir.
        payloadCreatePin(client, client.vendedor_id_hubspot ?? '', ownerNome),
      );
    } catch (err) {
      erro = err instanceof Error ? err.message : String(err);
    }

    const { data } = await supabase
      .from('clients')
      .select('id_hubspot')
      .eq('id', client.id)
      .maybeSingle();
    queryClient.invalidateQueries({ queryKey: ['clients'] });

    if ((data as any)?.id_hubspot) return { ok: true };
    return { ok: false, erro: erro ?? 'O HubSpot não devolveu o negócio.' };
  }

  return {
    clients: query.data ?? [],
    reenviarParaHubspot,
    statuses: statusesQuery.data ?? [],
    // Status que o SETOR da pessoa libera (sector_visibility). A tela precisa
    // disso pra explicar um recorte vazio: sem ele, "0 leads" tem a mesma cara
    // de "regiao sem lead" e de "seu setor nao ve lead".
    // `undefined` enquanto carrega; viewer nao usa (ve tudo).
    allowedStatuses,
    // Viewer nao depende do visibilityQuery (fica desabilitado, logo "pending"
    // pra sempre); so o loading da query principal conta pra ele.
    isLoading: (query.isLoading && query.fetchStatus !== 'idle') || (!isViewer && visibilityQuery.isLoading),
    // Distingue "abrindo o app" de "trocando de área". Com carregamento por
    // viewport, arrastar o mapa pra uma região ainda não buscada deixa
    // `isLoading` true de novo — mas aí a tela CHEIA de carregamento seria
    // errada: o mapa já está na frente do usuário e o certo é um aviso
    // discreto por cima dele.
    jaCarregouAlgumaVez: query.isFetched,
    error: query.error,
    addClient,
    updateClient,
    deleteClient,
    markAsVisited,
    ensureHubspotDeal,
    dismissContaAlvo,
    /** check-in na fila (sem sinal): o pino vira visitado na tela já, antes de subir (auditoria 11/12/26) */
    marcarVisitadoNoCache: trocarNoCache,
  };
}
