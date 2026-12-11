import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { codedException } from '../common/errors/coded-exception.js';
import { coordinateIssues, distanceKm, roundCoordinate } from '../common/geo/coordinates.js';
import { COURIER_COVERAGE_PORT, type CourierCoveragePort } from './courier-coverage.port.js';
import { COVERAGE_TIMEOUT_MS } from './coverage-config.js';
import type { CoverageReason, ProviderIntegrationStatus } from './coverage.types.js';
import { DeliveryCoverageRepository } from './delivery-coverage.repository.js';

/** Máximo de sucursales que se consultan al proveedor por punto (control de llamadas; se prueban de la más cercana a la más lejana). */
export const POINT_COVERAGE_MAX_BRANCHES = 3;

export type PointCoverageStatus = 'COVERED' | 'NOT_COVERED' | 'UNKNOWN';

export interface PointCoverageResult {
  status: PointCoverageStatus;
  /** Sucursal que despacha (solo con `COVERED`). */
  branch: { id: string; name: string; distanceKm: number } | null;
  provider: 'PEDIDOSYA';
  integrationStatus: ProviderIntegrationStatus;
  reason?: CoverageReason;
  checkedAt: string;
}

/**
 * Cobertura POR PUNTO (ADR-0013, addendum): la decide PedidosYa con las coordenadas confirmadas del cliente; el municipio y las
 * zonas propias no intervienen. La distancia en línea recta solo ORDENA las sucursales (la más cercana primero); nunca decide la
 * cobertura. Solo consultas de cobertura (sin `isTest`, autorizadas por ADR-0038): no crea envíos ni solicita repartidores.
 */
@Injectable()
export class PointCoverageService {
  private readonly logger = new Logger(PointCoverageService.name);

  constructor(
    @Inject(DeliveryCoverageRepository) private readonly repo: DeliveryCoverageRepository,
    @Inject(COURIER_COVERAGE_PORT) private readonly courier: CourierCoveragePort,
    @Inject(COVERAGE_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async check(raw: { latitude: number; longitude: number }): Promise<PointCoverageResult> {
    const issues = coordinateIssues(raw.latitude, raw.longitude);
    if (issues.length > 0) {
      throw codedException(
        HttpStatus.BAD_REQUEST,
        'COORDINATES_INVALID',
        'Las coordenadas de entrega no son válidas',
        issues.map((code) => ({ path: 'coordinates', code, message: code })),
      );
    }
    const destination = {
      latitude: roundCoordinate(raw.latitude),
      longitude: roundCoordinate(raw.longitude),
    };
    const base = {
      provider: 'PEDIDOSYA',
      integrationStatus: this.courier.integrationStatus,
      checkedAt: new Date().toISOString(),
    } as const;

    const branches = (await this.repo.listDispatchBranches())
      .map((b) => ({ ...b, distanceKm: distanceKm(b, destination) }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, POINT_COVERAGE_MAX_BRANCHES);
    if (branches.length === 0) {
      return { ...base, status: 'UNKNOWN', branch: null, reason: 'BRANCH_COORDINATES_MISSING' };
    }

    let sawUnknown: CoverageReason | null = null;
    for (const b of branches) {
      let result;
      try {
        result = await this.withDeadline(
          this.courier.checkCoverage({
            branchId: b.id,
            origin: { latitude: b.latitude, longitude: b.longitude },
            destination,
          }),
        );
      } catch (error) {
        this.logger.warn(
          `Cobertura por punto sin resultado (${(error as Error)?.name ?? 'error'})`,
        );
        sawUnknown ??= 'PROVIDER_ERROR';
        continue;
      }
      if (result.status === 'AVAILABLE') {
        return {
          ...base,
          integrationStatus: result.integrationStatus,
          status: 'COVERED',
          branch: { id: b.id, name: b.name, distanceKm: Math.round(b.distanceKm * 10) / 10 },
        };
      }
      if (result.status === 'UNKNOWN') sawUnknown ??= result.reason ?? 'PROVIDER_UNDETERMINED';
    }
    // Ninguna sucursal cubre: solo es «sin cobertura» si TODAS respondieron de forma definitiva; si alguna quedó sin respuesta, es desconocido.
    return sawUnknown
      ? { ...base, status: 'UNKNOWN', branch: null, reason: sawUnknown }
      : { ...base, status: 'NOT_COVERED', branch: null, reason: 'NO_ZONE_COVERAGE' };
  }

  private async withDeadline<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('DeadlineExceeded')), this.timeoutMs);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
  }
}
