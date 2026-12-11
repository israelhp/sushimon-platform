import { UnavailableIntegrationAdapter } from './unavailable-integration.adapter.js';

const REQ = { branchId: 'b', municipalityId: 'm', zone: null };

describe('UnavailableIntegrationAdapter', () => {
  it('siempre UNKNOWN / BLOCKED_EXTERNAL / INTEGRATION_NOT_CONFIGURED, sin red', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const adapter = new UnavailableIntegrationAdapter();
    expect(adapter.integrationStatus).toBe('BLOCKED_EXTERNAL');
    expect(await adapter.checkCoverage(REQ)).toEqual({
      provider: 'PEDIDOSYA',
      status: 'UNKNOWN',
      integrationStatus: 'BLOCKED_EXTERNAL',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
