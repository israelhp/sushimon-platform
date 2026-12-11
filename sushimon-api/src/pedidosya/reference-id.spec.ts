import { buildTestReferenceId } from './reference-id.js';

describe('buildTestReferenceId', () => {
  it('es determinista, lleva el prefijo TEST y acepta bigint, number y string', () => {
    expect(buildTestReferenceId(1001n, 1)).toBe('SMT-1001-1');
    expect(buildTestReferenceId(1001, 1)).toBe('SMT-1001-1');
    expect(buildTestReferenceId('1001', 2)).toBe('SMT-1001-2');
    expect(buildTestReferenceId(1001n, 1)).toBe(buildTestReferenceId(1001n, 1));
  });

  it('rechaza entradas inseguras o fuera de rango', () => {
    for (const n of ['', '1;DROP', '-1', '12.5', 'abc', '1'.repeat(19)]) {
      expect(() => buildTestReferenceId(n, 1), n).toThrow(RangeError);
    }
    for (const a of [0, -1, 1.5, 100, Number.NaN]) {
      expect(() => buildTestReferenceId(1, a), String(a)).toThrow(RangeError);
    }
  });

  it('cabe en el CHECK de la BD (1–100) y solo usa caracteres seguros', () => {
    const id = buildTestReferenceId('9'.repeat(18), 99);
    expect(id.length).toBeLessThanOrEqual(100);
    expect(id).toMatch(/^[A-Za-z0-9-]+$/);
  });
});
