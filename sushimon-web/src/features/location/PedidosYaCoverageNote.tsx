'use client';

import { useTranslations } from 'next-intl';
import type { LocationValue } from './geo';
import { usePedidosYaCoverage } from './use-pedidosya-coverage';

/**
 * Resultado INFORMATIVO de la cobertura de PedidosYa para el punto confirmado. No bloquea nada: sin cobertura, con un fallo del
 * proveedor o sin verificar, el cliente puede continuar (la entrega propia y el resto del flujo no dependen de esto).
 */
export function PedidosYaCoverageNote({
  branchId,
  municipalityId,
  zone,
  location,
}: {
  branchId: string | null;
  municipalityId: string | null;
  zone: string | null;
  location: LocationValue | null;
}) {
  const t = useTranslations('locationPicker.coverage');
  const q = usePedidosYaCoverage({ branchId, municipalityId, zone, location });
  if (!location || !branchId || !municipalityId) return null;

  if (q.isPending || q.isFetching) {
    return (
      <p className="notice notice-info m-0" role="status">
        {t('checking')}
      </p>
    );
  }
  const status = q.data?.coverageStatus;
  if (status === 'AVAILABLE') {
    return (
      <p className="notice notice-info m-0" role="status">
        {t('available')}
      </p>
    );
  }
  if (status === 'UNAVAILABLE') {
    return (
      <p className="notice notice-warn m-0" role="status">
        {t('unavailable')}
      </p>
    );
  }
  return (
    <p className="notice notice-info m-0" role="status">
      {q.data?.reason === 'BRANCH_COORDINATES_MISSING' ? t('branchPoint') : t('unknown')}
    </p>
  );
}
