-- 0026 · F29 PedidosYa Courier — SOLO TEST (ADR-0038). CREA app.courier_shipments (envíos/cotizaciones solicitados al proveedor y su
-- procedencia TEST) y app.courier_operation_log (registro SOLO-AÑADIR de cada operación hacia PedidosYa, sin cuerpos ni PII).
-- Aditiva y NO destructiva: solo CREATE (tablas, funciones, triggers, índices, comentarios) y ENABLE RLS/REVOKE sobre objetos NUEVOS.
-- No toca datos ni columnas existentes. Relanzable (IF NOT EXISTS, CREATE OR REPLACE, triggers guardados por catálogo).
-- Requiere 0018 (orders) y 0004 (patrón de limpieza de pruebas). Falla con mensaje claro si falta.
-- PROPUESTA: requiere aprobación humana antes de aplicarse a una base real (la BD compartida no está aislada por ramas).
--
-- Política TEST ONLY a nivel de BD: `is_test` es NOT NULL y `courier_shipments_test_only_chk` (is_test = true) impide guardar
-- jamás un envío que no sea de prueba. Un id (estimate_id / external_shipping_id) figura en esta tabla SOLO si la respuesta de
-- PedidosYa que lo originó traía `isTest: true` (lo verifica el cliente antes de persistir): así la tabla ES el registro de
-- procedencia TEST que consulta el cliente antes de operar sobre un envío existente.
--
-- Prevención de duplicados: reference_id UNIQUE (determinista por pedido e intento) y un índice único PARCIAL «un envío activo por
-- pedido». Los ids del proveedor son UNIQUE; una vez establecidos son inmutables (trigger).
--
-- Reversión manual (destructiva; solo si no hay envíos que conservar; aprobación humana): eliminar primero la tabla
-- courier_operation_log, después courier_shipments y por último las funciones courier_shipments_guard() y
-- courier_operation_log_append_only().
--
-- Excepción de limpieza (precedente 0004/0018/0019/0021/0022): UPDATE/borrado sobre courier_operation_log, y borrado sobre
-- courier_shipments, se permiten SOLO si la transacción hizo `SET LOCAL app.allow_order_cleanup = 'on'`. La API nunca lo hace.

DO $$
BEGIN
    IF to_regclass('app.orders') IS NULL THEN
        RAISE EXCEPTION '0026: falta app.orders; aplicar antes 0018_orders.';
    END IF;
END $$;

