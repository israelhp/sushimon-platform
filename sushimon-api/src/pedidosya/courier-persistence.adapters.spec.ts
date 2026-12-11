import { DbOperationLog, DbTestIdRegistry } from './courier-persistence.adapters.js';
import type { CourierShipmentsRepository } from './courier-shipments.repository.js';

const asRepo = (o: Partial<Record<keyof CourierShipmentsRepository, unknown>>) =>
  o as unknown as CourierShipmentsRepository;

describe('DbTestIdRegistry', () => {
  it('delega en el repositorio con el tipo de id', async () => {
    const isVerifiedTestId = vi.fn((kind: string, id: string) =>
      Promise.resolve(kind === 'shipping' && id === 'S1'),
    );
    const reg = new DbTestIdRegistry(asRepo({ isVerifiedTestId }));
    expect(await reg.isVerifiedTest('shipping', 'S1')).toBe(true);
    expect(await reg.isVerifiedTest('estimate', 'S1')).toBe(false);
    expect(await reg.isVerifiedTest('shipping', 'otro')).toBe(false);
  });

  it('falla CERRADO si la BD no responde: no es TEST verificado', async () => {
    const reg = new DbTestIdRegistry(
      asRepo({ isVerifiedTestId: () => Promise.reject(new Error('sin conexión')) }),
    );
    expect(await reg.isVerifiedTest('shipping', 'S1')).toBe(false);
  });
});

describe('DbOperationLog', () => {
  it('escribe la entrada tal cual', async () => {
    const logOperation = vi.fn(() => Promise.resolve());
    await new DbOperationLog(asRepo({ logOperation })).record({
      operation: 'getTracking',
      outcome: 'OK',
      httpStatus: 200,
    });
    expect(logOperation).toHaveBeenCalledWith({
      operation: 'getTracking',
      outcome: 'OK',
      httpStatus: 200,
    });
  });

  it('si la BD falla no lanza (no enmascara la operación)', async () => {
    const log = new DbOperationLog(asRepo({ logOperation: () => Promise.reject(new Error('x')) }));
    await expect(log.record({ operation: 'a', outcome: 'OK' })).resolves.toBeUndefined();
  });
});
