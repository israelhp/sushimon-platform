/**
 * Verificación MANUAL de PedidosYa Courier en modalidad TEST (ADR-0038). NO forma parte de la aplicación ni de las pruebas.
 *
 *   pnpm --filter sushimon-api exec tsx scripts/pedidosya-test-probe.ts --list
 *   pnpm --filter sushimon-api exec tsx scripts/pedidosya-test-probe.ts --coverage <orderId> --yes-test-only
 *   pnpm --filter sushimon-api exec tsx scripts/pedidosya-test-probe.ts --estimate <orderId> --yes-test-only
 *
 * - Carga `.env` (token incluido) SIN imprimirlo. Fuerza en memoria ENABLED/ALLOW_EXTERNAL_REQUESTS solo para esta
 *   ejecución; no modifica ningún archivo. MODE=TEST, IS_TEST=true y ALLOW_PRODUCTION=false son los únicos valores válidos.
 * - Usa DATABASE_URL_TEST (la base de pruebas), nunca DATABASE_URL.
 * - Solo `--coverage` (consulta pura, autorizada) y `--estimate` (cotización con isTest=true; NO confirma ni crea envío).
 * - Imprime el análisis previo de cada llamada (endpoint, método, datos, efectos) y sin `--yes-test-only` no llama a nada.
 */
import { ConfigService } from '@nestjs/config';
import { validateEnv, type Env } from '../src/config/env.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { DbOperationLog, DbTestIdRegistry } from '../src/pedidosya/courier-persistence.adapters.js';
import { CourierShipmentsRepository } from '../src/pedidosya/courier-shipments.repository.js';
import { CourierShipmentsService } from '../src/pedidosya/courier-shipments.service.js';
import { PedidosYaClient } from '../src/pedidosya/pedidosya.client.js';
import { pedidosYaConfigFrom } from '../src/pedidosya/pedidosya.config.js';
import { PedidosYaError } from '../src/pedidosya/pedidosya.errors.js';
import { buildCoverageRequest } from '../src/pedidosya/shipping-request.mapper.js';

try {
  process.loadEnvFile('.env');
} catch {
  /* sin .env */
}

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const after = (n: string) => args[args.indexOf(n) + 1];
const out = (s: string): void => {
  process.stdout.write(`${s}\n`);
};

function fatal(msg: string): never {
  process.stderr.write(`ERROR: ${msg}\n`);
  process.exit(1);
}

const testUrl = process.env['DATABASE_URL_TEST'];
if (!testUrl) fatal('falta DATABASE_URL_TEST (las pruebas van SIEMPRE a la base de pruebas).');

let env: Env;
try {
  env = validateEnv({
    ...process.env,
    DATABASE_URL: testUrl,
    DB_POOL_MAX: '2',
    NODE_ENV: 'development',
    // Solo en memoria y solo para esta ejecución (el archivo .env no se toca).
    PEDIDOSYA_ENABLED: 'true',
    PEDIDOSYA_ALLOW_EXTERNAL_REQUESTS: flag('--yes-test-only') ? 'true' : 'false',
    PEDIDOSYA_MODE: 'TEST',
    PEDIDOSYA_IS_TEST: 'true',
    PEDIDOSYA_ALLOW_PRODUCTION: 'false',
  });
} catch (e) {
  fatal((e as Error).message); // solo nombres de variable, nunca valores
}

const prisma = new PrismaService(new ConfigService<Env, true>(env));
const repo = new CourierShipmentsRepository(prisma);
const config = pedidosYaConfigFrom(env);
const client = new PedidosYaClient(
  config,
  (url, init) => fetch(url, init),
  new DbTestIdRegistry(repo),
  new DbOperationLog(repo),
);
const service = new CourierShipmentsService(repo, client, config);

function show(e: unknown): void {
  const err = e instanceof PedidosYaError ? e : (e as { cause?: unknown })?.cause;
  if (err instanceof PedidosYaError) {
    out(`  ✗ ${err.stage}:${err.code}${err.status ? ` HTTP ${err.status}` : ''}`);
    if (err.detail?.code) out(`    código del proveedor: ${err.detail.code}`);
    if (err.detail?.message) out(`    mensaje del proveedor: ${err.detail.message}`);
    return;
  }
  const r = (e as { getResponse?: () => { code?: string; message?: string } })?.getResponse?.();
  out(`  ✗ ${r?.code ?? 'ERROR'}: ${r?.message ?? (e as Error).message}`);
}

