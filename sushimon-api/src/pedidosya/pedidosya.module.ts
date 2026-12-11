import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import {
  PEDIDOSYA_CONFIG,
  PEDIDOSYA_FETCH,
  PEDIDOSYA_OPERATION_LOG,
  PEDIDOSYA_TEST_IDS,
  pedidosYaConfigFrom,
  type FetchLike,
} from './pedidosya.config.js';
import { PedidosYaClient } from './pedidosya.client.js';
import { DbOperationLog, DbTestIdRegistry } from './courier-persistence.adapters.js';
import { CourierShipmentsRepository } from './courier-shipments.repository.js';
import { CourierShipmentsService } from './courier-shipments.service.js';

/**
 * Integración PedidosYa Courier (F29), SOLO TEST. Hoy exporta el cliente con sus guardas, el repositorio de envíos
 * (migración 0026) y los adaptadores de BD: el registro de ids TEST verificados (falla CERRADO si la BD no responde) y el
 * registro de operaciones. No hay controladores: el frontend nunca llama a PedidosYa.
 */
@Module({
  providers: [
    PedidosYaClient,
    CourierShipmentsRepository,
    CourierShipmentsService,
    {
      provide: PEDIDOSYA_CONFIG,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        pedidosYaConfigFrom({
          PEDIDOSYA_ENABLED: config.get('PEDIDOSYA_ENABLED', { infer: true }),
          PEDIDOSYA_MODE: config.get('PEDIDOSYA_MODE', { infer: true }),
          PEDIDOSYA_BASE_URL: config.get('PEDIDOSYA_BASE_URL', { infer: true }),
          PEDIDOSYA_API_TOKEN: config.get('PEDIDOSYA_API_TOKEN', { infer: true }),
          PEDIDOSYA_IS_TEST: config.get('PEDIDOSYA_IS_TEST', { infer: true }),
          PEDIDOSYA_ALLOW_PRODUCTION: config.get('PEDIDOSYA_ALLOW_PRODUCTION', { infer: true }),
          PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: config.get('PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS', {
            infer: true,
          }),
          PEDIDOSYA_TIMEOUT_MS: config.get('PEDIDOSYA_TIMEOUT_MS', { infer: true }),
          PEDIDOSYA_MAX_RETRIES: config.get('PEDIDOSYA_MAX_RETRIES', { infer: true }),
          PEDIDOSYA_PACKAGE_VOLUME_CM3: config.get('PEDIDOSYA_PACKAGE_VOLUME_CM3', { infer: true }),
          PEDIDOSYA_PACKAGE_WEIGHT_KG: config.get('PEDIDOSYA_PACKAGE_WEIGHT_KG', { infer: true }),
          PEDIDOSYA_PICKUP_CITY: config.get('PEDIDOSYA_PICKUP_CITY', { infer: true }),
        }),
    },
    { provide: PEDIDOSYA_FETCH, useValue: ((url, init) => fetch(url, init)) as FetchLike },
    { provide: PEDIDOSYA_TEST_IDS, useClass: DbTestIdRegistry },
    { provide: PEDIDOSYA_OPERATION_LOG, useClass: DbOperationLog },
  ],
  exports: [PedidosYaClient, CourierShipmentsRepository, CourierShipmentsService],
})
export class PedidosYaModule {}
