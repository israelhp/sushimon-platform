# Google Maps — selector de ubicación (solo Maps JavaScript API)

**Estado**: implementado (ADR-0039). Google Maps solo sirve para **ver el mapa y elegir un punto**; PedidosYa valida cobertura, distancias, tarifas y entregas.

## Alcance

- **Única API de Google habilitada: Maps JavaScript API.** Sin Places, Geocoding, Routes, Distance Matrix, Street View ni Geoapify. Sin autocompletado ni detección automática de direcciones.
- Ubicación actual con la **Geolocation API nativa del navegador** (gratuita; no usa ningún servicio de Google).
- El cliente escribe la dirección exacta y las referencias; el mapa solo aporta **latitud y longitud**.
- Disponibilidad primero: sin clave, con clave restringida o con Google caído, el cliente sigue con GPS, una dirección guardada o **coordenadas escritas a mano**. El pedido nunca depende de Google.

## Cómo funciona

| Pieza                                                               | Qué hace                                                                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `sushimon-web/src/features/location/LocationPicker.tsx`             | Selector (GPS + mapa con pin fijo al centro + coordenadas a mano). Independiente del proveedor: solo conoce la interfaz `MapViewProps`.        |
| `…/location/GoogleMapView.tsx`                                      | Implementación con `@vis.gl/react-google-maps`. Se descarga con `next/dynamic` solo al abrir el selector.                                      |
| `…/location/LocationField.tsx`                                      | Campo reutilizable (checkout, backoffice de sucursales). Monta el selector en la primera apertura y lo **conserva** (misma instancia de mapa). |
| `…/location/use-geolocation.ts`                                     | `navigator.geolocation` (permiso solo al pulsar el botón).                                                                                     |
| `…/location/use-pedidosya-coverage.ts`, `PedidosYaCoverageNote.tsx` | Consulta la cobertura de PedidosYa **solo con el punto confirmado**; otro punto o sucursal = otra consulta.                                    |
| API: `common/geo/coordinates.ts`                                    | Valida rango, par latitud/longitud y la caja de Guatemala; define `GPS \| MAP \| MANUAL`.                                                      |
| API: `delivery-coverage/pedidosya-coverage.adapter.ts`              | Adaptador real (solo TEST) de `POST /v3/estimates/coverage` con caché de 10 min por par de puntos (~11 m).                                     |

Flujo del cliente: dirección escrita → «Marcar ubicación en el mapa» (o GPS) → mover el mapa → **Confirmar ubicación** → el punto se guarda en el borrador del checkout (sessionStorage) → se consulta PedidosYa → al crear el pedido viaja `latitude`, `longitude` y `locationSource` en `deliveryAddress` (o se copian de la dirección guardada). **Mover el mapa no envía nada al servidor.**

La ubicación es **opcional** para completar un pedido: nunca bloquea el checkout.

### Origen de las coordenadas (`locationSource`)

`GPS` (Geolocation del navegador; la precisión solo se usa en pantalla y no se guarda) · `MAP` (pin movido y confirmado; si el cliente ajusta un punto de GPS pasa a `MAP`) · `MANUAL` (escritas a mano). `NULL` = sin dato. Migración `0027_location_source` (columna en `customer_addresses` y `order_addresses`).

## Optimización de costos y rendimiento

- El mapa **no se carga** en portada, catálogo ni carrito, ni al usar una dirección guardada que ya tiene coordenadas (solo se muestra el resumen). Recoger en sucursal ya no existe (ADR-0036).
- Carga diferida (`next/dynamic`, `ssr: false`): el código de Google va en un fragmento aparte (~48 KB) que no figura en los manifiestos de `/`, `/menu` ni `/checkout`. Verificado con `next build`.
- Una instancia por visita: `LocationField` oculta el selector al cerrarlo en lugar de destruirlo. Recentrar (GPS, coordenadas) usa `panTo`, no crea otro mapa. **No se cambia `mapId` ni `colorScheme` en caliente** (recrearía el mapa y sumaría otra carga).
- Sin peticiones durante el movimiento: el punto vive en estado local hasta «Confirmar».
- Sin Street View, tipo de mapa, pantalla completa, POI clicables ni marcadores avanzados (no requiere Map ID).
- Conexión lenta: si el proveedor no responde en 12 s se continúa con GPS/coordenadas, con botón «Reintentar mapa».
- Cobertura de PedidosYa: solo con punto confirmado, con caché de 10 min en el servidor y 5 min en el navegador, y limitada por `COVERAGE_CHECK_THROTTLE`.
- **Sin topes artificiales**: no hay contadores ni límites propios; el servicio sigue funcionando si se supera la cuota gratuita.

> En desarrollo, React StrictMode monta los componentes dos veces y puede contar una carga extra; en producción no ocurre. Pendiente de confirmar midiendo en la consola de Google Cloud (la documentación leída no lo precisa).

## Precios (verificar siempre en la página oficial; índice con fechas mixtas)

| Concepto                       | Dato                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| SKU facturable                 | **Dynamic Maps** (Maps JavaScript API), evento «Successful map load» (con o sin Map ID)              |
| Cuota gratuita                 | **10.000 cargas/mes** (cuota por SKU desde el 1-mar-2025; sustituyó al crédito de 200 USD)           |
| Precio después                 | **7,00 USD por 1.000** de la 10.001 a la 100.000; luego 5,60 y 4,20                                  |
| Qué cuenta como carga          | El constructor `google.maps.Map` (según la documentación de `@vis.gl/react-google-maps`)             |
| Zoom, arrastre, cambio de capa | Sin SKU propio documentado para la API JavaScript (la frase explícita aparece solo para SDK móviles) |
| Street View                    | SKU aparte (Dynamic Street View), solo si se instancia un panorama: **desactivado**                  |

