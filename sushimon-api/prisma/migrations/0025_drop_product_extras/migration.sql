-- 0025 · Se retira la función de EXTRAS / MODIFICADORES de producto (decisión del dueño: no se usará).
-- DESTRUCTIVA: borra las tablas app.order_item_modifiers, app.product_modifier_groups, app.modifiers y app.modifier_groups
-- con TODOS sus datos (incluidos los extras guardados en pedidos anteriores) y las funciones de tope de 0013.
-- PROPUESTA: requiere aprobación humana antes de aplicarse a una base real. Aplicarla DESPUÉS de desplegar la API que ya no lee
-- ni escribe extras (la API anterior consulta estas tablas en la ficha de producto, la cotización y los pedidos: fallaría).
-- No se puede revertir con SQL: respaldar antes si el historial de extras importa, por ejemplo
--   CREATE TABLE app_backup_modifiers AS SELECT * FROM app.modifiers;   (y lo mismo con las otras tres tablas).
--
-- Decisiones:
-- * Se CONSERVAN app.orders.extras_total y app.order_items.extras_per_unit (NOT NULL DEFAULT 0): forman parte de los CHECK de
--   importes (orders_money_chk, order_items_chk) y del trigger de inmutabilidad (orders_immutable_fields). La API ya no las
--   escribe (quedan en 0) ni las devuelve. Su retirada, si se quiere, es una migración aparte que reescriba esos CHECK/trigger.
-- * La eliminación de cada tabla con CASCADE retira también índices, restricciones, triggers (order_item_modifiers_immutable,
--   modifiers_limit_trg, product_modifier_groups_limit_trg) y las políticas RLS de cada tabla.
-- * Relanzable: IF EXISTS en todo. Orden: hijas antes que padres.

DO $$
DECLARE
    v_table text;
    v_n bigint;
BEGIN
    FOREACH v_table IN ARRAY ARRAY['order_item_modifiers', 'product_modifier_groups', 'modifiers', 'modifier_groups'] LOOP
        IF to_regclass(format('app.%I', v_table)) IS NOT NULL THEN
            EXECUTE format('SELECT count(*) FROM app.%I', v_table) INTO v_n;
            RAISE NOTICE '0025: se borra app.% (% filas)', v_table, v_n;
        END IF;
    END LOOP;
END $$;

DROP TABLE IF EXISTS "app"."order_item_modifiers" CASCADE;
DROP TABLE IF EXISTS "app"."product_modifier_groups" CASCADE;
DROP TABLE IF EXISTS "app"."modifiers" CASCADE;
DROP TABLE IF EXISTS "app"."modifier_groups" CASCADE;

DROP FUNCTION IF EXISTS "app"."modifiers_enforce_limit"();
DROP FUNCTION IF EXISTS "app"."product_modifier_groups_enforce_limit"();
