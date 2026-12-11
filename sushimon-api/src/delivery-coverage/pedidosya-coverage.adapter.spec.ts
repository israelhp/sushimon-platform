import { PedidosYaError } from '../pedidosya/pedidosya.errors.js';
import {
  COVERAGE_CACHE_MAX,
  COVERAGE_CACHE_TTL_MS,
  PedidosYaCoverageAdapter,
} from './pedidosya-coverage.adapter.js';

const ORIGIN = { latitude: 14.5948, longitude: -90.5126 };
const DEST = { latitude: 14.604, longitude: -90.5069 };
const REQ = { branchId: 'b', municipalityId: 'm', zone: null, origin: ORIGIN, destination: DEST };

function build(execute: ReturnType<typeof vi.fn>, now: () => number = () => 0) {
  return new PedidosYaCoverageAdapter({ execute } as never, 'Guatemala', now);
}
const reject = (status: number, code?: string) =>
  new PedidosYaError('PROVIDER_REJECTED', 'transport', status, code ? { code } : undefined);

describe('PedidosYaCoverageAdapter (cobertura real en TEST; cliente aislado)', () => {
  it('sin punto de entrega confirmado NO consulta al proveedor', async () => {
    const execute = vi.fn();
    const r = await build(execute).checkCoverage({ ...REQ, destination: null });
    expect(r).toMatchObject({
      status: 'UNKNOWN',
      reason: 'COORDINATES_REQUIRED',
      integrationStatus: 'TEST',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('sin coordenadas de la sucursal NO consulta al proveedor', async () => {
    const execute = vi.fn();
    const r = await build(execute).checkCoverage({ ...REQ, origin: null });
    expect(r).toMatchObject({ status: 'UNKNOWN', reason: 'BRANCH_COORDINATES_MISSING' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('200 => AVAILABLE; envía recogida y entrega con coordenadas, sin isTest ni datos de contacto', async () => {
    const execute = vi
      .fn()
      .mockResolvedValue({ status: 200, data: { status: 200, message: 'OK' } });
    const r = await build(execute).checkCoverage(REQ);
    expect(r).toEqual({ provider: 'PEDIDOSYA', integrationStatus: 'TEST', status: 'AVAILABLE' });
    expect(execute).toHaveBeenCalledWith('checkCoverage', {
      body: {
        waypoints: [
          { type: 'PICK_UP', addressStreet: 'Sucursal', city: 'Guatemala', ...ORIGIN },
          { type: 'DROP_OFF', addressStreet: 'Punto de entrega', city: 'Guatemala', ...DEST },
        ],
      },
    });
    expect(JSON.stringify(execute.mock.calls)).not.toMatch(/isTest|phone|name/);
  });

  it.each(['PICK_UP_OUT_OF_ZONE', 'WAYPOINTS_OUT_OF_ZONE', 'MAX_DISTANCE_EXCEEDED'])(
    '400 %s => UNAVAILABLE (respuesta válida del proveedor)',
    async (code) => {
      const r = await build(vi.fn().mockRejectedValue(reject(400, code))).checkCoverage(REQ);
      expect(r).toMatchObject({ status: 'UNAVAILABLE', reason: 'NO_ZONE_COVERAGE' });
    },
  );

  it('400 de formato o dirección no encontrada => UNKNOWN (nunca UNAVAILABLE)', async () => {
    for (const code of [
      'WAYPOINTS_NOT_FOUND',
      'JSON_INVALID',
      'MAX_WAYPOINTS_EXCEEDED',
      undefined,
    ]) {
      const r = await build(vi.fn().mockRejectedValue(reject(400, code))).checkCoverage(REQ);
      expect(r, String(code)).toMatchObject({ status: 'UNKNOWN', reason: 'INVALID_REQUEST' });
    }
    const nf = await build(vi.fn().mockRejectedValue(reject(404))).checkCoverage(REQ);
    expect(nf).toMatchObject({ status: 'UNKNOWN', reason: 'INVALID_REQUEST' });
  });

  it('guardas del cliente (apagado, sin red habilitada): UNKNOWN y estado BLOCKED_EXTERNAL', async () => {
    const r = await build(
      vi.fn().mockRejectedValue(new PedidosYaError('EXTERNAL_REQUESTS_DISABLED', 'guard')),
    ).checkCoverage(REQ);
    expect(r).toEqual({
      provider: 'PEDIDOSYA',
      integrationStatus: 'BLOCKED_EXTERNAL',
      status: 'UNKNOWN',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    });
  });

  it('timeout y errores del proveedor => UNKNOWN con motivo; un error inesperado se propaga', async () => {
    expect(
      await build(
        vi.fn().mockRejectedValue(new PedidosYaError('TIMEOUT', 'transport')),
      ).checkCoverage(REQ),
    ).toMatchObject({ status: 'UNKNOWN', reason: 'PROVIDER_TIMEOUT' });
    expect(
      await build(
        vi.fn().mockRejectedValue(new PedidosYaError('PROVIDER_ERROR', 'transport', 500)),
      ).checkCoverage(REQ),
    ).toMatchObject({ status: 'UNKNOWN', reason: 'PROVIDER_ERROR' });
    await expect(
      build(vi.fn().mockRejectedValue(new Error('bug'))).checkCoverage(REQ),
    ).rejects.toThrow('bug');
  });

  describe('caché de resultados definitivos', () => {
    it('el mismo par de puntos no repite la llamada dentro de la vigencia, y sí después', async () => {
      let t = 0;
      const execute = vi.fn().mockResolvedValue({ status: 200, data: {} });
      const a = build(execute, () => t);
      await a.checkCoverage(REQ);
      await a.checkCoverage(REQ);
      expect(execute).toHaveBeenCalledTimes(1);
      t = COVERAGE_CACHE_TTL_MS + 1;
      await a.checkCoverage(REQ);
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it('un cambio de punto o de sucursal es OTRA consulta (no se reutiliza el resultado anterior)', async () => {
      const execute = vi.fn().mockResolvedValue({ status: 200, data: {} });
      const a = build(execute);
      await a.checkCoverage(REQ);
      await a.checkCoverage({ ...REQ, destination: { latitude: 14.62, longitude: -90.5 } });
      await a.checkCoverage({ ...REQ, origin: { latitude: 14.7, longitude: -90.6 } });
      expect(execute).toHaveBeenCalledTimes(3);
    });

    it('pines a menos de ~11 m comparten consulta', async () => {
      const execute = vi.fn().mockResolvedValue({ status: 200, data: {} });
      const a = build(execute);
      await a.checkCoverage(REQ);
      await a.checkCoverage({ ...REQ, destination: { latitude: 14.60401, longitude: -90.50691 } });
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('un UNAVAILABLE definitivo también se conserva; un UNKNOWN NO (se reintenta)', async () => {
      const out = vi.fn().mockRejectedValue(reject(400, 'PICK_UP_OUT_OF_ZONE'));
      const a = build(out);
      await a.checkCoverage(REQ);
      expect(await a.checkCoverage(REQ)).toMatchObject({
        status: 'UNAVAILABLE',
        reason: 'NO_ZONE_COVERAGE',
      });
      expect(out).toHaveBeenCalledTimes(1);

      const flaky = vi.fn().mockRejectedValue(new PedidosYaError('TIMEOUT', 'transport'));
      const b = build(flaky);
      await b.checkCoverage(REQ);
      await b.checkCoverage(REQ);
      expect(flaky).toHaveBeenCalledTimes(2);
    });

    it('la caché tiene tope: no crece sin límite', async () => {
      const execute = vi.fn().mockResolvedValue({ status: 200, data: {} });
      const a = build(execute);
      for (let i = 0; i <= COVERAGE_CACHE_MAX; i += 1) {
        await a.checkCoverage({
          ...REQ,
          destination: { latitude: 13.6 + i * 0.001, longitude: -90.5 },
        });
      }
      expect(execute).toHaveBeenCalledTimes(COVERAGE_CACHE_MAX + 1);
      // la más antigua fue expulsada: vuelve a consultar
      await a.checkCoverage({ ...REQ, destination: { latitude: 13.6, longitude: -90.5 } });
      expect(execute).toHaveBeenCalledTimes(COVERAGE_CACHE_MAX + 2);
    });
  });
});
