'use client';

import { useQuery } from '@tanstack/react-query';
import type { PedidosYaCoverage } from '@/lib/data-access/models';
import { useDataClient } from '@/lib/data-access/provider';
import { checkDeliveryCoverage } from '@/services/delivery-coverage';
import { queryKeys } from '../query-keys';
import type { LocationValue } from './geo';

const STALE_MS = 5 * 60_000;
const GC_MS = 10 * 60_000;

/**
 * Cobertura de PedidosYa para el punto de entrega YA CONFIRMADO. Solo se consulta con sucursal, municipio y punto confirmado;
 * mover el mapa NO consulta nada (el punto vive en estado local hasta confirmarlo). La clave incluye sucursal, municipio, zona y
 * punto: cambiar cualquiera es otra consulta y la respuesta anterior deja de aplicar. Es informativo (el servidor lo vuelve a
 * validar al crear el pedido): un fallo nunca bloquea el pedido. PedidosYa decide; la web no calcula cobertura ni distancias.
 */
export function usePedidosYaCoverage(input: {
  branchId: string | null;
  municipalityId: string | null;
  zone: string | null;
  location: LocationValue | null;
}) {
  const client = useDataClient();
  const { branchId, municipalityId, zone, location } = input;
  const ready = branchId !== null && municipalityId !== null && location !== null;
  return useQuery({
    queryKey: ready
      ? queryKeys.deliveryCoverage.point(
          branchId,
          municipalityId,
          zone,
          location.latitude,
          location.longitude,
        )
      : ['deliveryCoverage', 'point', 'idle'],
    queryFn: async ({ signal }): Promise<PedidosYaCoverage> => {
      const res = await checkDeliveryCoverage(
        client,
        {
          branchId: branchId as string,
          municipalityId: municipalityId as string,
          ...(zone ? { zone } : {}),
          latitude: (location as LocationValue).latitude,
          longitude: (location as LocationValue).longitude,
        },
        signal,
      );
      return res.providers.PEDIDOSYA;
    },
    enabled: ready,
    staleTime: STALE_MS,
    gcTime: GC_MS,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
