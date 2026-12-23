import type { PedidosYaClient } from '../pedidosya/pedidosya.client.js';
import { PedidosYaError } from '../pedidosya/pedidosya.errors.js';
import {
  cheapestFeeCents,
  PedidosYaPointQuoteAdapter,
  POINT_QUOTE_CACHE_TTL_MS,
} from './pedidosya-point-quote.adapter.js';

const branch = {
  name: 'Sucursal 1',
  phone: '+50222221111',
  address: 'Calle 1',
  latitude: 14.6,
  longitude: -90.5,
};
const request = {
  branchId: 'b1',
  destination: { latitude: 14.61, longitude: -90.51 },
  addressLine: '5a avenida 10-20',
  recipientName: 'Ana Pérez',
  recipientPhone: '+50255551234',
  orderValueCents: 17000,
};
const options = { packageVolumeCm3: 8000, packageWeightKg: 2, pickupCity: 'Guatemala' };

const offers = (...totals: [number, string | null][]) => ({
  data: {
    estimateId: '1',
    deliveryOffers: totals.map(([total, currency]) => ({ pricing: { total, currency } })),
  },
});

describe('cheapestFeeCents', () => {
  it('toma la oferta más barata en GTQ y descarta monedas ajenas o importes inválidos', () => {
    expect(
      cheapestFeeCents([
        { pricing: { total: 40.5, currency: 'GTQ' } },
        { pricing: { total: 30, currency: 'USD' } },
        { pricing: { total: -1, currency: 'GTQ' } },
        { pricing: { total: 35.2, currency: null } },
      ]),
    ).toBe(3520);
    expect(cheapestFeeCents([])).toBeNull();
    expect(cheapestFeeCents('x')).toBeNull();
  });
});

describe('PedidosYaPointQuoteAdapter', () => {
  const make = (execute: ReturnType<typeof vi.fn>, now = () => 1_000) =>
    new PedidosYaPointQuoteAdapter(
      { execute: execute as unknown as PedidosYaClient['execute'] },
      () => Promise.resolve(branch),
      options,
      now,
    );

  it('cotiza con estimateShipping y envía el contacto del cliente (TEST)', async () => {
    const execute = vi.fn().mockResolvedValue(offers([35, 'GTQ']));
    const r = await make(execute).quote(request);
    expect(r).toEqual({ status: 'PRICED', feeCents: 3500, integrationStatus: 'TEST' });
    const [op, call] = execute.mock.calls[0] as [
      string,
      { body: { waypoints: { type: string; name: string; phone: string }[] } },
    ];
    expect(op).toBe('estimateShipping');
    const drop = call.body.waypoints.find((w) => w.type === 'DROP_OFF');
    expect(drop).toMatchObject({ name: 'Ana Pérez', phone: '+50255551234' });
  });

  it('repite el precio desde la caché dentro de la vigencia y vuelve a consultar al vencer', async () => {
    const execute = vi.fn().mockResolvedValue(offers([35, 'GTQ']));
    let t = 1_000;
    const a = make(execute, () => t);
    await a.quote(request);
    await a.quote({ ...request, recipientName: 'Otra' });
    expect(execute).toHaveBeenCalledTimes(1);
    t += POINT_QUOTE_CACHE_TTL_MS + 1;
    await a.quote(request);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('fuera de zona => NOT_COVERED; guarda (apagado) => UNKNOWN sin red; otros fallos => UNKNOWN', async () => {
    const out = new PedidosYaError('PROVIDER_REJECTED', 'transport', 400, {
      code: 'WAYPOINTS_OUT_OF_ZONE',
    });
    expect(await make(vi.fn().mockRejectedValue(out)).quote(request)).toMatchObject({
      status: 'NOT_COVERED',
    });
    const guard = new PedidosYaError('EXTERNAL_REQUESTS_DISABLED', 'guard');
    expect(await make(vi.fn().mockRejectedValue(guard)).quote(request)).toMatchObject({
      status: 'UNKNOWN',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    });
    const down = new PedidosYaError('TIMEOUT', 'transport');
    expect(await make(vi.fn().mockRejectedValue(down)).quote(request)).toMatchObject({
      status: 'UNKNOWN',
      reason: 'PROVIDER_TIMEOUT',
    });
  });

  it('respuesta sin ofertas => UNKNOWN; sucursal sin coordenadas => UNKNOWN sin llamar', async () => {
    const execute = vi.fn().mockResolvedValue({ data: { estimateId: '1', deliveryOffers: [] } });
    expect(await make(execute).quote(request)).toMatchObject({ status: 'UNKNOWN' });
    const none = vi.fn() as unknown as PedidosYaClient['execute'];
    const a = new PedidosYaPointQuoteAdapter(
      { execute: none },
      () => Promise.resolve(null),
      options,
    );
    expect(await a.quote(request)).toMatchObject({ reason: 'BRANCH_COORDINATES_MISSING' });
    expect(none).not.toHaveBeenCalled();
  });
});
