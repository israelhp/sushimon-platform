import { Inject, Injectable, Logger } from '@nestjs/common';
import { CourierShipmentsRepository } from './courier-shipments.repository.js';
import type {
  CourierOperationEntry,
  PedidosYaOperationLog,
  PedidosYaTestIdRegistry,
} from './pedidosya.config.js';

/** Procedencia TEST = el id está en `courier_shipments` (solo se inserta con respuesta verificada isTest=true). */
@Injectable()
export class DbTestIdRegistry implements PedidosYaTestIdRegistry {
  constructor(
    @Inject(CourierShipmentsRepository) private readonly repo: CourierShipmentsRepository,
  ) {}

  async isVerifiedTest(kind: 'shipping' | 'estimate', id: string): Promise<boolean> {
    try {
      return await this.repo.isVerifiedTestId(kind, id);
    } catch {
      // Falla CERRADO: si no se puede verificar la procedencia, no es TEST verificado.
      return false;
    }
  }
}

@Injectable()
export class DbOperationLog implements PedidosYaOperationLog {
  private readonly logger = new Logger('PedidosYaOperationLog');

  constructor(
    @Inject(CourierShipmentsRepository) private readonly repo: CourierShipmentsRepository,
  ) {}

  async record(entry: CourierOperationEntry): Promise<void> {
    try {
      await this.repo.logOperation(entry);
    } catch {
      // Sin detalles del error (podrían incluir datos): solo el hecho.
      this.logger.warn(`no se pudo registrar la operación ${entry.operation} (${entry.outcome})`);
    }
  }
}
