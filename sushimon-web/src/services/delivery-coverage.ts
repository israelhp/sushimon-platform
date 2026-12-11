import type { DataClient } from '@/lib/data-access/types';
import type {
  DeliveryCoverageCheckRequest,
  DeliveryCoverageCheckResponse,
  PointCoverageRequest,
  PointCoverageResponse,
} from '@/lib/data-access/models';
import { paths } from '@/lib/data-access/paths';

/**
 * F09 — Cobertura PÚBLICA por proveedor (`checkDeliveryCoverage`). No crea nada ni recibe importes: la tarifa propia
 * (`providers.OWN.baseFee`) y la elegibilidad las deriva SIEMPRE el servidor. Sucursal inexistente o inactiva => 422
 * `BRANCH_NOT_AVAILABLE`; municipio inexistente => 422 `MUNICIPALITY_NOT_FOUND`.
 */
export const checkDeliveryCoverage = (
  client: DataClient,
  input: DeliveryCoverageCheckRequest,
  signal?: AbortSignal,
) =>
  client.request<DeliveryCoverageCheckResponse>(paths.deliveryCoverageCheck(), {
    method: 'POST',
    body: input,
    signal,
  });

/**
 * Cobertura POR PUNTO (ADR-0013, addendum): PedidosYa decide con las coordenadas confirmadas; el servidor elige la sucursal.
 * No crea nada. `UNKNOWN` (fallo o integración apagada) no equivale a «sin cobertura».
 */
export const checkPointCoverage = (
  client: DataClient,
  input: PointCoverageRequest,
  signal?: AbortSignal,
) =>
  client.request<PointCoverageResponse>(paths.deliveryCoveragePoint(), {
    method: 'POST',
    body: input,
    signal,
  });
