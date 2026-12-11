'use client';

import { APIProvider, Map, useMap } from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { GUATEMALA_BOUNDS, samePoint, type LatLng } from './geo';
import { getMapsConfig } from './maps-config';
import type { MapViewProps } from './map-view';

const RESTRICTION = {
  latLngBounds: {
    north: GUATEMALA_BOUNDS.maxLat,
    south: GUATEMALA_BOUNDS.minLat,
    east: GUATEMALA_BOUNDS.maxLng,
    west: GUATEMALA_BOUNDS.minLng,
  },
  strictBounds: false,
} as const;

/** Recentra el mapa SIN crear otro (un `new Map` = una carga facturable): solo mueve la cámara existente. */
function Recenter({
  recenter,
  lastRef,
}: {
  recenter: MapViewProps['recenter'];
  lastRef: { current: LatLng };
}) {
  const map = useMap();
  const nonce = recenter?.nonce;
  useEffect(() => {
    if (!map || !recenter) return;
    lastRef.current = recenter.point; // el `idle` que sigue a este movimiento NO es una acción del cliente
    map.panTo({ lat: recenter.point.latitude, lng: recenter.point.longitude });
    map.setZoom(17);
    // `nonce` identifica cada petición; `recenter` entero cambia de identidad en cada render del padre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, nonce]);
  return null;
}

/**
 * Mapa de Google (Maps JavaScript API) con un pin FIJO en el centro. Optimizado para costo y disponibilidad:
 *  - se instancia UNA vez (`LocationField` lo mantiene montado) y solo cuando el cliente lo pide;
 *  - no emite nada al backend mientras se mueve: `onSettle` ocurre al quedar quieto, y el padre guarda el punto en estado local;
 *  - sin Street View, tipo de mapa, pantalla completa, POI clicables ni marcadores avanzados (no necesita Map ID);
 *  - NO se cambia `mapId`/`colorScheme` en caliente: recrearía el mapa y costaría otra carga.
 * Un fallo (clave inválida o restringida, script bloqueado) se informa con `onFailure`; el selector continúa por GPS o a mano.
 */
export function GoogleMapView({
  center,
  recenter,
  onSettle,
  onReady,
  onFailure,
  language,
}: MapViewProps) {
  const config = getMapsConfig();
  const last = useRef<LatLng>(center);

  // Google llama a `gm_authFailure` cuando la clave es inválida, no está habilitada o el dominio no está autorizado.
  useEffect(() => {
    const w = window as unknown as { gm_authFailure?: () => void };
    w.gm_authFailure = onFailure;
    return () => {
      delete w.gm_authFailure;
    };
  }, [onFailure]);

  if (!config) return null;
  return (
    <APIProvider
      apiKey={config.apiKey}
      language={language}
      region="GT"
      onLoad={onReady}
      onError={onFailure}
    >
      <div className="relative h-full w-full">
        <Map
          defaultCenter={{ lat: center.latitude, lng: center.longitude }}
          defaultZoom={16}
          minZoom={8}
          maxZoom={20}
          {...(config.mapId ? { mapId: config.mapId } : {})}
          gestureHandling="greedy"
          disableDefaultUI
          zoomControl
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          rotateControl={false}
          scaleControl={false}
          clickableIcons={false}
          restriction={RESTRICTION}
          style={{ width: '100%', height: '100%' }}
          onIdle={(e) => {
            const c = e.map.getCenter();
            if (!c) return;
            const point = { latitude: c.lat(), longitude: c.lng() };
            if (samePoint(point, last.current)) return; // carga inicial, zoom o recentrado programático
            last.current = point;
            onSettle(point);
          }}
        >
          <Recenter recenter={recenter} lastRef={last} />
        </Map>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full"
        >
          <MapPin
            className="h-10 w-10 fill-primary text-onprimary drop-shadow-md"
            strokeWidth={1.75}
          />
        </div>
      </div>
    </APIProvider>
  );
}
