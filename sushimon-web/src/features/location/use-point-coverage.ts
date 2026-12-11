'use client';

import { useQuery } from '@tanstack/react-query';
import { useDataClient } from '@/lib/data-access/provider';
import { checkPointCoverage } from '@/services/delivery-coverage';
import { queryKeys } from '../query-keys';
import type { LocationValue } from './geo';

/**
 * Cobertura del punto de entrega YA CONFIRMADO: PedidosYa decide y el servidor elige la sucursal (ADR-0013, addendum). Mover el
 * mapa no consulta nada; otro punto es otra consulta. La web no calcula cobertura ni distancias.
 */
export function usePointCoverage(location: LocationValue | null) {
  const client = useDataClient();
  return useQuery({
    queryKey: location
      ? queryKeys.deliveryCoverage.byPoint(location.latitude, location.longitude)
      : ['deliveryCoverage', 'byPoint', 'idle'],
    queryFn: ({ signal }) =>
      checkPointCoverage(
        client,
        {
          latitude: (location as LocationValue).latitude,
          longitude: (location as LocationValue).longitude,
        },
        signal,
      ),
    enabled: location !== null,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
