// CHECK-IN EM SÉRIE (28/09/26, regra afinada em 11/12/26).
//
// A regra nasceu para pegar quem registra vários restaurantes do mesmo ponto sem
// andar: segunda visita a outro lead em menos de 3 minutos e a menos de 50 m do
// check-in anterior pede foto da fachada.
//
// Medido em 11/12/26 (24 dias): o app pediu a foto 105 vezes com GPS de ±9 m. Em
// 104 delas era esta regra, e os dois restaurantes ficavam a 25–40 m um do outro
// (vizinhos de rua, galeria, praça de alimentação). Em 26 vezes o executivo
// desistiu e a visita nem entrou. Julyan: "ainda pede muita foto pq fala que o
// gps nao está perfeito".
//
// Agora a foto só é pedida quando a pessoa NÃO está na porta deste restaurante
// (mais de 30 m do pino, ou GPS pior que ±25 m) ou quando os dois pinos são o
// mesmo lugar (menos de 15 m: lead criado no mesmo ponto). O servidor usa a mesma
// régua em _visitas_com_prova (migração 0319).

export const SERIE_JANELA_MS = 3 * 60_000;
export const SERIE_RAIO_M = 50;
export const SERIE_NA_PORTA_M = 30;
export const SERIE_PRECISAO_M = 25;
export const SERIE_PINOS_DISTINTOS_M = 15;

export type UltimoCheckin = {
  t: number; lat: number; lon: number; clientId: string;
  pinoLat?: number | null; pinoLon?: number | null;
};

export function distanciaM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

export function checkinEmSerie(p: {
  ultimo: UltimoCheckin | null;
  clientId: string;
  agora: number;
  userLat: number | null; userLon: number | null;
  precisaoM: number | null;
  pinoLat: number; pinoLon: number;
}): boolean {
  const u = p.ultimo;
  if (!u || u.clientId === p.clientId || p.userLat == null || p.userLon == null) return false;
  if (p.agora - u.t >= SERIE_JANELA_MS) return false;
  if (distanciaM(p.userLat, p.userLon, u.lat, u.lon) >= SERIE_RAIO_M) return false;
  // na porta deste restaurante, e ele é outro lugar que o anterior: é o vizinho, não série
  const naPorta = Number.isFinite(p.pinoLat) && Number.isFinite(p.pinoLon)
    && p.precisaoM != null && p.precisaoM <= SERIE_PRECISAO_M
    && distanciaM(p.userLat, p.userLon, p.pinoLat, p.pinoLon) <= SERIE_NA_PORTA_M;
  const pinosDistintos = u.pinoLat != null && u.pinoLon != null
    && Number.isFinite(p.pinoLat) && Number.isFinite(p.pinoLon)
    && distanciaM(u.pinoLat, u.pinoLon, p.pinoLat, p.pinoLon) >= SERIE_PINOS_DISTINTOS_M;
  return !(naPorta && pinosDistintos);
}
