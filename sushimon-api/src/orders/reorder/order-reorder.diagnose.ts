import { BadRequestException } from '@nestjs/common';
import { centsToDecimal, decimalToCents } from '../../common/money/money.js';
import { sanitizeText } from '../order-contact.policy.js';
import type { OrderSourceLine } from '../order-source.repository.js';
import type {
  OrderReorderCandidateDto,
  OrderReorderIssueDto,
  OrderReorderLineDto,
  OrderReorderSummaryDto,
  ReorderIssueCode,
  ReorderIssueSeverity,
  ReorderLineStatus,
} from './dto/order-reorder.dto.js';

/** Tope vigente de unidades por línea del carrito (F18/F19) y largo máximo de la nota por línea. */
export const REORDER_MAX_QUANTITY = 99;
export const REORDER_NOTE_MAX = 140;

/** Estado de una oferta de sucursal (resultado de `BranchOffersService.inspect`, F13). */
export interface ReorderOffer {
  state: 'OK' | 'UNKNOWN' | 'HIDDEN' | 'SOLD_OUT';
  /** Precio efectivo de la sucursal; `null` si el producto no existe. */
  price: string | null;
}

export interface ReorderCatalog {
  /** `false` => todas las líneas `UNAVAILABLE` con `BRANCH_UNAVAILABLE` (no se evalúa el resto). */
  branchActive: boolean;
  offers: ReadonlyMap<string, ReorderOffer>;
  presentation: ReadonlyMap<string, { slug: string; name: string; imageUrl: string | null }>;
}

const SEVERITY: Readonly<Record<ReorderIssueCode, ReorderIssueSeverity>> = {
  BRANCH_UNAVAILABLE: 'blocking',
  PRODUCT_REMOVED: 'blocking',
  PRODUCT_INACTIVE: 'blocking',
  PRODUCT_OUT_OF_STOCK: 'blocking',
  PRICE_CHANGED: 'info',
  QUANTITY_ADJUSTED: 'info',
  NOTE_DROPPED: 'info',
};

type IssueExtras = Partial<Omit<OrderReorderIssueDto, 'code' | 'severity'>>;

const issue = (code: ReorderIssueCode, extras: IssueExtras = {}): OrderReorderIssueDto => ({
  code,
  severity: SEVERITY[code],
  previousUnitPrice: null,
  currentUnitPrice: null,
  from: null,
  to: null,
  ...extras,
});

/** Nota por línea: recortada y válida (≤ 140, sin caracteres de control) o `null`; `dropped` si había nota y no se pudo conservar. */
function carryNote(raw: string | null): { note: string | null; dropped: boolean } {
  if (raw === null) return { note: null, dropped: false };
  try {
    return { note: sanitizeText(raw, 'notes', 1, REORDER_NOTE_MAX), dropped: false };
  } catch (error) {
    if (error instanceof BadRequestException) return { note: null, dropped: true };
    throw error;
  }
}

const original = (line: OrderSourceLine): OrderReorderLineDto['original'] => ({
  productName: line.productName,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  notes: line.notes,
});

interface Evaluated {
  line: OrderReorderLineDto;
  /** Subtotal estimado en centavos (solo se usa si la línea es `AVAILABLE`). */
  estimatedCents: number;
  units: number;
}

function blocked(
  line: OrderSourceLine,
  code: ReorderIssueCode,
  current: OrderReorderLineDto['current'],
): Evaluated {
  return {
    line: {
      lineNo: line.lineNo,
      status: 'UNAVAILABLE',
      original: original(line),
      current,
      issues: [issue(code)],
      candidate: null,
    },
    estimatedCents: 0,
    units: 0,
  };
}

/**
 * Diagnóstico de UNA línea contra el catálogo vigente (spec 024 §8.3-8.4). Función PURA y determinista: sin I/O, sin reloj, sin
 * aleatoriedad. Nunca copia precios históricos como verdad (solo
 * `PRICE_CHANGED` los informa). Importes en centavos enteros.
 */
function evaluateLine(line: OrderSourceLine, catalog: ReorderCatalog): Evaluated {
  if (!catalog.branchActive) return blocked(line, 'BRANCH_UNAVAILABLE', null);
  if (line.productId === null) return blocked(line, 'PRODUCT_REMOVED', null);
  const offer = catalog.offers.get(line.productId);
  if (!offer || offer.state === 'UNKNOWN' || offer.price === null) {
    return blocked(line, 'PRODUCT_REMOVED', null);
  }
  if (offer.state === 'HIDDEN') return blocked(line, 'PRODUCT_INACTIVE', null);

  const unitCents = decimalToCents(offer.price);
  const current = { unitPrice: centsToDecimal(unitCents) };
  if (offer.state === 'SOLD_OUT') return blocked(line, 'PRODUCT_OUT_OF_STOCK', current);

  const issues: OrderReorderIssueDto[] = [];
  const quantity = Math.min(line.quantity, REORDER_MAX_QUANTITY);
  const presentation = catalog.presentation.get(line.productId);
  if (!presentation) return blocked(line, 'PRODUCT_REMOVED', null); // desapareció entre las lecturas del lote

  const historicTotal = decimalToCents(line.unitPrice);
  if (historicTotal !== unitCents) {
    issues.push(
      issue('PRICE_CHANGED', {
        previousUnitPrice: centsToDecimal(historicTotal),
        currentUnitPrice: centsToDecimal(unitCents),
      }),
    );
  }
  if (quantity !== line.quantity) {
    issues.push(issue('QUANTITY_ADJUSTED', { from: line.quantity, to: quantity }));
  }
  const { note, dropped } = carryNote(line.notes);
  if (dropped) issues.push(issue('NOTE_DROPPED'));

  const candidate: OrderReorderCandidateDto = {
    line: { productId: line.productId, quantity },
    slug: presentation.slug,
    note,
    display: {
      name: presentation.name,
      imageUrl: presentation.imageUrl,
      unitPrice: current.unitPrice,
    },
  };
  const status: ReorderLineStatus = 'AVAILABLE';
  return {
    line: { lineNo: line.lineNo, status, original: original(line), current, issues, candidate },
    estimatedCents: unitCents * quantity,
    units: quantity,
  };
}

/** Diagnóstico de todas las líneas (mismo orden que `lineNo`) y resumen. Sin I/O. */
export function diagnoseReorder(
  lines: readonly OrderSourceLine[],
  catalog: ReorderCatalog,
): { lines: OrderReorderLineDto[]; summary: OrderReorderSummaryDto } {
  const evaluated = [...lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l) => evaluateLine(l, catalog));
  const available = evaluated.filter((e) => e.line.status === 'AVAILABLE');
  return {
    lines: evaluated.map((e) => e.line),
    summary: {
      lines: evaluated.length,
      available: available.length,
      unavailable: evaluated.filter((e) => e.line.status === 'UNAVAILABLE').length,
      priceChanged: evaluated.filter((e) => e.line.issues.some((i) => i.code === 'PRICE_CHANGED'))
        .length,
      units: available.reduce((s, e) => s + e.units, 0),
      estimatedSubtotal: centsToDecimal(available.reduce((s, e) => s + e.estimatedCents, 0)),
      canAddAny: available.length > 0,
    },
  };
}
