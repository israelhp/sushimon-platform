import type { Env } from '../config/env.js';

export const PEDIDOSYA_CONFIG = Symbol('PEDIDOSYA_CONFIG');
export const PEDIDOSYA_FETCH = Symbol('PEDIDOSYA_FETCH');
export const PEDIDOSYA_TEST_IDS = Symbol('PEDIDOSYA_TEST_IDS');
export const PEDIDOSYA_OPERATION_LOG = Symbol('PEDIDOSYA_OPERATION_LOG');

/** Subconjunto validado y congelado de la configuración. El token no se serializa ni se registra. */
export interface PedidosYaConfig {
  readonly enabled: boolean;
  readonly mode: 'TEST';
  readonly isTest: 'true';
  readonly allowProduction: 'false';
  readonly allowExternalRequests: boolean;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  /** Paquete agregado de un pedido y ciudad de recogida (el contrato los exige; ver shipping-mapping.md). */
  readonly packageVolumeCm3: number;
  readonly packageWeightKg: number;
  readonly pickupCity: string;
  readonly token: string | undefined;
}

export type PedidosYaEnv = Pick<
  Env,
  | 'PEDIDOSYA_ENABLED'
  | 'PEDIDOSYA_MODE'
  | 'PEDIDOSYA_BASE_URL'
  | 'PEDIDOSYA_API_TOKEN'
  | 'PEDIDOSYA_IS_TEST'
  | 'PEDIDOSYA_ALLOW_PRODUCTION'
  | 'PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS'
  | 'PEDIDOSYA_TIMEOUT_MS'
  | 'PEDIDOSYA_MAX_RETRIES'
  | 'PEDIDOSYA_PACKAGE_VOLUME_CM3'
  | 'PEDIDOSYA_PACKAGE_WEIGHT_KG'
  | 'PEDIDOSYA_PICKUP_CITY'
>;

export function pedidosYaConfigFrom(env: PedidosYaEnv): PedidosYaConfig {
  return Object.freeze({
    enabled: env.PEDIDOSYA_ENABLED,
    mode: env.PEDIDOSYA_MODE,
    isTest: env.PEDIDOSYA_IS_TEST,
    allowProduction: env.PEDIDOSYA_ALLOW_PRODUCTION,
    allowExternalRequests: env.PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS,
    baseUrl: env.PEDIDOSYA_BASE_URL.replace(/\/$/, ''),
    timeoutMs: env.PEDIDOSYA_TIMEOUT_MS,
    maxRetries: env.PEDIDOSYA_MAX_RETRIES,
    packageVolumeCm3: env.PEDIDOSYA_PACKAGE_VOLUME_CM3,
    packageWeightKg: env.PEDIDOSYA_PACKAGE_WEIGHT_KG,
    pickupCity: env.PEDIDOSYA_PICKUP_CITY,
    token: env.PEDIDOSYA_API_TOKEN,
  });
}

/**
 * Procedencia TEST de ids. Solo se acepta un id si lo registró una respuesta de PedidosYa con `isTest: true`.
 * Falla CERRADO: sin implementación respaldada por base de datos, ninguna operación sobre ids existentes se ejecuta.
 */
export interface PedidosYaTestIdRegistry {
  isVerifiedTest(kind: 'shipping' | 'estimate', id: string): Promise<boolean>;
}

export class DenyAllTestIdRegistry implements PedidosYaTestIdRegistry {
  isVerifiedTest(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Una operación hacia PedidosYa para el registro de auditoría: sin cuerpos, cabeceras ni PII. */
export interface CourierOperationEntry {
  operation: string;
  /** `OK` o un `PedidosYaErrorCode`. */
  outcome: string;
  httpStatus?: number | null;
  shipmentId?: string | null;
  actorId?: string | null;
}

/** Registro de operaciones. Un fallo al registrar NUNCA debe enmascarar el resultado de la operación. */
export interface PedidosYaOperationLog {
  record(entry: CourierOperationEntry): Promise<void>;
}
