# ADR-0038 PedidosYa Courier: integración real de la API oficial, SOLO en modalidad TEST; se retira el mock

**Estado**: **propuesta** (2026-12-09, rama `feature/F29-pedidosya-courier-test`). Reemplaza ADR-0013 (D17) en lo que define el adaptador simulado de cobertura de PedidosYa y el estado `BLOCKED_EXTERNAL`.

**Contexto**: el propietario entregó la documentación oficial (`PedidosYa Courier API v3`, `v3.json`) y un token. Hoy todo el proyecto es desarrollo. Hallazgos verificados sobre el contrato:

- Su **único servidor declarado es producción** (`https://courier-api.pedidosya.com`); no hay sandbox ni staging.
- La única protección es el campo booleano **`isTest`** (por defecto `false`), que solo admiten el cuerpo de cotizar, crear envío y configurar webhooks; las demás operaciones no pueden marcarse como prueba.
- No hay esquema de seguridad declarado (solo la cabecera `Authorization: token`), ni idempotencia documentada, ni firma de webhooks (solo una `authorizationKey` que configura el cliente).

## Decisión

1. **D1 Política permanente TEST ONLY.** Toda llamada a PedidosYa se hace en modalidad de prueba hasta que el propietario autorice **expresamente** una futura implementación para producción (cambio de código + ADR nuevo). No hay variable que lo habilite.
2. **D2 Se consume la API oficial real; no existe modo MOCK de la aplicación.** Se elimina `MockPedidosYaCoverageAdapter`, `PEDIDOSYA_COVERAGE_ADAPTER` y `PEDIDOSYA_MOCK_SCENARIO`. Las pruebas unitarias aíslan dependencias con dobles que viven solo en `sushimon-api/test/support` (`CourierCoverageDouble`) y no son seleccionables por configuración.
3. **D3 Un único cliente (`sushimon-api/src/pedidosya`)** con un registro cerrado de operaciones (las 19 de `v3.json`) clasificadas por cómo se garantiza TEST: `BODY_FLAG`, `TEST_ID_REQUIRED`, `RESPONSE_FILTER` o `BLOCKED`. Las guardas se aplican **antes** de la red; si no se puede garantizar que es de prueba, no se ejecuta.
4. **D4 Operaciones bloqueadas por defecto** (no admiten `isTest`): `checkCoverage`, `getWorkingZones`, `getSchedules`, `getLabels`, `getWebhooksConfiguration`, `deleteWebhooksConfiguration`. Se habilita una a una, con autorización expresa del propietario, tras analizar su efecto.
5. **D5 Sin reintentos automáticos de operaciones que crean o cambian estado.** Solo las lecturas se reintentan.
6. **D6 Los ids de envío/cotización solo se usan si su procedencia TEST está verificada** (la respuesta de creación traía `isTest: true`). Mientras no exista el registro persistente, el cliente falla cerrado.
7. **D7 La cobertura (F09) responde `UNKNOWN`** hasta que `checkCoverage` se autorice; el puerto `CourierCoveragePort` se conserva.
8. **D8 El frontend nunca llama a PedidosYa ni conoce el token.**

## Consecuencias

- Desplegar a producción exigirá una decisión explícita posterior; este ADR no la anticipa.
- Un envío TEST nunca cuenta como entrega real ni despacha repartidor: los pedidos reales de clientes no deben depender de él (ver `docs/integrations/pedidosya/README.md`, «Pendiente»).
- Quedan fuera de este cambio (fases siguientes): persistencia de envíos y de ids TEST, webhooks, integración con checkout y backoffice, y retirada de los mocks de PedidosYa en la web.

## Adenda 2026-12-09 — verificación en TEST y autorización de `checkCoverage`

