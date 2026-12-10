# ADR-0039 Selector de ubicación con Google Maps (solo Maps JavaScript API) y coordenadas de entrega

**Estado**: **propuesta** (2026-12-09, rama `feature/F29-pedidosya-courier-test`). Complementa ADR-0038 (PedidosYa solo TEST) y ADR-0036 (solo a domicilio).

**Contexto**: PedidosYa necesita coordenadas del punto de recogida y de entrega (con solo texto de dirección la geocodificación falló: `PICK_UP_OUT_OF_ZONE`). Hoy el pedido solo guarda texto y la cobertura propia es por municipio + zona. Se quiere obtener el punto sin usar APIs de pago por petición y sin que el pedido dependa de Google.

## Decisión

1. **D1 Solo Maps JavaScript API** para ver el mapa y elegir el punto. Sin Places, Geocoding, Routes, Street View ni autocompletado.
2. **D2 GPS gratuito del navegador** como primera opción; mapa con pin fijo al centro; coordenadas escritas como respaldo. El selector es independiente del proveedor (`MapViewProps`).
3. **D3 Origen del punto** (`locationSource` = `GPS | MAP | MANUAL`): columna nueva en `customer_addresses` y `order_addresses` (migración 0027, aditiva). Sin dato = `NULL`.
4. **D4 La API valida** pares, rango y una caja de Guatemala (`common/geo/coordinates.ts`) en direcciones, pedidos, cobertura y sucursales (en sucursales solo si el cambio toca coordenadas, para no bloquear editar otros campos).
5. **D5 Cobertura de PedidosYa solo con punto confirmado**: `POST /v1/delivery-coverage/check` acepta `latitude`/`longitude`; el adaptador real (solo TEST) llama a `POST /v3/estimates/coverage` con la sucursal como origen. `UNAVAILABLE` solo sale de una respuesta válida del proveedor; todo fallo es `UNKNOWN`. Caché de 10 min por par de puntos. Un punto o una sucursal distintos invalidan el resultado anterior. La web no calcula cobertura, distancias ni tarifas.
6. **D6 La ubicación es opcional**: nunca bloquea el checkout. La continuidad del negocio prima sobre el costo; no hay topes artificiales ni contadores propios.
7. **D7 Costos**: carga diferida, una instancia de mapa por visita, sin Street View, sin cambios de `mapId`/`colorScheme` en caliente; cuota gratuita de referencia 10.000 cargas/mes (Dynamic Maps).

## Consecuencias

- `OrderDeliveryAddressInput` y `CustomerAddress` ganan `latitude`, `longitude` y `locationSource` (cambio aditivo). `ProviderIntegrationStatus` suma `TEST` y `CoverageReason` suma `COORDINATES_REQUIRED` y `BRANCH_COORDINATES_MISSING`.
- La cotización de PedidosYa para el cliente (tarifa, moneda) **no** se activa aquí: `PEDIDOSYA` sigue sin ser seleccionable en el checkout (`CUSTOMER_FEE_UNDEFINED`) hasta decidir la política de proveedor y tarifa.
- Las sucursales y direcciones existentes no tienen coordenadas: hay que registrarlas.
- Pendiente de revisión legal: términos de almacenamiento de Google (ver `docs/integrations/google-maps/README.md`).
