import type { LatLng } from './geo';

/**
 * Contrato NEUTRAL de la vista de mapa: `LocationPicker` solo conoce esta interfaz, no a Google. Otro proveedor (o un doble de
 * pruebas) basta con implementarla.
 */
export interface MapViewProps {
  /** Punto inicial. El pin es fijo en el CENTRO del mapa; el cliente mueve el mapa, no el pin. */
  center: LatLng;
  /** Recentrado programático (GPS o coordenadas escritas). `nonce` distingue peticiones al mismo punto. */
  recenter: { point: LatLng; nonce: number } | null;
  /** El mapa quedó quieto tras un movimiento DEL CLIENTE (nunca por un recentrado programático ni al cargar). */
  onSettle: (point: LatLng) => void;
  /** El proveedor cargó y el mapa es utilizable. */
  onReady: () => void;
  /** Error del proveedor (clave inválida o restringida, script bloqueado, sin red). El selector sigue por GPS o a mano. */
  onFailure: () => void;
  /** Idioma de la interfaz (`es` | `en`). */
  language: string;
}
