import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentStaff } from '../auth/current-user.decorator.js';
import { RequireStaff } from '../auth/staff.guard.js';
import {
  ADMIN_DELIVERIES_COMMAND_THROTTLE,
  ADMIN_DELIVERIES_READ_THROTTLE,
} from '../common/throttle/app-throttler.guard.js';
import type { StaffContext } from '../identity/identity.types.js';
import { CourierDispatchService } from './courier-dispatch.service.js';
import { CourierShipmentResultDto } from './dto/courier-shipment.dto.js';

const ORDER_ID = { name: 'orderId', type: String, format: 'uuid' } as const;

/**
 * Despacho con PedidosYa desde el backoffice (SOLO TEST, ADR-0038). El frontend nunca llama a PedidosYa: pide esta acción y la API
 * cotiza y confirma con `isTest: true`. Sin datos del cliente en la respuesta.
 */
@ApiTags('admin-deliveries')
@ApiBearerAuth()
@Controller('admin/orders/:orderId/courier-shipment')
export class AdminCourierShipmentsController {
  constructor(@Inject(CourierDispatchService) private readonly dispatch: CourierDispatchService) {}

  @Get()
  @RequireStaff('deliveries.read')
  @Throttle(ADMIN_DELIVERIES_READ_THROTTLE)
  @ApiOperation({
    operationId: 'getAdminOrderCourierShipment',
    summary: 'Último envío de PedidosYa (TEST) del pedido, o null',
  })
  @ApiParam(ORDER_ID)
  @ApiOkResponse({ type: CourierShipmentResultDto })
  @ApiResponse({ status: 404, description: 'ORDER_NOT_FOUND (inexistente o fuera de alcance)' })
  latest(
    @CurrentStaff() staff: StaffContext,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
  ): Promise<{ shipment: CourierShipmentResultDto['shipment'] }> {
    return this.dispatch.latest(staff, orderId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequireStaff('deliveries.assign')
  @Throttle(ADMIN_DELIVERIES_COMMAND_THROTTLE)
  @ApiOperation({
    operationId: 'requestAdminOrderCourier',
    summary: 'Solicita el repartidor de PedidosYa (TEST) para un pedido a domicilio',
    description:
      'Cotiza y confirma con `isTest: true` la oferta más barata. No cambia la tarifa del cliente. Crear un pedido nunca hace esto.',
  })
  @ApiParam(ORDER_ID)
  @ApiResponse({ status: 201, type: CourierShipmentResultDto })
  @ApiResponse({ status: 404, description: 'ORDER_NOT_FOUND (inexistente o fuera de alcance)' })
  @ApiResponse({
    status: 409,
    description: 'COURIER_SHIPMENT_ALREADY_ACTIVE o COURIER_REJECTED',
  })
  @ApiResponse({
    status: 422,
    description:
      'ORDER_STATUS_NOT_DISPATCHABLE, ORDER_NOT_ELIGIBLE, COURIER_DISABLED_FOR_BRANCH o COURIER_NO_OFFER',
  })
  @ApiResponse({
    status: 502,
    description: 'COURIER_PROVIDER_ERROR (PedidosYa no respondió correctamente)',
  })
  @ApiResponse({
    status: 503,
    description: 'COURIER_NOT_AVAILABLE (integración apagada o sin salida a red)',
  })
  request(
    @CurrentStaff() staff: StaffContext,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
  ): Promise<CourierShipmentResultDto> {
    return this.dispatch.request(staff, orderId);
  }
}
