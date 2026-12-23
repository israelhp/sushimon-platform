# PedidosYa Courier — seguridad y política TEST ONLY

> **Regla permanente**: toda integración con PedidosYa se mantiene **exclusivamente en modalidad TEST** hasta que el propietario del proyecto autorice expresamente una implementación para producción. Ver ADR-0038.

## Prohibido (el código lo impide antes de llegar a PedidosYa)

- Enviar `isTest: false`, o cualquier valor distinto de `true`. Si el campo falta, el cliente lo fija en `true`.
- Crear/cancelar envíos, cobros o repartidores reales; usar datos reales de clientes; afectar la operación de una sucursal. **Única excepción autorizada (ADR-0038, adenda 2026-12-14):** la cotización por punto (`estimateShipping`, solo TEST) envía la dirección, las coordenadas y el nombre y teléfono del destinatario que ingresó el cliente.
- Habilitar un modo de producción o un modo MOCK: `PEDIDOSYA_MODE` solo admite `TEST`, `PEDIDOSYA_IS_TEST` solo `true`, `PEDIDOSYA_ALLOW_PRODUCTION` solo `false`. Otro valor => **la API no arranca**.
- Apuntar a otro host: `PEDIDOSYA_BASE_URL` solo admite `https://courier-api.pedidosya.com` (sin ruta, puerto ni credenciales).
- Operar sobre ids cuya procedencia TEST no esté verificada.

## Hallazgo clave (v3.json)

El contrato solo declara el servidor de **producción**; no hay sandbox. `isTest` es la única barrera. Por eso la clasificación por operación (`src/pedidosya/pedidosya-operations.ts`) es la fuente de verdad de qué puede ejecutarse:

| Clase              | Operaciones                                                                                                                                 | Regla                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `BODY_FLAG`        | `POST /v3/shippings/estimates`, `POST /v3/shippings`, `PUT /v3/webhooks-configuration`                                                      | `isTest` forzado a `true`; respuesta de creación debe traer `isTest: true` o se descarta |
| `TEST_ID_REQUIRED` | `confirm`, `cancel`, `GET /shippings/{id}`, `tracking`, `proofOfDelivery` (+`/pin`), `callbacks`, `deliveryInstructions`                    | El id debe estar registrado como TEST verificado                                         |
| `RESPONSE_FILTER`  | `GET /v3/shippings` (lista)                                                                                                                 | Solo se devuelven elementos con `isTest: true`                                           |
| `OWNER_AUTHORIZED` | `POST /v3/estimates/coverage`, `GET /v3/schedules`, `GET /v3/working-zones` (consultas puras, autorizadas por el propietario el 2026-12-09) | Sin `isTest` (no lo admite); solo consultas que no mutan; sujeta al interruptor maestro  |
| `BLOCKED`          | `GET /v3/shippings/labels`, `GET`/`DELETE /v3/webhooks-configuration`                                                                       | No se pueden marcar como TEST: bloqueadas hasta autorización expresa por operación       |

Si una respuesta de creación **no** confirma `isTest: true`, se lanza `RESPONSE_NOT_TEST`: podría haberse creado un envío real y debe tratarse como incidente (avisar al propietario y contactar a PedidosYa con el código de confirmación).

## Reintentos e idempotencia

El contrato no documenta idempotencia. Crear, confirmar, cancelar y modificar se intentan **una sola vez**; solo las lecturas se reintentan (backoff exponencial acotado por `PEDIDOSYA_MAX_RETRIES`). Prevención de duplicados: `referenceId` determinista `SMT-<pedido>-<intento>` (el prefijo `SMT` marca el envío como de prueba), reserva del envío en BD **antes** de llamar (`reference_id` único y un solo envío activo por pedido): si el índice salta, no se llama a PedidosYa.

## Defensa en BD (migración 0026)

`courier_shipments.is_test` solo admite `true` (CHECK) y un id del proveedor solo existe en la tabla si su respuesta traía `isTest: true`; por eso la tabla es el registro de procedencia TEST. Si la BD no responde, el registro falla cerrado (id no verificado). Cada operación, incluso las bloqueadas por guardas, queda en `courier_operation_log` (solo-añadir, sin cuerpos ni PII).

## Secretos

`PEDIDOSYA_API_TOKEN` solo en `.env` local o gestor de secretos; nunca en repo, logs, respuestas ni cliente. El cliente no registra cabeceras ni cuerpos, y los errores solo llevan códigos propios (nunca texto del proveedor). Se desconoce si el token solo permite TEST: **verificarlo con PedidosYa antes de activar `PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS`**.

## Webhooks

El contrato no define firma: la protección es la `authorizationKey` configurada en `PUT /v3/webhooks-configuration` (configuración TEST separada con `isTest: true`). El receptor (fase siguiente) la verificará en tiempo constante, responderá 200, tolerará duplicados y desorden (PedidosYa reintenta una vez a los 10 min, sin orden garantizado) y auditará cada evento.

## Procedimiento antes de CUALQUIER llamada externa

1. Endpoint y método. 2. Datos enviados (ficticios). 3. Propiedad TEST (`isTest`/id verificado). 4. Efectos posibles. 5. Validaciones de seguridad. 6. Confirmar que no afecta al negocio. 7. **Autorización explícita del desarrollador.** Ante duda de si algo puede generar un envío real: detener e informar.
