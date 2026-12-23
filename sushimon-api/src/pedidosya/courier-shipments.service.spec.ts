import type { HttpException } from '@nestjs/common';
import type {
  CourierShipmentRecord,
  CourierShipmentsRepository,
  ShipmentOrderRecord,
} from './courier-shipments.repository.js';
import { CourierShipmentsService } from './courier-shipments.service.js';
import type { PedidosYaClient } from './pedidosya.client.js';
import type { PedidosYaConfig } from './pedidosya.config.js';
import { PedidosYaError } from './pedidosya.errors.js';

const ORDER_ID = 'o-1';
const CONFIG = {
  packageVolumeCm3: 12_000,
  packageWeightKg: 3.5,
  pickupCity: 'Ciudad de Guatemala',
} as PedidosYaConfig;
const order = (over: Partial<ShipmentOrderRecord> = {}): ShipmentOrderRecord => ({
  id: ORDER_ID,
  branchId: 'b-1',
  fulfillmentType: 'DELIVERY',
  deliveryProvider: 'PEDIDOSYA',
  status: 'accepted',
  source: {
    orderNumber: 1001n,
    total: '99.00',
    dropOff: {
      addressLine: 'Calle 1',
      municipalityName: 'Mixco',
      zone: null,
      latitude: null,
      longitude: null,
    },
    branch: {
      name: 'Centro',
      phone: '+50222223333',
      address: 'Av 2',
      latitude: null,
      longitude: null,
    },
  },
  ...over,
});

