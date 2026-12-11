/**
 * Configuración PÚBLICA de Google Maps (la clave del navegador va restringida por dominio y por API en Google Cloud; no es un
 * secreto). Solo se usa Maps JavaScript API: sin Places, Geocoding, Routes ni Street View. Se lee al llamar (no al importar)
 * para que las pruebas puedan simularla; Next sustituye las referencias literales a `process.env.NEXT_PUBLIC_*` al compilar.
 */
export interface MapsConfig {
  apiKey: string;
  /** Solo si la implementación lo requiere (estilos en la nube / marcadores avanzados); hoy no hace falta. */
  mapId?: string;
}

export function getMapsConfig(): MapsConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return null;
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim();
  return { apiKey, ...(mapId ? { mapId } : {}) };
}