-- ------------------------------------------------------------------------------------------------
-- 1) app.courier_shipments
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "app"."courier_shipments" (
    "id"                   UUID        NOT NULL DEFAULT gen_random_uuid(),
    "order_id"             UUID        NOT NULL,
    "provider"             TEXT        NOT NULL DEFAULT 'PEDIDOSYA',
    "is_test"              BOOLEAN     NOT NULL DEFAULT true,
    "reference_id"         TEXT        NOT NULL,
    -- Estado INTERNO (no es un estado del proveedor): PENDING (reservado, aún sin respuesta) | ESTIMATED | CREATED | CANCELLED | FAILED.
    "state"                TEXT        NOT NULL DEFAULT 'PENDING',
    "estimate_id"          TEXT,
    "external_shipping_id" TEXT,
    "confirmation_code"    TEXT,
    -- Texto del estado devuelto por el proveedor, tal cual (no se interpreta ni se inventa un catálogo).
    "provider_status"      TEXT,
    -- Código PROPIO del último error (PedidosYaErrorCode); nunca texto del proveedor.
    "last_error_code"      TEXT,
    -- staff_users.id SIN FK (criterio de audit_events).
    "created_by"           UUID,
    "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "courier_shipments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "courier_shipments_order_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "courier_shipments_provider_chk" CHECK ("provider" = 'PEDIDOSYA'),
    CONSTRAINT "courier_shipments_test_only_chk" CHECK ("is_test" = true),
    CONSTRAINT "courier_shipments_state_chk" CHECK ("state" IN ('PENDING', 'ESTIMATED', 'CREATED', 'CANCELLED', 'FAILED')),
    CONSTRAINT "courier_shipments_reference_chk" CHECK (length(btrim("reference_id")) BETWEEN 1 AND 100),
    -- CREATED exige el id del envío; ESTIMATED exige el id de la cotización.
    CONSTRAINT "courier_shipments_created_chk" CHECK ("state" <> 'CREATED' OR "external_shipping_id" IS NOT NULL),
    CONSTRAINT "courier_shipments_estimated_chk" CHECK ("state" <> 'ESTIMATED' OR "estimate_id" IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS "courier_shipments_reference_id_key" ON "app"."courier_shipments" ("reference_id");
CREATE UNIQUE INDEX IF NOT EXISTS "courier_shipments_estimate_id_key" ON "app"."courier_shipments" ("estimate_id") WHERE "estimate_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "courier_shipments_external_shipping_id_key" ON "app"."courier_shipments" ("external_shipping_id") WHERE "external_shipping_id" IS NOT NULL;
-- Un solo envío ACTIVO por pedido (evita duplicados); tras CANCELLED/FAILED se puede crear otro con otro reference_id.
CREATE UNIQUE INDEX IF NOT EXISTS "courier_shipments_one_active_per_order_idx" ON "app"."courier_shipments" ("order_id") WHERE "state" IN ('PENDING', 'ESTIMATED', 'CREATED');
CREATE INDEX IF NOT EXISTS "courier_shipments_order_idx" ON "app"."courier_shipments" ("order_id", "created_at" DESC);

COMMENT ON TABLE "app"."courier_shipments" IS 'F29 (0026, ADR-0038). Envíos de PedidosYa Courier SOLO TEST: is_test = true por CHECK. Un id aquí = procedencia TEST verificada.';

CREATE OR REPLACE FUNCTION "app"."courier_shipments_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    v_provider TEXT;
    v_fulfillment TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF current_setting('app.allow_order_cleanup', true) = 'on' THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'courier_shipments: no se borran envíos (registro de auditoría)' USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- El pedido debe ser a domicilio con proveedor PEDIDOSYA (los de reparto propio no generan envíos de PedidosYa).
        SELECT o."delivery_provider", o."fulfillment_type" INTO v_provider, v_fulfillment
          FROM "app"."orders" o WHERE o."id" = NEW."order_id" FOR SHARE;
        IF v_fulfillment IS DISTINCT FROM 'DELIVERY' OR v_provider IS DISTINCT FROM 'PEDIDOSYA' THEN
            RAISE EXCEPTION 'courier_shipments: el pedido no es DELIVERY con proveedor PEDIDOSYA' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: identidad inmutable; los ids del proveedor, una vez establecidos, no cambian.
    IF NEW."order_id" <> OLD."order_id" OR NEW."reference_id" <> OLD."reference_id"
       OR NEW."provider" <> OLD."provider" OR NEW."is_test" <> OLD."is_test" OR NEW."created_at" <> OLD."created_at" THEN
        RAISE EXCEPTION 'courier_shipments: order_id, reference_id, provider, is_test y created_at son inmutables' USING ERRCODE = '23514';
    END IF;
    IF OLD."estimate_id" IS NOT NULL AND NEW."estimate_id" IS DISTINCT FROM OLD."estimate_id" THEN
        RAISE EXCEPTION 'courier_shipments: estimate_id es inmutable una vez establecido' USING ERRCODE = '23514';
    END IF;
    IF OLD."external_shipping_id" IS NOT NULL AND NEW."external_shipping_id" IS DISTINCT FROM OLD."external_shipping_id" THEN
        RAISE EXCEPTION 'courier_shipments: external_shipping_id es inmutable una vez establecido' USING ERRCODE = '23514';
    END IF;
    -- Estados terminales: no se reabren.
    IF OLD."state" IN ('CANCELLED', 'FAILED') AND NEW."state" <> OLD."state" THEN
        RAISE EXCEPTION 'courier_shipments: un envío % no se reabre', OLD."state" USING ERRCODE = '23514';
    END IF;
    NEW."updated_at" := now();
    RETURN NEW;
END
$fn$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname = 'courier_shipments_guard' AND tgrelid = 'app.courier_shipments'::regclass) THEN
        CREATE TRIGGER "courier_shipments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "app"."courier_shipments"
            FOR EACH ROW EXECUTE FUNCTION "app"."courier_shipments_guard"();
    END IF;
END $$;

-- ------------------------------------------------------------------------------------------------
-- 2) app.courier_operation_log (SOLO-AÑADIR). Cada operación hacia PedidosYa, también las bloqueadas por las guardas.
--    Sin cuerpos, cabeceras ni datos personales: solo operación, resultado (OK o código propio) y estado HTTP.
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "app"."courier_operation_log" (
    "id"          UUID        NOT NULL DEFAULT gen_random_uuid(),
    "shipment_id" UUID,
    "operation"   TEXT        NOT NULL,
    "outcome"     TEXT        NOT NULL,
    "http_status" INTEGER,
    -- staff_users.id SIN FK; NULL = sistema (webhook, tarea).
    "actor_id"    UUID,
    "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "courier_operation_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "courier_operation_log_shipment_fk" FOREIGN KEY ("shipment_id") REFERENCES "app"."courier_shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "courier_operation_log_operation_chk" CHECK (length("operation") BETWEEN 1 AND 60),
    CONSTRAINT "courier_operation_log_outcome_chk" CHECK (length("outcome") BETWEEN 1 AND 60),
    CONSTRAINT "courier_operation_log_http_chk" CHECK ("http_status" IS NULL OR "http_status" BETWEEN 100 AND 599)
);