const shipment = (over: Partial<CourierShipmentRecord> = {}): CourierShipmentRecord => ({
  id: 's-1',
  orderId: ORDER_ID,
  referenceId: 'SMT-1001-1',
  state: 'PENDING',
  estimateId: null,
  externalShippingId: null,
  confirmationCode: null,
  providerStatus: null,
  lastErrorCode: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

function harness(
  opts: {
    order?: ShipmentOrderRecord | null;
    existing?: CourierShipmentRecord | null;
    prior?: number;
  } = {},
) {
  const repo = {
    findOrderForShipment: vi.fn(() =>
      Promise.resolve(opts.order === undefined ? order() : opts.order),
    ),
    countByOrder: vi.fn(() => Promise.resolve(opts.prior ?? 0)),
    reserve: vi.fn((i: { referenceId: string }) =>
      Promise.resolve(shipment({ referenceId: i.referenceId })),
    ),
    markEstimated: vi.fn((id: string, estimateId: string) =>
      Promise.resolve(shipment({ id, state: 'ESTIMATED', estimateId })),
    ),
    markCreated: vi.fn(
      (
        id: string,
        d: {
          externalShippingId: string;
          confirmationCode: string | null;
          providerStatus: string | null;
        },
      ) => Promise.resolve(shipment({ id, state: 'CREATED', ...d })),
    ),
    markCancelled: vi.fn((id: string, providerStatus: string | null) =>
      Promise.resolve(shipment({ id, state: 'CANCELLED', providerStatus })),
    ),
    markFailed: vi.fn((id: string, code: string) =>
      Promise.resolve(shipment({ id, state: 'FAILED', lastErrorCode: code })),
    ),
    recordError: vi.fn((id: string, code: string) =>
      Promise.resolve(shipment({ id, lastErrorCode: code })),
    ),
    findById: vi.fn(() => Promise.resolve(opts.existing ?? null)),
  };
  const execute = vi.fn();
  const svc = new CourierShipmentsService(
    repo as unknown as CourierShipmentsRepository,
    { execute } as Pick<PedidosYaClient, 'execute'>,
    CONFIG,
  );
  return { svc, repo, execute };
}

async function failure(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const h = e as HttpException;
    return { status: h.getStatus(), code: (h.getResponse() as { code?: string }).code };
  }
  throw new Error('no falló');
}

const OFFERS = [
  {
    deliveryOfferId: 'off-1',
    deliveryMode: 'EXPRESS',
    estimatedPickUpTime: '2026-12-09T20:00:00Z',
    estimatedDrivingTime: 900,
    pricing: { total: 30, currency: 'USD', distance: 4200, subtotal: 25, taxes: 5 },
    extraDelProveedor: 'no debe pasar',
  },
];

describe('CourierShipmentsService.estimate', () => {
  it('pedido inexistente => 404 sin reservar ni llamar', async () => {
    const h = harness({ order: null });
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 404,
      code: 'ORDER_NOT_FOUND',
    });
    expect(h.repo.reserve).not.toHaveBeenCalled();
    expect(h.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['reparto propio', { deliveryProvider: 'OWN' }],
    ['recoger (histórico)', { fulfillmentType: 'PICKUP' }],
    ['cancelado', { status: 'cancelled' }],
  ])('pedido no elegible (%s) => 422 sin reservar ni llamar', async (_n, over) => {
    const h = harness({ order: order(over) });
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 422,
      code: 'ORDER_NOT_ELIGIBLE',
    });
    expect(h.repo.reserve).not.toHaveBeenCalled();
    expect(h.execute).not.toHaveBeenCalled();
  });

  it('flujo feliz: reserva ANTES de llamar, envía isTest=true y guarda el estimateId', async () => {
    const h = harness();
    h.execute.mockResolvedValue({
      status: 200,
      data: { estimateId: '123456', isTest: true, deliveryOffers: OFFERS },
    });
    const out = await h.svc.estimate(ORDER_ID, 'staff-1');
    expect(h.repo.reserve).toHaveBeenCalledWith({
      orderId: ORDER_ID,
      referenceId: 'SMT-1001-1',
      createdBy: 'staff-1',
    });
    expect(h.repo.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      h.execute.mock.invocationCallOrder[0] ?? 0,
    );
    const [opId, call] = h.execute.mock.calls[0] as [
      string,
      { body: Record<string, unknown>; context: unknown },
    ];
    expect(opId).toBe('estimateShipping');
    expect(call.body['isTest']).toBe(true);
    expect(call.body['referenceId']).toBe('SMT-1001-1');
    // los parámetros salen de la configuración
    const item = (call.body['items'] as { volume: number; weight: number }[])[0];
    expect(item).toMatchObject({ volume: 12_000, weight: 3.5 });
    expect((call.body['waypoints'] as { city: string }[])[0]?.city).toBe('Ciudad de Guatemala');
    expect(call.context).toEqual({ shipmentId: 's-1', actorId: 'staff-1' });
    expect(h.repo.markEstimated).toHaveBeenCalledWith('s-1', '123456', null);
    expect(out.shipment.state).toBe('ESTIMATED');
  });

  it('las ofertas se normalizan: solo campos conocidos y la moneda tal cual (sin asumir GTQ)', async () => {
    const h = harness();
    h.execute.mockResolvedValue({
      status: 200,
      data: { estimateId: '9', isTest: true, deliveryOffers: OFFERS },
    });
    const { offers } = await h.svc.estimate(ORDER_ID, null);
    expect(offers).toEqual([
      expect.objectContaining({
        deliveryOfferId: 'off-1',
        pricing: { total: 30, currency: 'USD', distance: 4200 },
      }),
    ]);
    expect(JSON.stringify(offers)).not.toContain('extraDelProveedor');
  });

  it('el intento incrementa tras envíos previos (otro referenceId)', async () => {
    const h = harness({ prior: 2 });
    h.execute.mockResolvedValue({ status: 200, data: { estimateId: '9', isTest: true } });
    await h.svc.estimate(ORDER_ID, null);
    expect(h.repo.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ referenceId: 'SMT-1001-3' }),
    );
  });

  it('envío activo ya existente (índice único) => 409 y NO se llama a PedidosYa', async () => {
    const h = harness();
    h.repo.reserve.mockRejectedValue({ code: 'P2002' });
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 409,
      code: 'COURIER_SHIPMENT_ALREADY_ACTIVE',
    });
    expect(h.execute).not.toHaveBeenCalled();
  });

  it('guarda del cliente (nada salió a la red) => FAILED + 503', async () => {
    const h = harness();
    h.execute.mockRejectedValue(new PedidosYaError('EXTERNAL_REQUESTS_DISABLED', 'guard'));
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 503,
      code: 'COURIER_NOT_AVAILABLE',
    });
    expect(h.repo.markFailed).toHaveBeenCalledWith('s-1', 'EXTERNAL_REQUESTS_DISABLED');
  });

  it('error del proveedor => FAILED + 502 sin texto del proveedor', async () => {
    const h = harness();
    h.execute.mockRejectedValue(new PedidosYaError('PROVIDER_ERROR', 'transport', 500));
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 502,
      code: 'COURIER_PROVIDER_ERROR',
    });
    expect(h.repo.markFailed).toHaveBeenCalledWith('s-1', 'PROVIDER_ERROR');
  });

  it('la causa original viaja en `cause` (diagnóstico) y NO en el cuerpo de la respuesta HTTP', async () => {
    const h = harness();
    const original = new PedidosYaError('PROVIDER_REJECTED', 'transport', 400, {
      code: 'PICK_UP_OUT_OF_ZONE',
      message: 'dato interno',
    });
    h.execute.mockRejectedValue(original);
    try {
      await h.svc.estimate(ORDER_ID, null);
      expect.unreachable();
    } catch (e) {
      const http = e as HttpException;
      expect(http.cause).toBe(original);
      expect(JSON.stringify(http.getResponse())).not.toMatch(/PICK_UP_OUT_OF_ZONE|dato interno/);
    }
  });

  it('estimateId inválido => FAILED + 502', async () => {
    const h = harness();
    h.execute.mockResolvedValue({ status: 200, data: { estimateId: 'no-numerico', isTest: true } });
    expect(await failure(h.svc.estimate(ORDER_ID, null))).toEqual({
      status: 502,
      code: 'COURIER_PROVIDER_ERROR',
    });
    expect(h.repo.markFailed).toHaveBeenCalledWith('s-1', 'INVALID_RESPONSE');
    expect(h.repo.markEstimated).not.toHaveBeenCalled();
  });
});

