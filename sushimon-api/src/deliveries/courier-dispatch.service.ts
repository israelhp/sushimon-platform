import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { AuthorizationService } from '../auth/authorization.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { StaffContext } from '../identity/identity.types.js';
import {
  CourierShipmentsRepository,
  type CourierShipmentRecord,
} from '../pedidosya/courier-shipments.repository.js';
import {
  CourierShipmentsService,
  type CourierOffer,
} from '../pedidosya/courier-shipments.service.js';
import type { CourierShipmentDto } from './dto/courier-shipment.dto.js';

const DISPATCHABLE = ['accepted', 'preparing', 'ready'] as const;

const fail = (status: HttpStatus, code: string, message: string): HttpException =>
  new HttpException({ code, message }, status);
const notFound = () => fail(HttpStatus.NOT_FOUND, 'ORDER_NOT_FOUND', 'Pedido no encontrado');

export const toCourierShipmentDto = (s: CourierShipmentRecord): CourierShipmentDto => ({
  id: s.id,
  orderId: s.orderId,
  state: s.state,
  isTest: true,
  referenceId: s.referenceId,
  confirmationCode: s.confirmationCode,
  providerStatus: s.providerStatus,
  lastErrorCode: s.lastErrorCode,
  createdAt: s.createdAt.toISOString(),
});

/** Oferta más barata cuya moneda sea GTQ o no venga informada (v3.json no la lista); `null` si no hay una utilizable. */
export function cheapestOffer(offers: readonly CourierOffer[]): CourierOffer | null {
  const usable = offers.filter(
    (o) =>
      o.deliveryOfferId !== null &&
      o.pricing.total !== null &&
      (o.pricing.currency === null || o.pricing.currency === 'GTQ'),
  );
  return (
    usable.sort((a, b) => (a.pricing.total as number) - (b.pricing.total as number))[0] ?? null
  );
}

/**
 * Despacho con PedidosYa (SOLO TEST, ADR-0038): desde el backoffice un empleado pide el repartidor de un pedido a domicilio cotizado por
 * PedidosYa. Cotiza y confirma con `isTest: true` (la tarifa del cliente no cambia). Nada ocurre sin esta acción explícita: crear un
 * pedido jamás llama a PedidosYa. Exige `deliveries.assign` en la sucursal del pedido; fuera de alcance => 404 uniforme.
 */
@Injectable()
export class CourierDispatchService {
  private readonly logger = new Logger(CourierDispatchService.name);

  constructor(
    @Inject(CourierShipmentsRepository) private readonly repo: CourierShipmentsRepository,
    @Inject(CourierShipmentsService) private readonly courier: CourierShipmentsService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async latest(
    staff: StaffContext,
    orderId: string,
  ): Promise<{ shipment: CourierShipmentDto | null }> {
    const order = await this.repo.findOrderForShipment(orderId);
    if (!order || !this.authorization.canAccess(staff, 'deliveries.read', order.branchId)) {
      throw notFound();
    }
    const shipment = await this.repo.findLatestByOrder(orderId);
    return { shipment: shipment ? toCourierShipmentDto(shipment) : null };
  }

  async request(staff: StaffContext, orderId: string): Promise<{ shipment: CourierShipmentDto }> {
    const order = await this.repo.findOrderForShipment(orderId);
    if (!order || !this.authorization.canAccess(staff, 'deliveries.assign', order.branchId)) {
      throw notFound();
    }
    if (!(DISPATCHABLE as readonly string[]).includes(order.status)) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ORDER_STATUS_NOT_DISPATCHABLE',
        'El pedido debe estar aceptado, en preparación o listo',
      );
    }
    if (!(await this.repo.pedidosyaEnabledFor(order.branchId))) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'COURIER_DISABLED_FOR_BRANCH',
        'PedidosYa está deshabilitado en esta sucursal',
      );
    }

    const estimate = await this.courier.estimate(orderId, staff.staffId);
    const offer = cheapestOffer(estimate.offers);
    if (!offer) {
      // Sin oferta utilizable: se libera la reserva local (aún no hay envío en el proveedor).
      await this.courier.cancel(estimate.shipment.id, 'Sin oferta utilizable', staff.staffId);
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'COURIER_NO_OFFER',
        'PedidosYa no ofreció un envío para este pedido',
      );
    }
    const confirmed = await this.courier.confirm(
      estimate.shipment.id,
      offer.deliveryOfferId,
      staff.staffId,
    );
    await this.audit.record(this.prisma, {
      actorId: staff.staffId,
      branchId: order.branchId,
      entityType: 'order',
      entityId: orderId,
      action: 'courier_shipment.requested',
      newValues: { shipmentId: confirmed.id, state: confirmed.state, isTest: true },
    });
    this.logger.log(`envío PedidosYa (TEST) solicitado shipmentId=${confirmed.id}`);
    return { shipment: toCourierShipmentDto(confirmed) };
  }
}
