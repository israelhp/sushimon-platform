import { envWarnings, validateEnv } from './env.js';

const prod = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@db.example.invalid:6543/postgres',
  HEALTH_READY_TOKEN: 'token-de-prueba-123456',
  SUPABASE_URL: 'https://abcdefgh.supabase.co',
};

describe('validateEnv', () => {
  it('aplica valores por defecto en desarrollo', () => {
    const env = validateEnv({});
    expect(env).toMatchObject({ PORT: 3001, DB_POOL_MAX: 3, RATE_LIMIT_MAX: 120 });
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000']);
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it('trata variables vacías como no definidas', () => {
    expect(validateEnv({ DATABASE_URL: '', HEALTH_READY_TOKEN: '' }).DATABASE_URL).toBeUndefined();
  });

  it('SUPABASE_SERVICE_ROLE_KEY es opcional: ausente o vacía = no definida; muy corta falla sin revelar el valor', () => {
    expect(validateEnv({}).SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(
      validateEnv({ SUPABASE_SERVICE_ROLE_KEY: '' }).SUPABASE_SERVICE_ROLE_KEY,
    ).toBeUndefined();
    expect(
      validateEnv({ ...prod, SUPABASE_SERVICE_ROLE_KEY: '' }).SUPABASE_SERVICE_ROLE_KEY,
    ).toBeUndefined();
    expect(
      validateEnv({ SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40) }).SUPABASE_SERVICE_ROLE_KEY,
    ).toBe('k'.repeat(40));
    expect(() => validateEnv({ SUPABASE_SERVICE_ROLE_KEY: 'corta-secreta' })).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
    try {
      validateEnv({ SUPABASE_SERVICE_ROLE_KEY: 'corta-secreta' });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('corta-secreta');
    }
  });

  it('SUPABASE_ADMIN_TIMEOUT_MS: default 8000, vacío = default, fuera de rango falla', () => {
    expect(validateEnv({}).SUPABASE_ADMIN_TIMEOUT_MS).toBe(8000);
    expect(validateEnv({ SUPABASE_ADMIN_TIMEOUT_MS: '' }).SUPABASE_ADMIN_TIMEOUT_MS).toBe(8000);
    expect(() => validateEnv({ SUPABASE_ADMIN_TIMEOUT_MS: '10' })).toThrow(
      /SUPABASE_ADMIN_TIMEOUT_MS/,
    );
  });

  it('SUPABASE_URL en producción: solo https sin credenciales, query ni fragmento; http en desarrollo/test', () => {
    expect(validateEnv(prod).SUPABASE_URL).toBe('https://abcdefgh.supabase.co');
    for (const bad of [
      'http://abcdefgh.supabase.co',
      'https://user:pw@abcdefgh.supabase.co',
      'https://abcdefgh.supabase.co?x=1',
      'https://abcdefgh.supabase.co#frag',
    ]) {
      expect(() => validateEnv({ ...prod, SUPABASE_URL: bad }), bad).toThrow(/SUPABASE_URL/);
    }
    try {
      validateEnv({ ...prod, SUPABASE_URL: 'https://user:secreto@abcdefgh.supabase.co' });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('secreto');
    }
    expect(
      validateEnv({ NODE_ENV: 'development', SUPABASE_URL: 'http://127.0.0.1:54341' }).SUPABASE_URL,
    ).toBe('http://127.0.0.1:54341');
    expect(
      validateEnv({ NODE_ENV: 'test', SUPABASE_URL: 'http://127.0.0.1:54341' }).SUPABASE_URL,
    ).toBe('http://127.0.0.1:54341');
  });

  it('BUSINESS_TIMEZONE: default Guatemala, vacío = default, IANA inválida falla', () => {
    expect(validateEnv({}).BUSINESS_TIMEZONE).toBe('America/Guatemala');
    expect(validateEnv({ BUSINESS_TIMEZONE: '' }).BUSINESS_TIMEZONE).toBe('America/Guatemala');
    expect(validateEnv({ BUSINESS_TIMEZONE: 'America/Mexico_City' }).BUSINESS_TIMEZONE).toBe(
      'America/Mexico_City',
    );
    expect(() => validateEnv({ BUSINESS_TIMEZONE: 'Mars/Olympus' })).toThrow(/BUSINESS_TIMEZONE/);
  });

  it('exige DATABASE_URL y token de salud en producción', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL.*HEALTH_READY_TOKEN/,
    );
    expect(validateEnv(prod).NODE_ENV).toBe('production');
  });

  it('exige configuración de Supabase Auth en producción', () => {
    const withoutSupabase = { ...prod, SUPABASE_URL: undefined };
    expect(() => validateEnv(withoutSupabase)).toThrow(/SUPABASE_URL/);
    expect(
      validateEnv({
        ...withoutSupabase,
        SUPABASE_JWT_ISSUER: 'https://x.example/auth/v1',
        SUPABASE_JWKS_URL: 'https://x.example/auth/v1/.well-known/jwks.json',
      }).NODE_ENV,
    ).toBe('production');
  });

  it('valida longitudes y formato de las variables de Auth', () => {
    expect(() => validateEnv({ SUPABASE_JWT_SECRET: 'corto' })).toThrow(/SUPABASE_JWT_SECRET/);
    expect(() => validateEnv({ SUPABASE_URL: 'no-es-url' })).toThrow(/SUPABASE_URL/);
    expect(validateEnv({}).SUPABASE_JWT_AUDIENCE).toBe('authenticated');
  });

  it('prohíbe CORS "*" en producción', () => {
    expect(() => validateEnv({ ...prod, CORS_ORIGINS: '*' })).toThrow(/CORS_ORIGINS/);
  });

  it('rechaza URLs inválidas sin imprimir el valor', () => {
    const invalid = 'mysql://usuario:clave-secreta@host/db';
    try {
      validateEnv({ DATABASE_URL: invalid });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/DATABASE_URL/);
      expect((e as Error).message).not.toContain('clave-secreta');
    }
  });

  describe('PedidosYa Courier (F29) — política TEST ONLY', () => {
    const ok = { PEDIDOSYA_ENABLED: 'true', PEDIDOSYA_API_TOKEN: 'token-de-prueba-123' };

    it('defaults seguros: apagado, TEST, sin salida a red, origen oficial, timeouts', () => {
      const env = validateEnv({});
      expect(env).toMatchObject({
        PEDIDOSYA_ENABLED: false,
        PEDIDOSYA_MODE: 'TEST',
        PEDIDOSYA_BASE_URL: 'https://courier-api.pedidosya.com',
        PEDIDOSYA_IS_TEST: 'true',
        PEDIDOSYA_ALLOW_PRODUCTION: 'false',
        PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: false,
        PEDIDOSYA_TIMEOUT_MS: 10000,
        PEDIDOSYA_MAX_RETRIES: 2,
        PEDIDOSYA_PACKAGE_VOLUME_CM3: 8000,
        PEDIDOSYA_PACKAGE_WEIGHT_KG: 2,
        PEDIDOSYA_PICKUP_CITY: 'Guatemala',
        PEDIDOSYA_COVERAGE_TIMEOUT_MS: 3000,
      });
      expect(env.PEDIDOSYA_API_TOKEN).toBeUndefined();
      const blank = validateEnv({
        PEDIDOSYA_ENABLED: '',
        PEDIDOSYA_MODE: '',
        PEDIDOSYA_TIMEOUT_MS: '',
      });
      expect(blank.PEDIDOSYA_ENABLED).toBe(false);
      expect(blank.PEDIDOSYA_TIMEOUT_MS).toBe(10000);
    });

    it('no existe modo MOCK ni modo producción: esos valores impiden arrancar', () => {
      expect(() => validateEnv({ PEDIDOSYA_MODE: 'PRODUCTION' })).toThrow(/PEDIDOSYA_MODE/);
      expect(() => validateEnv({ PEDIDOSYA_MODE: 'MOCK' })).toThrow(/PEDIDOSYA_MODE/);
      expect(() => validateEnv({ PEDIDOSYA_IS_TEST: 'false' })).toThrow(/PEDIDOSYA_IS_TEST/);
      expect(() => validateEnv({ PEDIDOSYA_ALLOW_PRODUCTION: 'true' })).toThrow(
        /PEDIDOSYA_ALLOW_PRODUCTION/,
      );
    });

    it('booleanos estrictos: solo true|false', () => {
      for (const v of ['1', 'yes', 'TRUE', 'on']) {
        expect(() => validateEnv({ PEDIDOSYA_ENABLED: v })).toThrow(/PEDIDOSYA_ENABLED/);
        expect(() => validateEnv({ PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: v })).toThrow(
          /PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS/,
        );
      }
    });

    it('el origen solo puede ser el oficial (sin otros hosts, http, rutas, credenciales ni puertos)', () => {
      expect(
        validateEnv({ PEDIDOSYA_BASE_URL: 'https://courier-api.pedidosya.com/' }),
      ).toBeTruthy();
      for (const url of [
        'http://courier-api.pedidosya.com',
        'https://courier-api.pedidosya.com/v3',
        'https://courier-api.pedidosya.com:8443',
        'https://user:pw@courier-api.pedidosya.com',
        'https://evil.example.com',
        'https://courier-api.pedidosya.com.evil.com',
        'localhost',
      ]) {
        expect(() => validateEnv({ PEDIDOSYA_BASE_URL: url }), url).toThrow(/PEDIDOSYA_BASE_URL/);
      }
    });

    it('habilitar exige token; la salida a red exige habilitada + token', () => {
      expect(() => validateEnv({ PEDIDOSYA_ENABLED: 'true' })).toThrow(/PEDIDOSYA_API_TOKEN/);
      expect(() => validateEnv({ PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: 'true' })).toThrow(
        /PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS/,
      );
      expect(() =>
        validateEnv({
          PEDIDOSYA_API_TOKEN: 'token-de-prueba-123',
          PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: 'true',
        }),
      ).toThrow(/PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS/);
      const env = validateEnv({ ...ok, PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: 'true' });
      expect(env.PEDIDOSYA_ENABLED).toBe(true);
      expect(env.PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS).toBe(true);
    });

    it('parámetros del paquete y ciudad: configurables y acotados a los máximos del contrato', () => {
      const env = validateEnv({
        PEDIDOSYA_PACKAGE_VOLUME_CM3: '12000',
        PEDIDOSYA_PACKAGE_WEIGHT_KG: '3.5',
        PEDIDOSYA_PICKUP_CITY: 'Antigua Guatemala',
      });
      expect(env).toMatchObject({
        PEDIDOSYA_PACKAGE_VOLUME_CM3: 12000,
        PEDIDOSYA_PACKAGE_WEIGHT_KG: 3.5,
        PEDIDOSYA_PICKUP_CITY: 'Antigua Guatemala',
      });
      for (const bad of [
        { PEDIDOSYA_PACKAGE_VOLUME_CM3: '80841' },
        { PEDIDOSYA_PACKAGE_VOLUME_CM3: '0' },
        { PEDIDOSYA_PACKAGE_WEIGHT_KG: '10.01' },
        { PEDIDOSYA_PACKAGE_WEIGHT_KG: '0' },
        { PEDIDOSYA_PICKUP_CITY: 'x' },
      ]) {
        expect(() => validateEnv(bad), JSON.stringify(bad)).toThrow(/PEDIDOSYA_/);
      }
    });

    it('rangos de timeout y reintentos; el mensaje de error nunca incluye el token', () => {
      expect(() => validateEnv({ PEDIDOSYA_TIMEOUT_MS: '999' })).toThrow(/PEDIDOSYA_TIMEOUT_MS/);
      expect(() => validateEnv({ PEDIDOSYA_MAX_RETRIES: '4' })).toThrow(/PEDIDOSYA_MAX_RETRIES/);
      expect(() => validateEnv({ PEDIDOSYA_COVERAGE_TIMEOUT_MS: '99' })).toThrow(
        /PEDIDOSYA_COVERAGE_TIMEOUT_MS/,
      );
      try {
        validateEnv({ PEDIDOSYA_API_TOKEN: 'secreto-xyz', PEDIDOSYA_MODE: 'PRODUCTION' });
      } catch (e) {
        expect((e as Error).message).not.toContain('secreto-xyz');
      }
    });
  });
});

