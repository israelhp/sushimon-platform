/**
 * Validación de coordenadas compartida (direcciones, pedidos, cobertura, sucursales). Funciones puras.
 *
 * Operación solo en Guatemala: además del rango geográfico, el punto debe caer dentro de una caja generosa que rodea al país
 * (no es un cálculo de cobertura; solo descarta puntos evidentemente erróneos, p. ej. latitud y longitud invertidas).
 */
export const GUATEMALA_BOUNDS = {
  minLat: 13.5,
  maxLat: 18.0,
  minLng: -92.5,
  maxLng: -88.0,
} as const;

/** Cómo se obtuvo el punto. `GPS` = Geolocation del navegador; `MAP` = pin movido en el mapa; `MANUAL` = escrito a mano. */
export const LOCATION_SOURCES = ['GPS', 'MAP', 'MANUAL'] as const;
export type LocationSource = (typeof LOCATION_SOURCES)[number];

export const isLocationSource = (v: unknown): v is LocationSource =>
  typeof v === 'string' && (LOCATION_SOURCES as readonly string[]).includes(v);

export type CoordinateIssue =
  'COORDINATES_PAIR' | 'LATITUDE_RANGE' | 'LONGITUDE_RANGE' | 'COORDINATES_OUTSIDE_GUATEMALA';

/** Redondea a 7 decimales (columna numeric(10,7), ~1 cm). */
export const roundCoordinate = (n: number): number => Number(n.toFixed(7));

/**
 * Códigos de error de un par de coordenadas (vacío = válido). Ambas nulas = sin coordenadas (válido).
 * `NaN` e infinitos cuentan como fuera de rango.
 */
export function coordinateIssues(
  lat: number | null | undefined,
  lng: number | null | undefined,
): CoordinateIssue[] {
  const a = lat ?? null;
  const b = lng ?? null;
  if (a === null && b === null) return [];
  if ((a === null) !== (b === null)) return ['COORDINATES_PAIR'];
  const issues: CoordinateIssue[] = [];
  const la = a as number;
  const lo = b as number;
  if (!Number.isFinite(la) || la < -90 || la > 90) issues.push('LATITUDE_RANGE');
  if (!Number.isFinite(lo) || lo < -180 || lo > 180) issues.push('LONGITUDE_RANGE');
  if (issues.length === 0 && !inGuatemalaBox(la, lo)) issues.push('COORDINATES_OUTSIDE_GUATEMALA');
  return issues;
}

export function inGuatemalaBox(lat: number, lng: number): boolean {
  const b = GUATEMALA_BOUNDS;
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

const EARTH_RADIUS_KM = 6371;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Distancia en línea recta (Haversine) en km. Solo ordena sucursales: la cobertura la decide el proveedor, no esta distancia. */
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}
