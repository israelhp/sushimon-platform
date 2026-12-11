/**
 * Reglas de direcciones guardadas del cliente (F05). Funciones puras: sin Nest, sin base de datos.
 * Invariantes (specs/009-customer-addresses, ADR-0014):
 *  - Máximo 10 direcciones por cliente (espejo de la UI del prototipo).
 *  - Duplicado = misma línea normalizada + mismo municipio + misma zona. La etiqueta y la referencia no cuentan.
 *  - Guardar una dirección NO valida cobertura ni tarifa: solo se valida formato y existencia del municipio.
 *  - Zona: OBLIGATORIA en la ciudad de Guatemala («Zona N», N 1..25); libre y opcional (≤ 60) en los demás municipios.
 */

import {
  coordinateIssues,
  isLocationSource,
  roundCoordinate,
  type CoordinateIssue,
  type LocationSource,
} from '../../common/geo/coordinates.js';

export { roundCoordinate };

export const ADDRESS_LIMIT = 10;
export const LABEL_MAX = 40;
export const ADDRESS_LINE_MAX = 200;
export const REFERENCE_MAX = 200;
export const ZONE_MAX = 60;
export const CITY_ZONE_MIN = 1;
export const CITY_ZONE_MAX = 25;

export interface AddressViolation {
  path: string;
  code: string;
  message: string;
}

export type AddressNormalizeResult<T> =
  { ok: true; value: T } | { ok: false; violations: AddressViolation[] };

/** Entrada ya tipada por el DTO (campos ausentes = undefined). Los textos aún sin normalizar. */
export interface AddressFieldsInput {
  label?: string;
  zone?: string | null;
  addressLine?: string;
  referenceNote?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** GPS | MAP | MANUAL. Solo con coordenadas; `null` = sin dato. */
  locationSource?: string | null;
}

/** Campos persistibles tras normalizar. `null` = vacío en BD. */
export interface NormalizedAddressFields {
  label: string;
  zone: string | null;
  addressLine: string;
  referenceNote: string | null;
  latitude: number | null;
  longitude: number | null;
  locationSource: LocationSource | null;
}