async function list(any: boolean): Promise<void> {
  const provider = any ? '%' : 'PEDIDOSYA';
  const rows = await prisma.$queryRaw<
    {
      id: string;
      order_number: bigint;
      status: string;
      delivery_provider: string | null;
      municipality_name: string;
      coords: boolean;
      active_shipment: boolean;
    }[]
  >`SELECT o.id, o.order_number, o.status, o.delivery_provider, a.municipality_name,
           (a.latitude IS NOT NULL AND a.longitude IS NOT NULL) AS coords,
           EXISTS (SELECT 1 FROM app.courier_shipments s WHERE s.order_id = o.id AND s.state IN ('PENDING','ESTIMATED','CREATED')) AS active_shipment
      FROM app.orders o JOIN app.order_addresses a ON a.order_id = o.id
     WHERE o.fulfillment_type = 'DELIVERY' AND o.delivery_provider LIKE ${provider} AND o.status <> 'cancelled'
     ORDER BY o.placed_at DESC LIMIT 15`;
  out(
    `Pedidos ${any ? 'a domicilio (cualquier proveedor)' : 'PEDIDOSYA elegibles'} en la base de PRUEBAS: ${rows.length}`,
  );
  for (const r of rows) {
    out(
      `  ${r.id}  #${r.order_number}  ${r.status}  ${r.delivery_provider ?? '-'}  ${r.municipality_name}  coords=${r.coords}  envío_activo=${r.active_shipment}`,
    );
  }
  if (rows.length === 0)
    out('  (ninguno: hace falta un pedido de prueba DELIVERY con proveedor PEDIDOSYA)');
}

function preflight(op: string, method: string, path: string, data: string, effects: string): void {
  out('── Análisis previo ─────────────────────────────────────────────');
  out(`  1 Endpoint: ${path}   2 Método: ${method}   (operación: ${op})`);
  out(`  3 Datos: ${data}`);
  out(
    `  4 Marca TEST: ${op === 'estimateShipping' ? 'isTest=true en el cuerpo' : 'la operación NO admite isTest (consulta pura, autorizada por el propietario)'}`,
  );
  out(`  5 Efectos: ${effects}`);
  out(
    '  6 Seguridad: modo TEST fijado; sin datos de contacto del cliente; sin confirmar ni crear envío',
  );
  out('  7 Negocio: sin repartidor, sin cobro, sin afectar sucursales');
  out('  8 Autorización: dada por el propietario en la conversación (2026-12-09)');
  out(
    `  Origen: ${config.baseUrl} (único host del contrato; token ${config.token ? 'presente' : 'AUSENTE'})`,
  );
  out('────────────────────────────────────────────────────────────────');
}

async function showOrder(orderId: string): Promise<void> {
  const o = await repo.findOrderForShipment(orderId);
  if (!o) fatal('pedido no encontrado en la base de pruebas');
  const { branch, dropOff } = o.source;
  out('Datos que se envían a PedidosYa (sin contacto del cliente):');
  out(
    `  PICK_UP  sucursal="${branch.name}"  dirección="${branch.address}"  coords=${branch.latitude ?? '-'},${branch.longitude ?? '-'}  ciudad="${config.pickupCity}"`,
  );
  out(
    `  DROP_OFF dirección="${dropOff.addressLine}"  zona="${dropOff.zone ?? '-'}"  ciudad="${dropOff.municipalityName}"  coords=${dropOff.latitude ?? '-'},${dropOff.longitude ?? '-'}`,
  );
}

/** Cobertura con puntos SINTÉTICOS (no son datos de clientes): `--points "lat,lng;lat,lng" --city "Ciudad"`. */
async function rawCoverage(points: string, city: string): Promise<void> {
  const [a, b] = points.split(';').map((p) => p.split(',').map(Number)) as [number[], number[]];
  const body = {
    waypoints: [
      {
        type: 'PICK_UP',
        addressStreet: 'Punto de prueba 1',
        city,
        latitude: a[0],
        longitude: a[1],
      },
      {
        type: 'DROP_OFF',
        addressStreet: 'Punto de prueba 2',
        city,
        latitude: b[0],
        longitude: b[1],
      },
    ],
  };
  preflight(
    'checkCoverage',
    'POST',
    '/v3/estimates/coverage',
    `2 puntos sintéticos en "${city}" (${points})`,
    'ninguno: solo responde si los puntos están dentro de la zona de la flota',
  );
  if (!flag('--yes-test-only')) return out('Sin --yes-test-only: NO se llamó a PedidosYa.');
  try {
    const res = await client.execute<{ status?: number; message?: string; waypoints?: unknown[] }>(
      'checkCoverage',
      { body },
    );
    out(
      `  ✓ HTTP ${res.status}  status=${String(res.data.status)}  message=${String(res.data.message ?? '')}`,
    );
    out(`    waypoints: ${JSON.stringify(res.data.waypoints)}`);
  } catch (e) {
    show(e);
  }
}

