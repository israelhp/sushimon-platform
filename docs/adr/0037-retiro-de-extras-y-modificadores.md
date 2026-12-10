# ADR-0037 Se retira la función de extras (modificadores de producto)

**Estado**: **propuesta** (2026-11-29, rama `feature/remove-product-extras`). Reemplaza ADR-0018 (modificadores de producto) y, en lo que mencionan extras, ADR-0025, ADR-0026, ADR-0029 y ADR-0030. Migración **0025_drop_product_extras** propuesta (DESTRUCTIVA, sin aplicar).

**Contexto**: el dueño decidió que la función de extras (grupos de modificadores con opciones de precio adicional, F12) «no se va a utilizar tanto» y pidió quitarla por completo, incluidas las tablas. Antes de este cambio existían: backoffice «Extras» (`/backoffice/modificadores`), selector de extras en la ficha de producto, líneas del carrito con selecciones, cotización de checkout con extras (`extrasPerUnit`, `extrasTotal`, `modifiers`), snapshots de pedido (`order_item_modifiers`), recibo, seguimiento y «Volver a pedir» (`NEEDS_CONFIGURATION`).

## Decisión

1. **D1 Se retira todo el código de extras** en la API (`src/modifiers`), el contrato (rutas `/v1/admin/modifier-groups`, `/v1/admin/modifiers`, `/v1/admin/products/{id}/modifiers|modifier-groups`, `modifierGroups` de la ficha pública, `selections` de la línea de carrito, `modifiers`/`extrasPerUnit`/`extrasTotal` de cotización, pedido y recibo) y la web (pantalla del backoffice, selector de la ficha, carrito, checkout, recibo, seguimiento, mocks y pruebas).
2. **D2 Cambio rompiente aceptado, sin `/v2`**: igual que ADR-0030 y ADR-0036, estas features no tienen consumidores externos en producción. Enviar `selections` en una línea de cotización o creación => 400 (lista blanca). Los estados de línea `MODIFIER_INVALID` y `OPTION_UNAVAILABLE` y el estado de «Volver a pedir» `NEEDS_CONFIGURATION` desaparecen, igual que los códigos `OPTION_*`, `GROUP_RULE_CHANGED` y `REQUIRED_SELECTION_MISSING`.
3. **D3 Migración 0025 (destructiva)**: elimina `app.order_item_modifiers`, `app.product_modifier_groups`, `app.modifiers` y `app.modifier_groups` (con sus triggers y funciones de tope). **Se pierde el historial de extras de pedidos anteriores.** La migración es una PROPUESTA: la aplica el dueño, DESPUÉS de desplegar la API que ya no lee ni escribe extras (la API anterior consulta esas tablas). Se recomienda un respaldo previo.
4. **D4 Se conservan** `orders.extras_total` y `order_items.extras_per_unit` (`NOT NULL DEFAULT 0`): forman parte de los CHECK de importes y del trigger de inmutabilidad de `orders`. La API ya no las escribe (quedan en 0) ni las devuelve. Su retiro, si se quiere, es una migración aparte que reescriba esos CHECK y el trigger. Para los pedidos antiguos con extras, el desglose por línea ya no los suma (el total del pedido sigue siendo el persistido).
5. **D5 Carritos guardados**: una línea del carrito local (`monsushi-cart-v2`) con selecciones de extras se descarta al leerla (aviso de «líneas descartadas»); no se puede honrar sin la función.
6. **D6 El DBML** (`docs/references/monsushi_dbdiagram.dbml`, inmutable) sigue modelando los modificadores: es una desviación documentada en `docs/database/README.md`.

## Consecuencias

- «Volver a pedir» solo añade líneas `AVAILABLE` (producto y cantidad); ya no hay estado intermedio de «necesita configurar».
- La ficha de producto agrega directo (cantidad y observaciones); la tarjeta del menú agrega 1 unidad sin consultar la ficha.
- Orden de despliegue: API nueva → migración 0025 → web.
