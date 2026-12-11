-- 0027 · Origen de las coordenadas de entrega (selector de ubicación con Google Maps, solo para visualizar y elegir el punto).
-- AÑADE la columna `location_source` a app.customer_addresses y app.order_addresses para distinguir cómo se obtuvo el punto:
--   GPS    = Geolocation API del navegador (gratuita);
--   MAP    = el cliente movió el mapa y confirmó el punto;
--   MANUAL = coordenadas escritas a mano (respaldo si el mapa o el GPS fallan).
-- NULL = sin dato (filas anteriores a esta migración, o dirección sin coordenadas).
-- Aditiva y NO destructiva: solo ADD COLUMN IF NOT EXISTS y CHECK nuevos; no toca datos ni columnas existentes. Relanzable.
-- Requiere 0008 (customer_addresses) y 0018 (order_addresses). Falla con mensaje claro si falta alguna.
-- PROPUESTA: requiere aprobación humana antes de aplicarse a una base real (la BD compartida no está aislada por ramas).
--
-- Los CHECK se validan de inmediato: toda fila existente tiene location_source NULL y cumple ambos.
-- Las coordenadas siguen validándose en la API (rango y caja de Guatemala): la BD solo conserva el rango (0008/0018).
--
-- Reversión manual (sin pérdida de datos de la dirección): eliminar las dos restricciones y la columna location_source de cada
-- tabla (customer_addresses y order_addresses).

DO $$
BEGIN
    IF to_regclass('app.customer_addresses') IS NULL THEN
        RAISE EXCEPTION '0027: falta app.customer_addresses; aplicar antes 0008_customer_addresses.';
    END IF;
    IF to_regclass('app.order_addresses') IS NULL THEN
        RAISE EXCEPTION '0027: falta app.order_addresses; aplicar antes 0018_orders.';
    END IF;
END $$;

-- ------------------------------------------------------------------------------------------------
-- 1) app.customer_addresses
-- ------------------------------------------------------------------------------------------------
ALTER TABLE "app"."customer_addresses" ADD COLUMN IF NOT EXISTS "location_source" TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'app.customer_addresses'::regclass AND conname = 'customer_addresses_location_source_chk') THEN
        ALTER TABLE "app"."customer_addresses"
            ADD CONSTRAINT "customer_addresses_location_source_chk"
            CHECK ("location_source" IS NULL OR "location_source" IN ('GPS', 'MAP', 'MANUAL'));
    END IF;
    -- Un origen sin coordenadas no tiene sentido. (NULL en CHECK pasa: se compara con IS NULL explícito.)
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'app.customer_addresses'::regclass AND conname = 'customer_addresses_location_source_coords_chk') THEN
        ALTER TABLE "app"."customer_addresses"
            ADD CONSTRAINT "customer_addresses_location_source_coords_chk"
            CHECK ("location_source" IS NULL OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL));
    END IF;
END $$;

COMMENT ON COLUMN "app"."customer_addresses"."location_source" IS '0027. Origen de las coordenadas: GPS | MAP | MANUAL. NULL = sin dato (anterior a 0027 o sin coordenadas).';

-- ------------------------------------------------------------------------------------------------
-- 2) app.order_addresses (snapshot del pedido; se escribe una sola vez al crear el pedido)
-- ------------------------------------------------------------------------------------------------
ALTER TABLE "app"."order_addresses" ADD COLUMN IF NOT EXISTS "location_source" TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'app.order_addresses'::regclass AND conname = 'order_addresses_location_source_chk') THEN
        ALTER TABLE "app"."order_addresses"
            ADD CONSTRAINT "order_addresses_location_source_chk"
            CHECK ("location_source" IS NULL OR "location_source" IN ('GPS', 'MAP', 'MANUAL'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'app.order_addresses'::regclass AND conname = 'order_addresses_location_source_coords_chk') THEN
        ALTER TABLE "app"."order_addresses"
            ADD CONSTRAINT "order_addresses_location_source_coords_chk"
            CHECK ("location_source" IS NULL OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL));
    END IF;
END $$;

COMMENT ON COLUMN "app"."order_addresses"."location_source" IS '0027. Origen de las coordenadas del snapshot: GPS | MAP | MANUAL. NULL = sin dato.';
