import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  ValidateIf,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MAX_LINE_QUANTITY } from '../checkout-policy.js';

/**
 * Cuerpo de `POST /v1/checkout/quote` (contrato: `CheckoutQuoteRequest`). Lista blanca estricta en TODOS los niveles
 * (`forbidNonWhitelisted` global + `@ValidateNested`/`@Type`): cualquier propiedad de precio, tarifa, descuento o total
 * => 400. NO hay `@ArrayMaxSize` en `lines`: los topes de cantidad de la cotización se aplican en
 * `assertQuoteLimits` para responder 400 `QUOTE_LIMITS_EXCEEDED` (código estable), no un 400 genérico.
 */

const MONEY = /^[0-9]{1,9}\.[0-9]{2}$/;

/**
 * Opcional SIN admitir `null`: solo se omite el campo AUSENTE. (`@IsOptional()` también deja pasar `null`, que llegaría a
 * los servicios como valor inesperado.) `null` solo se permite donde el contrato lo declara nullable (`zone`).
 */
const OptionalNotNull = (): PropertyDecorator => ValidateIf((_o, v) => v !== undefined);

export class CartLineInputDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID('all', { message: 'productId: debe ser un UUID' })
  productId!: string;

  @ApiProperty({ type: Number, minimum: 1, maximum: MAX_LINE_QUANTITY })
  @IsInt({ message: 'quantity: debe ser entero' })
  @Min(1, { message: 'quantity: mínimo 1' })
  @Max(MAX_LINE_QUANTITY, { message: `quantity: máximo ${MAX_LINE_QUANTITY}` })
  quantity!: number;
}

export class CartQuoteInputDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID('all', { message: 'branchId: debe ser un UUID' })
  branchId!: string;

  @ApiProperty({ type: [CartLineInputDto], minItems: 1, maxItems: 30 })
  @IsArray({ message: 'lines: debe ser un arreglo' })
  @ArrayMinSize(1, { message: 'lines: al menos una línea' })
  @ValidateNested({ each: true })
  @Type(() => CartLineInputDto)
  lines!: CartLineInputDto[];
}

/** Punto de entrega (cotización por punto, ADR-0013 addendum): sin departamento, municipio ni zona. */
export class CheckoutDeliveryPointDto {
  @ApiProperty({ type: String, minLength: 5, maxLength: 200 })
  @IsString({ message: 'deliveryPoint.addressLine: debe ser texto' })
  @MinLength(5, { message: 'deliveryPoint.addressLine: mínimo 5 caracteres' })
  @MaxLength(200, { message: 'deliveryPoint.addressLine: máximo 200 caracteres' })
  addressLine!: string;

  @ApiPropertyOptional({ type: String, maxLength: 200 })
  @OptionalNotNull()
  @IsString({ message: 'deliveryPoint.referenceNote: debe ser texto' })
  @MaxLength(200, { message: 'deliveryPoint.referenceNote: máximo 200 caracteres' })
  referenceNote?: string;

  @ApiProperty({ type: Number, minimum: -90, maximum: 90 })
  @IsNumber({}, { message: 'deliveryPoint.latitude: debe ser un número' })
  @Min(-90, { message: 'deliveryPoint.latitude: mínimo -90' })
  @Max(90, { message: 'deliveryPoint.latitude: máximo 90' })
  latitude!: number;

  @ApiProperty({ type: Number, minimum: -180, maximum: 180 })
  @IsNumber({}, { message: 'deliveryPoint.longitude: debe ser un número' })
  @Min(-180, { message: 'deliveryPoint.longitude: mínimo -180' })
  @Max(180, { message: 'deliveryPoint.longitude: máximo 180' })
  longitude!: number;

  @ApiPropertyOptional({ type: String, enum: ['GPS', 'MAP', 'MANUAL'] })
  @OptionalNotNull()
  @IsIn(['GPS', 'MAP', 'MANUAL'], { message: 'deliveryPoint.locationSource: GPS, MAP o MANUAL' })
  locationSource?: 'GPS' | 'MAP' | 'MANUAL';

  @ApiProperty({ type: String, minLength: 2, maxLength: 70 })
  @IsString({ message: 'deliveryPoint.recipientName: debe ser texto' })
  @MinLength(2, { message: 'deliveryPoint.recipientName: mínimo 2 caracteres' })
  @MaxLength(70, { message: 'deliveryPoint.recipientName: máximo 70 caracteres' })
  recipientName!: string;

