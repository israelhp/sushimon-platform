'use client';

import { useTranslations } from 'next-intl';
import type { AddressErrors, AddressForm } from '../checkout-model';
import { Field } from './parts';

/**
 * Dirección exacta y referencias (opcional). Ya no se piden departamento, municipio ni zona: el punto confirmado en el mapa
 * decide la sucursal y PedidosYa cotiza el envío (ADR-0013, addendum 2026-12-14).
 */
export function AddressFields({
  idPrefix = 'd',
  value,
  onChange,
  errors,
}: {
  idPrefix?: string;
  value: AddressForm;
  onChange: (patch: Partial<AddressForm>) => void;
  errors: AddressErrors;
}) {
  const t = useTranslations();
  const err = (key?: Parameters<typeof t>[0]) => (key ? t(key) : undefined);

  return (
    <>
      <Field
        id={`${idPrefix}-addr`}
        label={t('checkout.exactAddress')}
        error={err(errors.address)}
        className="sm:col-span-2"
      >
        {(p) => (
          <input
            {...p}
            type="text"
            autoComplete="street-address"
            maxLength={200}
            placeholder={t('checkout.exactAddressPh')}
            value={value.line}
            onChange={(e) => onChange({ line: e.target.value })}
          />
        )}
      </Field>
      <Field
        id={`${idPrefix}-refs`}
        label={`${t('checkout.references')} (${t('common.optional')})`}
        className="sm:col-span-2"
      >
        {(p) => (
          <input
            {...p}
            type="text"
            autoComplete="off"
            maxLength={200}
            placeholder={t('checkout.referencesPh')}
            value={value.references}
            onChange={(e) => onChange({ references: e.target.value })}
          />
        )}
      </Field>
    </>
  );
}
