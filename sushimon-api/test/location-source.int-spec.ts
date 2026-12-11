import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { PrismaService } from '../src/database/prisma.service.js';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { validateEnv, type Env } from '../src/config/env.js';
import { cleanupTestData, ensureAuthStub, TEST_URL, withClient } from './support/db.js';

/**
 * Migración 0027 (`location_source`) contra PostgreSQL REAL (DATABASE_URL_TEST). NO aplica migraciones: exige que la 0027 ya esté
 * aplicada (existe `order_addresses.location_source`); si no, se omite con aviso. Datos de prueba propios, limpiados al final.
 */
const url = TEST_URL;
const ready = url
  ? await withClient(url, async (c) => {
      const r = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_schema = 'app' AND column_name = 'location_source'
            AND table_name IN ('customer_addresses', 'order_addresses')`,
      );
      return (r.rows[0]?.n ?? 0) === 2;
    }).catch(() => false)
  : false;
if (url && !ready) {
  console.warn(
    '[location-source.int-spec] OMITIDA: falta location_source en DATABASE_URL_TEST (migración 0027 sin aplicar). El SQL de la 0027 NO se probó contra PostgreSQL real.',
  );
}

describe.skipIf(!url || !ready)('location_source (0027) contra PostgreSQL real', () => {
  const run = randomUUID().slice(0, 8);
  let prisma: PrismaService;
  let branchId = '';
  const branchIds = new Set<string>();
  let orderSeq = 0;

  const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
    withClient(url as string, (c) => c.query<T>(sql, params)).then((r) => r.rows);

  /**
   * Pedido DELIVERY mínimo + su dirección en UNA transacción: la BD exige la fila de `order_addresses` al confirmar
   * (trigger diferido 0018), así que el pedido no puede existir sin ella. Devuelve el SQLSTATE si algo se rechaza (la
   * transacción se revierte entera) o `null` si se confirmó.
   */
  const placeOrder = async (orderId: string, cols = '', values = ''): Promise<string | null> => {
    orderSeq += 1;
    try {
      await withClient(url as string, async (c) => {
        await c.query('BEGIN');
        try {
          await c.query(
            `INSERT INTO app.orders (id, branch_id, customer_name, customer_phone, fulfillment_type, delivery_provider, status, subtotal, total, payment_method_preference)
             VALUES ($1, $2, 'LS-PRUEBA', $3, 'DELIVERY', 'OWN', 'accepted', 100, 100, NULL)`,
            [orderId, branchId, `+5025${String(5000000 + orderSeq).padStart(7, '0')}`.slice(0, 12)],
          );
          await c.query(
            `INSERT INTO app.order_items (order_id, line_no, product_name, quantity, unit_price) VALUES ($1, 1, 'Roll', 2, 50)`,
            [orderId],
          );
          await c.query(
            `INSERT INTO app.order_status_history (order_id, old_status, new_status, changed_at) VALUES ($1, NULL, 'pending', now())`,
            [orderId],
          );
          await c.query(
            `INSERT INTO app.order_addresses (order_id, municipality_name, zone, address_line${cols})
             VALUES ($1, 'Mixco', 'Zona 1', $2${values})`,
            [orderId, `5a avenida ${run}`],
          );
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        }
      });
      return null;
    } catch (e) {
      return (e as { code?: string }).code ?? 'sin-codigo';
    }
  };

  beforeAll(async () => {
    vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await withClient(url as string, ensureAuthStub);
    prisma = new PrismaService(
      new ConfigService<Env, true>(
        validateEnv({ DATABASE_URL: url, DB_POOL_MAX: '4', NODE_ENV: 'test' }),
      ),
    );
    const b = await prisma.branch.create({
      data: { code: `ls-${run}`, name: `Sucursal ${run}`, address: '6a calle' },
    });
    branchIds.add(b.id);
    branchId = b.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (!prisma) return;
    if (ready && url) {
      await withClient(url, async (c) => {
        const ids = (
          await c.query<{ id: string }>(
            'SELECT id FROM app.orders WHERE branch_id = ANY($1::uuid[])',
            [[...branchIds]],
          )
        ).rows.map((r) => r.id);
        await c.query('BEGIN');
        try {
          await c.query("SET LOCAL app.allow_order_cleanup = 'on'");
          await c.query("SET LOCAL app.allow_audit_cleanup = 'on'");
          for (const t of ['order_status_history', 'order_addresses', 'order_items']) {
            await c.query(`DELETE FROM app.${t} WHERE order_id = ANY($1::uuid[])`, [ids]);
          }
          await c.query('DELETE FROM app.order_access_tokens WHERE order_id = ANY($1::uuid[])', [
            ids,
          ]);
          await c.query('DELETE FROM app.orders WHERE id = ANY($1::uuid[])', [ids]);
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        }
      });
    }
    await prisma.$disconnect();
    if (ready && url) await cleanupTestData(url, { authUserIds: [], branchIds });
  });

  it('order_addresses: acepta GPS, MAP y MANUAL con coordenadas, y el origen NULL', async () => {
    for (const src of ['GPS', 'MAP', 'MANUAL']) {
      const o = randomUUID();
      expect(
        await placeOrder(
          o,
          ', latitude, longitude, location_source',
          `, 14.6349, -90.5069, '${src}'`,
        ),
        src,
      ).toBeNull();
      const [row] = await q<{ location_source: string }>(
        'SELECT location_source FROM app.order_addresses WHERE order_id = $1',
        [o],
      );
      expect(row?.location_source).toBe(src);
    }
    // coordenadas sin origen (dato antiguo)
    expect(await placeOrder(randomUUID(), ', latitude, longitude', ', 14.6, -90.5')).toBeNull();
    // sin coordenadas
    expect(await placeOrder(randomUUID())).toBeNull();
  });

  it('order_addresses: un origen desconocido (23514) o sin coordenadas (23514) se rechaza', async () => {
    expect(
      await placeOrder(
        randomUUID(),
        ', latitude, longitude, location_source',
        ", 14.6, -90.5, 'GEOCODE'",
      ),
    ).toBe('23514');
    expect(await placeOrder(randomUUID(), ', location_source', ", 'GPS'")).toBe('23514');
    expect(
      await placeOrder(
        randomUUID(),
        ', latitude, longitude, location_source',
        ", NULL, NULL, 'MAP'",
      ),
    ).toBe('23514');
  });

  it('customer_addresses: existen las dos restricciones y la columna admite NULL', async () => {
    const defs = await q<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'app.customer_addresses'::regclass AND conname LIKE 'customer_addresses_location_source%'`,
    );
    expect(defs.map((d) => d.conname).sort()).toEqual([
      'customer_addresses_location_source_chk',
      'customer_addresses_location_source_coords_chk',
    ]);
    expect(
      defs.find((d) => d.conname.endsWith('_chk') && !d.conname.includes('coords'))?.def,
    ).toMatch(/GPS.*MAP.*MANUAL/);
    const [col] = await q<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema='app' AND table_name='customer_addresses' AND column_name='location_source'`,
    );
    expect(col?.is_nullable).toBe('YES');
  });

  it('la API lee el origen guardado (Prisma)', async () => {
    const o = randomUUID();
    expect(
      await placeOrder(o, ', latitude, longitude, location_source', ", 14.6349, -90.5069, 'MAP'"),
    ).toBeNull();
    const row = await prisma.orderAddress.findUnique({ where: { orderId: o } });
    expect(row?.locationSource).toBe('MAP');
  });
});
