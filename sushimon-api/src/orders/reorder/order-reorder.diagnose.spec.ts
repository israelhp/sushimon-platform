import type { OrderSourceLine } from '../order-source.repository.js';
import {
  diagnoseReorder,
  type ReorderCatalog,
  type ReorderOffer,
} from './order-reorder.diagnose.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = id(1);
const P2 = id(2);

const line = (over: Partial<OrderSourceLine> = {}): OrderSourceLine => ({
  lineNo: 1,
  productId: P1,
  productName: 'Roll California',
  quantity: 2,
  unitPrice: '50.00',
  lineDiscount: '0.00',
  notes: null,
  ...over,
});

const ok = (price: string): ReorderOffer => ({ state: 'OK', price });
const catalog = (over: Partial<ReorderCatalog> = {}): ReorderCatalog => ({
  branchActive: true,
  offers: new Map([[P1, ok('50.00')]]),
  presentation: new Map([
    [P1, { slug: 'roll-california', name: 'Roll California', imageUrl: 'https://cdn.x.io/1.jpg' }],
  ]),
  ...over,
});

const one = (l: OrderSourceLine, c: ReorderCatalog = catalog()) =>
  diagnoseReorder([l], c).lines[0]!;
const codes = (l: ReturnType<typeof one>) => l.issues.map((i) => i.code);

