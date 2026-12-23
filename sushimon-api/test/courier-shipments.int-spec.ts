import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { validateEnv, type Env } from '../src/config/env.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { DbTestIdRegistry } from '../src/pedidosya/courier-persistence.adapters.js';
import { CourierShipmentsRepository } from '../src/pedidosya/courier-shipments.repository.js';
import { CourierShipmentsService } from '../src/pedidosya/courier-shipments.service.js';
import type { PedidosYaClient } from '../src/pedidosya/pedidosya.client.js';
import type { PedidosYaConfig } from '../src/pedidosya/pedidosya.config.js';
import { cleanupTestData, ensureAuthStub, TEST_URL, withClient } from './support/db.js';

/**
 * F29 / migración 0026 contra PostgreSQL REAL (DATABASE_URL_TEST). NO aplica migraciones: exige que la 0026 ya esté aplicada
 * (existen `app.courier_shipments` y `app.courier_operation_log`); si no, se omite con aviso. NO hay red hacia PedidosYa: el
 * cliente es un doble de prueba. Datos de prueba: sucursales y pedidos propios, limpiados al final.
 */
const url = TEST_URL;
const ready = url
  ? await withClient(url, async (c) => {
      const r = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM unnest(ARRAY['app.courier_shipments','app.courier_operation_log','app.orders','app.order_addresses']) t
          WHERE to_regclass(t) IS NOT NULL`,
      );
      return (r.rows[0]?.n ?? 0) === 4;
    }).catch(() => false)
  : false;
if (url && !ready) {
  console.warn(
    '[courier-shipments.int-spec] OMITIDA: app.courier_shipments no existe en DATABASE_URL_TEST (migración 0026 sin aplicar). El SQL de F29 NO se probó contra PostgreSQL real.',
  );
}

const sqlState = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

describe.skipIf(!url || !ready)(
  'Envíos PedidosYa (solo TEST) contra PostgreSQL real (F29, 0026)',
  () => {
    const run = randomUUID().slice(0, 8);
    let prisma: PrismaService;
    let repo: CourierShipmentsRepository;
    let branchId = '';
    let orderSeq = 0;
    const branchIds = new Set<string>();

    const q = <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
      withClient(url as string, (c) => c.query<T>(sql, params)).then((r) => r.rows);
    /** Ejecuta SQL y devuelve el SQLSTATE del error (o null si no falló). */
    const state = async (sql: string, params: unknown[] = []): Promise<string | null> => {
      try {
        await q(sql, params);
        return null;
      } catch (e) {
        return sqlState(e) ?? 'sin-codigo';
      }
    };

    const seedOrder = async (provider: 'OWN' | 'PEDIDOSYA' = 'PEDIDOSYA'): Promise<string> => {
      const id = randomUUID();
      orderSeq += 1;
      await withClient(url as string, async (c) => {
        await c.query('BEGIN');
        try {
          await c.query(
            `INSERT INTO app.orders (id, branch_id, customer_name, customer_phone, customer_email, fulfillment_type,
                                   delivery_provider, status, subtotal, total, payment_method_preference)
           VALUES ($1, $2, 'CLIENTE-SECRETO', $3, 'pii@example.com', 'DELIVERY', $4, 'accepted', 100, 100, NULL)`,
            [
              id,
              branchId,
              `+5025${String(6000000 + orderSeq).padStart(7, '0')}`.slice(0, 12),
              provider,
            ],
          );
          await c.query(
            `INSERT INTO app.order_addresses (order_id, municipality_name, zone, address_line)
           VALUES ($1, 'Mixco', 'Zona 1', $2)`,
            [id, `5a avenida ${run}`],
          );
          await c.query(
            `INSERT INTO app.order_items (order_id, line_no, product_name, quantity, unit_price) VALUES ($1, 1, 'Roll', 2, 50)`,
            [id],
          );
          await c.query(
            `INSERT INTO app.order_status_history (order_id, old_status, new_status, changed_at) VALUES ($1, NULL, 'pending', now())`,
            [id],
          );
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        }
      });
      return id;
    };
    const insertShipment = (orderId: string, ref: string, extra = ''): Promise<string | null> =>
      state(
        `INSERT INTO app.courier_shipments (order_id, reference_id${extra ? ', ' + extra.split('=')[0] : ''})
       VALUES ($1, $2${extra ? ', ' + extra.split('=')[1] : ''})`,
        [orderId, ref],
      );
    const ref = (n: string) => `T-${run}-${n}`;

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
      repo = new CourierShipmentsRepository(prisma);
      const b = await prisma.branch.create({
        data: {
          code: `cs-${run}`,
          name: `Sucursal ${run}`,
          address: '6a calle',
          phone: '+50222223333',
        },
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
            await c.query(
              'DELETE FROM app.courier_operation_log WHERE shipment_id IN (SELECT id FROM app.courier_shipments WHERE order_id = ANY($1::uuid[]))',
              [ids],
            );
            await c.query("DELETE FROM app.courier_operation_log WHERE operation LIKE 'inttest-%'");
            await c.query('DELETE FROM app.courier_shipments WHERE order_id = ANY($1::uuid[])', [
              ids,
            ]);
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

    describe('restricciones de la tabla (TEST ONLY a nivel de BD)', () => {
      it('is_test=false se rechaza (23514): la BD jamás guarda un envío que no sea de prueba', async () => {
        const o = await seedOrder();
        expect(await insertShipment(o, ref('notest'), 'is_test=false')).toBe('23514');
        const rows = await q('SELECT 1 FROM app.courier_shipments WHERE order_id = $1', [o]);
        expect(rows).toHaveLength(0);
      });

      it('el pedido debe ser DELIVERY con proveedor PEDIDOSYA (reparto propio => 23514)', async () => {
        const own = await seedOrder('OWN');
        expect(await insertShipment(own, ref('own'))).toBe('23514');
      });

      it('un insert válido queda is_test=true, PENDING, con defaults', async () => {
        const o = await seedOrder();
        expect(await insertShipment(o, ref('ok'))).toBeNull();
        const [row] = await q<{ is_test: boolean; state: string; provider: string }>(
          'SELECT is_test, state, provider FROM app.courier_shipments WHERE order_id = $1',
          [o],
        );
        expect(row).toEqual({ is_test: true, state: 'PENDING', provider: 'PEDIDOSYA' });
      });

      it('reference_id único (23505) y un solo envío ACTIVO por pedido; tras FAILED se permite otro', async () => {
        const o = await seedOrder();
        expect(await insertShipment(o, ref('r1'))).toBeNull();
        expect(await insertShipment(o, ref('r2'))).toBe('23505'); // activo ya existente
        const o2 = await seedOrder();
        expect(await insertShipment(o2, ref('r1'))).toBe('23505'); // misma referencia
        expect(
          await state("UPDATE app.courier_shipments SET state = 'FAILED' WHERE reference_id = $1", [
            ref('r1'),
          ]),
        ).toBeNull();
        expect(await insertShipment(o, ref('r3'))).toBeNull(); // ya no hay activo
      });

      it('CREATED exige external_shipping_id y ESTIMATED exige estimate_id (23514)', async () => {
        const o = await seedOrder();
        await insertShipment(o, ref('st'));
        expect(
          await state(
            "UPDATE app.courier_shipments SET state = 'CREATED' WHERE reference_id = $1",
            [ref('st')],
          ),
        ).toBe('23514');
        expect(
          await state(
            "UPDATE app.courier_shipments SET state = 'ESTIMATED' WHERE reference_id = $1",
            [ref('st')],
          ),
        ).toBe('23514');
        expect(
          await state(
            "UPDATE app.courier_shipments SET state = 'ESTIMATED', estimate_id = '777' WHERE reference_id = $1",
            [ref('st')],
          ),
        ).toBeNull();
      });

      it('identidad inmutable; ids del proveedor inmutables una vez fijados; terminales no se reabren; updated_at avanza', async () => {
        const o = await seedOrder();
        await insertShipment(o, ref('im'));
        const set = (sql: string) =>
          state(`UPDATE app.courier_shipments SET ${sql} WHERE reference_id = $1`, [ref('im')]);
        expect(await set("reference_id = 'otra'")).toBe('23514');
        expect(await set('is_test = false')).toBe('23514'); // trigger o CHECK: ambos 23514
        expect(await set("order_id = '" + randomUUID() + "'")).toMatch(/23514|23503/);
        expect(await set("state = 'ESTIMATED', estimate_id = '100'")).toBeNull();
        expect(await set("estimate_id = '101'")).toBe('23514');
        expect(await set("state = 'CREATED', external_shipping_id = 'S1'")).toBeNull();
        expect(await set("external_shipping_id = 'S2'")).toBe('23514');
        expect(await set("state = 'CANCELLED'")).toBeNull();
        expect(await set("state = 'CREATED'")).toBe('23514'); // terminal
        const [row] = await q<{ advanced: boolean }>(
          'SELECT updated_at > created_at AS advanced FROM app.courier_shipments WHERE reference_id = $1',
          [ref('im')],
        );
        expect(row?.advanced).toBe(true);
      });

      it('ids del proveedor únicos (estimate_id y external_shipping_id)', async () => {
        const a = await seedOrder();
        const b = await seedOrder();
        await insertShipment(a, ref('ua'));
        await insertShipment(b, ref('ub'));
        await q(
          "UPDATE app.courier_shipments SET state='ESTIMATED', estimate_id='9001' WHERE reference_id=$1",
          [ref('ua')],
        );
        expect(
          await state(
            "UPDATE app.courier_shipments SET state='ESTIMATED', estimate_id='9001' WHERE reference_id=$1",
            [ref('ub')],
          ),
        ).toBe('23505');
      });

      it('no se borran envíos salvo con la excepción de limpieza de pruebas', async () => {
        const o = await seedOrder();
        await insertShipment(o, ref('del'));
        expect(
          await state('DELETE FROM app.courier_shipments WHERE reference_id = $1', [ref('del')]),
        ).toBe('23514');
        const rows = await q('SELECT 1 FROM app.courier_shipments WHERE reference_id = $1', [
          ref('del'),
        ]);
        expect(rows).toHaveLength(1);
      });
    });

    describe('registro de operaciones (solo-añadir) y privilegios', () => {
      it('courier_operation_log: insertar sí; modificar o borrar => 23514', async () => {
        expect(
          await state(
            "INSERT INTO app.courier_operation_log (operation, outcome, http_status) VALUES ('inttest-a', 'OK', 200)",
          ),
        ).toBeNull();
        expect(
          await state(
            "UPDATE app.courier_operation_log SET outcome = 'X' WHERE operation = 'inttest-a'",
          ),
        ).toBe('23514');
        expect(
          await state("DELETE FROM app.courier_operation_log WHERE operation = 'inttest-a'"),
        ).toBe('23514');
        expect(
          await state(
            "INSERT INTO app.courier_operation_log (operation, outcome, http_status) VALUES ('inttest-b', 'OK', 999)",
          ),
        ).toBe('23514'); // CHECK de estado HTTP
      });

      it('RLS activado en ambas tablas y sin privilegios para anon/authenticated', async () => {
        const rls = await q<{ relname: string; relrowsecurity: boolean }>(
          `SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'app' AND c.relname IN ('courier_shipments','courier_operation_log')`,
        );
        expect(rls).toHaveLength(2);
        expect(rls.every((r) => r.relrowsecurity)).toBe(true);
        for (const role of ['anon', 'authenticated']) {
          const exists = await q('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
          if (exists.length === 0) continue;
          for (const t of ['app.courier_shipments', 'app.courier_operation_log']) {
            const [p] = await q<{ ok: boolean }>(
              "SELECT has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE') AS ok",
              [role, t],
            );
            expect(p?.ok, `${role} ${t}`).toBe(false);
          }
        }
      });
    });

    describe('repositorio y servicio sobre las tablas reales (cliente de PedidosYa de prueba, sin red)', () => {
      it('reserve + registro de ids TEST: un id solo es TEST verificado cuando ya está persistido', async () => {
        const o = await seedOrder();
        const s = await repo.reserve({ orderId: o, referenceId: ref('repo'), createdBy: null });
        expect(s.state).toBe('PENDING');
        const registry = new DbTestIdRegistry(repo);
        expect(await registry.isVerifiedTest('estimate', '4242')).toBe(false);
        await repo.markEstimated(s.id, '4242', null);
        expect(await registry.isVerifiedTest('estimate', '4242')).toBe(true);
        expect(await registry.isVerifiedTest('shipping', '4242')).toBe(false); // otro tipo de id
        await repo.markCreated(s.id, {
          externalShippingId: 'SHIP-REPO',
          confirmationCode: 'C1',
          providerStatus: 'CONFIRMED',
        });
        expect(await registry.isVerifiedTest('shipping', 'SHIP-REPO')).toBe(true);
        expect(await registry.isVerifiedTest('shipping', 'DESCONOCIDO')).toBe(false);
        expect(await repo.countByOrder(o)).toBe(1);
      });

      it('reserve duplica => error de unicidad reconocible (no se llamaría al proveedor)', async () => {
        const o = await seedOrder();
        await repo.reserve({ orderId: o, referenceId: ref('dup1'), createdBy: null });
        const e = await repo
          .reserve({ orderId: o, referenceId: ref('dup2'), createdBy: null })
          .catch((x: unknown) => x);
        expect((e as { code?: string }).code).toBe('P2002');
      });

      it('findOrderForShipment entrega dirección, sucursal y contacto (nombre y teléfono, autorizado en TEST) pero NUNCA el correo', async () => {
        const o = await seedOrder();
        const rec = await repo.findOrderForShipment(o);
        expect(rec?.source.dropOff.municipalityName).toBe('Mixco');
        expect(rec?.source.branch.name).toBe(`Sucursal ${run}`);
        expect(
          JSON.stringify(rec, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
        ).not.toMatch(/pii@example/);
        // El contacto real del destinatario viaja a PedidosYa solo en TEST (ADR-0038, adenda 2026-12-22).
        expect(rec?.source.dropOff.contact?.name).toMatch(/CLIENTE-SECRETO/);
        expect(rec?.source.dropOff.contact?.phone).toMatch(/\+5025\d+/);
        expect(await repo.findOrderForShipment(randomUUID())).toBeNull();
      });

      it('servicio: cotizar → confirmar → cancelar sobre BD real, con cliente de prueba y registro de operaciones', async () => {
        const o = await seedOrder();
        const calls: string[] = [];
        let estimateSeq = 5149;
        const client = {
          execute: (op: string, call: { body?: Record<string, unknown> }) => {
            calls.push(op);
            if (op === 'estimateShipping') {
              expect(call.body?.['isTest']).toBe(true);
              return Promise.resolve({
                status: 200,
                data: {
                  estimateId: String((estimateSeq += 1)),
                  isTest: true,
                  deliveryOffers: [
                    { deliveryOfferId: 'off-1', pricing: { total: 30, currency: 'USD' } },
                  ],
                },
              });
            }
            if (op === 'confirmEstimate') {
              return Promise.resolve({
                status: 200,
                data: {
                  shippingId: 'SHIP-SVC',
                  confirmationCode: 'CC',
                  status: 'CONFIRMED',
                  isTest: true,
                },
              });
            }
            return Promise.resolve({ status: 200, data: { status: 'CANCELLED', isTest: true } });
          },
        } as unknown as Pick<PedidosYaClient, 'execute'>;
        const svc = new CourierShipmentsService(repo, client, {
          packageVolumeCm3: 8000,
          packageWeightKg: 2,
          pickupCity: 'Guatemala',
        } as PedidosYaConfig);

        const est = await svc.estimate(o, null);
        expect(est.shipment).toMatchObject({
          state: 'ESTIMATED',
          estimateId: '5150',
        });
        expect(est.shipment.referenceId).toMatch(/^SMT-\d+-1$/);
        expect(est.offers[0]?.pricing.currency).toBe('USD');

        const again = await svc.estimate(o, null).catch((e: unknown) => e);
        expect((again as { getStatus?: () => number }).getStatus?.()).toBe(409); // ya hay un envío activo
        expect(calls.filter((c) => c === 'estimateShipping')).toHaveLength(1); // y NO se volvió a llamar

        const created = await svc.confirm(est.shipment.id, 'off-1', null);
        expect(created).toMatchObject({
          state: 'CREATED',
          externalShippingId: 'SHIP-SVC',
          confirmationCode: 'CC',
        });

        const cancelled = await svc.cancel(est.shipment.id, 'prueba de integración', null);
        expect(cancelled.state).toBe('CANCELLED');
        expect(calls).toEqual(['estimateShipping', 'confirmEstimate', 'cancelShipping']);

        // tras cancelar se puede cotizar de nuevo: intento 2 con otro referenceId
        const second = await svc.estimate(o, null).catch((e: unknown) => e);
        expect(
          (second as { shipment?: { referenceId: string } }).shipment?.referenceId ?? '',
        ).toMatch(/-2$/);
      });
    });
  },
);
