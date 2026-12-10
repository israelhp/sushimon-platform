import { describe, expect, it } from 'vitest';
import type { CustomerAddressResponse } from '@/lib/data-access/models';
import { toAddress, toCreateRequest, toUpdateRequest, zoneFromApi, zoneToApi } from './account';

describe('zona de la dirección (F05): «N» de la UI ↔ «Zona N» de la API', () => {
  it('ciudad de Guatemala: de la API a la UI quita «Zona »; sin zona (dirección antigua) queda vacía', () => {
    expect(zoneFromApi('Zona 10', 'Guatemala', 'Guatemala')).toBe('10');
    expect(zoneFromApi('zona 05', 'Guatemala', 'Guatemala')).toBe('5');
    expect(zoneFromApi(null, 'Guatemala', 'Guatemala')).toBe('');
    // Fuera de la ciudad es texto libre y no se reinterpreta.
    expect(zoneFromApi('Zona 10', 'Guatemala', 'Mixco')).toBe('Zona 10');
    expect(zoneFromApi('Colonia Lomas', 'Guatemala', 'Mixco')).toBe('Colonia Lomas');
  });

  it('de la UI a la API: número ⇒ «Zona N»; vacío ⇒ null; lo demás se envía y decide el servidor', () => {
    expect(zoneToApi('10', 'Guatemala', 'Guatemala')).toBe('Zona 10');
    expect(zoneToApi(' 05 ', 'Guatemala', 'Guatemala')).toBe('Zona 5');
    expect(zoneToApi('', 'Guatemala', 'Guatemala')).toBeNull();
    expect(zoneToApi('abc', 'Guatemala', 'Guatemala')).toBe('abc');
    expect(zoneToApi('  Colonia   Lomas ', 'Guatemala', 'Mixco')).toBe('Colonia Lomas');
    expect(zoneToApi('10', 'Guatemala', 'Mixco')).toBe('10');
    // Edición parcial sin lugar conocido: un número solo puede ser una zona de la ciudad.
    expect(zoneToApi('7')).toBe('Zona 7');
  });

  it('toAddress y los cuerpos de creación/edición aplican la conversión', () => {
    const response: CustomerAddressResponse = {
      id: 'a1',
      label: 'Casa',
      department: { id: 'd', name: 'Guatemala' },
      municipality: { id: 'm', name: 'Guatemala' },
      zone: 'Zona 12',
      addressLine: '5a avenida 1-23',
      referenceNote: null,
      latitude: null,
      longitude: null,
      locationSource: null,
      isDefault: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(toAddress(response).zone).toBe('12');
    const input = {
      label: 'home' as const,
      municipalityId: 'm',
      department: 'Guatemala',
      municipality: 'Guatemala',
      zone: '12',
      line: '5a avenida 1-23',
    };
    expect(toCreateRequest(input).zone).toBe('Zona 12');
    expect(toUpdateRequest(input)['zone']).toBe('Zona 12');
    expect(toUpdateRequest({ zone: '' })['zone']).toBeNull();
    expect(toUpdateRequest({ line: 'otra' })).not.toHaveProperty('zone');
  });
});

describe('coordenadas de la dirección (0027)', () => {
  const base = {
    label: 'home' as const,
    municipalityId: 'm1',
    department: 'Guatemala',
    municipality: 'Guatemala',
    zone: '10',
    line: '6a avenida 12-34',
  };

  it('creación: con punto envía latitud, longitud y origen; sin punto no envía nada', () => {
    expect(
      toCreateRequest({ ...base, latitude: 14.6349, longitude: -90.5069, locationSource: 'MAP' }),
    ).toMatchObject({ latitude: 14.6349, longitude: -90.5069, locationSource: 'MAP' });
    const none = toCreateRequest(base);
    expect(none).not.toHaveProperty('latitude');
    expect(none).not.toHaveProperty('locationSource');
  });

  it('edición: null borra el punto y su origen; ausente no los toca', () => {
    expect(toUpdateRequest({ latitude: null, longitude: null })).toMatchObject({
      latitude: null,
      longitude: null,
      locationSource: null,
    });
    expect(toUpdateRequest({ line: 'otra calle 1-23' })).not.toHaveProperty('latitude');
    expect(
      toUpdateRequest({ latitude: 14.6, longitude: -90.5, locationSource: 'GPS' }),
    ).toMatchObject({ latitude: 14.6, longitude: -90.5, locationSource: 'GPS' });
  });

  it('un punto sin origen conocido no inventa uno', () => {
    expect(toCreateRequest({ ...base, latitude: 14.6, longitude: -90.5 })).not.toHaveProperty(
      'locationSource',
    );
  });
});