CREATE INDEX IF NOT EXISTS "courier_operation_log_shipment_idx" ON "app"."courier_operation_log" ("shipment_id", "created_at" DESC) WHERE "shipment_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "courier_operation_log_created_idx" ON "app"."courier_operation_log" ("created_at" DESC);

COMMENT ON TABLE "app"."courier_operation_log" IS 'F29 (0026). Registro SOLO-AÑADIR de operaciones hacia PedidosYa (incluye las bloqueadas por guardas). Sin payload ni PII.';

CREATE OR REPLACE FUNCTION "app"."courier_operation_log_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $fn$
BEGIN
    IF current_setting('app.allow_order_cleanup', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'courier_operation_log es solo-añadir (% rechazado)', TG_OP USING ERRCODE = '23514';
END
$fn$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname = 'courier_operation_log_append_only' AND tgrelid = 'app.courier_operation_log'::regclass) THEN
        CREATE TRIGGER "courier_operation_log_append_only" BEFORE UPDATE OR DELETE ON "app"."courier_operation_log"
            FOR EACH ROW EXECUTE FUNCTION "app"."courier_operation_log_append_only"();
    END IF;
END $$;

-- ------------------------------------------------------------------------------------------------
-- 3) Privilegios: igual que 0018/0021/0022 (RLS sin políticas + REVOKE a PUBLIC/anon/authenticated). Solo vía API.
-- ------------------------------------------------------------------------------------------------
ALTER TABLE "app"."courier_shipments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."courier_operation_log" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON "app"."courier_shipments" FROM PUBLIC;
REVOKE ALL ON "app"."courier_operation_log" FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."courier_shipments_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."courier_operation_log_append_only"() FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "app"."courier_shipments" FROM anon;
        REVOKE ALL ON "app"."courier_operation_log" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "app"."courier_shipments" FROM authenticated;
        REVOKE ALL ON "app"."courier_operation_log" FROM authenticated;
    END IF;
END $$;