/** Quita caracteres de control, colapsa espacios y recorta. Nunca altera mayúsculas ni tildes. */
export function normalizeText(raw: string): string {
  return raw
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function charLength(value: string): number {
  return [...value].length;
}

function violation(path: string, code: string, message: string): AddressViolation {
  return { path, code, message };
}

/** Normaliza y valida un conjunto de campos. Valida solo los que llegan definidos (útil para PATCH). */
export function normalizeAddressFields(
  input: AddressFieldsInput,
): AddressNormalizeResult<Partial<NormalizedAddressFields>> {
  const violations: AddressViolation[] = [];
  const value: Partial<NormalizedAddressFields> = {};

  if (input.label !== undefined) {
    const label = normalizeText(input.label);
    if (charLength(label) < 1 || charLength(label) > LABEL_MAX) {
      violations.push(
        violation('label', 'LABEL_LENGTH', `label: debe tener entre 1 y ${LABEL_MAX} caracteres`),
      );
    } else value.label = label;
  }

  if (input.addressLine !== undefined) {
    const line = normalizeText(input.addressLine);
    if (charLength(line) < 1 || charLength(line) > ADDRESS_LINE_MAX) {
      violations.push(
        violation(
          'addressLine',
          'ADDRESS_LINE_LENGTH',
          `addressLine: debe tener entre 1 y ${ADDRESS_LINE_MAX} caracteres`,
        ),
      );
    } else value.addressLine = line;
  }

  if (input.zone !== undefined) {
    const zone = input.zone === null ? '' : normalizeText(input.zone);
    if (charLength(zone) > ZONE_MAX) {
      violations.push(violation('zone', 'ZONE_LENGTH', `zone: máximo ${ZONE_MAX} caracteres`));
    } else value.zone = zone === '' ? null : zone;
  }

  if (input.referenceNote !== undefined) {
    const note = input.referenceNote === null ? '' : normalizeText(input.referenceNote);
    if (charLength(note) > REFERENCE_MAX) {
      violations.push(
        violation(
          'referenceNote',
          'REFERENCE_LENGTH',
          `referenceNote: máximo ${REFERENCE_MAX} caracteres`,
        ),
      );
    } else value.referenceNote = note === '' ? null : note;
  }

  // Coordenadas: el servicio fusiona latitud y longitud antes de llamar, así que siempre van juntas.
  // Ambas nulas = sin coordenadas; una sola nula = error (no se inventa una coordenada). Operación solo en Guatemala.
  let coordsPresent = false;
  if (input.latitude !== undefined || input.longitude !== undefined) {
    const lat = input.latitude ?? null;
    const lng = input.longitude ?? null;
    const issues = coordinateIssues(lat, lng);
    for (const issue of issues) violations.push(coordinateViolation(issue));
    if (issues.length === 0) {
      coordsPresent = lat !== null && lng !== null;
      value.latitude = lat === null ? null : roundCoordinate(lat);
      value.longitude = lng === null ? null : roundCoordinate(lng);
      // Sin coordenadas no hay origen que conservar.
      if (!coordsPresent) value.locationSource = null;
    }
  }

  // Origen de las coordenadas (0027): solo GPS | MAP | MANUAL, y solo si hay coordenadas.
  if (input.locationSource !== undefined) {
    if (input.locationSource === null) {
      value.locationSource = null;
    } else if (!isLocationSource(input.locationSource)) {
      violations.push(
        violation(
          'locationSource',
          'LOCATION_SOURCE_INVALID',
          'locationSource: debe ser GPS, MAP o MANUAL',
        ),
      );
    } else if (!coordsPresent) {
      violations.push(
        violation(
          'locationSource',
          'LOCATION_SOURCE_WITHOUT_COORDINATES',
          'locationSource: requiere latitude y longitude',
        ),
      );
    } else {
      value.locationSource = input.locationSource;
    }
  }

  if (violations.length > 0) return { ok: false, violations };
  return { ok: true, value };
}

function coordinateViolation(issue: CoordinateIssue): AddressViolation {
  switch (issue) {
    case 'COORDINATES_PAIR':
      return violation(
        'coordinates',
        'COORDINATES_PAIR',
        'latitude y longitude deben enviarse juntas o ambas nulas',
      );
    case 'LATITUDE_RANGE':
      return violation('latitude', 'LATITUDE_RANGE', 'latitude: debe estar entre -90 y 90');
    case 'LONGITUDE_RANGE':
      return violation('longitude', 'LONGITUDE_RANGE', 'longitude: debe estar entre -180 y 180');
    case 'COORDINATES_OUTSIDE_GUATEMALA':
      return violation(
        'coordinates',
        'COORDINATES_OUTSIDE_GUATEMALA',
        'Las coordenadas deben estar dentro de Guatemala',
      );
  }
}

/**
 * Clave de duplicado: línea en minúsculas (NFC), municipio y zona. La zona vacía y la nula cuentan igual.
 * Dos direcciones con la misma línea en municipios distintos NO son duplicadas.
 */
export function duplicateKey(input: {
  addressLine: string;
  municipalityId: string;
  zone: string | null;
}): string {
  const line = normalizeText(input.addressLine).normalize('NFC').toLowerCase();
  const zone = (input.zone ?? '').normalize('NFC').toLowerCase();
  return `${line}|${input.municipalityId}|${zone}`;
}

/** Límite de direcciones: `count` ya guardadas; se permite crear mientras sea menor que el límite. */
export function canAddAddress(count: number): boolean {
  return count < ADDRESS_LIMIT;
}

/** Minúsculas, sin tildes ni marcas diacríticas y con espacios colapsados: clave de comparación de nombres geográficos. */
function geoKey(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * ¿Es la ciudad de Guatemala? El municipio «Guatemala» del departamento «Guatemala» (el catálogo F09 los siembra con
 * esos nombres: migración 0007). Se identifica por nombre normalizado (sin tildes, mayúsculas ni espacios extra) y NO
 * por id: los UUID se generan por entorno. «Guatemala» como municipio de otro departamento (si existiera) no cuenta.
 */
export function isGuatemalaCity(municipalityName: string, departmentName: string): boolean {
  return geoKey(municipalityName) === 'guatemala' && geoKey(departmentName) === 'guatemala';
}

const CITY_ZONE_PATTERN = /^zona\s*(\d{1,2})$/i;

/**
 * Regla de zona según el municipio, sobre la zona ya normalizada por `normalizeAddressFields` (null = vacía).
 *  - Ciudad de Guatemala: obligatoria (`ZONE_REQUIRED`), formato «Zona N» con N entero 1..25 (`ZONE_INVALID`) y se
 *    canonicaliza (`zona 05`, ` Zona  10 ` → `Zona 10`): la misma etiqueta que usa F09 (`zoneLabel`).
 *  - Otros municipios: sin cambios (opcional, texto libre ≤ 60).
 */
export function applyZoneRule(
  zone: string | null,
  cityOfGuatemala: boolean,
): AddressNormalizeResult<string | null> {
  if (!cityOfGuatemala) return { ok: true, value: zone };
  if (zone === null) {
    return {
      ok: false,
      violations: [
        violation(
          'zone',
          'ZONE_REQUIRED',
          'zone: obligatoria en la ciudad de Guatemala (Zona 1 a 25)',
        ),
      ],
    };
  }
  const match = CITY_ZONE_PATTERN.exec(zone);
  const n = match ? Number(match[1]) : NaN;
  if (!Number.isInteger(n) || n < CITY_ZONE_MIN || n > CITY_ZONE_MAX) {
    return {
      ok: false,
      violations: [
        violation(
          'zone',
          'ZONE_INVALID',
          `zone: debe tener el formato «Zona N» con N entre ${CITY_ZONE_MIN} y ${CITY_ZONE_MAX}`,
        ),
      ],
    };
  }
  return { ok: true, value: `Zona ${n}` };
}
