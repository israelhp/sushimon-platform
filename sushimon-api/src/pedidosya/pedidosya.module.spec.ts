import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { validateEnv } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { PedidosYaClient } from './pedidosya.client.js';
import { PEDIDOSYA_CONFIG, type PedidosYaConfig } from './pedidosya.config.js';
import { PedidosYaModule } from './pedidosya.module.js';

/** Prisma de pruebas: nada se conecta; solo registra qué se consultó. */
const created: unknown[] = [];
const prismaDouble = {
  courierShipment: { count: () => Promise.resolve(0) },
  courierOperationLog: {
    create: (a: unknown) => {
      created.push(a);
      return Promise.resolve({});
    },
  },
};

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: prismaDouble }],
  exports: [PrismaService],
})
class FakeDatabaseModule {}

async function build(raw: Record<string, unknown>) {
  // Configuración EXPLÍCITA (sin leer .env): el test no depende de la máquina.
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => validateEnv(raw)] }),
      FakeDatabaseModule,
      PedidosYaModule,
    ],
  }).compile();
}

describe('PedidosYaModule (cableado de DI y configuración)', () => {
  it('resuelve el cliente y construye la configuración TEST desde el entorno validado', async () => {
    const mod = await build({ NODE_ENV: 'test' });
    expect(mod.get(PedidosYaClient)).toBeInstanceOf(PedidosYaClient);
    const cfg = mod.get<PedidosYaConfig>(PEDIDOSYA_CONFIG);
    expect(cfg).toMatchObject({
      enabled: false,
      mode: 'TEST',
      isTest: 'true',
      allowProduction: 'false',
      allowExternalRequests: false,
      baseUrl: 'https://courier-api.pedidosya.com',
    });
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it('por defecto (apagado) el cliente no hace nada ni toca la BD', async () => {
    const mod = await build({ NODE_ENV: 'test' });
    await expect(
      mod.get(PedidosYaClient).execute('estimateShipping', { body: {} }),
    ).rejects.toMatchObject({ code: 'DISABLED', stage: 'guard' });
    expect(created).toEqual([]);
  });

  it('habilitado pero con ALLOW_EXTERNAL_REQUESTS=false sigue sin salir a red y registra el intento bloqueado', async () => {
    const mod = await build({
      NODE_ENV: 'test',
      PEDIDOSYA_ENABLED: 'true',
      PEDIDOSYA_API_TOKEN: 'token-de-prueba-123',
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      mod.get(PedidosYaClient).execute('estimateShipping', { body: {} }),
    ).rejects.toMatchObject({ code: 'EXTERNAL_REQUESTS_DISABLED' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(created).toEqual([
      {
        data: {
          operation: 'estimateShipping',
          outcome: 'EXTERNAL_REQUESTS_DISABLED',
          httpStatus: null,
          shipmentId: null,
          actorId: null,
        },
      },
    ]);
    fetchSpy.mockRestore();
  });

  it('una operación sobre un id existente sin registro TEST en BD queda bloqueada (fail-closed)', async () => {
    const mod = await build({
      NODE_ENV: 'test',
      PEDIDOSYA_ENABLED: 'true',
      PEDIDOSYA_API_TOKEN: 'token-de-prueba-123',
      PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: 'true',
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      mod
        .get(PedidosYaClient)
        .execute('cancelShipping', { params: { shippingId: 'S-1' }, body: {} }),
    ).rejects.toMatchObject({ code: 'TEST_ID_NOT_VERIFIED', stage: 'guard' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
