import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  CourierShipmentsRepository,
  type CourierShipmentRecord,
} from './courier-shipments.repository.js';
import { PedidosYaClient } from './pedidosya.client.js';
import { PEDIDOSYA_CONFIG, type PedidosYaConfig } from './pedidosya.config.js';
import { PedidosYaError } from './pedidosya.errors.js';
import { buildTestReferenceId } from './reference-id.js';
import { buildEstimateRequest } from './shipping-request.mapper.js';

export interface CourierOffer {
  deliveryOfferId: string | null;
  deliveryMode: string | null;
  estimatedPickUpTime: string | null;
  estimatedDrivingTime: number | null;
  deliveryTimeFrom: string | null;
  deliveryTimeTo: string | null;
  confirmationTimeLimit: string | null;
  /** Tal cual lo devuelve el proveedor; la moneda puede NO ser GTQ (v3.json no la incluye). */
  pricing: { total: number | null; currency: string | null; distance: number | null };
}

export interface EstimateOutcome {
  shipment: CourierShipmentRecord;
  offers: CourierOffer[];
}

const fail = (status: HttpStatus, code: string, message: string, cause?: unknown): HttpException =>
  new HttpException({ code, message }, status, cause ? { cause } : undefined);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 255): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** `PedidosYaError` -> HTTP. Los de guarda no llegaron a PedidosYa (503); los de transporte sí lo intentaron (502). */
/** La causa original va en `cause` (no se serializa en la respuesta HTTP): solo para diagnóstico en servidor/scripts. */
export function toHttpError(e: unknown): unknown {
  if (!(e instanceof PedidosYaError)) return e;
  if (e.stage === 'guard') {
    return fail(
      HttpStatus.SERVICE_UNAVAILABLE,
      'COURIER_NOT_AVAILABLE',
      'La integración con PedidosYa no está disponible (modo de prueba restringido)',
      e,
    );
  }
  if (e.code === 'PROVIDER_REJECTED' && e.status === 409) {
    return fail(HttpStatus.CONFLICT, 'COURIER_REJECTED', 'PedidosYa rechazó la operación', e);
  }
  return fail(
    HttpStatus.BAD_GATEWAY,
    'COURIER_PROVIDER_ERROR',
    'PedidosYa no respondió correctamente',
    e,
  );
}

const isUnique = (e: unknown): boolean =>
  isRecord(e) && (e['code'] === 'P2002' || e['code'] === '23505');

/**
 * Orquesta cotizar, confirmar y cancelar envíos de PedidosYa, SOLO TEST. Reserva en BD ANTES de llamar (si el índice único
 * salta, no se llama al proveedor). Crear/confirmar/cancelar no se reintentan: ante un resultado incierto el estado NO se
 * cambia y solo se anota el error propio. Sin controladores todavía: el backoffice lo expondrá en una fase posterior.
 */
@Injectable()
export class CourierShipmentsService {
  constructor(
    @Inject(CourierShipmentsRepository) private readonly repo: CourierShipmentsRepository,
    @Inject(PedidosYaClient) private readonly client: Pick<PedidosYaClient, 'execute'>,
    @Inject(PEDIDOSYA_CONFIG) private readonly config: PedidosYaConfig,
  ) {}

  async estimate(orderId: string, actorId: string | null): Promise<EstimateOutcome> {
    const order = await this.repo.findOrderForShipment(orderId);
    if (!order) throw fail(HttpStatus.NOT_FOUND, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
    if (
      order.fulfillmentType !== 'DELIVERY' ||
      order.deliveryProvider !== 'PEDIDOSYA' ||
      order.status === 'cancelled'
    ) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ORDER_NOT_ELIGIBLE',
        'El pedido no es una entrega a domicilio PedidosYa vigente',
      );
    }

    const attempt = (await this.repo.countByOrder(orderId)) + 1;
    const referenceId = buildTestReferenceId(order.source.orderNumber, attempt);

    let shipment: CourierShipmentRecord;
    try {
      shipment = await this.repo.reserve({ orderId, referenceId, createdBy: actorId });
    } catch (e) {
      if (isUnique(e)) {
        throw fail(
          HttpStatus.CONFLICT,
          'COURIER_SHIPMENT_ALREADY_ACTIVE',
          'El pedido ya tiene un envío de PedidosYa activo',
        );
      }
      throw e;
    }

