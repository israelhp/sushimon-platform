import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CENTER,
  formatPoint,
  inGuatemala,
  locationOfAddress,
  parseCoordinate,
  parseManualPoint,
  roundCoord,
  samePoint,
} from './geo';

describe('inGuatemala', () => {
  it('acepta el centro de Ciudad de Guatemala y rechaza Montevideo, México y el origen', () => {
    expect(inGuatemala(DEFAULT_CENTER)).toBe(true);
    expect(inGuatemala({ latitude: -34.9, longitude: -56.2 })).toBe(false);
    expect(inGuatemala({ latitude: 19.43, longitude: -99.13 })).toBe(false);
    expect(inGuatemala({ latitude: 0, longitude: 0 })).toBe(false);
  });
  it('rechaza NaN e infinitos', () => {
    expect(inGuatemala({ latitude: Number.NaN, longitude: -90 })).toBe(false);
    expect(inGuatemala({ latitude: 14, longitude: Number.POSITIVE_INFINITY })).toBe(false);
  });
});

describe('parseCoordinate', () => {
  it('acepta punto y coma decimal y espacios', () => {
    expect(parseCoordinate(' 14.5948 ')).toBe(14.5948);
    expect(parseCoordinate('-90,5126')).toBe(-90.5126);
  });
  it('rechaza vacío, texto y formatos raros', () => {
    for (const bad of ['', ' ', 'abc', '14.5.9', '1e3', '--1', '14,5,9', '٣']) {
      expect(parseCoordinate(bad), bad).toBeNull();
    }
  });
});

describe('parseManualPoint', () => {
  it('válido: redondea a 7 decimales', () => {
    expect(parseManualPoint('14.59481234567', '-90.5126')).toEqual({
      ok: true,
      point: { latitude: 14.5948123, longitude: -90.5126 },
    });
  });
  it('required / invalid / outside', () => {
    expect(parseManualPoint('', '-90.5')).toEqual({ ok: false, error: 'required' });
    expect(parseManualPoint('14.6', '  ')).toEqual({ ok: false, error: 'required' });
    expect(parseManualPoint('x', '-90.5')).toEqual({ ok: false, error: 'invalid' });
    expect(parseManualPoint('-34.9', '-56.2')).toEqual({ ok: false, error: 'outside' });
    // latitud y longitud invertidas (error típico)
    expect(parseManualPoint('-90.5126', '14.5948')).toEqual({ ok: false, error: 'outside' });
  });
});

describe('utilidades', () => {
  it('formatPoint usa 5 decimales y roundCoord 7', () => {
    expect(formatPoint({ latitude: 14.6349, longitude: -90.5069 })).toBe('14.63490, -90.50690');
    expect(roundCoord(14.123456789)).toBe(14.1234568);
  });
  it('samePoint tolera < ~1 m', () => {
    const a = { latitude: 14.6, longitude: -90.5 };
    expect(samePoint(a, { latitude: 14.600001, longitude: -90.500001 })).toBe(true);
    expect(samePoint(a, { latitude: 14.601, longitude: -90.5 })).toBe(false);
  });
  it('locationOfAddress: sin coordenadas => null; sin origen conocido => MAP', () => {
    expect(locationOfAddress({ latitude: null, longitude: null, locationSource: null })).toBeNull();
    expect(locationOfAddress({ latitude: 14.6, longitude: -90.5, locationSource: null })).toEqual({
      latitude: 14.6,
      longitude: -90.5,
      source: 'MAP',
    });
    expect(
      locationOfAddress({ latitude: 14.6, longitude: -90.5, locationSource: 'GPS' })?.source,
    ).toBe('GPS');
  });
});
