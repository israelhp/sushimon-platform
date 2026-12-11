# PedidosYa Courier

**Estado**: `TEST_ONLY` (ADR-0038). Documentación oficial `v3.json` disponible; **solo modalidad TEST** hasta que el propietario autorice producción. Sin modo MOCK. La salida a red está apagada por defecto (`PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS=false`).

> Lee primero **[security.md](security.md)**, [configuration.md](configuration.md) y [endpoints.md](endpoints.md).

## Propósito y responsabilidades

Segunda modalidad de reparto junto a repartidores propios. El restaurante elige modalidad al despachar un pedido listo.

## Arquitectura prevista (📐)

`DeliveryApplicationService → DeliveryProvider → { OwnRiderProvider, PedidosYaProvider }`. El ciclo del pedido no
depende del JSON del proveedor; las capacidades difieren y no se asume equivalencia 1:1.

## Implementado / pendiente

- **Implementado (F29, fase 1):** configuración validada, registro cerrado de operaciones, cliente HTTP único con guardas TEST ONLY (`sushimon-api/src/pedidosya`), retiro del adaptador simulado de cobertura. El puerto `CourierCoveragePort` (F09) se conserva; la cobertura responde `UNKNOWN` mientras `checkCoverage` esté bloqueada.
- **Implementado (F29, fase 2):** migración `0026_courier_shipments` (**propuesta, sin aplicar y sin validar contra un PostgreSQL real**), modelos Prisma, repositorio de envíos, registro de ids TEST respaldado por BD (falla cerrado), registro de operaciones (incluye las bloqueadas por guardas) y `referenceId` determinista `SMT-<pedido>-<intento>`.
- **Implementado (F29, fase 3a):** mapeo de pedido a solicitud (sin datos personales del cliente) y servicio `CourierShipmentsService` (cotizar, confirmar, cancelar) con reserva previa en BD; ver [shipping-mapping.md](shipping-mapping.md). Sin controladores ni llamadas externas todavía.
- **Verificado en TEST (2026-12-09):** el token es válido, **hay cobertura en el centro de Ciudad de Guatemala**, y la cotización llega hasta la validación de horario de la flota (`TEMPORARILY_CLOSED`). Pendiente confirmar la moneda de las tarifas dentro del horario. Detalle en ADR-0038 (adenda).
- **Pendiente:** endpoints del backoffice (contrato OpenAPI + permisos), receptor de webhooks (los callbacks llegan con las cabeceras `Authorization` y `x-api-key`), auditoría de operaciones, integración con checkout/backoffice, retirada de los mocks de PedidosYa en `sushimon-web`, y verificación con PedidosYa de que el token solo opera en TEST.
- **Decisión abierta:** un envío TEST no despacha repartidor real. Los pedidos reales de clientes no deben depender de PedidosYa mientras sea TEST ONLY.

## Seguridad y pruebas

Ver [security.md](security.md). Pruebas unitarias con `fetch` aislado (sin red); las pruebas externas solo sobre operaciones verificadas como TEST y con autorización explícita caso por caso.

## Errores y reintentos

Backoff exponencial acotado con idempotencia; clasificar errores reintentables vs. definitivos **según la doc**.
Brechas de modelo: `docs/database/schema-gap-analysis.md` §B.
