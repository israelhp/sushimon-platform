import {
  coordinateIssues,
  GUATEMALA_BOUNDS,
  inGuatemalaBox,
  isLocationSource,
  roundCoordinate,
} from './coordinates.js';

describe('coordinateIssues', () => {
  it('ambas nulas o ausentes = sin coordenadas (válido)', () => {
    expect(coordinateIssues(null, null)).toEqual([]);
    expect(coordinateIssues(undefined, undefined)).toEqual([]);
  });

  it('una sola presente => COORDINATES_PAIR', () => {
    expect(coordinateIssues(14.6, null)).toEqual(['COORDINATES_PAIR']);
    expect(coordinateIssues(undefined, -90.5)).toEqual(['COORDINATES_PAIR']);
  });

  it('puntos de Guatemala válidos (centro de la ciudad, Quetzaltenango, Petén)', () => {
    for (const [la, lo] of [
      [14.5948, -90.5126],
      [14.8347, -91.5184],
      [16.9, -89.9],
    ] as const) {
      expect(coordinateIssues(la, lo), `${la},${lo}`).toEqual([]);
    }
  });

  it('rango geográfico y no finitos', () => {
    expect(coordinateIssues(91, -90.5)).toEqual(['LATITUDE_RANGE']);
    expect(coordinateIssues(14.6, -181)).toEqual(['LONGITUDE_RANGE']);
    expect(coordinateIssues(Number.NaN, Number.POSITIVE_INFINITY)).toEqual([
      'LATITUDE_RANGE',
      'LONGITUDE_RANGE',
    ]);
  });

  it('latitud y longitud invertidas se rechazan (latitud fuera de rango)', () => {
    expect(coordinateIssues(-90.5126, 14.5948)).toEqual(['LATITUDE_RANGE']);
  });

  it('fuera de Guatemala: Montevideo, México DF, el origen', () => {
    for (const [la, lo] of [
      [-34.9143, -56.1814],
      [19.4326, -99.1332],
      [0, 0],
    ] as const) {
      expect(coordinateIssues(la, lo), `${la},${lo}`).toContain('COORDINATES_OUTSIDE_GUATEMALA');
    }
  });

  it('los bordes de la caja son válidos', () => {
    const b = GUATEMALA_BOUNDS;
    expect(inGuatemalaBox(b.minLat, b.minLng)).toBe(true);
    expect(inGuatemalaBox(b.maxLat, b.maxLng)).toBe(true);
    expect(inGuatemalaBox(b.maxLat + 0.001, b.maxLng)).toBe(false);
  });
});

describe('utilidades', () => {
  it('roundCoordinate deja 7 decimales', () => {
    expect(roundCoordinate(14.59481234567)).toBe(14.5948123);
  });
  it('isLocationSource solo acepta GPS | MAP | MANUAL', () => {
    for (const ok of ['GPS', 'MAP', 'MANUAL']) expect(isLocationSource(ok)).toBe(true);
    for (const bad of ['gps', 'GEOCODE', '', null, undefined, 1])
      expect(isLocationSource(bad)).toBe(false);
  });
});
