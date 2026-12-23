import { Logger } from '@nestjs/common';
import { A, checkoutHarness, NOW } from '../../test/support/checkout-harness.js';
import type { PointShippingQuotePort } from '../delivery-coverage/point-shipping-quote.port.js';
import { verifyQuoteToken } from './quote-token.js';

const SECRET = 's'.repeat(40);
const point = {
  addressLine: '5a avenida 10-20, zona 14',
  latitude: 14.6,
  longitude: -90.5,
  locationSource: 'MAP' as const,
  recipientName: 'Ana Pérez',
  recipientPhone: '+50255551234',
};
const codeOf = (e: unknown) =>
  (((e as { getResponse?: () => unknown }).getResponse?.() ?? {}) as { code?: string }).code;

describe('CheckoutQuoteService: entrega por punto (cotiza PedidosYa, TEST)', () => {
  beforeAll(() => {
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  const make = (result: Awaited<ReturnType<PointShippingQuotePort['quote']>>) => {
    const quote = vi.fn(() => Promise.resolve(result));
    const h = checkoutHarness({ secret: SECRET, pointQuote: { quote } });
    const body = h.body({
      fulfillment: { type: 'DELIVERY', deliveryPoint: point },
    });
    return { h, quote, body };
  };

  it('con tarifa: el envío es lo que cotiza el proveedor, sin municipio ni zona ni cobertura propia', async () => {
    const { h, quote, body } = make({
      status: 'PRICED',
      feeCents: 3500,
      integrationStatus: 'TEST',
    });
    const q = await h.service.quote(undefined, body);
    expect(q).toMatchObject({
      deliveryFee: '35.00',
      total: '205.00',
      canProceed: true,
      fulfillment: { delivery: { selectedProvider: 'PEDIDOSYA' } },
    });
    expect(h.coverage.check).not.toHaveBeenCalled();
    expect(h.locations.findMunicipality).not.toHaveBeenCalled();
    expect(quote).toHaveBeenCalledWith(
      expect.objectContaining({
        branchId: A,
        recipientName: 'Ana Pérez',
        orderValueCents: 17000,
        destination: { latitude: 14.6, longitude: -90.5 },
      }),
    );
    // El token queda firmado para el proveedor PEDIDOSYA y con la tarifa cotizada.
    const verified = verifyQuoteToken(q.quote.token as string, SECRET, NOW.getTime());
    expect(verified).toMatchObject({
      ok: true,
      payload: { provider: 'PEDIDOSYA', deliveryFee: '35.00' },
    });
  });

  it('el lugar resuelto copia dirección y punto, sin municipio', async () => {
    const { h, body } = make({ status: 'PRICED', feeCents: 3500, integrationStatus: 'TEST' });
    const r = await h.service.quoteWithEvidence(undefined, body);
    expect(r.resolved.place).toMatchObject({
      municipalityId: null,
      municipalityName: 'Guatemala',
      zone: null,
      savedAddress: { addressLine: point.addressLine, latitude: 14.6, locationSource: 'MAP' },
    });
  });

  it('fuera de zona del proveedor => DELIVERY_UNAVAILABLE', async () => {
    const { h, body } = make({ status: 'NOT_COVERED', integrationStatus: 'TEST' });
    const q = await h.service.quote(undefined, body);
    expect(q.canProceed).toBe(false);
    expect(q.blockers).toContainEqual({ code: 'DELIVERY_UNAVAILABLE', scope: 'FULFILLMENT' });
    expect(q.quote.token).toBeNull();
  });

  it('proveedor apagado o con fallo => DELIVERY_UNVERIFIED (nunca se inventa tarifa)', async () => {
    const { h, body } = make({
      status: 'UNKNOWN',
      integrationStatus: 'BLOCKED_EXTERNAL',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    });
    const q = await h.service.quote(undefined, body);
    expect(q.canProceed).toBe(false);
    expect(q.deliveryFee).toBeNull();
    expect(q.blockers).toContainEqual({ code: 'DELIVERY_UNVERIFIED', scope: 'FULFILLMENT' });
  });

  it('coordenadas fuera de Guatemala => 400 COORDINATES_INVALID, sin llamar al proveedor', async () => {
    const { h, quote } = make({ status: 'PRICED', feeCents: 1, integrationStatus: 'TEST' });
    const bad = h.body({
      fulfillment: {
        type: 'DELIVERY',
        deliveryPoint: { ...point, latitude: 40.4, longitude: -3.7 },
      },
    });
    await expect(h.service.quote(undefined, bad)).rejects.toSatisfy(
      (e) => codeOf(e) === 'COORDINATES_INVALID',
    );
    expect(quote).not.toHaveBeenCalled();
  });

  it('deliveryProvider OWN con punto => 400 (solo PEDIDOSYA)', async () => {
    const { h } = make({ status: 'PRICED', feeCents: 3500, integrationStatus: 'TEST' });
    await expect(
      h.service.quote(
        undefined,
        h.body({
          fulfillment: { type: 'DELIVERY', deliveryPoint: point, deliveryProvider: 'OWN' },
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('forma: punto + municipio juntos => 400', async () => {
    const { h } = make({ status: 'PRICED', feeCents: 3500, integrationStatus: 'TEST' });
    await expect(
      h.service.quote(
        undefined,
        h.body({
          fulfillment: {
            type: 'DELIVERY',
            deliveryPoint: point,
            municipalityId: 'a0000000-0000-4000-8000-0000000000aa',
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
