# PedidosYa Courier — endpoints (contrato oficial `v3.json`, v3.0.0)

Servidor declarado: `https://courier-api.pedidosya.com` (único; es producción). Autenticación: cabecera `Authorization: <token>`. Fuente: documentación oficial de PedidosYa; aquí solo se listan, sin añadir comportamientos.

| Operación (id en el código)   | Método y ruta                                                | Clase TEST       | Muta | Reintento |
| ----------------------------- | ------------------------------------------------------------ | ---------------- | ---- | --------- |
| `estimateShipping`            | `POST /v3/shippings/estimates`                               | BODY_FLAG        | no   | no        |
| `confirmEstimate`             | `POST /v3/shippings/estimates/{estimateId}/confirm`          | TEST_ID_REQUIRED | sí   | no        |
| `checkCoverage`               | `POST /v3/estimates/coverage`                                | BLOCKED          | no   | no        |
| `getWorkingZones`             | `GET /v3/working-zones`                                      | BLOCKED          | no   | sí        |
| `getSchedules`                | `GET /v3/schedules`                                          | BLOCKED          | no   | sí        |
| `createShipping`              | `POST /v3/shippings`                                         | BODY_FLAG        | sí   | no        |
| `listShippings`               | `GET /v3/shippings?fromDate&toDate&nextPageId`               | RESPONSE_FILTER  | no   | sí        |
| `getShipping`                 | `GET /v3/shippings/{shippingId}`                             | TEST_ID_REQUIRED | no   | sí        |
| `cancelShipping`              | `POST /v3/shippings/{shippingId}/cancel`                     | TEST_ID_REQUIRED | sí   | no        |
| `getTracking`                 | `GET /v3/shippings/{shippingId}/tracking`                    | TEST_ID_REQUIRED | no   | sí        |
| `getProofOfDelivery`          | `GET /v3/shippings/{shippingId}/proofOfDelivery`             | TEST_ID_REQUIRED | no   | sí        |
| `getProofOfDeliveryPin`       | `GET /v3/shippings/{shippingId}/proofOfDelivery/pin`         | TEST_ID_REQUIRED | no   | sí        |
| `getLabels`                   | `GET /v3/shippings/labels`                                   | BLOCKED          | no   | sí        |
| `getWebhooksConfiguration`    | `GET /v3/webhooks-configuration`                             | BLOCKED          | no   | sí        |
| `setWebhooksConfiguration`    | `PUT /v3/webhooks-configuration`                             | BODY_FLAG        | sí   | no        |
| `deleteWebhooksConfiguration` | `DELETE /v3/webhooks-configuration`                          | BLOCKED          | sí   | no        |
| `updateDeliveryInstructions`  | `PUT /v3/shippings/{shippingId}/deliveryInstructions`        | TEST_ID_REQUIRED | sí   | no        |
| `getCallbacks`                | `GET /v3/shippings/{shippingId}/callbacks`                   | TEST_ID_REQUIRED | no   | sí        |
| (entrante) callback           | `POST <tu-url>` (la define `PUT /v3/webhooks-configuration`) | —                | —    | —         |

Notas del contrato: la cancelación solo funciona con el envío en `CONFIRMED` (en `IN_PROGRESS` hay que contactar a PedidosYa). Si no se envía `deliveryTime`, se asume «lo antes posible» y puede asignarse al día siguiente; un `deliveryTime` fuera del horario de la flota se rechaza con `INVALID_DELIVERY_TIME`. `requestBody` de crear/cotizar: `referenceId`, `items`, `waypoints` (obligatorios), `deliveryTime`, `isTest`, `notificationMail`, `requirements`.
