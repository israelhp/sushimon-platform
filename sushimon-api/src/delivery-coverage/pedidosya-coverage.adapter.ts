import { Logger } from '@nestjs/common';
import type { PedidosYaClient } from '../pedidosya/pedidosya.client.js';
import { PedidosYaError } from '../pedidosya/pedidosya.errors.js';
import type {
  CourierCoveragePort,
  CourierCoverageRequest,
  CourierCoverageResult,
  GeoPoint,
} from './courier-coverage.port.js';
import type { CoverageReason, CoverageStatus } from './coverage.types.js';

/** Vigencia de un resultado DEFINITIVO (disponible / no disponible) para el mismo par de puntos. */
export const COVERAGE_CACHE_TTL_MS = 10 * 60 * 1000;
export const COVERAGE_CACHE_MAX = 500;

/** ~11 m: dos pines casi iguales comparten consulta (evita llamadas redundantes mientras el cliente ajusta). */
const key = (o: GeoPoint, d: GeoPoint): string =>
  [o.latitude, o.longitude, d.latitude, d.longitude].map((n) => n.toFixed(4)).join('|');

/**
 * Cobertura REAL de PedidosYa (solo TEST, ADR-0038) con `POST /v3/estimates/coverage`. No calcula distancias ni rutas: el
 * proveedor decide. Solo consulta con un punto de entrega YA confirmado y con la sucursal georreferenciada; sin ellos responde
 * `UNKNOWN` sin red. Un `UNAVAILABLE` solo sale de una respuesta válida del proveedor; cualquier fallo es `UNKNOWN`.
 */
export class PedidosYaCoverageAdapter implements CourierCoveragePort {
  readonly integrationStatus = 'TEST' as const;
  private readonly logger = new Logger(PedidosYaCoverageAdapter.name);
  private readonly cache = new Map<
    string,
    { at: number; status: CoverageStatus; reason?: CoverageReason }
  >();

  constructor(
    private readonly client: Pick<PedidosYaClient, 'execute'>,
    private readonly pickupCity: string,
    private readonly now: () => number = Date.now,
  ) {}

  async checkCoverage(request: CourierCoverageRequest): Promise<CourierCoverageResult> {
    const base = { provider: 'PEDIDOSYA', integrationStatus: 'TEST' } as const;
    const unknown = (reason: CoverageReason): CourierCoverageResult => ({
      ...base,
      status: 'UNKNOWN',
      reason,
    });
    if (!request.destination) return unknown('COORDINATES_REQUIRED');
    if (!request.origin) return unknown('BRANCH_COORDINATES_MISSING');

    const k = key(request.origin, request.destination);
    const hit = this.cache.get(k);
    if (hit && this.now() - hit.at < COVERAGE_CACHE_TTL_MS) {
      return { ...base, status: hit.status, ...(hit.reason ? { reason: hit.reason } : {}) };
    }

    try {
      await this.client.execute('checkCoverage', {
        body: {
          waypoints: [
            this.waypoint('PICK_UP', 'Sucursal', request.origin),
            this.waypoint('DROP_OFF', 'Punto de entrega', request.destination),
          ],
        },
      });
      this.remember(k, 'AVAILABLE');
      return { ...base, status: 'AVAILABLE' };
    } catch (e) {
      if (!(e instanceof PedidosYaError)) throw e;
      // Guardas (apagado, sin red habilitada…): nada salió a la red; la integración no está operativa.
      if (e.stage === 'guard') {
        return {
          provider: 'PEDIDOSYA',
          integrationStatus: 'BLOCKED_EXTERNAL',
          status: 'UNKNOWN',
          reason: 'INTEGRATION_NOT_CONFIGURED',
        };
      }
      if (e.code === 'TIMEOUT') return unknown('PROVIDER_TIMEOUT');
      if (e.code === 'PROVIDER_REJECTED' && e.status === 400) {
        const code = e.detail?.code ?? '';
        // Documentado por el proveedor: WAYPOINTS_OUT_OF_ZONE, MAX_DISTANCE_EXCEEDED; observado: PICK_UP_OUT_OF_ZONE.
        if (/OUT_OF_ZONE|MAX_DISTANCE_EXCEEDED/.test(code)) {
          this.remember(k, 'UNAVAILABLE', 'NO_ZONE_COVERAGE');
          return { ...base, status: 'UNAVAILABLE', reason: 'NO_ZONE_COVERAGE' };
        }
        return unknown('INVALID_REQUEST');
      }
      if (e.code === 'PROVIDER_REJECTED' && e.status === 404) return unknown('INVALID_REQUEST');
      this.logger.warn(`Cobertura PedidosYa sin resultado (${e.code})`);
      return unknown('PROVIDER_ERROR');
    }
  }

  private waypoint(type: 'PICK_UP' | 'DROP_OFF', addressStreet: string, p: GeoPoint) {
    return {
      type,
      addressStreet,
      city: this.pickupCity,
      latitude: p.latitude,
      longitude: p.longitude,
    };
  }

  /** Solo resultados definitivos; tope de tamaño (descarta el más antiguo). */
  private remember(k: string, status: CoverageStatus, reason?: CoverageReason): void {
    if (this.cache.size >= COVERAGE_CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(k, { at: this.now(), status, ...(reason ? { reason } : {}) });
  }
}
