# PedidosYa Courier — configuración

Variables (`sushimon-api/.env.example`, validadas con Zod al arrancar en `src/config/env.ts`):

| Variable                            | Valores / defecto                        | Nota                                                                        |
| ----------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------- |
| `PEDIDOSYA_ENABLED`                 | `true`\|`false` · `false`                | Booleano estricto. `true` exige token.                                      |
| `PEDIDOSYA_MODE`                    | solo `TEST`                              | Otro valor => la API no arranca. No existe MOCK ni producción.              |
| `PEDIDOSYA_BASE_URL`                | solo `https://courier-api.pedidosya.com` | Único origen del contrato oficial.                                          |
| `PEDIDOSYA_API_TOKEN`               | secreto                                  | Nunca en repo/logs/cliente.                                                 |
| `PEDIDOSYA_IS_TEST`                 | solo `true`                              |                                                                             |
| `PEDIDOSYA_ALLOW_PRODUCTION`        | solo `false`                             |                                                                             |
| `PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS` | `false` por defecto                      | Interruptor maestro de red. Exige `ENABLED=true` + token.                   |
| `PEDIDOSYA_TIMEOUT_MS`              | 1000–30000 · `10000`                     |                                                                             |
| `PEDIDOSYA_MAX_RETRIES`             | 0–3 · `2`                                | Solo lecturas.                                                              |
| `PEDIDOSYA_PACKAGE_VOLUME_CM3`      | 1–80840 · `8000`                         | Volumen del paquete agregado de un pedido (el contrato lo exige).           |
| `PEDIDOSYA_PACKAGE_WEIGHT_KG`       | 0.01–10 · `2`                            | Peso del paquete agregado (el contrato lo exige).                           |
| `PEDIDOSYA_PICKUP_CITY`             | texto · `Guatemala`                      | Ciudad de recogida (la sucursal no la guarda). Operación solo en Guatemala. |
| `PEDIDOSYA_COVERAGE_TIMEOUT_MS`     | 100–10000 · `3000`                       | Tope del orquestador de cobertura (F09).                                    |

Se retiraron `PEDIDOSYA_COVERAGE_ADAPTER` y `PEDIDOSYA_MOCK_SCENARIO` (ADR-0038).