Fuentes: [precios](https://developers.google.com/maps/billing-and-pricing/pricing), [detalle de SKU](https://developers.google.com/maps/billing-and-pricing/sku-details/maps.md.txt), [uso y facturación](https://developers.google.com/maps/documentation/javascript/usage-and-billing), [gestionar costos](https://developers.google.com/maps/billing-and-pricing/manage-costs).

**Estimación** (supuesto: ~100 pedidos/día, 1,0–1,5 cargas por pedido porque solo carga quien abre el selector; los clientes con dirección guardada con punto no cargan nada):

| Escenario                           | Cargas/mes   | Costo estimado                         |
| ----------------------------------- | ------------ | -------------------------------------- |
| Base (1,0 por pedido)               | ~3.000       | **0 USD** (dentro de la cuota)         |
| Alto (1,5 por pedido)               | ~4.500       | **0 USD**                              |
| Pico (3 por pedido o 5.000 pedidos) | 9.000–15.000 | 0 USD hasta 10.000; ~35 USD con 15.000 |

## Guía de configuración en Google Cloud

1. **Proyecto y facturación**: crear un proyecto de Google Cloud y vincular una cuenta de facturación (hace falta tarjeta aunque se use la cuota gratuita).
2. **Habilitar solo `Maps JavaScript API`** (APIs y servicios → Biblioteca). No habilitar Places, Geocoding, Routes ni Street View.
3. **Crear una clave de API** (Google Maps Platform → Credenciales) y **restringirla**:
   - _Restricciones de aplicación → Sitios web (referentes HTTP)_: incluir el esquema, p. ej. `https://tudominio.com/*` y `https://*.tudominio.com/*`; para desarrollo `http://localhost:3000/*`. El navegador suele quitar la ruta, así que no conviene depender de rutas completas.
   - _Restricciones de API → Restringir clave_: solo **Maps JavaScript API**.
   - Usar claves distintas para desarrollo y producción.
4. Copiar la clave a `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (variable pública; la protección es la restricción, no el secreto). `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` queda vacía.
5. **Alertas** (ver abajo). 6. Probar en una ventana nueva: el mapa debe cargar y, con clave mal restringida, el selector debe mostrar «No se pudo cargar el mapa» y seguir con GPS/coordenadas.

### Alertas de consumo: lo verificado y lo que no

- **Verificado** ([manage-costs](https://developers.google.com/maps/billing-and-pricing/manage-costs)): los _presupuestos_ de Cloud Billing miden **dinero** y sus alertas se disparan por porcentaje del presupuesto; **no** frenan el servicio («Setting a budget does not automatically cap»). No documentan alertas por porcentaje de la _cuota gratuita_.
- **No verificado** (la página de «quota alerts» no se pudo leer): una alerta nativa por 50/80/90/100 % de las 10.000 cargas gratuitas.
- **Propuesta (revisar en la consola)**:
  1. **Presupuesto en dinero** con umbrales 50 %, 80 %, 90 % y 100 % sobre un monto bajo (p. ej. 20 USD/mes): avisa cuando ya hay costos adicionales y no corta nada. Destinatarios: el administrador.
  2. **Alerta de uso en Cloud Monitoring** sobre la métrica de solicitudes de la API (`serviceruntime.googleapis.com/api/request_count`, filtrada por Maps JavaScript API; nombre exacto por confirmar en la consola) por **ritmo diario**: 10.000 cargas/mes ≈ 322/día → 50 % ≈ 161, 80 % ≈ 258, 90 % ≈ 290, 100 % ≈ 322 por día. Es una aproximación del consumo mensual.
  3. Revisar la gráfica de uso en _Google Maps Platform → Métricas_ una vez al mes.
- **No** se configuran límites de cuota diarios (Google los documenta como tope duro; el requisito del proyecto es no limitar a clientes legítimos).

## Términos y almacenamiento

- Los puntos se **eligen el cliente** (GPS del navegador o pin) y no son resultados de Geocoding/Places, que son los que Google restringe a 30 días de caché. Por eso se guardan en la dirección del cliente y en el snapshot del pedido. **Es una lectura del equipo, no una validación legal**: la página de términos no se pudo leer automáticamente; revisar https://cloud.google.com/maps-platform/terms antes de producción.
- Mantener visibles el logotipo y la atribución de Google en el mapa (los incluye la API por defecto).
- Las coordenadas son datos personales: la web pide permiso de ubicación solo al pulsar el botón, no se registran en logs ni en la auditoría, y la precisión del GPS no se persiste.

## Riesgos y limitaciones

- Sin la clave, o con ella restringida a otro dominio, no hay mapa (hay respaldo).
- La clave del navegador es visible: sin restricción por dominio otra persona podría gastar la cuota.
- No hay CSP completa en `next.config.ts` (TODO existente); al añadirla permitir `maps.googleapis.com`, `maps.gstatic.com` y `*.googleapis.com` (scripts, estilos, imágenes y conexiones).
- Los e2e de la web prohíben peticiones externas: el mapa solo carga bajo demanda, por lo que los flujos existentes no lo tocan; un e2e del selector necesitaría un doble del proveedor.
- Las sucursales y direcciones antiguas **no tienen coordenadas**: hay que registrarlas (backoffice → sucursales → «Elegir en el mapa») para poder verificar PedidosYa.
