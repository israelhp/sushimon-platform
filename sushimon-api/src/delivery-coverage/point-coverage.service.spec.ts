import type { CourierCoveragePort, CourierCoverageRequest } from './courier-coverage.port.js';
import type { CoverageStatus } from './coverage.types.js';
import type { DeliveryCoverageRepository } from './delivery-coverage.repository.js';
import { POINT_COVERAGE_MAX_BRANCHES, PointCoverageService } from './point-coverage.service.js';

const branch = (id: string, latitude: number, longitude: number) => ({
  id,
  name: `Sucursal ${id}`,
  latitude,
  longitude,
});
// Cliente en zona 10; "cerca" ~1 km, "media" ~5 km, "lejos" ~12 km.
const NEAR = branch('cerca', 14.6, -90.5);
const MID = branch('media', 14.64, -90.5);
const FAR = branch('lejos', 14.7, -90.5);
const POINT = { latitude: 14.6, longitude: -90.51 };

function setup(
  branches: ReturnType<typeof branch>[],
  answer: (req: CourierCoverageRequest) => CoverageStatus | Error,
) {
  const calls: string[] = [];
  const repo = {
    listDispatchBranches: () => Promise.resolve(branches),
  } as unknown as DeliveryCoverageRepository;
  const courier: CourierCoveragePort = {
    integrationStatus: 'TEST',
    checkCoverage(req) {
      calls.push(req.branchId);
      const r = answer(req);
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve({
        provider: 'PEDIDOSYA',
        integrationStatus: 'TEST',
        status: r,
        ...(r === 'UNKNOWN' ? { reason: 'PROVIDER_ERROR' as const } : {}),
      });
    },
  };
  return { service: new PointCoverageService(repo, courier, 1_000), calls };
}

describe('PointCoverageService (ADR-0013 addendum)', () => {
  it('prueba la sucursal más cercana primero y devuelve la primera que PedidosYa cubre', async () => {
    const { service, calls } = setup([FAR, MID, NEAR], () => 'AVAILABLE');
    const r = await service.check(POINT);
    expect(calls).toEqual(['cerca']);
    expect(r.status).toBe('COVERED');
    expect(r.branch?.id).toBe('cerca');
    expect(r.branch?.distanceKm).toBeLessThan(2);
  });

  it('si la más cercana no cubre, sigue con la siguiente', async () => {
    const { service, calls } = setup([NEAR, MID, FAR], (req) =>
      req.branchId === 'cerca' ? 'UNAVAILABLE' : 'AVAILABLE',
    );
    const r = await service.check(POINT);
    expect(calls).toEqual(['cerca', 'media']);
    expect(r.branch?.id).toBe('media');
  });

  it('NOT_COVERED solo si todas respondieron de forma definitiva', async () => {
    const { service } = setup([NEAR, MID], () => 'UNAVAILABLE');
    const r = await service.check(POINT);
    expect(r).toMatchObject({ status: 'NOT_COVERED', branch: null, reason: 'NO_ZONE_COVERAGE' });
  });

  it('un fallo del proveedor nunca se reporta como «sin cobertura»: UNKNOWN', async () => {
    const { service } = setup([NEAR, MID], (req) =>
      req.branchId === 'cerca' ? new Error('boom') : 'UNAVAILABLE',
    );
    const r = await service.check(POINT);
    expect(r.status).toBe('UNKNOWN');
    expect(r.reason).toBe('PROVIDER_ERROR');
  });

  it('un fallo en la primera no impide cubrir con la segunda', async () => {
    const { service } = setup([NEAR, MID], (req) =>
      req.branchId === 'cerca' ? new Error('boom') : 'AVAILABLE',
    );
    expect((await service.check(POINT)).branch?.id).toBe('media');
  });

  it(`consulta como máximo ${POINT_COVERAGE_MAX_BRANCHES} sucursales`, async () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((id, i) => branch(id, 14.6 + i * 0.01, -90.5));
    const { service, calls } = setup(many, () => 'UNAVAILABLE');
    await service.check(POINT);
    expect(calls).toHaveLength(POINT_COVERAGE_MAX_BRANCHES);
  });

  it('sin sucursales con coordenadas: UNKNOWN sin llamar al proveedor', async () => {
    const { service, calls } = setup([], () => 'AVAILABLE');
    const r = await service.check(POINT);
    expect(r).toMatchObject({ status: 'UNKNOWN', reason: 'BRANCH_COORDINATES_MISSING' });
    expect(calls).toHaveLength(0);
  });

  it('rechaza un punto fuera de Guatemala (400 COORDINATES_INVALID) sin llamar al proveedor', async () => {
    const { service, calls } = setup([NEAR], () => 'AVAILABLE');
    await expect(service.check({ latitude: 40.4, longitude: -3.7 })).rejects.toMatchObject({
      status: 400,
    });
    expect(calls).toHaveLength(0);
  });
});
