-- 0028 · Un pedido cotizado por PedidosYa puede pasar a reparto propio al despacharlo.
-- Contexto: los pedidos nacen con el proveedor que cotizó la tarifa del cliente (con punto de entrega, siempre PEDIDOSYA). Si la sucursal
-- tiene el reparto propio habilitado (`branch_delivery_settings.own_delivery_zones_enabled`), el despachador elige: pedir un repartidor
-- de PedidosYa (TEST) o asignar un motorista propio. Una entrega propia exige `orders.delivery_provider = 'OWN'` (guarda de 0022), pero
-- el proveedor es inmutable (0018). Esta migración abre UNA excepción acotada y deja la tarifa y el total intactos.
--
-- Qué cambia:
--   1) `app.orders_immutable_fields()` (0018): `delivery_provider` solo puede pasar de PEDIDOSYA a OWN y solo si la transacción
--      hizo `app.allow_provider_switch = 'on'`. Todo lo demás sigue inmutable (id, número, sucursal, modalidad, importes, moneda, fecha).
--   2) `app.switch_order_to_own_delivery(uuid)`: ÚNICA vía para hacerlo. Fija el interruptor solo dentro de la sentencia, cambia el
--      proveedor únicamente si el pedido es DELIVERY, está aceptado/en preparación/listo y NO tiene un envío de PedidosYa vivo
--      (PENDING|ESTIMATED|CREATED), y devuelve true si cambió una fila. Si hay una entrega propia abierta, la guarda 0022 lo rechaza.
-- La sucursal con reparto propio habilitado se valida en la API (como el resto de reglas de despacho).
--
-- Aditiva en datos y NO destructiva: solo CREATE OR REPLACE de dos funciones; no toca filas ni columnas. Relanzable.
-- Requiere 0018 (orders), 0022 (deliveries) y 0026 (courier_shipments). Falla con mensaje claro si falta alguna.
-- PROPUESTA: requiere aprobación humana antes de aplicarse a una base real (la BD compartida no está aislada por ramas).
--
-- Reversión manual: DROP FUNCTION app.switch_order_to_own_delivery(uuid) y volver a crear app.orders_immutable_fields() con la
-- definición de 0018 (sin la excepción de proveedor).

DO $$
BEGIN
    IF to_regclass('app.orders') IS NULL THEN
        RAISE EXCEPTION '0028: falta app.orders; aplicar antes 0018_orders.';
    END IF;
    IF to_regclass('app.deliveries') IS NULL THEN
        RAISE EXCEPTION '0028: falta app.deliveries; aplicar antes 0022_own_deliveries.';
    END IF;
    IF to_regclass('app.courier_shipments') IS NULL THEN
        RAISE EXCEPTION '0028: falta app.courier_shipments; aplicar antes 0026_courier_shipments.';
    END IF;
END $$;

-- 1) Misma definición que 0018 salvo la cláusula del proveedor.
CREATE OR REPLACE FUNCTION "app"."orders_immutable_fields"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.order_number IS DISTINCT FROM OLD.order_number
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.fulfillment_type IS DISTINCT FROM OLD.fulfillment_type
       OR (NEW.delivery_provider IS DISTINCT FROM OLD.delivery_provider
           AND NOT (OLD.delivery_provider = 'PEDIDOSYA' AND NEW.delivery_provider = 'OWN'
                    AND current_setting('app.allow_provider_switch', true) = 'on'))
       OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.extras_total IS DISTINCT FROM OLD.extras_total
       OR NEW.discount_total IS DISTINCT FROM OLD.discount_total
       OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
       OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.placed_at IS DISTINCT FROM OLD.placed_at THEN
        RAISE EXCEPTION 'app.orders: id, order_number, sucursal, modalidad, proveedor, importes, moneda y placed_at son inmutables'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

-- 2) Única vía para el cambio PEDIDOSYA -> OWN.
CREATE OR REPLACE FUNCTION "app"."switch_order_to_own_delivery"(p_order_id uuid) RETURNS boolean
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $$
DECLARE
    v_rows integer;
BEGIN
    PERFORM set_config('app.allow_provider_switch', 'on', true);
    UPDATE app.orders o
       SET delivery_provider = 'OWN'
     WHERE o.id = p_order_id
       AND o.delivery_provider = 'PEDIDOSYA'
       AND o.fulfillment_type = 'DELIVERY'
       AND o.status IN ('accepted', 'preparing', 'ready')
       AND NOT EXISTS (SELECT 1 FROM app.courier_shipments c
                        WHERE c.order_id = o.id AND c.state IN ('PENDING', 'ESTIMATED', 'CREATED'));
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('app.allow_provider_switch', 'off', true);
    RETURN v_rows = 1;
END;
$$;

COMMENT ON FUNCTION "app"."switch_order_to_own_delivery"(uuid) IS '0028. Pasa un pedido DELIVERY de PEDIDOSYA a OWN (aceptado/en preparación/listo y sin envío de PedidosYa vivo). Única excepción a la inmutabilidad del proveedor; la tarifa no cambia.';

-- Privilegios: igual que 0018/0021/0022/0026 (solo vía API; nunca PUBLIC/anon/authenticated).
REVOKE ALL ON FUNCTION "app"."switch_order_to_own_delivery"(uuid) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON FUNCTION "app"."switch_order_to_own_delivery"(uuid) FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON FUNCTION "app"."switch_order_to_own_delivery"(uuid) FROM authenticated;
    END IF;
END $$;
