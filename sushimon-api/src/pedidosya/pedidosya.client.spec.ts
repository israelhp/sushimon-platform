import {
  DenyAllTestIdRegistry,
  type CourierOperationEntry,
  type FetchLike,
  type PedidosYaConfig,
  type PedidosYaOperationLog,
  type PedidosYaTestIdRegistry,
} from './pedidosya.config.js';
import { PedidosYaClient } from './pedidosya.client.js';
import { PedidosYaError } from './pedidosya.errors.js';
import { PEDIDOSYA_OPERATIONS, type PedidosYaOperationId } from './pedidosya-operations.js';

const TOKEN = 'token-de-prueba-secreto-123';
const BASE = 'https://courier-api.pedidosya.com';

const cfg = (over: Partial<PedidosYaConfig> = {}): PedidosYaConfig => ({
  enabled: true,
  mode: 'TEST',
  isTest: 'true',
  allowProduction: 'false',
  allowExternalRequests: true,
  baseUrl: BASE,
  timeoutMs: 1000,
  maxRetries: 1,
  packageVolumeCm3: 8000,
  packageWeightKg: 2,
  pickupCity: 'Guatemala',
  token: TOKEN,
  ...over,
});

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const allowAll: PedidosYaTestIdRegistry = { isVerifiedTest: () => Promise.resolve(true) };

function build(
  over: Partial<PedidosYaConfig> = {},
  fetchImpl: FetchLike = () => Promise.resolve(json(200, { isTest: true })),
  ids: PedidosYaTestIdRegistry = allowAll,
  opLog?: PedidosYaOperationLog,
) {
  const fetchFn = vi.fn(fetchImpl);
  const entries: CourierOperationEntry[] = [];
  const log: PedidosYaOperationLog = opLog ?? {
    record: (e) => {
      entries.push(e);
      return Promise.resolve();
    },
  };
  return { client: new PedidosYaClient(cfg(over), fetchFn, ids, log), fetchFn, entries };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PedidosYaError) return `${e.stage}:${e.code}`;
    throw e;
  }
  return 'no-error';
}

