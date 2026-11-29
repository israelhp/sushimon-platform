import { describe, expect, it } from 'vitest';
import {
  diagnoseLine,
  diagnoseReorder,
  type CatalogProductView,
  type CatalogView,
  type ReorderSourceLine,
} from './order-reorder';

/** F23 · tabla de casos del diagnóstico de «Volver a pedir» (spec 024 §8.3, matriz #30–#44), idéntica en la API y en el mock. */

function catalog(
  over: {
    branchActive?: boolean;
    products?: Record<string, Partial<CatalogProductView> | null>;
  } = {},
): CatalogView {
  const products: Record<string, Partial<CatalogProductView> | null> = {
    roll: {},
    ...over.products,
  };
  return {
    branchActive: over.branchActive ?? true,
    product: (id) => {
      const p = products[id];
      if (p === undefined || p === null) return null;
      return {
        state: 'OK',
        slug: id,
        name: `Nombre ${id}`,
        imageUrl: null,
        unitCents: 4600,
        ...p,
      };
    },
  };
}

const line = (over: Partial<ReorderSourceLine> = {}): ReorderSourceLine => ({
  lineNo: 1,
  productId: 'roll',
  productName: 'Roll',
  quantity: 1,
  unitCents: 4600,
  notes: null,
  ...over,
});

const codes = (l: ReturnType<typeof diagnoseLine>) => l.issues.map((i) => i.code);

describe('F23 diagnóstico de reorden', () => {
  it('línea íntegra y vigente => AVAILABLE, sin avisos; la candidata es solo producto y cantidad', () => {
    const l = diagnoseLine(line(), catalog());
    expect(l).toMatchObject({ status: 'AVAILABLE', issues: [] });
    expect(l.candidate).toEqual({
      line: { productId: 'roll', quantity: 1 },
      slug: 'roll',
      note: null,
      display: { name: 'Nombre roll', imageUrl: null, unitPrice: '46.00' },
    });
    expect(l.current).toEqual({ unitPrice: '46.00' });
  });

  it('producto inexistente o sin product_id => PRODUCT_REMOVED, sin candidata ni precio vigente', () => {
    for (const productId of ['ya-no-existe', null]) {
      const l = diagnoseLine(line({ productId }), catalog());
      expect(l).toMatchObject({ status: 'UNAVAILABLE', current: null, candidate: null });
      expect(codes(l)).toEqual(['PRODUCT_REMOVED']);
      expect(l.issues[0]?.severity).toBe('blocking');
    }
  });

  it('inactivo u oculto => PRODUCT_INACTIVE; agotado => PRODUCT_OUT_OF_STOCK con el precio vigente', () => {
    const hidden = diagnoseLine(line(), catalog({ products: { roll: { state: 'HIDDEN' } } }));
    expect(codes(hidden)).toEqual(['PRODUCT_INACTIVE']);
    expect(hidden.current).toBeNull();
    const sold = diagnoseLine(line(), catalog({ products: { roll: { state: 'SOLD_OUT' } } }));
    expect(sold).toMatchObject({ status: 'UNAVAILABLE', candidate: null });
    expect(codes(sold)).toEqual(['PRODUCT_OUT_OF_STOCK']);
    expect(sold.current).toEqual({ unitPrice: '46.00' });
  });

  it('sucursal inactiva => todas UNAVAILABLE con BRANCH_UNAVAILABLE, sin evaluar el catálogo', () => {
    const r = diagnoseReorder(
      [line(), line({ lineNo: 2, productId: 'otro' })],
      catalog({ branchActive: false }),
    );
    expect(r.lines.map(codes)).toEqual([['BRANCH_UNAVAILABLE'], ['BRANCH_UNAVAILABLE']]);
    expect(r.summary).toMatchObject({ unavailable: 2, available: 0, canAddAny: false });
  });

  it('cantidad > 99 => QUANTITY_ADJUSTED (from/to) y 99; nota > 140 o con control => NOTE_DROPPED', () => {
    const q = diagnoseLine(line({ quantity: 120 }), catalog());
    expect(q.issues).toEqual([{ code: 'QUANTITY_ADJUSTED', severity: 'info', from: 120, to: 99 }]);
    expect(q.candidate?.line.quantity).toBe(99);
    for (const notes of ['x'.repeat(141), 'a\u0007b']) {
      const n = diagnoseLine(line({ notes }), catalog());
      expect(codes(n)).toEqual(['NOTE_DROPPED']);
      expect(n.candidate?.note).toBeNull();
      expect(n.status).toBe('AVAILABLE');
    }
    expect(diagnoseLine(line({ notes: 'Sin ajonjolí' }), catalog()).candidate?.note).toBe(
      'Sin ajonjolí',
    );
  });

  it('cambio de precio => PRICE_CHANGED (antes → ahora), sigue AVAILABLE; precio igual => sin aviso', () => {
    const changed = diagnoseLine(line({ unitCents: 4000 }), catalog());
    expect(changed.status).toBe('AVAILABLE');
    expect(changed.issues).toEqual([
      {
        code: 'PRICE_CHANGED',
        severity: 'info',
        previousUnitPrice: '40.00',
        currentUnitPrice: '46.00',
      },
    ]);
    expect(diagnoseLine(line(), catalog()).issues).toEqual([]);
  });

  it('summary: contadores, unidades y subtotal estimado en centavos SOLO de las AVAILABLE; sin agregables => canAddAny=false', () => {
    const r = diagnoseReorder(
      [
        line({ quantity: 2, unitCents: 4000 }),
        line({ lineNo: 2, productId: 'nada' }),
        line({ lineNo: 3 }),
      ],
      catalog(),
    );
    expect(r.summary).toEqual({
      lines: 3,
      available: 2,
      unavailable: 1,
      priceChanged: 1,
      units: 3,
      estimatedSubtotal: '138.00',
      canAddAny: true,
    });
    expect(diagnoseReorder([line({ productId: 'nada' })], catalog()).summary.canAddAny).toBe(false);
  });

  it('líneas idénticas no se fusionan (una por lineNo) y el resultado es determinista', () => {
    const input = [line({ lineNo: 1 }), line({ lineNo: 2 })];
    const a = diagnoseReorder(input, catalog());
    expect(a.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(diagnoseReorder(input, catalog())).toEqual(a);
  });
});
