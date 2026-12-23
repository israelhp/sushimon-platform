/**
 * Mapeo PEDIDO -> `EstimationShippingRequest` del contrato oficial (v3.json). Función pura, sin red.
 *
 * Política TEST ONLY (docs/integrations/pedidosya/security.md): por defecto NINGÚN dato personal del cliente viaja a PedidosYa
 * (excepción autorizada: la cotización por punto pasa `dropOff.contact`, ADR-0038 adenda 2026-12-14).
 * El contacto de entrega (nombre, teléfono, instrucciones) y `notificationMail` NO se copian del pedido: se usan valores
 * ficticios fijos. Tampoco se envía `collectMoney` (cobro en el punto de entrega). La dirección de entrega sí se envía
 * porque la ruta no se puede calcular sin ella; en desarrollo son datos de prueba.
 *
 * PARÁMETROS (docs/integrations/pedidosya/shipping-mapping.md): el contrato EXIGE `volume` y `weight` por item y la ciudad de
 * cada punto; el modelo de Sushi Mon no los guarda, así que salen de la configuración (`ShipmentRequestOptions`).
 */
export const TEST_CONTACT_NAME = 'Cliente de prueba';
/** Número ficticio: ceros, no asignable. */
export const TEST_CONTACT_PHONE = '+50200000000';
/**
 * Valores por defecto de los parámetros configurables (PEDIDOSYA_PACKAGE_VOLUME_CM3, PEDIDOSYA_PACKAGE_WEIGHT_KG y
 * PEDIDOSYA_PICKUP_CITY en `.env`). Máximos del contrato: 80840 cm3 y 10 kg. Operación solo en Guatemala.
 */
export const DEFAULT_PACKAGE_VOLUME_CM3 = 8_000;
export const DEFAULT_PACKAGE_WEIGHT_KG = 2;
export const DEFAULT_PICKUP_CITY = 'Guatemala';

export interface ShipmentRequestOptions {
  packageVolumeCm3: number;
  packageWeightKg: number;
  pickupCity: string;
}
export const DEFAULT_OPTIONS: ShipmentRequestOptions = {
  packageVolumeCm3: DEFAULT_PACKAGE_VOLUME_CM3,
  packageWeightKg: DEFAULT_PACKAGE_WEIGHT_KG,
  pickupCity: DEFAULT_PICKUP_CITY,
};

export interface ShipmentOrderSource {
  orderNumber: bigint | number | string;
  /** Total del pedido en texto decimal (p. ej. `125.50`). */
  total: string;
  dropOff: {
    addressLine: string;
    municipalityName: string;
    zone: string | null;
    latitude: string | null;
    longitude: string | null;
    /**
     * Contacto REAL del destinatario (solo cotización por punto, autorizado por el propietario el 2026-12-14 para TEST:
     * `docs/integrations/pedidosya/security.md`). Ausente => se usa el contacto ficticio (flujo por pedido).
     */
    contact?: { name: string; phone: string };
  };
  branch: {
    name: string;
    phone: string | null;
    address: string;
    latitude: string | null;
    longitude: string | null;
  };
}

const cut = (value: string, max: number): string => value.trim().slice(0, max);

/** Formato del contrato: `+` opcional y solo dígitos, máx. 14 caracteres. Si no cumple, se usa el ficticio. */
export function safePhone(raw: string | null | undefined): string {
  const compact = (raw ?? '').replace(/[\s()-]/g, '');
  return /^\+?[0-9]{6,13}$/.test(compact) && compact.length <= 14 ? compact : TEST_CONTACT_PHONE;
}

const coord = (v: string | null): number | undefined => {
  if (v === null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export function buildEstimateRequest(
  src: ShipmentOrderSource,
  referenceId: string,
  options: ShipmentRequestOptions = DEFAULT_OPTIONS,
): Record<string, unknown> {
  const total = Number(src.total);
  const value = Number.isFinite(total) ? Math.min(Math.max(total, 0), 1_000_000) : 0;
  const pickLat = coord(src.branch.latitude);
  const pickLng = coord(src.branch.longitude);
  const dropLat = coord(src.dropOff.latitude);
  const dropLng = coord(src.dropOff.longitude);
  return {
    referenceId: cut(referenceId, 255),
    isTest: true,
    items: [
      {
        type: 'STANDARD',
        value,
        description: cut(`Pedido de prueba ${referenceId}`, 235),
        sku: cut(referenceId, 50),
        quantity: 1,
        volume: options.packageVolumeCm3,
        weight: options.packageWeightKg,
      },
    ],
    waypoints: [
      {
        type: 'PICK_UP',
        addressStreet: cut(src.branch.address, 255),
        city: cut(options.pickupCity, 255),
        phone: safePhone(src.branch.phone),
        name: cut(src.branch.name, 70),
        ...(pickLat !== undefined && pickLng !== undefined
          ? { latitude: pickLat, longitude: pickLng }
          : {}),
      },
      {
        type: 'DROP_OFF',
        addressStreet: cut(src.dropOff.addressLine, 255),
        ...(src.dropOff.zone ? { addressAdditional: cut(src.dropOff.zone, 150) } : {}),
        city: cut(src.dropOff.municipalityName, 255),
        phone: src.dropOff.contact ? safePhone(src.dropOff.contact.phone) : TEST_CONTACT_PHONE,
        name: src.dropOff.contact ? cut(src.dropOff.contact.name, 70) : TEST_CONTACT_NAME,
        ...(dropLat !== undefined && dropLng !== undefined
          ? { latitude: dropLat, longitude: dropLng }
          : {}),
      },
    ],
  };
}

/**
 * Cuerpo de `POST /v3/estimates/coverage` (CoverageRequest): solo direcciones, ciudad y coordenadas; sin contactos ni
 * `isTest` (la operación no lo admite). Misma fuente de datos que la cotización.
 */
export function buildCoverageRequest(
  src: ShipmentOrderSource,
  options: ShipmentRequestOptions = DEFAULT_OPTIONS,
): Record<string, unknown> {
  const full = buildEstimateRequest(src, 'COVERAGE', options);
  const waypoints = (full['waypoints'] as Record<string, unknown>[]).map((w) => {
    const out: Record<string, unknown> = {
      type: w['type'],
      addressStreet: w['addressStreet'],
      city: w['city'],
    };
    if (w['latitude'] !== undefined && w['longitude'] !== undefined) {
      out['latitude'] = w['latitude'];
      out['longitude'] = w['longitude'];
    }
    return out;
  });
  return { waypoints };
}