describe('CourierShipmentsService.confirm', () => {
  const estimated = shipment({ state: 'ESTIMATED', estimateId: '555' });

  it('solo desde ESTIMATED; si no => 409 sin llamar', async () => {
    for (const s of [
      shipment({ state: 'PENDING' }),
      shipment({ state: 'CREATED', externalShippingId: 'x' }),
      null,
    ]) {
      const h = harness({ existing: s });
      const f = await failure(h.svc.confirm('s-1', null, null));
      expect(f.status).toBe(s ? 409 : 404);
      expect(h.execute).not.toHaveBeenCalled();
    }
  });

  it('confirma con el estimateId guardado y la oferta elegida, y guarda el shippingId', async () => {
    const h = harness({ existing: estimated });
    h.execute.mockResolvedValue({
      status: 200,
      data: { shippingId: 'SHIP-1', confirmationCode: 'ABC', status: 'CONFIRMED', isTest: true },
    });
    const r = await h.svc.confirm('s-1', 'off-1', 'staff-1');
    expect(h.execute).toHaveBeenCalledWith('confirmEstimate', {
      params: { estimateId: '555' },
      body: { deliveryOfferId: 'off-1' },
      context: { shipmentId: 's-1', actorId: 'staff-1' },
    });
    expect(h.repo.markCreated).toHaveBeenCalledWith('s-1', {
      externalShippingId: 'SHIP-1',
      confirmationCode: 'ABC',
      providerStatus: 'CONFIRMED',
    });
    expect(r.state).toBe('CREATED');
  });

  it('error del proveedor: NO cambia el estado (resultado incierto), solo anota el código', async () => {
    const h = harness({ existing: estimated });
    h.execute.mockRejectedValue(new PedidosYaError('TIMEOUT', 'transport'));
    expect(await failure(h.svc.confirm('s-1', null, null))).toEqual({
      status: 502,
      code: 'COURIER_PROVIDER_ERROR',
    });
    expect(h.repo.recordError).toHaveBeenCalledWith('s-1', 'TIMEOUT');
    expect(h.repo.markFailed).not.toHaveBeenCalled();
    expect(h.repo.markCreated).not.toHaveBeenCalled();
  });

  it('respuesta sin shippingId válido: no cambia el estado', async () => {
    const h = harness({ existing: estimated });
    h.execute.mockResolvedValue({ status: 200, data: { shippingId: '../x', isTest: true } });
    expect((await failure(h.svc.confirm('s-1', null, null))).status).toBe(502);
    expect(h.repo.recordError).toHaveBeenCalledWith('s-1', 'INVALID_RESPONSE');
    expect(h.repo.markCreated).not.toHaveBeenCalled();
  });
});

describe('CourierShipmentsService.cancel', () => {
  it('ESTIMATED: solo libera la reserva local (no hay envío en el proveedor)', async () => {
    const h = harness({ existing: shipment({ state: 'ESTIMATED', estimateId: '1' }) });
    await h.svc.cancel('s-1', 'prueba', null);
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.repo.markCancelled).toHaveBeenCalledWith('s-1', null);
  });

  it('CREATED: cancela en el proveedor con el shippingId y marca CANCELLED', async () => {
    const h = harness({ existing: shipment({ state: 'CREATED', externalShippingId: 'SHIP-1' }) });
    h.execute.mockResolvedValue({ status: 200, data: { status: 'CANCELLED', isTest: true } });
    await h.svc.cancel('s-1', 'x'.repeat(400), 'staff-1');
    const [opId, call] = h.execute.mock.calls[0] as [
      string,
      { params: unknown; body: { reasonText: string } },
    ];
    expect(opId).toBe('cancelShipping');
    expect(call.params).toEqual({ shippingId: 'SHIP-1' });
    expect(call.body.reasonText).toHaveLength(255);
    expect(h.repo.markCancelled).toHaveBeenCalledWith('s-1', 'CANCELLED');
  });

  it('rechazo del proveedor (409) => 409 COURIER_REJECTED y el estado NO cambia', async () => {
    const h = harness({ existing: shipment({ state: 'CREATED', externalShippingId: 'SHIP-1' }) });
    h.execute.mockRejectedValue(new PedidosYaError('PROVIDER_REJECTED', 'transport', 409));
    expect(await failure(h.svc.cancel('s-1', 'r', null))).toEqual({
      status: 409,
      code: 'COURIER_REJECTED',
    });
    expect(h.repo.markCancelled).not.toHaveBeenCalled();
    expect(h.repo.recordError).toHaveBeenCalledWith('s-1', 'PROVIDER_REJECTED');
  });

  it.each(['PENDING', 'CANCELLED', 'FAILED'] as const)(
    'estado %s => 409 sin llamar',
    async (state) => {
      const h = harness({ existing: shipment({ state }) });
      expect((await failure(h.svc.cancel('s-1', 'r', null))).status).toBe(409);
      expect(h.execute).not.toHaveBeenCalled();
    },
  );
});
