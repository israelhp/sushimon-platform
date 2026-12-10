import {
  buildCoverageRequest,
  buildEstimateRequest,
  DEFAULT_PICKUP_CITY,
  safePhone,
  TEST_CONTACT_NAME,
  TEST_CONTACT_PHONE,
  type ShipmentOrderSource,
} from './shipping-request.mapper.js';

const SRC: ShipmentOrderSource = {
  orderNumber: 1001n,
  total: '125.50',
  dropOff: {
    addressLine: '5a avenida 10-20 zona 1',
    municipalityName: 'Mixco',
    zone: 'Zona 1',
    latitude: '14.6333000',
    longitude: '-90.5069000',
  },
  branch: {
    name: 'Sushi Mon Centro',
    phone: '+502 2222-3333',
    address: '6a calle 3-45 zona 10',
    latitude: '14.5995000',
    longitude: '-90.5133000',
  },
};

type Wp = Record<string, unknown>;
const wps = (r: Record<string, unknown>) => r['waypoints'] as Wp[];

describe('buildEstimateRequest', () => {
  const req = buildEstimateRequest(SRC, 'SMT-1001-1');

  it('siempre isTest=true y los obligatorios del contrato (referenceId, items, waypoints)', () => {
    expect(req['isTest']).toBe(true);
    expect(req['referenceId']).toBe('SMT-1001-1');
    expect(Array.isArray(req['items'])).toBe(true);
    expect(wps(req).map((w) => w['type'])).toEqual(['PICK_UP', 'DROP_OFF']);
  });

  it('cada item trae los campos obligatorios dentro de los límites del contrato', () => {
    const item = (req['items'] as Record<string, unknown>[])[0] as Record<string, number | string>;
    for (const k of ['value', 'quantity', 'volume', 'weight', 'description']) {
      expect(item[k], k).toBeDefined();
    }
    expect(item['quantity']).toBeGreaterThanOrEqual(1);
    expect(item['volume'] as number).toBeLessThanOrEqual(80_840);
    expect(item['weight'] as number).toBeLessThanOrEqual(10);
    expect(item['value']).toBe(125.5);
    expect(String(item['description']).length).toBeLessThanOrEqual(235);
    expect(String(item['sku']).length).toBeLessThanOrEqual(50);
  });

  it('cada waypoint trae los obligatorios (type, addressStreet, city, phone, name)', () => {
    for (const w of wps(req)) {
      for (const k of ['type', 'addressStreet', 'city', 'phone', 'name'])
        expect(w[k], k).toBeTruthy();
      expect(String(w['phone']).length).toBeLessThanOrEqual(14);
      expect(String(w['name']).length).toBeLessThanOrEqual(70);
    }
  });

  it('ningún dato personal del cliente viaja: contacto ficticio, sin correo, sin cobro, sin instrucciones', () => {
    const drop = wps(req)[1] as Wp;
    expect(drop['name']).toBe(TEST_CONTACT_NAME);
    expect(drop['phone']).toBe(TEST_CONTACT_PHONE);
    expect(drop).not.toHaveProperty('collectMoney');
    expect(drop).not.toHaveProperty('instructions');
    expect(req).not.toHaveProperty('notificationMail');
    expect(req).not.toHaveProperty('requirements');
  });

  it('el origen sale de la sucursal y el destino de la dirección del pedido', () => {
    const [pick, drop] = wps(req) as [Wp, Wp];
    expect(pick).toMatchObject({
      addressStreet: '6a calle 3-45 zona 10',
      city: DEFAULT_PICKUP_CITY,
      phone: '+50222223333',
      latitude: 14.5995,
      longitude: -90.5133,
    });
    expect(drop).toMatchObject({
      addressStreet: '5a avenida 10-20 zona 1',
      addressAdditional: 'Zona 1',
      city: 'Mixco',
      latitude: 14.6333,
      longitude: -90.5069,
    });
  });

  it('sin coordenadas completas no se envían (el proveedor geocodifica por dirección)', () => {
    const r = buildEstimateRequest(
      {
        ...SRC,
        dropOff: { ...SRC.dropOff, latitude: null },
        branch: { ...SRC.branch, longitude: null },
      },
      'SMT-1-1',
    );
    for (const w of wps(r)) {
      expect(w).not.toHaveProperty('latitude');
      expect(w).not.toHaveProperty('longitude');
    }
  });

  it('trunca a los máximos del contrato y limita el valor a 1M', () => {
    const r = buildEstimateRequest(
      {
        ...SRC,
        total: '99999999',
        dropOff: { ...SRC.dropOff, addressLine: 'x'.repeat(400), zone: 'z'.repeat(400) },
        branch: { ...SRC.branch, name: 'n'.repeat(200) },
      },
      'SMT-1-1',
    );
    const [pick, drop] = wps(r) as [Wp, Wp];
    expect(String(drop['addressStreet']).length).toBe(255);
    expect(String(drop['addressAdditional']).length).toBe(150);
    expect(String(pick['name']).length).toBe(70);
    expect((r['items'] as { value: number }[])[0]?.value).toBe(1_000_000);
  });
});

describe('safePhone', () => {
  it('normaliza formatos válidos y cae al ficticio si no cumple el contrato', () => {
    expect(safePhone('+502 2222-3333')).toBe('+50222223333');
    expect(safePhone('(502) 22223333')).toBe('50222223333');
    for (const bad of [null, undefined, '', 'abc', '12', '+5022222333344445555']) {
      expect(safePhone(bad)).toBe(TEST_CONTACT_PHONE);
    }
  });
});

describe('parámetros configurables', () => {
  it('volumen, peso y ciudad de recogida salen de las opciones', () => {
    const r = buildEstimateRequest(SRC, 'SMT-1-1', {
      packageVolumeCm3: 20_000,
      packageWeightKg: 4.5,
      pickupCity: 'Antigua Guatemala',
    });
    const item = (r['items'] as Record<string, number>[])[0];
    expect(item).toMatchObject({ volume: 20_000, weight: 4.5 });
    expect((wps(r)[0] as Wp)['city']).toBe('Antigua Guatemala');
  });
});

describe('buildCoverageRequest', () => {
  const r = buildCoverageRequest(SRC);
  const w = r['waypoints'] as Wp[];

  it('solo waypoints con tipo, dirección, ciudad y coordenadas; sin isTest, contactos ni referencias', () => {
    expect(Object.keys(r)).toEqual(['waypoints']);
    expect(w.map((x) => x['type'])).toEqual(['PICK_UP', 'DROP_OFF']);
    for (const x of w) {
      expect(Object.keys(x).sort()).toEqual([
        'addressStreet',
        'city',
        'latitude',
        'longitude',
        'type',
      ]);
    }
    expect(JSON.stringify(r)).not.toMatch(/isTest|phone|name|referenceId|Cliente/);
  });
});