    try {
      const res = await this.client.execute<unknown>('estimateShipping', {
        body: buildEstimateRequest(order.source, referenceId, {
          packageVolumeCm3: this.config.packageVolumeCm3,
          packageWeightKg: this.config.packageWeightKg,
          pickupCity: this.config.pickupCity,
        }),
        context: { shipmentId: shipment.id, ...(actorId ? { actorId } : {}) },
      });
      const data = isRecord(res.data) ? res.data : {};
      const estimateId =
        typeof data['estimateId'] === 'string' && /^[0-9]{1,255}$/.test(data['estimateId'])
          ? data['estimateId']
          : null;
      if (!estimateId) {
        await this.repo.markFailed(shipment.id, 'INVALID_RESPONSE');
        throw fail(
          HttpStatus.BAD_GATEWAY,
          'COURIER_PROVIDER_ERROR',
          'PedidosYa no respondió correctamente',
        );
      }
      const updated = await this.repo.markEstimated(shipment.id, estimateId, null);
      return { shipment: updated, offers: this.offers(data['deliveryOffers']) };
    } catch (e) {
      if (e instanceof PedidosYaError) await this.repo.markFailed(shipment.id, e.code);
      throw toHttpError(e);
    }
  }

  async confirm(
    shipmentId: string,
    deliveryOfferId: string | null,
    actorId: string | null,
  ): Promise<CourierShipmentRecord> {
    const shipment = await this.mustFind(shipmentId);
    if (shipment.state !== 'ESTIMATED' || !shipment.estimateId) {
      throw fail(
        HttpStatus.CONFLICT,
        'COURIER_SHIPMENT_STATE_INVALID',
        'El envío no está cotizado',
      );
    }
    try {
      const res = await this.client.execute<unknown>('confirmEstimate', {
        params: { estimateId: shipment.estimateId },
        body: deliveryOfferId ? { deliveryOfferId } : {},
        context: { shipmentId, ...(actorId ? { actorId } : {}) },
      });
      const data = isRecord(res.data) ? res.data : {};
      const shippingId = str(data['shippingId']);
      if (!shippingId || !/^[A-Za-z0-9_-]{1,255}$/.test(shippingId)) {
        // El proveedor pudo crear el envío: resultado incierto, no se cambia el estado ni se reintenta.
        await this.repo.recordError(shipmentId, 'INVALID_RESPONSE');
        throw fail(
          HttpStatus.BAD_GATEWAY,
          'COURIER_PROVIDER_ERROR',
          'PedidosYa no respondió correctamente',
        );
      }
      return await this.repo.markCreated(shipmentId, {
        externalShippingId: shippingId,
        confirmationCode: str(data['confirmationCode']),
        providerStatus: str(data['status'], 40),
      });
    } catch (e) {
      if (e instanceof PedidosYaError) await this.repo.recordError(shipmentId, e.code);
      throw toHttpError(e);
    }
  }

  async cancel(
    shipmentId: string,
    reasonText: string,
    actorId: string | null,
  ): Promise<CourierShipmentRecord> {
    const shipment = await this.mustFind(shipmentId);
    if (shipment.state === 'ESTIMATED') {
      // Aún no hay envío en el proveedor: solo se libera la reserva local.
      return this.repo.markCancelled(shipmentId, null);
    }
    if (shipment.state !== 'CREATED' || !shipment.externalShippingId) {
      throw fail(
        HttpStatus.CONFLICT,
        'COURIER_SHIPMENT_STATE_INVALID',
        'El envío no se puede cancelar',
      );
    }
    try {
      const res = await this.client.execute<unknown>('cancelShipping', {
        params: { shippingId: shipment.externalShippingId },
        body: { reasonText: reasonText.slice(0, 255) },
        context: { shipmentId, ...(actorId ? { actorId } : {}) },
      });
      const data = isRecord(res.data) ? res.data : {};
      return await this.repo.markCancelled(shipmentId, str(data['status'], 40));
    } catch (e) {
      if (e instanceof PedidosYaError) await this.repo.recordError(shipmentId, e.code);
      throw toHttpError(e);
    }
  }

  private async mustFind(id: string): Promise<CourierShipmentRecord> {
    const s = await this.repo.findById(id);
    if (!s) throw fail(HttpStatus.NOT_FOUND, 'COURIER_SHIPMENT_NOT_FOUND', 'Envío no encontrado');
    return s;
  }

  private offers(raw: unknown): CourierOffer[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter(isRecord).map((o) => {
      const p = isRecord(o['pricing']) ? o['pricing'] : {};
      return {
        deliveryOfferId: str(o['deliveryOfferId']),
        deliveryMode: str(o['deliveryMode'], 20),
        estimatedPickUpTime: str(o['estimatedPickUpTime'], 40),
        estimatedDrivingTime: num(o['estimatedDrivingTime']),
        deliveryTimeFrom: str(o['deliveryTimeFrom'], 40),
        deliveryTimeTo: str(o['deliveryTimeTo'], 40),
        confirmationTimeLimit: str(o['confirmationTimeLimit'], 40),
        pricing: {
          total: num(p['total']),
          currency: str(p['currency'], 3),
          distance: num(p['distance']),
        },
      };
    });
  }
}
