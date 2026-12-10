import type {
  CourierCoveragePort,
  CourierCoverageRequest,
  CourierCoverageResult,
} from '../../src/delivery-coverage/courier-coverage.port.js';

/** Escenarios del doble de prueba de cobertura. Solo pruebas: NO existe como modo de la aplicación. */
export const COVERAGE_DOUBLE_SCENARIOS = [
  'available',
  'unavailable',
  'unknown',
  'timeout',
  'provider_error',
  'invalid_request',
] as const;
export type CoverageDoubleScenario = (typeof COVERAGE_DOUBLE_SCENARIOS)[number];

/**
 * DOBLE DE PRUEBA determinista (sin red, sin reloj, sin aleatoriedad) del puerto de cobertura, para aislar pruebas
 * unitarias. No es un modo de la aplicación (la API no lo puede seleccionar por configuración) y NO es PedidosYa.
 * Reporta `integrationStatus = MOCK` para que la elegibilidad quede marcada `simulated`.
 */
export class CourierCoverageDouble implements CourierCoveragePort {
  readonly integrationStatus = 'MOCK' as const;

  constructor(private readonly scenario: CoverageDoubleScenario) {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- la entrada es parte del puerto; este adaptador no la usa
  checkCoverage(_request: CourierCoverageRequest): Promise<CourierCoverageResult> {
    const base = { provider: 'PEDIDOSYA', integrationStatus: 'MOCK' } as const;
    switch (this.scenario) {
      case 'available':
        return Promise.resolve({ ...base, status: 'AVAILABLE' });
      case 'unavailable':
        return Promise.resolve({ ...base, status: 'UNAVAILABLE' });
      case 'unknown':
        return Promise.resolve({ ...base, status: 'UNKNOWN', reason: 'PROVIDER_UNDETERMINED' });
      case 'timeout':
        return Promise.resolve({ ...base, status: 'UNKNOWN', reason: 'PROVIDER_TIMEOUT' });
      case 'provider_error':
        return Promise.resolve({ ...base, status: 'UNKNOWN', reason: 'PROVIDER_ERROR' });
      case 'invalid_request':
        return Promise.resolve({ ...base, status: 'UNKNOWN', reason: 'INVALID_REQUEST' });
    }
  }
}
