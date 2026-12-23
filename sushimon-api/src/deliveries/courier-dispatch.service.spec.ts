import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { StaffContext } from '../identity/identity.types.js';
import type {
  CourierShipmentRecord,
  ShipmentOrderRecord,
} from '../pedidosya/courier-shipments.repository.js';
import type { CourierOffer } from '../pedidosya/courier-shipments.service.js';
import { CourierDispatchService, cheapestOffer } from './courier-dispatch.service.js';

const offer = (id: string | null, total: number | null, currency: string | null): CourierOffer => ({
  deliveryOfferId: id,
  deliveryMode: null,
  estimatedPickUpTime: null,
  estimatedDrivingTime: null,
  deliveryTimeFrom: null,
  deliveryTimeTo: null,
  confirmationTimeLimit: null,
  pricing: { total, currency, distance: null },
});

const shipment = (over: Partial<CourierShipmentRecord> = {}): CourierShipmentRecord => ({
  id: 's-1',
  orderId: 'o-1',
  referenceId: 'SMT-T-1-1',
  state: 'ESTIMATED',
  estimateId: '123',
  externalShippingId: null,
  confirmationCode: null,
  providerStatus: null,
  lastErrorCode: null,
  createdAt: new Date('2026-12-23T10:00:00Z'),
  updatedAt: new Date('2026-12-23T10:00:00Z'),
  ...over,
});

const order = (over: Partial<ShipmentOrderRecord> = {}): ShipmentOrderRecord => ({
  id: 'o-1',
  branchId: 'b-1',
  fulfillmentType: 'DELIVERY',
  deliveryProvider: 'PEDIDOSYA',
  status: 'ready',
  source: {} as ShipmentOrderRecord['source'],
  ...over,
});

const staff = { staffId: 'u-1' } as StaffContext;

function build(
  opts: {
    order?: ShipmentOrderRecord | null;
    can?: boolean;
    enabled?: boolean;
    offers?: CourierOffer[];
  } = {},
) {
  const repo = {
    findOrderForShipment: vi.fn().mockResolvedValue('order' in opts ? opts.order : order()),
    findLatestByOrder: vi.fn().mockResolvedValue(null),
    pedidosyaEnabledFor: vi.fn().mockResolvedValue(opts.enabled ?? true),
  };
  const courier = {
    estimate: vi.fn().mockResolvedValue({
      shipment: shipment(),
      offers: opts.offers ?? [offer('a', 30, null), offer('b', 22, 'GTQ')],
    }),
    confirm: vi.fn().mockResolvedValue(shipment({ state: 'CREATED', confirmationCode: 'XYZ' })),
    cancel: vi.fn().mockResolvedValue(shipment({ state: 'CANCELLED' })),
  };
  const authorization = { canAccess: vi.fn().mockReturnValue(opts.can ?? true) };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new CourierDispatchService(
    repo as never,
    courier as never,
    authorization as never,
    audit,
    {} as never,
  );
  return { service, repo, courier, authorization, audit };
}

const status = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x as HttpException,
  );
  const body = e?.getResponse() as { code?: string } | undefined;
  return [e?.getStatus(), body?.code];
};

describe('cheapestOffer', () => {
  it('elige la más barata en GTQ (o sin moneda) y descarta otras monedas y ofertas sin id o sin precio', () => {
    expect(
      cheapestOffer([offer('a', 30, null), offer('b', 22, 'GTQ'), offer('c', 5, 'USD')])
        ?.deliveryOfferId,
    ).toBe('b');
    expect(cheapestOffer([offer(null, 1, null), offer('x', null, null)])).toBeNull();
    expect(cheapestOffer([])).toBeNull();
  });
});

describe('CourierDispatchService.request (solo TEST)', () => {
  it('cotiza, confirma la oferta más barata y audita; no expone datos del cliente', async () => {
    const t = build();
    const res = await t.service.request(staff, 'o-1');
    expect(t.courier.estimate).toHaveBeenCalledWith('o-1', 'u-1');
    expect(t.courier.confirm).toHaveBeenCalledWith('s-1', 'b', 'u-1');
    expect(res.shipment).toMatchObject({ state: 'CREATED', isTest: true, confirmationCode: 'XYZ' });
    expect(Object.keys(res.shipment)).not.toContain('customerName');
    expect(t.audit.record).toHaveBeenCalledOnce();
  });

  it('sin permiso en la sucursal o pedido inexistente => 404 uniforme y no llama a PedidosYa', async () => {
    const denied = build({ can: false });
    expect(await status(denied.service.request(staff, 'o-1'))).toEqual([404, 'ORDER_NOT_FOUND']);
    const missing = build({ order: null });
    expect(await status(missing.service.request(staff, 'o-1'))).toEqual([404, 'ORDER_NOT_FOUND']);
    expect(denied.courier.estimate).not.toHaveBeenCalled();
    expect(missing.courier.estimate).not.toHaveBeenCalled();
  });

  it.each(['pending', 'on_the_way', 'delivered', 'cancelled'])(
    'pedido %s no es despachable => 422',
    async (st) => {
      const t = build({ order: order({ status: st }) });
      expect(await status(t.service.request(staff, 'o-1'))).toEqual([
        422,
        'ORDER_STATUS_NOT_DISPATCHABLE',
      ]);
      expect(t.courier.estimate).not.toHaveBeenCalled();
    },
  );

  it('PedidosYa deshabilitado en la sucursal => 422 sin llamar al proveedor', async () => {
    const t = build({ enabled: false });
    expect(await status(t.service.request(staff, 'o-1'))).toEqual([
      422,
      'COURIER_DISABLED_FOR_BRANCH',
    ]);
    expect(t.courier.estimate).not.toHaveBeenCalled();
  });

  it('sin oferta utilizable libera la reserva y responde 422 COURIER_NO_OFFER sin confirmar', async () => {
    const t = build({ offers: [offer('a', 5, 'USD')] });
    expect(await status(t.service.request(staff, 'o-1'))).toEqual([422, 'COURIER_NO_OFFER']);
    expect(t.courier.cancel).toHaveBeenCalledWith('s-1', expect.any(String), 'u-1');
    expect(t.courier.confirm).not.toHaveBeenCalled();
  });
});

describe('CourierDispatchService.latest', () => {
  it('exige deliveries.read en la sucursal y devuelve null si no hay envío', async () => {
    const t = build();
    expect(await t.service.latest(staff, 'o-1')).toEqual({ shipment: null });
    expect(t.authorization.canAccess).toHaveBeenCalledWith(staff, 'deliveries.read', 'b-1');
    const denied = build({ can: false });
    expect(await status(denied.service.latest(staff, 'o-1'))).toEqual([404, 'ORDER_NOT_FOUND']);
  });
});
