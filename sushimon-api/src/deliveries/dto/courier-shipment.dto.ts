import { ApiProperty } from '@nestjs/swagger';

const STATES = ['PENDING', 'ESTIMATED', 'CREATED', 'CANCELLED', 'FAILED'];

/** Envío de PedidosYa de un pedido (contrato: `CourierShipment`). SOLO TEST: `isTest` es siempre `true`. Sin datos del cliente. */
export class CourierShipmentDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  orderId!: string;
  @ApiProperty({
    type: String,
    enum: STATES,
    description: 'Estado INTERNO (no es un estado del proveedor).',
  })
  state!: string;
  @ApiProperty({
    type: Boolean,
    enum: [true],
    description: 'Siempre `true`: la integración es solo de prueba.',
  })
  isTest!: true;
  @ApiProperty({ type: String, example: 'SMT-T-1042-1' })
  referenceId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Código de confirmación del proveedor (TEST).',
  })
  confirmationCode!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Estado tal cual lo devuelve el proveedor.',
  })
  providerStatus!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Último error propio (no del proveedor), si lo hubo.',
  })
  lastErrorCode!: string | null;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class CourierShipmentResultDto {
  @ApiProperty({ type: () => CourierShipmentDto, nullable: true })
  shipment!: CourierShipmentDto | null;
}
