import { normalizeNote, MAX_NOTE_LENGTH, MAX_QUANTITY } from '@/lib/cart-rules';
import type {
  OrderReorderIssue,
  OrderReorderLine,
  OrderReorderSummary,
} from '@/lib/data-access/models';
import { centsToPrice } from '@/lib/product-rules';

/**
 * F23 (spec 024 §8.3–§8.4) — Diagnóstico de «Volver a pedir» SIMULADO: función PURA y determinista que imita a la API (misma tabla de
 * casos) sobre una vista del catálogo VIGENTE. No toca el store ni el reloj: el handler le pasa lo que lee. Los importes se manejan en
 * centavos enteros (nunca coma flotante). NUNCA copia precios, promociones, tarifa,
 * modalidad, dirección o pago del pedido original.
 */

/** Línea del pedido original (snapshot) con lo mínimo para diagnosticar. */
export interface ReorderSourceLine {
  lineNo: number;
  /** `null` = el snapshot no conserva el id del producto (`PRODUCT_REMOVED`). */
  productId: string | null;
  productName: string;
  quantity: number;
  unitCents: number;
  notes: string | null;
}

export type ProductState = 'OK' | 'UNKNOWN' | 'HIDDEN' | 'SOLD_OUT';

export interface CatalogProductView {
  state: ProductState;
  slug: string;
  name: string;
  imageUrl: string | null;
  /** Precio efectivo de la sucursal (F13), en centavos. */
  unitCents: number;
}

/** Vista del catálogo vigente de UNA sucursal (la arma el handler; los tests la construyen a mano). */
export interface CatalogView {
  branchActive: boolean;
  product: (productId: string) => CatalogProductView | null;
}

const money = (cents: number) => centsToPrice(cents);

const NOTE_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** ¿La nota cumple el formato vigente (≤ 140 y sin caracteres de control)? Si no, se omite con `NOTE_DROPPED`. */
const noteIsValid = (note: string) =>
  Array.from(note).length <= MAX_NOTE_LENGTH && !NOTE_CONTROL.test(note);

const issue = (
  code: OrderReorderIssue['code'],
  severity: OrderReorderIssue['severity'],
  extra: Partial<OrderReorderIssue> = {},
): OrderReorderIssue => ({ code, severity, ...extra });

export function diagnoseLine(line: ReorderSourceLine, catalog: CatalogView): OrderReorderLine {
  const original: OrderReorderLine['original'] = {
    productName: line.productName,
    quantity: line.quantity,
    unitPrice: money(line.unitCents),
    notes: line.notes,
  };
  const unavailable = (
    issues: OrderReorderIssue[],
    current: OrderReorderLine['current'] = null,
  ): OrderReorderLine => ({
    lineNo: line.lineNo,
    status: 'UNAVAILABLE',
    original,
    current,
    issues,
    candidate: null,
  });

  // 1. Sucursal inactiva: todas las líneas, sin evaluar el catálogo.
  if (!catalog.branchActive) return unavailable([issue('BRANCH_UNAVAILABLE', 'blocking')]);

  // 2. Producto.
  const product = line.productId ? catalog.product(line.productId) : null;
  if (!product || product.state === 'UNKNOWN') {
    return unavailable([issue('PRODUCT_REMOVED', 'blocking')]);
  }
  if (product.state === 'HIDDEN') return unavailable([issue('PRODUCT_INACTIVE', 'blocking')]);
  if (product.state === 'SOLD_OUT') {
    return unavailable([issue('PRODUCT_OUT_OF_STOCK', 'blocking')], {
      unitPrice: money(product.unitCents),
    });
  }
  const productId = line.productId as string;

  const issues: OrderReorderIssue[] = [];

  // 3. Cantidad y nota.
  const quantity = Math.min(line.quantity, MAX_QUANTITY);
  if (quantity !== line.quantity) {
    issues.push(issue('QUANTITY_ADJUSTED', 'info', { from: line.quantity, to: quantity }));
  }
  let note: string | null = null;
  if (line.notes) {
    if (noteIsValid(line.notes)) note = normalizeNote(line.notes) || null;
    else issues.push(issue('NOTE_DROPPED', 'info'));
  }

  // 4. Precio: vigente contra histórico (solo se informa).
  if (product.unitCents !== line.unitCents) {
    issues.push(
      issue('PRICE_CHANGED', 'info', {
        previousUnitPrice: money(line.unitCents),
        currentUnitPrice: money(product.unitCents),
      }),
    );
  }

  return {
    lineNo: line.lineNo,
    status: 'AVAILABLE',
    original,
    current: { unitPrice: money(product.unitCents) },
    issues,
    candidate: {
      line: { productId, quantity },
      slug: product.slug,
      note,
      display: {
        name: product.name,
        imageUrl: product.imageUrl,
        unitPrice: money(product.unitCents),
      },
    },
  };
}

export function summarize(lines: readonly OrderReorderLine[]): OrderReorderSummary {
  const available = lines.filter((l) => l.status === 'AVAILABLE');
  const cents = (value: string) => Math.round(Number(value) * 100);
  const estimated = available.reduce((n, l) => {
    const current = l.current;
    const quantity = l.candidate?.line.quantity ?? 0;
    return n + (current ? cents(current.unitPrice) : 0) * quantity;
  }, 0);
  return {
    lines: lines.length,
    available: available.length,
    unavailable: lines.filter((l) => l.status === 'UNAVAILABLE').length,
    priceChanged: lines.filter((l) => l.issues.some((i) => i.code === 'PRICE_CHANGED')).length,
    units: available.reduce((n, l) => n + (l.candidate?.line.quantity ?? 0), 0),
    estimatedSubtotal: money(estimated),
    canAddAny: available.length > 0,
  };
}

export function diagnoseReorder(lines: readonly ReorderSourceLine[], catalog: CatalogView) {
  const diagnosed = lines.map((l) => diagnoseLine(l, catalog));
  return { lines: diagnosed, summary: summarize(diagnosed) };
}
