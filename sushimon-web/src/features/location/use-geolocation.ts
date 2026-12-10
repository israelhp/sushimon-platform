'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { IMPRECISE_ACCURACY_M, inGuatemala, roundCoord, type LocationValue } from './geo';

export type GeolocationStatus =
  | 'idle'
  | 'locating'
  | 'ok'
  | 'imprecise'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'outside'
  | 'unsupported';

const OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 };

/**
 * Ubicación actual con la Geolocation API NATIVA del navegador (gratuita; no llama a ningún servicio de Google). Solo se
 * invoca cuando el cliente abre el selector de ubicación o pulsa el botón (el navegador pide permiso entonces, no al cargar la página).
 */
export function useGeolocation() {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const locate = useCallback((): Promise<LocationValue | null> => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return Promise.resolve(null);
    }
    setStatus('locating');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const point = {
            latitude: roundCoord(pos.coords.latitude),
            longitude: roundCoord(pos.coords.longitude),
          };
          if (!inGuatemala(point)) {
            if (alive.current) setStatus('outside');
            return resolve(null);
          }
          const accuracyM = Math.round(pos.coords.accuracy);
          if (alive.current) setStatus(accuracyM > IMPRECISE_ACCURACY_M ? 'imprecise' : 'ok');
          resolve({ ...point, source: 'GPS', accuracyM });
        },
        (err) => {
          // 1 = permiso denegado, 2 = posición no disponible, 3 = tiempo agotado.
          if (alive.current) {
            setStatus(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable');
          }
          resolve(null);
        },
        OPTIONS,
      );
    });
  }, []);

  return { status, locate, reset: () => setStatus('idle') };
}
