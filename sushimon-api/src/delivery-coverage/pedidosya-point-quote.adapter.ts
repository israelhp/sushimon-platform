import { Logger } from '@nestjs/common';
import type { PedidosYaClient } from '../pedidosya/pedidosya.client.js';
import { PedidosYaError } from '../pedidosya/pedidosya.errors.js';
import {
  buildEstimateRequest,
  type ShipmentRequestOptions,
} from '../pedidosya/shipping-request.mapper.js';
import type {
  PointShippingQuotePort,
  PointShippingQuoteRequest,
  PointShippingQuoteResult,
} from './point-shipping-quote.port.js';
import type { CoverageReason } from './coverage.types.js';

/** Datos de la sucursal que el proveedor necesita como punto de recogida. */
export interface ShippingBranch {
  name: string;
  phone: string | null;
  address: string;
  latitude: number;
  longitude: number;
}
export type ShippingBranchLoader = (branchId: string) => Promise<ShippingBranch | null>;

/**
 * Vigencia del precio: mayor que la de la cotización de checkout (10 min) para que la recotización de `POST /v1/orders`
 * devuelva la MISMA tarifa que el cliente vio (si no, cada pedido saldría `QUOTE_CHANGED`).
 */
export const POINT_QUOTE_CACHE_TTL_MS = 15 * 60 * 1000;
export const POINT_QUOTE_CACHE_MAX = 500;

type Cached = Exclude<PointShippingQuoteResult, { status: 'UNKNOWN' }>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Menor tarifa válida de las ofertas, en centavos; `null` si ninguna trae precio utilizable en GTQ. */
export function cheapestFeeCents(raw: unknown): number | null {
  if (!Array.isArray(raw)) return null;
  let best: number | null = null;
  for (const offer of raw) {
    if (!isRecord(offer) || !isRecord(offer['pricing'])) continue;
    const total = offer['pricing']['total'];
    const currency = offer['pricing']['currency'];
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0 || total > 100_000) {
      continue;
    }
    if (typeof currency === 'string' && currency !== 'GTQ') continue;
    const cents = Math.round(total * 100);
    if (best === null || cents < best) best = cents;
  }
  return best;
}

/**
 * Cotización de envío POR PUNTO con `POST /v3/shippings/estimates` (BODY_FLAG: `isTest` forzado a `true`). Una cotización no
 * crea envíos ni cobra; no hay confirmación. TEST ONLY (ADR-0038): el precio devuelto es de prueba. Los fallos son `UNKNOWN`
 * (bloquean el checkout con `DELIVERY_UNVERIFIED`); solo una respuesta válida «fuera de zona» es `NOT_COVERED`.
 */
export class PedidosYaPointQuoteAdapter implements PointShippingQuotePort {
  private readonly logger = new Logger(PedidosYaPointQuoteAdapter.name);
  private readonly cache = new Map<string, { at: number; result: Cached }>();

  constructor(
    private readonly client: Pick<PedidosYaClient, 'execute'>,
    private readonly loadBranch: ShippingBranchLoader,
    private readonly options: ShipmentRequestOptions,
    private readonly now: () => number = Date.now,
  ) {}

  async quote(request: PointShippingQuoteRequest): Promise<PointShippingQuoteResult> {
    const unknown = (reason: CoverageReason): PointShippingQuoteResult => ({
      status: 'UNKNOWN',
      integrationStatus: 'TEST',
      reason,
    });
    const branch = await this.loadBranch(request.branchId);
    if (!branch) return unknown('BRANCH_COORDINATES_MISSING');

    const k = this.keyOf(request);
    const hit = this.cache.get(k);
    if (hit && this.now() - hit.at < POINT_QUOTE_CACHE_TTL_MS) return hit.result;

    try {
      const res = await this.client.execute<unknown>('estimateShipping', {
        body: buildEstimateRequest(
          {
            orderNumber: 'QUOTE',
            total: (request.orderValueCents / 100).toFixed(2),
            dropOff: {
              addressLine: request.addressLine,
              municipalityName: this.options.pickupCity,
              zone: null,
              latitude: String(request.destination.latitude),
              longitude: String(request.destination.longitude),
              contact: { name: request.recipientName, phone: request.recipientPhone },
            },
            branch: {
              name: branch.name,
              phone: branch.phone,
              address: branch.address,
              latitude: String(branch.latitude),
              longitude: String(branch.longitude),
            },
          },
          `SMT-QUOTE-${this.now()}`,
          this.options,
        ),
      });
      const data = isRecord(res.data) ? res.data : {};
      const feeCents = cheapestFeeCents(data['deliveryOffers']);
      if (feeCents === null) return unknown('PROVIDER_UNDETERMINED');
      return this.remember(k, { status: 'PRICED', feeCents, integrationStatus: 'TEST' });
    } catch (e) {
      if (!(e instanceof PedidosYaError)) throw e;
      if (e.stage === 'guard') {
        return {
          status: 'UNKNOWN',
          integrationStatus: 'BLOCKED_EXTERNAL',
          reason: 'INTEGRATION_NOT_CONFIGURED',
        };
      }
      if (e.code === 'TIMEOUT') return unknown('PROVIDER_TIMEOUT');
      if (e.code === 'PROVIDER_REJECTED' && e.status === 400) {
        if (/OUT_OF_ZONE|MAX_DISTANCE_EXCEEDED/.test(e.detail?.code ?? '')) {
          return this.remember(k, { status: 'NOT_COVERED', integrationStatus: 'TEST' });
        }
        return unknown('INVALID_REQUEST');
      }
      this.logger.warn(`Cotización PedidosYa sin resultado (${e.code})`);
      return unknown('PROVIDER_ERROR');
    }
  }

  /** ~11 m en el punto; el valor se redondea al quetzal para que un cambio mínimo del carrito no invalide el precio. */
  private keyOf(r: PointShippingQuoteRequest): string {
    return [
      r.branchId,
      r.destination.latitude.toFixed(4),
      r.destination.longitude.toFixed(4),
      r.addressLine.trim().toLowerCase(),
      Math.round(r.orderValueCents / 100),
    ].join('|');
  }

  private remember(k: string, result: Cached): Cached {
    if (this.cache.size >= POINT_QUOTE_CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(k, { at: this.now(), result });
    return result;
  }
}

export class UnavailablePointQuoteAdapter implements PointShippingQuotePort {
  quote(): Promise<PointShippingQuoteResult> {
    return Promise.resolve({
      status: 'UNKNOWN',
      integrationStatus: 'BLOCKED_EXTERNAL',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    });
  }
}
