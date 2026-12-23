import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditModule } from '../audit/audit.module.js';
import { BranchesModule } from '../branches/branches.module.js';
import type { Env } from '../config/env.js';
import { PedidosYaClient } from '../pedidosya/pedidosya.client.js';
import { PedidosYaModule } from '../pedidosya/pedidosya.module.js';
import {
  AdminDeliverySettingsController,
  AdminDeliveryZonesController,
} from './admin-delivery-zones.controller.js';
import { COVERAGE_TIMEOUT_MS } from './coverage-config.js';
import { COURIER_COVERAGE_PORT, type CourierCoveragePort } from './courier-coverage.port.js';
import { DeliveryCoverageRepository } from './delivery-coverage.repository.js';
import { DELIVERY_COVERAGE_PORT, DeliveryCoverageService } from './delivery-coverage.service.js';
import { DeliverySettingsService } from './delivery-settings.service.js';
import { DeliveryZonesService } from './delivery-zones.service.js';
import { OwnDeliveryCoverageService } from './own-delivery-coverage.service.js';
import { PedidosYaCoverageAdapter } from './pedidosya-coverage.adapter.js';
import {
  PedidosYaPointQuoteAdapter,
  UnavailablePointQuoteAdapter,
} from './pedidosya-point-quote.adapter.js';
import {
  POINT_SHIPPING_QUOTE_PORT,
  type PointShippingQuotePort,
} from './point-shipping-quote.port.js';
import { PointCoverageService } from './point-coverage.service.js';
import { PublicDeliveryCoverageController } from './public-delivery-coverage.controller.js';
import { UnavailableIntegrationAdapter } from './unavailable-integration.adapter.js';

/**
 * Cobertura de PedidosYa: con la integración habilitada y la salida a red permitida (solo TEST, ADR-0038) usa el adaptador
 * real, que consulta `POST /v3/estimates/coverage` solo con un punto de entrega confirmado; si no, responde `UNKNOWN` sin red.
 * No existe un adaptador simulado: los dobles de prueba viven solo en `test/support`.
 */
export function selectCourierAdapter(
  config: ConfigService<Env, true>,
  client: PedidosYaClient,
): CourierCoveragePort {
  const live =
    config.get('PEDIDOSYA_ENABLED', { infer: true }) &&
    config.get('PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS', { infer: true });
  return live
    ? new PedidosYaCoverageAdapter(client, config.get('PEDIDOSYA_PICKUP_CITY', { infer: true }))
    : new UnavailableIntegrationAdapter();
}

/**
 * F09: zonas propias, settings logísticos, cobertura por proveedor. Exporta `DELIVERY_COVERAGE_PORT`
 * (`DeliveryCoverageService`) y `OwnDeliveryCoverageService` para F19/F20. No depende de `branch-schedule`.
 */
@Module({
  imports: [AuditModule, BranchesModule, PedidosYaModule],
  controllers: [
    AdminDeliveryZonesController,
    AdminDeliverySettingsController,
    PublicDeliveryCoverageController,
  ],
  providers: [
    DeliveryCoverageRepository,
    DeliveryZonesService,
    DeliverySettingsService,
    OwnDeliveryCoverageService,
    DeliveryCoverageService,
    PointCoverageService,
    { provide: DELIVERY_COVERAGE_PORT, useExisting: DeliveryCoverageService },
    {
      provide: COURIER_COVERAGE_PORT,
      inject: [ConfigService, PedidosYaClient],
      useFactory: selectCourierAdapter,
    },
    {
      // Mismo interruptor que la cobertura: sin integración habilitada y salida a red permitida no hay cotización (UNKNOWN, sin red).
      provide: POINT_SHIPPING_QUOTE_PORT,
      inject: [ConfigService, PedidosYaClient, DeliveryCoverageRepository],
      useFactory: (
        config: ConfigService<Env, true>,
        client: PedidosYaClient,
        repo: DeliveryCoverageRepository,
      ): PointShippingQuotePort =>
        config.get('PEDIDOSYA_ENABLED', { infer: true }) &&
        config.get('PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS', { infer: true })
          ? new PedidosYaPointQuoteAdapter(client, (id) => repo.findShippingBranch(id), {
              packageVolumeCm3: config.get('PEDIDOSYA_PACKAGE_VOLUME_CM3', { infer: true }),
              packageWeightKg: config.get('PEDIDOSYA_PACKAGE_WEIGHT_KG', { infer: true }),
              pickupCity: config.get('PEDIDOSYA_PICKUP_CITY', { infer: true }),
            })
          : new UnavailablePointQuoteAdapter(),
    },
    {
      provide: COVERAGE_TIMEOUT_MS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): number =>
        config.get('PEDIDOSYA_COVERAGE_TIMEOUT_MS', { infer: true }),
    },
  ],
  exports: [
    POINT_SHIPPING_QUOTE_PORT,
    DELIVERY_COVERAGE_PORT,
    DeliveryCoverageService,
    PointCoverageService,
    OwnDeliveryCoverageService,
  ],
})
export class DeliveryCoverageModule {}
