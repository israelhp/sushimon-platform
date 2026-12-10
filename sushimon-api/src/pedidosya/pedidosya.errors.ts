/** Códigos propios. NUNCA reenvían texto ni payload del proveedor (puede contener PII o detalles internos). */
export type PedidosYaErrorCode =
  | 'DISABLED'
  | 'EXTERNAL_REQUESTS_DISABLED'
  | 'NOT_TEST_MODE'
  | 'OPERATION_BLOCKED'
  | 'IS_TEST_NOT_TRUE'
  | 'TEST_ID_NOT_VERIFIED'
  | 'INVALID_PARAMETER'
  | 'RESPONSE_NOT_TEST'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_ERROR'
  | 'INVALID_RESPONSE';

/**
 * Los errores `guard` se lanzan ANTES de cualquier salida a red: nada llegó a PedidosYa. Los demás ocurren al
 * hablar con el proveedor.
 */
export class PedidosYaError extends Error {
  constructor(
    readonly code: PedidosYaErrorCode,
    readonly stage: 'guard' | 'transport',
    /** Estado HTTP del proveedor, si lo hubo. */
    readonly status?: number,
    /**
     * Solo DIAGNÓSTICO de un rechazo 4xx (`code` y `message` del cuerpo de error del contrato, truncados). Nunca se reenvía
     * a clientes HTTP ni se persiste: puede mencionar datos de la solicitud.
     */
    readonly detail?: { code?: string; message?: string },
  ) {
    super(`PedidosYa: ${code}`);
    this.name = 'PedidosYaError';
  }
}
