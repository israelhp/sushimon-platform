import type { GeoPoint } from './courier-coverage.port.js';
import type { CoverageReason, ProviderIntegrationStatus } from './coverage.types.js';

/** Token de inyección del puerto de cotización de envío por punto (PedidosYa, solo TEST). */
export const POINT_SHIPPING_QUOTE_PORT = Symbol('POINT_SHIPPING_QUOTE_PORT');

export interface PointShippingQuoteRequest {
  /** Sucursal que despacha (la del carrito). */
  branchId: string;
  destination: GeoPoint;
  addressLine: string;
  /** Contacto del destinatario que ingresó el cliente (autorizado solo en TEST, 2026-12-14). */
  recipientName: string;
  recipientPhone: string;
  /** Valor de la mercancía en centavos (subtotal efectivo); el proveedor lo pide para cotizar. */
  orderValueCents: number;
}

export type PointShippingQuoteResult =
  | { status: 'PRICED'; feeCents: number; integrationStatus: ProviderIntegrationStatus }
  | { status: 'NOT_COVERED'; integrationStatus: ProviderIntegrationStatus }
  | { status: 'UNKNOWN'; integrationStatus: ProviderIntegrationStatus; reason: CoverageReason };

/**
 * Cotiza el envío de un punto de entrega con el proveedor externo. Los adaptadores NUNCA reenvían texto, códigos ni payload
 * del proveedor: solo este resultado. Sin efectos en el proveedor (una cotización no crea ni confirma envíos).
 */
export interface PointShippingQuotePort {
  quote(request: PointShippingQuoteRequest): Promise<PointShippingQuoteResult>;
}
