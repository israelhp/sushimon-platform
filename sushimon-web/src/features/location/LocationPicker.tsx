'use client';

import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { LocateFixed } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useId, useState, type ComponentType } from 'react';
import { cn } from '@/lib/cn';
import {
  DEFAULT_CENTER,
  formatPoint,
  parseManualPoint,
  type LatLng,
  type LocationValue,
} from './geo';
import { getMapsConfig } from './maps-config';
import type { MapViewProps } from './map-view';
import { useGeolocation, type GeolocationStatus } from './use-geolocation';

/** Tiempo máximo esperando al proveedor antes de seguir solo con GPS / coordenadas (conexiones lentas). */
export const MAP_LOAD_TIMEOUT_MS = 12_000;

/**
 * El código de Google Maps se descarga SOLO cuando se monta esta vista (primera apertura del selector): nunca en la portada, el
 * catálogo ni el carrito. `ssr: false` porque el mapa solo existe en el navegador.
 */
const GoogleMapView = dynamic<MapViewProps>(
  () => import('./GoogleMapView').then((m) => m.GoogleMapView),
  { ssr: false },
);

type MapState = 'loading' | 'ready' | 'failed' | 'unconfigured';

const GPS_MESSAGE = {
  ok: 'gps.ok',
  imprecise: 'gps.imprecise',
  denied: 'gps.denied',
  unavailable: 'gps.unavailable',
  timeout: 'gps.timeout',
  outside: 'gps.outside',
  unsupported: 'gps.unsupported',
} as const satisfies Partial<Record<GeolocationStatus, string>>;

export interface LocationPickerProps {
  /** Punto ya elegido (el mapa arranca ahí); `null` = aún ninguno. */
  value: LocationValue | null;
  onConfirm: (value: LocationValue) => void;
  onCancel?: () => void;
  /** Proveedor de mapas. Por defecto Google Maps; otro proveedor (o un doble de pruebas) solo implementa `MapViewProps`. */
  MapView?: ComponentType<MapViewProps>;
}

/**
 * Selector de ubicación: GPS gratuito del navegador + mapa con pin fijo al centro + coordenadas a mano. Sirve SOLO para
 * visualizar y elegir el punto; no autocompleta ni interpreta direcciones. Mientras el cliente mueve el mapa no se envía nada
 * al servidor: el punto vive en este estado local hasta pulsar «Confirmar ubicación».
 *
 * Disponibilidad primero: si el mapa no carga (sin clave, clave restringida, sin red) el cliente sigue con su ubicación
 * actual, una dirección guardada o coordenadas escritas; el pedido nunca depende de Google.
 */
