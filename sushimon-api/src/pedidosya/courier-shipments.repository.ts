import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { CourierOperationEntry } from './pedidosya.config.js';
import type { ShipmentOrderSource } from './shipping-request.mapper.js';

/**
 * Lo mínimo del pedido que necesita el envío. El nombre y teléfono del destinatario (`source.dropOff.contact`) viajan a PedidosYa
 * SOLO en TEST, por autorización del propietario (2026-12-23, ADR-0038 adenda); el correo nunca.
 */
export interface ShipmentOrderRecord {
  id: string;
  branchId: string;
  fulfillmentType: string;
  deliveryProvider: string | null;
  status: string;
  source: ShipmentOrderSource;
}

export type CourierShipmentState = 'PENDING' | 'ESTIMATED' | 'CREATED' | 'CANCELLED' | 'FAILED';

export interface CourierShipmentRecord {
  id: string;
  orderId: string;
  referenceId: string;
  state: CourierShipmentState;
  estimateId: string | null;
  externalShippingId: string | null;
  confirmationCode: string | null;
  providerStatus: string | null;
  lastErrorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const SELECT = {
  id: true,
  orderId: true,
  referenceId: true,
  state: true,
  estimateId: true,
  externalShippingId: true,
  confirmationCode: true,
  providerStatus: true,
  lastErrorCode: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Persistencia de envíos de PedidosYa (SOLO TEST, migración 0026) y del registro de operaciones. La BD fuerza
 * `is_test = true` por CHECK: aquí tampoco se escribe otro valor. Un id solo se persiste con la respuesta del proveedor
 * ya verificada como `isTest: true` por el cliente.
 */
@Injectable()
export class CourierShipmentsRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** ¿Este id de cotización/envío fue registrado como TEST verificado? */
  async isVerifiedTestId(kind: 'shipping' | 'estimate', id: string): Promise<boolean> {
    const where =
      kind === 'shipping'
        ? { isTest: true, externalShippingId: id }
        : { isTest: true, estimateId: id };
    return (await this.prisma.courierShipment.count({ where })) > 0;
  }

  /**
   * Reserva el envío ANTES de llamar al proveedor (prevención de duplicados): `reference_id` único y un solo envío activo por
   * pedido. Si el índice único salta, Prisma lanza P2002 y NO se llama a PedidosYa.
   */
  reserve(input: {
    orderId: string;
    referenceId: string;
    createdBy: string | null;
  }): Promise<CourierShipmentRecord> {
    return this.prisma.courierShipment.create({
      data: {
        orderId: input.orderId,
        referenceId: input.referenceId,
        isTest: true,
        createdBy: input.createdBy,
      },
      select: SELECT,
    }) as Promise<CourierShipmentRecord>;
  }

  markEstimated(id: string, estimateId: string, providerStatus: string | null) {
    return this.update(id, { state: 'ESTIMATED', estimateId, providerStatus, lastErrorCode: null });
  }

  markCreated(
    id: string,
    data: {
      externalShippingId: string;
      confirmationCode: string | null;
      providerStatus: string | null;
    },
  ) {
    return this.update(id, { state: 'CREATED', ...data, lastErrorCode: null });
  }

  markCancelled(id: string, providerStatus: string | null) {
    return this.update(id, { state: 'CANCELLED', providerStatus });
  }

  markFailed(id: string, errorCode: string) {
    return this.update(id, { state: 'FAILED', lastErrorCode: errorCode });
  }

  /** Pedido + dirección de entrega + sucursal + nombre y teléfono del destinatario (nunca el correo). */
  async findOrderForShipment(orderId: string): Promise<ShipmentOrderRecord | null> {
    const o = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        branchId: true,
        orderNumber: true,
        customerName: true,
        customerPhone: true,
        fulfillmentType: true,
        deliveryProvider: true,
        status: true,
        total: true,
        address: {
          select: {
            addressLine: true,
            municipalityName: true,
            zone: true,
            latitude: true,
            longitude: true,
          },
        },
        branch: {
          select: { name: true, phone: true, address: true, latitude: true, longitude: true },
        },
      },
    });
    if (!o || !o.address) return null;
    return {
      id: o.id,
      branchId: o.branchId,
      fulfillmentType: o.fulfillmentType,
      deliveryProvider: o.deliveryProvider,
      status: o.status,
      source: {
        orderNumber: o.orderNumber,
        total: o.total.toString(),
        dropOff: {
          addressLine: o.address.addressLine,
          municipalityName: o.address.municipalityName,
          zone: o.address.zone,
          latitude: o.address.latitude?.toString() ?? null,
          longitude: o.address.longitude?.toString() ?? null,
          contact: { name: o.customerName, phone: o.customerPhone },
        },
        branch: {
          name: o.branch.name,
          phone: o.branch.phone,
          address: o.branch.address,
          latitude: o.branch.latitude?.toString() ?? null,
          longitude: o.branch.longitude?.toString() ?? null,
        },
      },
    };
  }

  /** Último envío (cualquier estado) del pedido, o `null`. */
  findLatestByOrder(orderId: string): Promise<CourierShipmentRecord | null> {
    return this.prisma.courierShipment.findFirst({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
      select: SELECT,
    }) as Promise<CourierShipmentRecord | null>;
  }

  /** `branch_delivery_settings.pedidosya_enabled` (indicador administrativo; sin fila = habilitado). */
  async pedidosyaEnabledFor(branchId: string): Promise<boolean> {
    const s = await this.prisma.branchDeliverySettings.findUnique({
      where: { branchId },
      select: { pedidosyaEnabled: true },
    });
    return s?.pedidosyaEnabled ?? true;
  }

  findById(id: string): Promise<CourierShipmentRecord | null> {
    return this.prisma.courierShipment.findUnique({
      where: { id },
      select: SELECT,
    }) as Promise<CourierShipmentRecord | null>;
  }

  /** Anota el último error propio SIN cambiar el estado (p. ej. confirmar con resultado incierto). */
  recordError(id: string, errorCode: string) {
    return this.update(id, { lastErrorCode: errorCode });
  }

  findByOrder(orderId: string): Promise<CourierShipmentRecord[]> {
    return this.prisma.courierShipment.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
      select: SELECT,
    }) as Promise<CourierShipmentRecord[]>;
  }

  /** Cuenta los envíos previos del pedido (para el sufijo de intento del `reference_id`). */
  countByOrder(orderId: string): Promise<number> {
    return this.prisma.courierShipment.count({ where: { orderId } });
  }

  async logOperation(entry: CourierOperationEntry): Promise<void> {
    await this.prisma.courierOperationLog.create({
      data: {
        operation: entry.operation,
        outcome: entry.outcome,
        httpStatus: entry.httpStatus ?? null,
        shipmentId: entry.shipmentId ?? null,
        actorId: entry.actorId ?? null,
      },
    });
  }

  private update(
    id: string,
    data: Partial<{
      state: CourierShipmentState;
      estimateId: string;
      externalShippingId: string;
      confirmationCode: string | null;
      providerStatus: string | null;
      lastErrorCode: string | null;
    }>,
  ): Promise<CourierShipmentRecord> {
    return this.prisma.courierShipment.update({
      where: { id },
      data,
      select: SELECT,
    }) as Promise<CourierShipmentRecord>;
  }
}
