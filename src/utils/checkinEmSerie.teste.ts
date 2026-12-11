// npx tsx src/utils/checkinEmSerie.teste.ts
import { checkinEmSerie, distanciaM } from './checkinEmSerie';

let falhas = 0;
function ok(nome: string, v: boolean) { if (!v) { falhas++; console.error('FALHOU:', nome); } }

// um grau de latitude ~111 km: 0,0001° ~11 m
const A = { lat: -22.9, lon: -43.2 };
const t0 = 1_000_000;
const ultimo = { t: t0, lat: A.lat, lon: A.lon, clientId: 'a', pinoLat: A.lat, pinoLon: A.lon };
const base = { ultimo, clientId: 'b', agora: t0 + 60_000, userLat: A.lat + 0.0002, userLon: A.lon, precisaoM: 8 };

ok('distância ~22 m', Math.abs(distanciaM(A.lat, A.lon, A.lat + 0.0002, A.lon) - 22.2) < 1);
// vizinho de rua: pino a ~25 m do anterior, pessoa a ~3 m do pino novo → não é série
ok('vizinho na porta não pede foto', checkinEmSerie({ ...base, pinoLat: A.lat + 0.000225, pinoLon: A.lon }) === false);
// mesmo lugar: pinos a ~2 m (lead criado no mesmo ponto) → série
ok('pinos colados é série', checkinEmSerie({ ...base, userLat: A.lat, pinoLat: A.lat + 0.00002, pinoLon: A.lon }) === true);
// longe da porta do novo (pino a ~44 m de onde está) → série
ok('longe da porta é série', checkinEmSerie({ ...base, userLat: A.lat, pinoLat: A.lat + 0.0004, pinoLon: A.lon }) === true);
// GPS ruim → série
ok('GPS ruim é série', checkinEmSerie({ ...base, precisaoM: 40, pinoLat: A.lat + 0.000225, pinoLon: A.lon }) === true);
// passou 3 min → não é série
ok('depois de 3 min não é série', checkinEmSerie({ ...base, agora: t0 + 180_000, userLat: A.lat, pinoLat: A.lat, pinoLon: A.lon }) === false);
// mesmo lead → não é série
ok('mesmo lead não é série', checkinEmSerie({ ...base, clientId: 'a', userLat: A.lat, pinoLat: A.lat, pinoLon: A.lon }) === false);
// andou mais de 50 m → não é série
ok('andou 55 m não é série', checkinEmSerie({ ...base, userLat: A.lat + 0.0005, pinoLat: A.lat + 0.0005, pinoLon: A.lon }) === false);
// último check-in salvo antes da regra nova (sem pino) → regra antiga: série
ok('sem pino guardado vale a regra antiga', checkinEmSerie({ ...base, ultimo: { t: t0, lat: A.lat, lon: A.lon, clientId: 'a' }, pinoLat: A.lat + 0.000225, pinoLon: A.lon }) === true);

if (falhas) { console.error(falhas + ' falha(s)'); process.exit(1); }
console.log('check-in em série: 9 casos ok');
