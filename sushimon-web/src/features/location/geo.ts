import type { CustomerAddressResponse } from '@/lib/data-access/models';

/**
 * Utilidades de ubicación del selector (sin dependencia de ningún proveedor de mapas). La web NUNCA calcula cobertura,
 * distancias ni tarifas: solo obtiene y valida el punto; PedidosYa decide (ver docs/integrations/pedidosya/).
 */

/** Cómo se obtuvo el punto (contrato `locationSource`). */
export type LocationSource = NonNullable<CustomerAddressResponse['locationSource']>;

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface LocationValue extends LatLng {
  source: LocationSource;
  /** Precisión estimada del GPS en metros (solo con `source = GPS`). */
  accuracyM?: number;
}

/** Espejo de la caja de la API (`common/geo/coordinates.ts`): la API decide; aquí solo se evita un viaje inútil. */
export const GUATEMALA_BOUNDS = {
  minLat: 13.5,
  maxLat: 18.0,
  minLng: -92.5,
  maxLng: -88.0,
} as const;

/** Centro de partida del mapa: Ciudad de Guatemala. */
export const DEFAULT_CENTER: LatLng = { latitude: 14.6349, longitude: -90.5069 };

/** Por encima de esta precisión (m) el GPS se considera impreciso y se pide ajustar el pin. */
export const IMPRECISE_ACCURACY_M = 150;

export const inGuatemala = (p: LatLng): boolean =>
  Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) &&
  p.latitude >= GUATEMALA_BOUNDS.minLat &&
  p.latitude <= GUATEMALA_BOUNDS.maxLat &&
  p.longitude >= GUATEMALA_BOUNDS.minLng &&
  p.longitude <= GUATEMALA_BOUNDS.maxLng;

/** Siete decimales (~1 cm), igual que la columna `numeric(10,7)`. */
export const roundCoord = (n: number): number => Number(n.toFixed(7));

/** "14.63490, -90.50690" (5 decimales ≈ 1 m: suficiente para mostrar). */
export const formatPoint = (p: LatLng): string =>
  `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`;

/** Acepta coma o punto decimal. `null` = vacío o no numérico. */
/** Acepta coma o punto decimal. `null` = vacío o no numérico. */
export function parseCoordinate(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type ManualPointResult =
  { ok: true; point: LatLng } | { ok: false; error: 'required' | 'invalid' | 'outside' };

/** Coordenadas escritas a mano: ambas, numéricas y dentro de Guatemala (la API lo vuelve a comprobar). */
export function parseManualPoint(latText: string, lngText: string): ManualPointResult {
  if (latText.trim() === '' || lngText.trim() === '') return { ok: false, error: 'required' };
  const latitude = parseCoordinate(latText);
  const longitude = parseCoordinate(lngText);
  if (latitude === null || longitude === null) return { ok: false, error: 'invalid' };
  const point = { latitude: roundCoord(latitude), longitude: roundCoord(longitude) };
  return inGuatemala(point) ? { ok: true, point } : { ok: false, error: 'outside' };
}

/** Dos puntos casi iguales (< ~1 m): evita tratar como «movimiento del usuario» un recentrado programático. */
export const samePoint = (a: LatLng, b: LatLng): boolean =>
  Math.abs(a.latitude - b.latitude) < 1e-5 && Math.abs(a.longitude - b.longitude) < 1e-5;

/** Dirección guardada → valor de ubicación (o `null` si no tiene coordenadas). Sin origen conocido se trata como `MAP`. */
export function locationOfAddress(
  a: Pick<CustomerAddressResponse, 'latitude' | 'longitude' | 'locationSource'>,
): LocationValue | null {
  if (a.latitude === null || a.longitude === null) return null;
  return { latitude: a.latitude, longitude: a.longitude, source: a.locationSource ?? 'MAP' };
}

const SOURCES: readonly LocationSource[] = ['GPS', 'MAP', 'MANUAL'];

/** Ubicación guardada en la sesión: solo se acepta si es un punto de Guatemala con origen conocido. */
export function parseLocationValue(raw: unknown): LocationValue | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const { latitude, longitude, source } = r;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (typeof source !== 'string' || !SOURCES.includes(source as LocationSource)) return null;
  if (!inGuatemala({ latitude, longitude })) return null;
  const accuracyM = typeof r.accuracyM === 'number' && r.accuracyM >= 0 ? r.accuracyM : undefined;
  return {
    latitude,
    longitude,
    source: source as LocationSource,
    ...(accuracyM !== undefined ? { accuracyM } : {}),
  };
}