describe('PedidosYaClient — política TEST ONLY (sin red real: fetch aislado)', () => {
  describe('guardas: nada sale a la red', () => {
    it('deshabilitado => DISABLED', async () => {
      const { client, fetchFn } = build({ enabled: false });
      expect(await code(client.execute('estimateShipping', { body: {} }))).toBe('guard:DISABLED');
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS=false o sin token => EXTERNAL_REQUESTS_DISABLED', async () => {
      for (const over of [{ allowExternalRequests: false }, { token: undefined }]) {
        const { client, fetchFn } = build(over);
        expect(await code(client.execute('estimateShipping', { body: {} }))).toBe(
          'guard:EXTERNAL_REQUESTS_DISABLED',
        );
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });

    it('configuración que no es TEST (aunque venga mal construida) => NOT_TEST_MODE', async () => {
      const bad = [
        { mode: 'PRODUCTION' },
        { isTest: 'false' },
        { allowProduction: 'true' },
      ] as unknown as Partial<PedidosYaConfig>[];
      for (const over of bad) {
        const { client, fetchFn } = build(over);
        expect(await code(client.execute('createShipping', { body: {} }))).toBe(
          'guard:NOT_TEST_MODE',
        );
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });

    it('las operaciones sin forma de marcarse TEST están BLOQUEADAS aunque todo lo demás esté habilitado', async () => {
      const blocked = Object.entries(PEDIDOSYA_OPERATIONS)
        .filter(([, o]) => o.testSafety === 'BLOCKED')
        .map(([id]) => id as PedidosYaOperationId)
        .sort();
      expect(blocked).toEqual(
        ['deleteWebhooksConfiguration', 'getLabels', 'getWebhooksConfiguration'].sort(),
      );
      for (const id of blocked) {
        const { client, fetchFn } = build();
        expect(await code(client.execute(id, { body: { isTest: true } })), id).toBe(
          'guard:OPERATION_BLOCKED',
        );
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });

    it('checkCoverage (autorizada por el propietario, consulta pura): sale SIN isTest, con body intacto', async () => {
      const { client, fetchFn } = build({}, () => Promise.resolve(json(200, { waypoints: [] })));
      const body = { waypoints: [{ type: 'PICK_UP', addressStreet: 'x', city: 'Guatemala' }] };
      await client.execute('checkCoverage', { body });
      const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/v3/estimates/coverage`);
      expect(JSON.parse(init.body as string)).toEqual(body);
      expect(init.body as string).not.toContain('isTest');
    });

    it('checkCoverage sigue sujeta al interruptor maestro de red y al cliente habilitado', async () => {
      for (const over of [{ allowExternalRequests: false }, { enabled: false }]) {
        const { client, fetchFn } = build(over);
        await code(client.execute('checkCoverage', { body: { waypoints: [] } }));
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });

    it('una autorización individual NUNCA aplica a operaciones que mutan', () => {
      for (const [id, o] of Object.entries(PEDIDOSYA_OPERATIONS)) {
        if (o.testSafety === 'OWNER_AUTHORIZED') {
          expect(o.mutates, id).toBe(false);
        }
      }
      expect(
        Object.entries(PEDIDOSYA_OPERATIONS)
          .filter(([, o]) => o.testSafety === 'OWNER_AUTHORIZED')
          .map(([id]) => id)
          .sort(),
      ).toEqual(['checkCoverage', 'getSchedules', 'getWorkingZones']);
    });

    it('un rechazo 4xx conserva solo code y message truncados como diagnóstico', async () => {
      const { client } = build({}, () =>
        Promise.resolve(
          json(400, {
            status: 400,
            code: 'WAYPOINTS_OUT_OF_ZONE',
            message: 'x'.repeat(500),
            otro: 'no',
          }),
        ),
      );
      try {
        await client.execute('estimateShipping', { body: {} });
        expect.unreachable();
      } catch (e) {
        const err = e as PedidosYaError;
        expect(err.detail?.code).toBe('WAYPOINTS_OUT_OF_ZONE');
        expect(err.detail?.message).toHaveLength(200);
        expect(JSON.stringify(err.detail)).not.toContain('otro');
        expect(err.message).not.toContain('WAYPOINTS');
      }
    });

    it('operación inexistente => bloqueada', async () => {
      const { client, fetchFn } = build();
      expect(await code(client.execute('inventada' as PedidosYaOperationId))).toBe(
        'guard:OPERATION_BLOCKED',
      );
      expect(fetchFn).not.toHaveBeenCalled();
    });
  });

  describe('isTest obligatorio en el cuerpo', () => {
    it('lo fuerza a true cuando falta y lo envía con el token solo en la cabecera Authorization', async () => {
      const { client, fetchFn } = build();
      const r = await client.execute('estimateShipping', { body: { referenceId: 'R1' } });
      expect(r.status).toBe(200);
      const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/v3/shippings/estimates`);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ referenceId: 'R1', isTest: true });
      expect((init.headers as Record<string, string>)['Authorization']).toBe(TOKEN);
      expect(url).not.toContain(TOKEN);
      expect(init.body as string).not.toContain(TOKEN);
      expect(init.redirect).toBe('error');
    });

    it('isTest=false (o cualquier valor distinto de true) se rechaza antes de la red', async () => {
      for (const bad of [false, 'true', 1, null]) {
        const { client, fetchFn } = build();
        expect(await code(client.execute('createShipping', { body: { isTest: bad } }))).toBe(
          'guard:IS_TEST_NOT_TRUE',
        );
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });

    it('sin cuerpo en una operación con BODY_FLAG => INVALID_PARAMETER', async () => {
      const { client, fetchFn } = build();
      expect(await code(client.execute('createShipping'))).toBe('guard:INVALID_PARAMETER');
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('webhooks: TODOS los elementos deben traer isTest=true', async () => {
      const ok = { webhooksConfiguration: [{ isTest: true, urls: [] }] };
      const { client, fetchFn } = build();
      await client.execute('setWebhooksConfiguration', { body: ok });
      expect(fetchFn).toHaveBeenCalledTimes(1);
      for (const bad of [
        { webhooksConfiguration: [{ isTest: true }, { isTest: false }] },
        { webhooksConfiguration: [{ urls: [] }] },
        { webhooksConfiguration: [] },
        {},
      ]) {
        const b = build();
        expect(await code(b.client.execute('setWebhooksConfiguration', { body: bad }))).toBe(
          'guard:IS_TEST_NOT_TRUE',
        );
        expect(b.fetchFn).not.toHaveBeenCalled();
      }
    });
  });

  describe('operaciones sobre ids existentes', () => {
    it('sin id TEST verificado (registro por defecto) => TEST_ID_NOT_VERIFIED', async () => {
      const { client, fetchFn } = build({}, undefined, new DenyAllTestIdRegistry());
      for (const id of [
        'getShipping',
        'getTracking',
        'cancelShipping',
        'confirmEstimate',
      ] as const) {
        const params: Record<string, string> =
          id === 'confirmEstimate' ? { estimateId: 'E1' } : { shippingId: 'S1' };
        expect(await code(client.execute(id, { params, body: {} })), id).toBe(
          'guard:TEST_ID_NOT_VERIFIED',
        );
      }
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('con id TEST verificado consulta el registro con el tipo correcto y llama', async () => {
      const spy = vi.fn(() => Promise.resolve(true));
      const { client, fetchFn } = build({}, () => Promise.resolve(json(200, { isTest: true })), {
        isVerifiedTest: spy,
      });
      await client.execute('getTracking', { params: { shippingId: 'S-1' } });
      expect(spy).toHaveBeenCalledWith('shipping', 'S-1');
      expect(fetchFn.mock.calls[0]?.[0]).toBe(`${BASE}/v3/shippings/S-1/tracking`);
    });

    it('acepta ids largos válidos (el contrato admite hasta 255)', async () => {
      const { client, fetchFn } = build();
      await client.execute('getTracking', { params: { shippingId: 'a'.repeat(255) } });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('parámetros de ruta peligrosos, ausentes o sobrantes => INVALID_PARAMETER', async () => {
      const bad: Record<string, string>[] = [
        { shippingId: '../admin' },
        { shippingId: 'a/b' },
        { shippingId: 'a?x=1' },
        { shippingId: '' },
        { shippingId: 'x'.repeat(256) },
        {},
        { shippingId: 'S1', otro: 'x' },
      ];
      for (const params of bad) {
        const { client, fetchFn } = build();
        expect(await code(client.execute('getShipping', { params }))).toBe(
          'guard:INVALID_PARAMETER',
        );
        expect(fetchFn).not.toHaveBeenCalled();
      }
    });
  });

  describe('respuestas', () => {
    it('una creación cuya respuesta no confirma isTest=true se descarta (RESPONSE_NOT_TEST)', async () => {
      for (const body of [{ isTest: false }, { id: 1 }, null, []]) {
        const { client } = build({}, () => Promise.resolve(json(200, body)));
        expect(await code(client.execute('createShipping', { body: { referenceId: 'R' } }))).toBe(
          'transport:RESPONSE_NOT_TEST',
        );
      }
    });

    it('getShipping de un envío que no es TEST se descarta', async () => {
      const { client } = build({}, () => Promise.resolve(json(200, { isTest: false })));
      expect(await code(client.execute('getShipping', { params: { shippingId: 'S1' } }))).toBe(
        'transport:RESPONSE_NOT_TEST',
      );
    });

    it('la lista solo devuelve envíos isTest=true', async () => {
      const { client } = build({}, () =>
        Promise.resolve(
          json(200, {
            nextPageId: 'n',
            items: [{ id: 'a', isTest: true }, { id: 'b', isTest: false }, { id: 'c' }],
          }),
        ),
      );
      const r = await client.execute<{ items: { id: string }[] }>('listShippings', {
        query: { fromDate: '2026-01-01', toDate: '2026-01-02' },
      });
      expect(r.data.items.map((i) => i.id)).toEqual(['a']);
    });

    it('4xx => PROVIDER_REJECTED con el estado, sin texto del proveedor', async () => {
      const { client } = build({}, () => Promise.resolve(json(409, { message: 'dato interno' })));
      try {
        await client.execute('createShipping', { body: {} });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(PedidosYaError);
        expect((e as PedidosYaError).code).toBe('PROVIDER_REJECTED');
        expect((e as PedidosYaError).status).toBe(409);
        expect((e as Error).message).not.toContain('dato interno');
      }
    });

    it('JSON inválido => INVALID_RESPONSE', async () => {
      const { client } = build({}, () =>
        Promise.resolve(new Response('no es json', { status: 200 })),
      );
      expect(await code(client.execute('estimateShipping', { body: {} }))).toBe(
        'transport:INVALID_RESPONSE',
      );
    });
  });

  describe('timeouts y reintentos', () => {
    it('crear/cancelar/confirmar NO se reintentan (sin idempotencia documentada)', async () => {
      const { client, fetchFn } = build({ maxRetries: 3 }, () => Promise.resolve(json(500, {})));
      expect(await code(client.execute('createShipping', { body: {} }))).toBe(
        'transport:PROVIDER_ERROR',
      );
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(
        Object.entries(PEDIDOSYA_OPERATIONS)
          .filter(([, o]) => o.mutates)
          .every(([, o]) => !o.retryable),
      ).toBe(true);
    });

    it('una lectura sí se reintenta (hasta maxRetries) y se recupera', async () => {
      let n = 0;
      const { client, fetchFn } = build({ maxRetries: 1 }, () =>
        Promise.resolve(++n === 1 ? json(503, {}) : json(200, { ok: true })),
      );
      const r = await client.execute('getTracking', { params: { shippingId: 'S1' } });
      expect(r.status).toBe(200);
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('un 4xx de lectura no se reintenta', async () => {
      const { client, fetchFn } = build({ maxRetries: 3 }, () => Promise.resolve(json(404, {})));
      expect(await code(client.execute('getTracking', { params: { shippingId: 'S1' } }))).toBe(
        'transport:PROVIDER_REJECTED',
      );
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('aborto por timeout => TIMEOUT', async () => {
      const { client } = build({ timeoutMs: 1000 }, () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        return Promise.reject(e);
      });
      expect(await code(client.execute('estimateShipping', { body: {} }))).toBe(
        'transport:TIMEOUT',
      );
    });

    it('el token nunca aparece en el mensaje de los errores', async () => {
      const { client } = build({}, () => Promise.reject(new Error(`falló con ${TOKEN}`)));
      try {
        await client.execute('estimateShipping', { body: {} });
        expect.unreachable();
      } catch (e) {
        expect((e as Error).message).not.toContain(TOKEN);
        expect(JSON.stringify(e)).not.toContain(TOKEN);
      }
    });
  });

  describe('registro de operaciones (auditoría)', () => {
    it('registra OK con estado HTTP y el contexto (sin cuerpos ni cabeceras)', async () => {
      const { client, entries } = build();
      await client.execute('estimateShipping', {
        body: { referenceId: 'SMT-1-1', notificationMail: 'cliente@example.com' },
        context: { shipmentId: 'ship-1', actorId: 'staff-1' },
      });
      expect(entries).toEqual([
        {
          operation: 'estimateShipping',
          outcome: 'OK',
          httpStatus: 200,
          shipmentId: 'ship-1',
          actorId: 'staff-1',
        },
      ]);
      expect(JSON.stringify(entries)).not.toMatch(/cliente@example|token|Authorization/i);
    });

    it('registra también lo bloqueado por las guardas (nada salió a la red)', async () => {
      const { client, fetchFn, entries } = build();
      await code(client.execute('getLabels'));
      await code(client.execute('createShipping', { body: { isTest: false } }));
      expect(fetchFn).not.toHaveBeenCalled();
      expect(entries.map((e) => [e.operation, e.outcome])).toEqual([
        ['getLabels', 'OPERATION_BLOCKED'],
        ['createShipping', 'IS_TEST_NOT_TRUE'],
      ]);
    });

    it('con el cliente apagado no hubo intento: no se registra', async () => {
      const { client, entries } = build({ enabled: false });
      await code(client.execute('estimateShipping', { body: {} }));
      expect(entries).toEqual([]);
    });

    it('registra los errores del proveedor con su código propio y estado', async () => {
      const { client, entries } = build({}, () => Promise.resolve(json(409, {})));
      await code(client.execute('createShipping', { body: {} }));
      expect(entries[0]).toMatchObject({ outcome: 'PROVIDER_REJECTED', httpStatus: 409 });
    });

    it('un fallo al registrar NO enmascara el resultado ni el error original', async () => {
      const failing: PedidosYaOperationLog = {
        record: () => Promise.reject(new Error('bd caída')),
      };
      const ok = build({}, undefined, allowAll, failing);
      expect((await ok.client.execute('estimateShipping', { body: {} })).status).toBe(200);
      const bad = build({}, () => Promise.resolve(json(500, {})), allowAll, failing);
      expect(await code(bad.client.execute('createShipping', { body: {} }))).toBe(
        'transport:PROVIDER_ERROR',
      );
    });
  });
});