describe('envWarnings (M2)', () => {
  it('producción con TRUST_PROXY_HOPS=0 => aviso (no falla el arranque)', () => {
    const env = validateEnv({ ...prod, TRUST_PROXY_HOPS: '0', DB_POOL_MAX: '6' });
    expect(envWarnings(env)).toEqual([expect.stringContaining('TRUST_PROXY_HOPS=0')]);
  });

  it('F28 (P1): producción con DB_POOL_MAX < 6 => aviso sin fallar el arranque; >= 6 o desarrollo => sin aviso', () => {
    const low = validateEnv({ ...prod, TRUST_PROXY_HOPS: '1', DB_POOL_MAX: '3' });
    expect(low.DB_POOL_MAX).toBe(3); // no lanza
    const warnings = envWarnings(low);
    expect(warnings).toEqual([expect.stringContaining('DB_POOL_MAX=3')]);
    expect(warnings.join(' ')).not.toContain('postgresql://');
    expect(envWarnings(validateEnv({ ...prod, TRUST_PROXY_HOPS: '1', DB_POOL_MAX: '6' }))).toEqual(
      [],
    );
    expect(envWarnings(validateEnv({ DB_POOL_MAX: '3' }))).toEqual([]);
  });

  it('producción con >= 1, o desarrollo con 0 => sin avisos', () => {
    expect(envWarnings(validateEnv({ ...prod, TRUST_PROXY_HOPS: '1', DB_POOL_MAX: '6' }))).toEqual(
      [],
    );
    expect(envWarnings(validateEnv({}))).toEqual([]);
  });
});
