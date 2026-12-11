import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

describe('cabeceras de seguridad', () => {
  it('permite el GPS solo a nuestro origen: sin él no se puede confirmar el punto de entrega', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const policy = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy');

    expect(policy?.value).toBe('camera=(), microphone=(), geolocation=(self)');
  });
});