describe('diagnoseReorder (spec 024 §8.3-8.4)', () => {
  it('#30 línea íntegra y vigente => AVAILABLE; candidate.line trae solo productId y quantity', () => {
    const r = one(line());
    expect(r.status).toBe('AVAILABLE');
    expect(r.issues).toEqual([]);
    expect(r.current).toEqual({ unitPrice: '50.00' });
    expect(r.candidate).toEqual({
      line: { productId: P1, quantity: 2 },
      slug: 'roll-california',
      note: null,
      display: {
        name: 'Roll California',
        imageUrl: 'https://cdn.x.io/1.jpg',
        unitPrice: '50.00',
      },
    });
    expect(r.original).toMatchObject({
      productName: 'Roll California',
      quantity: 2,
      unitPrice: '50.00',
    });
  });

  it('#31 producto inexistente o product_id nulo => UNAVAILABLE + PRODUCT_REMOVED, candidate y current null', () => {
    for (const l of [line({ productId: null }), line({ productId: P2 })]) {
      const r = one(l, catalog({ offers: new Map([[P2, { state: 'UNKNOWN', price: null }]]) }));
      expect(r).toMatchObject({ status: 'UNAVAILABLE', current: null, candidate: null });
      expect(r.issues).toEqual([
        expect.objectContaining({ code: 'PRODUCT_REMOVED', severity: 'blocking' }),
      ]);
    }
  });

  it('#32 inactivo/categoría oculta => PRODUCT_INACTIVE; agotado => PRODUCT_OUT_OF_STOCK con current.unitPrice', () => {
    const hidden = one(
      line(),
      catalog({ offers: new Map([[P1, { state: 'HIDDEN', price: '50.00' }]]) }),
    );
    expect(hidden).toMatchObject({ status: 'UNAVAILABLE', candidate: null, current: null });
    expect(codes(hidden)).toEqual(['PRODUCT_INACTIVE']);
    const sold = one(
      line(),
      catalog({ offers: new Map([[P1, { state: 'SOLD_OUT', price: '55.00' }]]) }),
    );
    expect(sold).toMatchObject({ status: 'UNAVAILABLE', candidate: null });
    expect(sold.current).toEqual({ unitPrice: '55.00' });
    expect(sold.issues).toEqual([
      expect.objectContaining({ code: 'PRODUCT_OUT_OF_STOCK', severity: 'blocking' }),
    ]);
  });

  it('#37 cambio de precio => PRICE_CHANGED con previous/current; la línea sigue AVAILABLE', () => {
    const r = one(line(), catalog({ offers: new Map([[P1, ok('55.00')]]) }));
    expect(r.status).toBe('AVAILABLE');
    expect(r.current).toEqual({ unitPrice: '55.00' });
    expect(r.issues).toEqual([
      expect.objectContaining({
        code: 'PRICE_CHANGED',
        severity: 'info',
        previousUnitPrice: '50.00',
        currentUnitPrice: '55.00',
      }),
    ]);
    expect(one(line()).issues).toEqual([]);
  });

  it('#38 cantidad > 99 => QUANTITY_ADJUSTED (from/to) y cantidad 99; nota > 140 o con control => NOTE_DROPPED', () => {
    const q = one(line({ quantity: 150 }));
    expect(q.status).toBe('AVAILABLE');
    expect(q.issues).toEqual([
      expect.objectContaining({ code: 'QUANTITY_ADJUSTED', from: 150, to: 99, severity: 'info' }),
    ]);
    expect(q.candidate!.line.quantity).toBe(99);
    const long = one(line({ notes: 'x'.repeat(141) }));
    expect(long.issues).toEqual([
      expect.objectContaining({ code: 'NOTE_DROPPED', severity: 'info' }),
    ]);
    expect(long.candidate!.note).toBeNull();
    expect(long.status).toBe('AVAILABLE');
    expect(codes(one(line({ notes: 'ho\u0007la' })))).toEqual(['NOTE_DROPPED']);
    const fine = one(line({ notes: '  sin wasabi ' }));
    expect(fine.candidate!.note).toBe('sin wasabi');
    expect(fine.issues).toEqual([]);
  });

  it('#39 sucursal inactiva => todas UNAVAILABLE + BRANCH_UNAVAILABLE sin evaluar el catálogo', () => {
    const lines = [line({ lineNo: 1 }), line({ lineNo: 2, productId: P2 })];
    const { lines: out, summary } = diagnoseReorder(lines, {
      branchActive: false,
      offers: new Map(),
      presentation: new Map(),
    });
    for (const l of out) {
      expect(l).toMatchObject({ status: 'UNAVAILABLE', current: null, candidate: null });
      expect(l.issues).toEqual([
        expect.objectContaining({ code: 'BRANCH_UNAVAILABLE', severity: 'blocking' }),
      ]);
    }
    expect(summary).toMatchObject({
      available: 0,
      unavailable: 2,
      canAddAny: false,
      units: 0,
      estimatedSubtotal: '0.00',
    });
  });

  it('#41 summary: contadores, units y estimatedSubtotal en centavos solo de las AVAILABLE', () => {
    const lines = [
      line({ lineNo: 1, quantity: 2 }), // disponible: 2 x 50.00 = 100.00
      line({ lineNo: 2, productId: P2 }), // retirado
      line({ lineNo: 3, quantity: 3 }), // disponible: 3 x 50.00 = 150.00
    ];
    const { summary } = diagnoseReorder(lines, catalog({ offers: new Map([[P1, ok('50.00')]]) }));
    expect(summary).toEqual({
      lines: 3,
      available: 2,
      unavailable: 1,
      priceChanged: 0,
      units: 5,
      estimatedSubtotal: '250.00',
      canAddAny: true,
    });
  });

  it('#41 sin líneas agregables => canAddAny=false; priceChanged cuenta líneas con el aviso', () => {
    const { summary } = diagnoseReorder(
      [line()],
      catalog({ offers: new Map([[P1, ok('60.00')]]) }),
    );
    expect(summary).toMatchObject({ priceChanged: 1, available: 1, estimatedSubtotal: '120.00' });
    expect(diagnoseReorder([], catalog()).summary).toEqual({
      lines: 0,
      available: 0,
      unavailable: 0,
      priceChanged: 0,
      units: 0,
      estimatedSubtotal: '0.00',
      canAddAny: false,
    });
  });

  it('#44 diagnóstico determinista y estable entre ejecuciones', () => {
    const lines = [line({ lineNo: 2 }), line({ lineNo: 1, notes: 'sin wasabi' })];
    const a = diagnoseReorder(lines, catalog());
    const b = diagnoseReorder([...lines].reverse(), catalog());
    expect(b).toEqual(a);
  });

  it('#76 líneas idénticas no se fusionan (una por lineNo) y se ordenan por lineNo', () => {
    const out = diagnoseReorder([line({ lineNo: 2 }), line({ lineNo: 1 })], catalog()).lines;
    expect(out.map((l) => l.lineNo)).toEqual([1, 2]);
  });

  it('#29 no copia precios históricos como verdad: candidate solo trae ids, cantidad, nota y datos vigentes', () => {
    const r = one(line({ unitPrice: '1.00' }), catalog({ offers: new Map([[P1, ok('50.00')]]) }));
    expect(JSON.stringify(r.candidate)).not.toContain('"1.00"');
    expect(r.candidate!.display.unitPrice).toBe('50.00');
  });

  it('producto ordenable sin presentación (desapareció entre lecturas) => PRODUCT_REMOVED, nunca excepción', () => {
    const r = one(line(), catalog({ presentation: new Map() }));
    expect(r).toMatchObject({ status: 'UNAVAILABLE', candidate: null });
    expect(codes(r)).toEqual(['PRODUCT_REMOVED']);
  });
});
