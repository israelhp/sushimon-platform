# PedidosYa Courier — mapeo de pedido a envío (SOLO TEST)

Implementado en `sushimon-api/src/pedidosya/shipping-request.mapper.ts` y `courier-shipments.service.ts`. Fuente del contrato: `v3.json` (`EstimationShippingRequest`).

## Flujo

1. `estimate(orderId)`: valida que el pedido sea `DELIVERY` + `PEDIDOSYA` y no esté cancelado → calcula `referenceId = SMT-<pedido>-<intento>` → **reserva** el envío en BD (`PENDING`) → `POST /v3/shippings/estimates` con `isTest: true` → guarda `estimateId` (`ESTIMATED`) y devuelve las ofertas normalizadas.
2. `confirm(shipmentId, deliveryOfferId?)`: solo desde `ESTIMATED` → `POST /v3/shippings/estimates/{estimateId}/confirm` (id TEST verificado) → guarda `shippingId` y `confirmationCode` (`CREATED`).
3. `cancel(shipmentId, reasonText)`: `ESTIMATED` solo libera la reserva local; `CREATED` llama `POST /v3/shippings/{shippingId}/cancel` (el contrato solo permite cancelar en `CONFIRMED`; si no, el proveedor responde 409 y el estado local no cambia).

Si el índice único salta (otro envío activo), **no se llama a PedidosYa** (409). Si un error ocurre al estimar, el envío pasa a `FAILED` (libera el pedido). Si ocurre al **confirmar o cancelar** el resultado es incierto (la operación no es idempotente): el estado **no cambia**, solo se anota `last_error_code`, y no se reintenta automáticamente.

## Datos que viajan a PedidosYa

| Campo del contrato                                                 | Origen                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `referenceId`, `isTest`                                            | `SMT-<pedido>-<intento>`; `isTest` siempre `true`                                                            |
| `items[]` (1 item agregado)                                        | Total del pedido como `value`; `volume` y `weight` de la configuración (`PEDIDOSYA_PACKAGE_*`)               |
| `PICK_UP`                                                          | Sucursal: nombre, teléfono (si cumple el formato), dirección, coordenadas; ciudad de `PEDIDOSYA_PICKUP_CITY` |
| `DROP_OFF` dirección, zona, coordenadas                            | Dirección de entrega del pedido (necesaria para calcular la ruta)                                            |
| `DROP_OFF` nombre y teléfono                                       | **Ficticios** (`Cliente de prueba`, `+50200000000`): ningún dato personal del cliente                        |
| `notificationMail`, `instructions`, `collectMoney`, `requirements` | **No se envían**                                                                                             |

## Parámetros y puntos abiertos

- **Parametrización:** `PEDIDOSYA_PACKAGE_VOLUME_CM3` (8000), `PEDIDOSYA_PACKAGE_WEIGHT_KG` (2) y `PEDIDOSYA_PICKUP_CITY` (Guatemala) en `.env` (ver configuration.md). Más adelante pueden pasar a datos por producto/sucursal con una migración.
- **Coordenadas:** enviar siempre latitud y longitud de la sucursal y de la entrega. Con solo texto de dirección la geocodificación falló (`PICK_UP_OUT_OF_ZONE` para una dirección de Mixco). Ya se capturan con el selector de ubicación (ADR-0039, `docs/integrations/google-maps/`): GPS, mapa o coordenadas escritas; la cobertura de PedidosYa se consulta solo con el punto confirmado. Las sucursales y direcciones antiguas aún no las tienen.
- **Moneda:** el contrato lista `UYU, CLP, ARS, USD, BRL, COP, PEN, VES, MXN, PAB, PYG, CRC, BOB, DOP` y **no incluye GTQ** (el archivo es de nov-2020). La cobertura en Guatemala **sí está confirmada** (ver ADR-0038, adenda); falta ver la moneda real de una cotización dentro del horario de la flota. El servicio devuelve la moneda tal cual, sin asumir GTQ.
- **Horario de la flota:** 06:00–21:00 hora de Guatemala, todos los días (`GET /v3/schedules`). Fuera de horario la cotización responde `TEMPORARILY_CLOSED`.
- **Zonas de trabajo:** `GET /v3/working-zones` devolvió 0 zonas para esta cuenta; no se pueden usar polígonos locales, hay que consultar la cobertura.
- **Dirección de entrega:** opción A decidida: se envía la del pedido; usar solo pedidos de prueba.

## Verificación manual

`sushimon-api/scripts/pedidosya-test-probe.ts` (no es parte de la app ni de las pruebas): `--list [--any]`, `--show <pedido>`, `--seed-test-order`, `--coverage <pedido> --yes-test-only`, `--points "lat,lng;lat,lng" --city X --yes-test-only`, `--estimate <pedido> --yes-test-only`, `--history <pedido>`. Imprime el análisis previo, usa `DATABASE_URL_TEST`, fuerza TEST y no muestra el token. Sin `--yes-test-only` no llama a PedidosYa.