/**
 * Crea en la base de PRUEBAS una sucursal y un pedido de prueba (DELIVERY + PEDIDOSYA) con coordenadas dentro de la zona de
 * cobertura ya verificada (centro de Ciudad de Guatemala). Datos ficticios y etiquetados `PYTEST`; no toca datos existentes.
 */
async function seedTestOrder(): Promise<void> {
  const tag = Math.random().toString(16).slice(2, 8);
  const branch = await prisma.branch.create({
    data: {
      code: `pytest-${tag}`,
      name: `PYTEST Sucursal ${tag}`,
      address: '12 calle 1-25 zona 10, Ciudad de Guatemala',
      phone: '+50222223333',
      latitude: '14.5948000',
      longitude: '-90.5126000',
    },
  });
  const id = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO app.orders (id, branch_id, customer_name, customer_phone, fulfillment_type, delivery_provider, status, subtotal, total, payment_method_preference)
      VALUES (${id}::uuid, ${branch.id}::uuid, 'PYTEST Cliente de prueba', '+50200000000', 'DELIVERY', 'PEDIDOSYA', 'accepted', 100, 100, NULL)`;
    await tx.$executeRaw`INSERT INTO app.order_addresses (order_id, municipality_name, zone, address_line, latitude, longitude)
      VALUES (${id}::uuid, 'Guatemala', 'Zona 10', '6a avenida 12-30 zona 10', 14.6040000, -90.5069000)`;
    await tx.$executeRaw`INSERT INTO app.order_items (order_id, line_no, product_name, quantity, unit_price) VALUES (${id}::uuid, 1, 'Roll de prueba', 2, 50)`;
    await tx.$executeRaw`INSERT INTO app.order_status_history (order_id, old_status, new_status, changed_at) VALUES (${id}::uuid, NULL, 'pending', now())`;
  });
  out(`Pedido de prueba creado en la base de PRUEBAS: ${id}  (sucursal ${branch.code})`);
}

async function history(orderId: string): Promise<void> {
  const ships = await prisma.$queryRaw<
    {
      reference_id: string;
      state: string;
      last_error_code: string | null;
      estimate_id: string | null;
    }[]
  >`
    SELECT reference_id, state, last_error_code, estimate_id FROM app.courier_shipments WHERE order_id = ${orderId}::uuid ORDER BY created_at`;
  out(`Envíos del pedido: ${ships.length}`);
  for (const r of ships)
    out(
      `  ${r.reference_id}  ${r.state}  error=${r.last_error_code ?? '-'}  estimateId=${r.estimate_id ?? '-'}`,
    );
  const ops = await prisma.$queryRaw<
    { operation: string; outcome: string; http_status: number | null; created_at: Date }[]
  >`
    SELECT l.operation, l.outcome, l.http_status, l.created_at FROM app.courier_operation_log l
      JOIN app.courier_shipments s ON s.id = l.shipment_id WHERE s.order_id = ${orderId}::uuid ORDER BY l.created_at`;
  for (const o of ops) out(`  op ${o.operation}  ${o.outcome}  HTTP ${o.http_status ?? '-'}`);
}

/** Ray casting sobre un anillo GeoJSON [lng, lat][]. */
function inRing(lat: number, lng: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** GeoJSON Polygon/MultiPolygon: dentro del exterior y fuera de los huecos. */
function inGeoJson(
  lat: number,
  lng: number,
  g: { type?: string; coordinates?: unknown },
): boolean | null {
  const polys =
    g.type === 'Polygon'
      ? [g.coordinates as number[][][]]
      : g.type === 'MultiPolygon'
        ? (g.coordinates as number[][][][])
        : null;
  if (!polys) return null;
  return polys.some(
    (rings) => inRing(lat, lng, rings[0] ?? []) && !rings.slice(1).some((h) => inRing(lat, lng, h)),
  );
}

async function schedules(): Promise<void> {
  preflight(
    'getSchedules',
    'GET',
    '/v3/schedules',
    'sin cuerpo ni parámetros',
    'ninguno: solo lee el horario de la flota',
  );
  if (!flag('--yes-test-only')) return out('Sin --yes-test-only: NO se llamó a PedidosYa.');
  try {
    const res = await client.execute<{ day: number; from: string; to: string }[]>('getSchedules');
    const days = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
    const hm = (iso: string) =>
      new Intl.DateTimeFormat('es-GT', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'America/Guatemala',
      }).format(new Date(iso));
    out(`  ✓ HTTP ${res.status}  franjas: ${Array.isArray(res.data) ? res.data.length : '?'}`);
    for (const r of Array.isArray(res.data) ? res.data : []) {
      out(
        `    ${days[r.day] ?? r.day}: UTC ${r.from.slice(11, 16)}–${r.to.slice(11, 16)}  =>  Guatemala ${hm(r.from)}–${hm(r.to)}`,
      );
    }
  } catch (e) {
    show(e);
  }
}

async function zones(check: string | undefined): Promise<void> {
  preflight(
    'getWorkingZones',
    'GET',
    '/v3/working-zones',
    'sin cuerpo ni parámetros',
    'ninguno: solo lee los polígonos de las zonas de trabajo',
  );
  if (!flag('--yes-test-only')) return out('Sin --yes-test-only: NO se llamó a PedidosYa.');
  try {
    const res = await client.execute<
      {
        name?: string;
        lastUpdated?: string;
        polygonFormat?: string;
        polygon?: { type?: string; coordinates?: unknown };
      }[]
    >('getWorkingZones');
    const list = Array.isArray(res.data) ? res.data : [];
    out(`  ✓ HTTP ${res.status}  zonas: ${list.length}`);
    for (const z of list) {
      out(
        `    · "${z.name}"  formato=${z.polygonFormat}  tipo=${z.polygon?.type}  actualizada=${z.lastUpdated}`,
      );
    }
    if (check) {
      const [lat, lng] = check.split(',').map(Number) as [number, number];
      const hits = list
        .filter((z) => z.polygon && inGeoJson(lat, lng, z.polygon) === true)
        .map((z) => z.name);
      const unknown = list.filter(
        (z) => !z.polygon || inGeoJson(lat, lng, z.polygon) === null,
      ).length;
      out(
        `    punto ${lat},${lng} dentro de: ${hits.length ? hits.join(', ') : 'ninguna zona'}${unknown ? `  (${unknown} zonas con formato no evaluable)` : ''}`,
      );
    }
  } catch (e) {
    show(e);
  }
}

async function coverage(orderId: string): Promise<void> {
  const order = await repo.findOrderForShipment(orderId);
  if (!order) fatal('pedido no encontrado en la base de pruebas');
  const body = buildCoverageRequest(order.source, config);
  preflight(
    'checkCoverage',
    'POST',
    '/v3/estimates/coverage',
    `2 puntos (sucursal y entrega): dirección, ciudad y coordenadas`,
    'ninguno: solo responde si los puntos están dentro de la zona de la flota',
  );
  if (!flag('--yes-test-only')) return out('Sin --yes-test-only: NO se llamó a PedidosYa.');
  try {
    const res = await client.execute<{
      status?: number;
      message?: string;
      waypoints?: unknown[];
      coverageStaticMap?: string;
    }>('checkCoverage', { body });
    out(`  ✓ HTTP ${res.status}`);
    out(`    status: ${String(res.data.status)}   message: ${String(res.data.message ?? '')}`);
    out(`    waypoints: ${JSON.stringify(res.data.waypoints)}`);
  } catch (e) {
    show(e);
  }
}

async function estimate(orderId: string): Promise<void> {
  preflight(
    'estimateShipping',
    'POST',
    '/v3/shippings/estimates',
    'referenceId SMT-<pedido>-<intento>, 1 item agregado, 2 waypoints, isTest=true',
    'crea una COTIZACIÓN de prueba; NO se confirma, no hay envío, no se asigna repartidor',
  );
  if (!flag('--yes-test-only')) return out('Sin --yes-test-only: NO se llamó a PedidosYa.');
  try {
    const r = await service.estimate(orderId, null);
    out(
      `  ✓ cotización guardada: ${r.shipment.referenceId}  estado=${r.shipment.state}  estimateId=${r.shipment.estimateId}`,
    );
    out(`    ofertas: ${r.offers.length}`);
    for (const o of r.offers) {
      out(
        `    · ${o.deliveryMode}  pickup≈${o.estimatedPickUpTime}  manejo=${o.estimatedDrivingTime}s  precio=${o.pricing.total} ${o.pricing.currency}  distancia=${o.pricing.distance}m`,
      );
    }
  } catch (e) {
    show(e);
  }
}

try {
  if (flag('--list')) await list(flag('--any'));
  else if (flag('--schedules')) await schedules();
  else if (flag('--zones')) await zones(after('--check'));
  else if (flag('--history')) await history(after('--history') ?? fatal('falta <orderId>'));
  else if (flag('--seed-test-order')) await seedTestOrder();
  else if (flag('--points'))
    await rawCoverage(
      after('--points') ?? fatal('falta puntos'),
      after('--city') ?? fatal('falta --city'),
    );
  else if (flag('--show')) await showOrder(after('--show') ?? fatal('falta <orderId>'));
  else if (flag('--coverage')) await coverage(after('--coverage') ?? fatal('falta <orderId>'));
  else if (flag('--estimate')) await estimate(after('--estimate') ?? fatal('falta <orderId>'));
  else
    out(
      'Uso: --list | --coverage <orderId> --yes-test-only | --estimate <orderId> --yes-test-only',
    );
} finally {
  await prisma.$disconnect();
}