  @ApiProperty({ type: String, example: '+50255551234' })
  @IsString({ message: 'deliveryPoint.recipientPhone: debe ser texto' })
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'deliveryPoint.recipientPhone: formato no válido' })
  recipientPhone!: string;
}

export class CheckoutFulfillmentInputDto {
  /** ADR-0036: solo `DELIVERY`; `PICKUP` (u otro valor) => 400 de validación, sin código de error nuevo. */
  @ApiProperty({ type: String, enum: ['DELIVERY'] })
  @IsIn(['DELIVERY'], { message: 'type: solo se admite DELIVERY' })
  type!: 'DELIVERY';

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @OptionalNotNull()
  @IsUUID('all', { message: 'customerAddressId: debe ser un UUID' })
  customerAddressId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @OptionalNotNull()
  @IsUUID('all', { message: 'municipalityId: debe ser un UUID' })
  municipalityId?: string;

  @ApiPropertyOptional({ type: CheckoutDeliveryPointDto })
  @OptionalNotNull()
  @ValidateNested()
  @Type(() => CheckoutDeliveryPointDto)
  deliveryPoint?: CheckoutDeliveryPointDto;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 60 })
  @IsOptional()
  @IsString({ message: 'zone: debe ser texto o null' })
  @MaxLength(60, { message: 'zone: máximo 60 caracteres' })
  zone?: string | null;

  @ApiPropertyOptional({ type: String, enum: ['PEDIDOSYA', 'OWN'] })
  @OptionalNotNull()
  @IsIn(['PEDIDOSYA', 'OWN'], { message: 'deliveryProvider: debe ser PEDIDOSYA u OWN' })
  deliveryProvider?: 'PEDIDOSYA' | 'OWN';
}

export class CheckoutClientLineViewDto {
  @ApiProperty({ type: Number, minimum: 0, maximum: 29 })
  @IsInt({ message: 'index: debe ser entero' })
  @Min(0, { message: 'index: mínimo 0' })
  @Max(29, { message: 'index: máximo 29' })
  index!: number;

  @ApiProperty({ type: String, example: '85.00' })
  @IsString({ message: 'unitPrice: debe ser texto' })
  @Matches(MONEY, { message: 'unitPrice: formato decimal de 2 posiciones' })
  unitPrice!: string;
}

export class CheckoutClientViewDto {
  @ApiPropertyOptional({ type: [CheckoutClientLineViewDto], maxItems: 30 })
  @OptionalNotNull()
  @IsArray({ message: 'lines: debe ser un arreglo' })
  @ArrayMaxSize(30, { message: 'lines: máximo 30' })
  @ValidateNested({ each: true })
  @Type(() => CheckoutClientLineViewDto)
  lines?: CheckoutClientLineViewDto[];

  @ApiPropertyOptional({ type: String, example: '170.00' })
  @OptionalNotNull()
  @IsString({ message: 'total: debe ser texto' })
  @Matches(MONEY, { message: 'total: formato decimal de 2 posiciones' })
  total?: string;
}

export class CheckoutQuoteRequestDto {
  @ApiProperty({ type: CartQuoteInputDto })
  @IsDefined({ message: 'cart: es obligatorio' })
  @ValidateNested()
  @Type(() => CartQuoteInputDto)
  cart!: CartQuoteInputDto;

  @ApiProperty({ type: CheckoutFulfillmentInputDto })
  @IsDefined({ message: 'fulfillment: es obligatorio' })
  @ValidateNested()
  @Type(() => CheckoutFulfillmentInputDto)
  fulfillment!: CheckoutFulfillmentInputDto;

  @ApiPropertyOptional({ type: String, maxLength: 64 })
  @OptionalNotNull()
  @IsString({ message: 'couponCode: debe ser texto' })
  @MaxLength(64, { message: 'couponCode: máximo 64 caracteres' })
  couponCode?: string;

  @ApiPropertyOptional({ type: CheckoutClientViewDto })
  @OptionalNotNull()
  @ValidateNested()
  @Type(() => CheckoutClientViewDto)
  clientView?: CheckoutClientViewDto;
}
