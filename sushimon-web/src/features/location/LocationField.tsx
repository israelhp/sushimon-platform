'use client';

import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ComponentType, type ReactNode } from 'react';
import { formatPoint, type LocationValue } from './geo';
import type { MapViewProps } from './map-view';
import { LocationPicker } from './LocationPicker';

/**
 * Campo «Ubicación» reutilizable (checkout, direcciones guardadas, backoffice de sucursales). Muestra el punto ya confirmado
 * (sin cargar ningún mapa) y solo monta el selector cuando el cliente lo pide. Una vez montado, lo CONSERVA (oculto al cerrar)
 * para reutilizar la misma instancia del mapa: reabrirlo no vuelve a instanciar Google Maps ni a cobrar otra carga.
 */
export function LocationField({
  value,
  onChange,
  hint,
  children,
  MapView,
  addLabel,
}: {
  value: LocationValue | null;
  onChange: (value: LocationValue | null) => void;
  /** Texto de ayuda bajo el botón (p. ej. para qué se usa la ubicación). */
  hint?: string;
  /** Contenido bajo el resumen (p. ej. la nota de cobertura de PedidosYa). */
  children?: ReactNode;
  /** Solo pruebas: proveedor de mapas alternativo. */
  MapView?: ComponentType<MapViewProps>;
  /** Etiqueta del botón cuando aún no hay punto. */
  addLabel?: string;
}) {
  const t = useTranslations('locationPicker');
  const [open, setOpen] = useState(false);
  // El selector (y con él el código del mapa) solo existe tras la primera apertura.
  const [everOpened, setEverOpened] = useState(false);

  const show = () => {
    setEverOpened(true);
    setOpen(true);
  };

  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      {value ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-subtle px-3.5 py-2.5">
          <MapPin className="h-4 w-4 flex-none text-secondary" aria-hidden="true" />
          <p className="m-0 min-w-0 flex-1 text-[13px] leading-snug">
            <span className="font-extrabold">{t('field.confirmed')}</span>
            {' · '}
            {formatPoint(value)}{' '}
            <span className="rounded-full bg-surface px-2 py-0.5 text-[12px] font-extrabold">
              {t(`source.${value.source}`)}
            </span>
          </p>
          <button type="button" className="link-btn" onClick={show}>
            {t('field.change')}
          </button>
          <button type="button" className="link-btn" onClick={() => onChange(null)}>
            {t('field.remove')}
          </button>
        </div>
      ) : (
        <div>
          <button type="button" className="btn !min-h-[40px] !px-4 text-sm" onClick={show}>
            <MapPin className="h-4 w-4" aria-hidden="true" />
            {addLabel ?? t('field.add')}
          </button>
          {hint ? <p className="m-0 mt-1.5 text-[12px] leading-snug text-muted">{hint}</p> : null}
        </div>
      )}

      {everOpened ? (
        <div hidden={!open}>
          <LocationPicker
            value={value}
            {...(MapView ? { MapView } : {})}
            onCancel={() => setOpen(false)}
            onConfirm={(v) => {
              onChange(v);
              setOpen(false);
            }}
          />
        </div>
      ) : null}

      {children}
    </div>
  );
}