- **D4 se modifica para UNA operación:** `POST /v3/estimates/coverage` (`checkCoverage`) pasa de `BLOCKED` a `OWNER_AUTHORIZED`: es una consulta pura (dice si 1–2 puntos están dentro de la zona de la flota; no crea nada) que no admite `isTest`; el propietario la autorizó expresamente. Una operación que muta nunca puede tener esa clase. El mismo día autorizó también `getSchedules` y `getWorkingZones` (lecturas puras). Siguen bloqueadas: `getLabels`, `getWebhooksConfiguration`, `deleteWebhooksConfiguration`.
- **Parámetros configurables** (el contrato los exige y el modelo no los guarda): `PEDIDOSYA_PACKAGE_VOLUME_CM3` (8000), `PEDIDOSYA_PACKAGE_WEIGHT_KG` (2) y `PEDIDOSYA_PICKUP_CITY` (Guatemala). Operación solo en Guatemala.
- **Dirección de entrega:** se envía la del pedido (opción A); todo pedido usado en esta integración debe ser de prueba. Nombre, teléfono y correo del cliente nunca viajan.
- **Resultados de la verificación (base de pruebas, token del propietario, sin confirmar ni crear envíos):**
  - Cobertura con coordenadas del centro de Ciudad de Guatemala: **HTTP 200 «OK»** (la cuenta tiene zona en Guatemala). Control con los puntos de ejemplo del contrato (Montevideo): `PICK_UP_OUT_OF_ZONE` (la cuenta no cubre Uruguay).
  - Cobertura enviando solo texto de dirección de Mixco sin coordenadas: `PICK_UP_OUT_OF_ZONE` (la geocodificación del texto no es fiable: enviar coordenadas).
  - Cotización TEST (`isTest: true`): `400 TEMPORARILY_CLOSED` («Service will be unavailable within 'delivery time'»): la flota estaba fuera de horario; la solicitud fue aceptada en validación y cobertura. **La moneda de las tarifas (¿GTQ?) sigue sin confirmarse**: reintentar dentro del horario de la flota.
  - **Horario de la flota** (`GET /v3/schedules`): todos los días **06:00–21:00 hora de Guatemala** (UTC 12:00–03:00). Explica el `TEMPORARILY_CLOSED` de la cotización (se intentó pasadas las 21:00).
  - **Zonas de trabajo** (`GET /v3/working-zones`): la cuenta devolvió **0 zonas** aunque la cobertura existe; la pre-validación local con polígonos **no es viable** y la cobertura se consulta con `POST /v3/estimates/coverage`.

## Adenda 2026-12-14 — cotización de envío por punto con el contacto real del destinatario (TEST)

- **Autorización del propietario (2026-12-14):** cotizar el envío de un punto de entrega con `POST /v3/shippings/estimates` (`BODY_FLAG`, `isTest` forzado a `true`) enviando la **dirección exacta, las coordenadas y el nombre y teléfono que ingresó el cliente**, solo en el entorno de desarrollo/TEST. Sustituye, para esta operación, la frase de la adenda anterior «nombre, teléfono y correo del cliente nunca viajan»: el correo sigue sin viajar y el flujo por pedido (`CourierShipmentsService`) mantiene el contacto ficticio.
- **Alcance:** solo cotizar (no crea ni confirma envíos). Los cuerpos y la respuesta no se registran; el contacto no se guarda aparte del pedido. La tarifa devuelta es de PRUEBA.
- **Producción:** sigue prohibida sin autorización expresa. Al pasar a producción hay que revisar este uso de datos personales y retirar o ratificar esta adenda.
- Implementación: `delivery-coverage/pedidosya-point-quote.adapter.ts` (puerto `POINT_SHIPPING_QUOTE_PORT`); se enciende con el mismo interruptor que la cobertura (`PEDIDOSYA_ENABLED` + `PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS`); apagado => `UNKNOWN` sin red.

## Adenda 2026-12-22 — despacho por pedido (TEST) y cambio de proveedor a reparto propio

- Autorización del propietario: «Sí, solo TEST». Al pulsar **Despachar → Solicitar repartidor de PedidosYa**, la API (`POST /v1/admin/orders/{orderId}/courier-shipment`) cotiza y confirma con `isTest: true` enviando nombre, teléfono y dirección reales del cliente (nunca el correo). Crear un pedido NO llama a PedidosYa; solo esta acción explícita del personal con `deliveries.assign`. Sigue prohibido `isTest:false` y producción.
- Por sucursal, `own_delivery_zones_enabled` (apagado por defecto) habilita «motoristas de Sushimon». Apagado: el despacho solo ofrece PedidosYa. Encendido: el personal elige entre PedidosYa o asignar un motorista propio.
- Asignar motorista a un pedido nacido en PEDIDOSYA lo pasa a `OWN` (migración `0028_order_provider_switch`, función `app.switch_order_to_own_delivery`, solo accepted/preparing/ready y sin envío vivo). La tarifa cobrada no cambia. El módulo `deliveries` no ejecuta `UPDATE app.orders` (R16): llama a la función. La migración está escrita y **no aplicada** hasta autorización.
