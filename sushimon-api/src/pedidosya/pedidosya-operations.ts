/**
 * Registro CERRADO de las operaciones del contrato oficial `PedidosYa Courier API v3` (v3.json). Es la única fuente
 * de qué puede llamar el cliente: lo que no figure aquí no existe. No se inventan endpoints.
 *
 * Política TEST ONLY (docs/integrations/pedidosya/security.md). `testSafety` clasifica cada operación según cómo se
 * puede garantizar que es de prueba, porque v3.json NO declara un servidor sandbox (solo el de producción):
 *
 * - `BODY_FLAG`: el request admite `isTest`; el cliente lo fija en `true` y rechaza `false`.
 * - `TEST_ID_REQUIRED`: opera sobre un envío/cotización existente; solo se permite si el id figura como TEST
 *   verificado (su respuesta de creación traía `isTest: true`).
 * - `RESPONSE_FILTER`: lectura masiva sin `isTest` en la petición; solo se devuelven elementos con `isTest: true`.
 * - `OWNER_AUTHORIZED`: consulta PURA (no crea ni cambia nada) que no admite `isTest`, habilitada de forma INDIVIDUAL por el
 *   propietario (ADR-0038, adenda 2026-12-09). Hoy `checkCoverage`, `getSchedules` y `getWorkingZones`. Una operación que muta nunca puede serlo.
 * - `BLOCKED`: no hay forma de marcarla como TEST. Bloqueada hasta que el propietario autorice esa operación concreta
 *   (cambio de este archivo + ADR). Nunca se ejecuta por defecto.
 */
export type PedidosYaTestSafety =
  'BODY_FLAG' | 'TEST_ID_REQUIRED' | 'RESPONSE_FILTER' | 'OWNER_AUTHORIZED' | 'BLOCKED';

export type PedidosYaIdKind = 'shipping' | 'estimate';

export interface PedidosYaOperation {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Plantilla con `{param}`; los parámetros se validan y codifican antes de interpolar. */
  readonly path: string;
  readonly testSafety: PedidosYaTestSafety;
  /** Qué parámetro de ruta es un id que debe ser TEST verificado (solo `TEST_ID_REQUIRED`). */
  readonly idParam?: { readonly name: string; readonly kind: PedidosYaIdKind };
  /** `true` si puede crear/modificar/cancelar algo en PedidosYa. */
  readonly mutates: boolean;
  /**
   * Solo las lecturas puras (GET) pueden reintentarse automáticamente. Cualquier operación que cree o cambie estado
   * NO se reintenta: el contrato no documenta idempotencia y podría duplicar envíos.
   */
  readonly retryable: boolean;
  /** La respuesta de creación debe traer `isTest === true`; si no, se descarta y se alerta. */
  readonly responseMustBeTest: boolean;
}

const read = (
  path: string,
  testSafety: PedidosYaTestSafety,
  idParam?: PedidosYaOperation['idParam'],
): PedidosYaOperation => ({
  method: 'GET',
  path,
  testSafety,
  ...(idParam ? { idParam } : {}),
  mutates: false,
  retryable: true,
  responseMustBeTest: false,
});

const SHIPPING = { name: 'shippingId', kind: 'shipping' } as const;

export const PEDIDOSYA_OPERATIONS = {
  estimateShipping: {
    method: 'POST',
    path: '/v3/shippings/estimates',
    testSafety: 'BODY_FLAG',
    mutates: false,
    retryable: false,
    responseMustBeTest: true,
  },
  confirmEstimate: {
    method: 'POST',
    path: '/v3/shippings/estimates/{estimateId}/confirm',
    testSafety: 'TEST_ID_REQUIRED',
    idParam: { name: 'estimateId', kind: 'estimate' },
    mutates: true,
    retryable: false,
    responseMustBeTest: true,
  },
  createShipping: {
    method: 'POST',
    path: '/v3/shippings',
    testSafety: 'BODY_FLAG',
    mutates: true,
    retryable: false,
    responseMustBeTest: true,
  },
  cancelShipping: {
    method: 'POST',
    path: '/v3/shippings/{shippingId}/cancel',
    testSafety: 'TEST_ID_REQUIRED',
    idParam: SHIPPING,
    mutates: true,
    retryable: false,
    responseMustBeTest: true,
  },
  updateDeliveryInstructions: {
    method: 'PUT',
    path: '/v3/shippings/{shippingId}/deliveryInstructions',
    testSafety: 'TEST_ID_REQUIRED',
    idParam: SHIPPING,
    mutates: true,
    retryable: false,
    responseMustBeTest: false,
  },
  setWebhooksConfiguration: {
    method: 'PUT',
    path: '/v3/webhooks-configuration',
    testSafety: 'BODY_FLAG',
    mutates: true,
    retryable: false,
    responseMustBeTest: false,
  },
  listShippings: read('/v3/shippings', 'RESPONSE_FILTER'),
  getShipping: read('/v3/shippings/{shippingId}', 'TEST_ID_REQUIRED', SHIPPING),
  getTracking: read('/v3/shippings/{shippingId}/tracking', 'TEST_ID_REQUIRED', SHIPPING),
  getProofOfDelivery: read(
    '/v3/shippings/{shippingId}/proofOfDelivery',
    'TEST_ID_REQUIRED',
    SHIPPING,
  ),
  getProofOfDeliveryPin: read(
    '/v3/shippings/{shippingId}/proofOfDelivery/pin',
    'TEST_ID_REQUIRED',
    SHIPPING,
  ),
  getCallbacks: read('/v3/shippings/{shippingId}/callbacks', 'TEST_ID_REQUIRED', SHIPPING),

  // Consulta de cobertura: dice si 1–2 puntos están dentro de la zona de la flota; no crea nada. Autorizada el 2026-12-09.
  checkCoverage: {
    method: 'POST',
    path: '/v3/estimates/coverage',
    testSafety: 'OWNER_AUTHORIZED',
    mutates: false,
    retryable: false,
    responseMustBeTest: false,
  },
  // Lecturas puras autorizadas por el propietario el 2026-12-09: horario de la flota y polígonos de las zonas de trabajo.
  getWorkingZones: read('/v3/working-zones', 'OWNER_AUTHORIZED'),
  getSchedules: read('/v3/schedules', 'OWNER_AUTHORIZED'),
  // ---- BLOQUEADAS hasta autorización expresa por operación (el contrato no permite marcarlas como TEST) ----
  getLabels: read('/v3/shippings/labels', 'BLOCKED'),
  getWebhooksConfiguration: read('/v3/webhooks-configuration', 'BLOCKED'),
  deleteWebhooksConfiguration: {
    method: 'DELETE',
    path: '/v3/webhooks-configuration',
    testSafety: 'BLOCKED',
    mutates: true,
    retryable: false,
    responseMustBeTest: false,
  },
} as const satisfies Record<string, PedidosYaOperation>;

export type PedidosYaOperationId = keyof typeof PEDIDOSYA_OPERATIONS;