export function LocationPicker({
  value,
  onConfirm,
  onCancel,
  MapView = GoogleMapView,
}: LocationPickerProps) {
  const t = useTranslations('locationPicker');
  const locale = useLocale();
  const id = useId();
  const config = getMapsConfig();
  const gps = useGeolocation();

  const [draft, setDraft] = useState<LocationValue | null>(value);
  const [mapState, setMapState] = useState<MapState>(config ? 'loading' : 'unconfigured');
  const [retry, setRetry] = useState(0);
  const [recenter, setRecenter] = useState<MapViewProps['recenter']>(null);
  const [latText, setLatText] = useState(value ? String(value.latitude) : '');
  const [lngText, setLngText] = useState(value ? String(value.longitude) : '');
  const [manualError, setManualError] = useState<'required' | 'invalid' | 'outside' | null>(null);

  // El selector permanece montado (misma instancia de mapa): si el punto cambia desde fuera (otra dirección guardada, «Quitar»)
  // se sincroniza el borrador y se mueve la cámara SIN crear otro mapa. Patrón «ajustar estado durante el render».
  const incoming = value ? `${value.latitude},${value.longitude},${value.source}` : '';
  const [seen, setSeen] = useState(incoming);
  if (incoming !== seen) {
    setSeen(incoming);
    setDraft(value);
    setLatText(value ? String(value.latitude) : '');
    setLngText(value ? String(value.longitude) : '');
    setManualError(null);
    if (value)
      setRecenter((r) => ({
        point: { latitude: value.latitude, longitude: value.longitude },
        nonce: (r?.nonce ?? 0) + 1,
      }));
  }

  const start: LatLng = value ?? DEFAULT_CENTER;

  // Conexiones lentas: si el proveedor no responde a tiempo se sigue sin mapa (GPS / coordenadas).
  useEffect(() => {
    if (mapState !== 'loading') return;
    const timer = setTimeout(() => setMapState('failed'), MAP_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [mapState, retry]);

  const goTo = useCallback((point: LatLng) => {
    setRecenter((r) => ({ point, nonce: (r?.nonce ?? 0) + 1 }));
  }, []);

  const onSettle = useCallback((point: LatLng) => {
    // El cliente movió el mapa: el punto deja de ser el del GPS y pasa a ser «elegido en el mapa».
    setDraft({ latitude: point.latitude, longitude: point.longitude, source: 'MAP' });
    setLatText(String(point.latitude));
    setLngText(String(point.longitude));
    setManualError(null);
  }, []);

  const onReady = useCallback(() => setMapState((s) => (s === 'loading' ? 'ready' : s)), []);
  const onFailure = useCallback(() => setMapState('failed'), []);

  const applyFound = (found: LocationValue) => {
    setDraft(found);
    setLatText(String(found.latitude));
    setLngText(String(found.longitude));
    setManualError(null);
    goTo({ latitude: found.latitude, longitude: found.longitude });
  };

  const locateWithGps = async () => {
    const found = await gps.locate();
    if (found) applyFound(found);
  };

  // Al abrir el selector sin punto previo se ubica al cliente solo (el navegador pide permiso en ese momento, porque el cliente
  // acaba de pedir marcar su ubicación). Si lo deniega, el mapa queda en la ciudad y puede usar el mapa o las coordenadas.
  // Una respuesta tardía no pisa un punto que el cliente ya eligió (el evento lee el borrador vigente).
  const onAutoFound = useEffectEvent((found: LocationValue) => {
    if (!draft) applyFound(found);
  });
  useEffect(() => {
    if (value) return;
    let cancelled = false;
    void gps.locate().then((found) => {
      if (found && !cancelled) onAutoFound(found);
    });
    return () => {
      cancelled = true;
    };
    // Solo al montar (`gps.locate` es estable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyManual = () => {
    const r = parseManualPoint(latText, lngText);
    if (!r.ok) return setManualError(r.error);
    setManualError(null);
    setDraft({ ...r.point, source: 'MANUAL' });
    goTo(r.point);
  };

  const gpsKey =
    gps.status in GPS_MESSAGE ? GPS_MESSAGE[gps.status as keyof typeof GPS_MESSAGE] : null;
  const showMap = mapState === 'loading' || mapState === 'ready';

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3.5">
      <div>
        <p className="m-0 text-[15px] font-extrabold">{t('title')}</p>
        <p className="m-0 mt-0.5 text-[13px] leading-snug text-muted">{t('help')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn !min-h-[40px] !px-4 text-sm"
          onClick={() => void locateWithGps()}
          disabled={gps.status === 'locating'}
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          {gps.status === 'locating' ? t('locating') : t('useGps')}
        </button>
      </div>
      <p
        className="m-0 min-h-0 text-[13px] leading-snug text-muted"
        role="status"
        aria-live="polite"
      >
        {gpsKey ? t(gpsKey, { m: draft?.accuracyM ?? 0 }) : null}
      </p>

      {showMap ? (
        <div
          role="group"
          aria-label={t('map.label')}
          className="relative h-[300px] overflow-hidden rounded-xl border border-line bg-subtle sm:h-[340px]"
          key={retry}
        >
          {mapState === 'loading' ? (
            <p className="absolute inset-0 z-10 m-0 flex items-center justify-center text-[13px] text-muted">
              {t('map.loading')}
            </p>
          ) : null}
          <MapView
            center={start}
            recenter={recenter}
            onSettle={onSettle}
            onReady={onReady}
            onFailure={onFailure}
            language={locale}
          />
        </div>
      ) : (
        <div className="notice notice-warn" role="status">
          <p className="m-0">{t(mapState === 'failed' ? 'map.failed' : 'map.unconfigured')}</p>
          {mapState === 'failed' && config ? (
            <button
              type="button"
              className="link-btn mt-1"
              onClick={() => {
                setRetry((n) => n + 1);
                setMapState('loading');
              }}
            >
              {t('map.retry')}
            </button>
          ) : null}
        </div>
      )}
      {showMap ? <p className="m-0 text-[12px] text-muted">{t('map.pinHint')}</p> : null}

      <p className="m-0 text-[13px] font-bold" role="status" aria-live="polite">
        {draft ? (
          <>
            {t('coords', { point: formatPoint(draft) })}{' '}
            <span className="ml-1 rounded-full bg-subtle px-2 py-0.5 text-[12px] font-extrabold">
              {t(`source.${draft.source}`)}
            </span>
          </>
        ) : (
          <span className="font-normal text-muted">{t('none')}</span>
        )}
      </p>

      <details className="rounded-xl bg-subtle px-3 py-2">
        <summary className="cursor-pointer text-[13px] font-bold">{t('manual.title')}</summary>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-[13px] font-bold" htmlFor={`${id}-lat`}>
            {t('manual.latitude')}
            <input
              id={`${id}-lat`}
              inputMode="decimal"
              autoComplete="off"
              value={latText}
              onChange={(e) => setLatText(e.target.value)}
              aria-invalid={manualError ? true : undefined}
              aria-describedby={manualError ? `${id}-err` : undefined}
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-bold" htmlFor={`${id}-lng`}>
            {t('manual.longitude')}
            <input
              id={`${id}-lng`}
              inputMode="decimal"
              autoComplete="off"
              value={lngText}
              onChange={(e) => setLngText(e.target.value)}
              aria-invalid={manualError ? true : undefined}
              aria-describedby={manualError ? `${id}-err` : undefined}
            />
          </label>
        </div>
        {manualError ? (
          <p id={`${id}-err`} className="err mt-2" role="alert">
            {t(`manual.errors.${manualError}`)}
          </p>
        ) : null}
        <button
          type="button"
          className="btn mt-2 !min-h-[38px] !px-4 text-sm"
          onClick={applyManual}
        >
          {t('manual.apply')}
        </button>
      </details>

      <div className={cn('flex flex-wrap gap-2')}>
        <button
          type="button"
          className="btn btn-primary !min-h-[42px] !px-5 text-sm"
          disabled={!draft}
          onClick={() => draft && onConfirm(draft)}
        >
          {t('confirm')}
        </button>
        {onCancel ? (
          <button type="button" className="btn !min-h-[42px] !px-5 text-sm" onClick={onCancel}>
            {t('cancel')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
