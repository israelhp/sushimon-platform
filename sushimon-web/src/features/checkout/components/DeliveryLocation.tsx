'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useUpdateAddress } from '@/features/account/hooks';
import { LocationField } from '@/features/location/LocationField';
import type { LocationValue } from '@/features/location/geo';
import { useBranchChangeInvalidation } from '@/features/order-mode/branch-selection';
import { useOrderMode } from '@/features/order-mode/order-mode-context';
import { MIN_ADDRESS_LINE } from '../checkout-model';
import { useCheckoutDraft } from '../checkout-context';
import type { CheckoutData } from '../use-checkout-data';

/**
 * Ubicación de entrega del checkout (OBLIGATORIA). Sin punto se muestra el mapa de una vez; con una dirección guardada que ya
 * trae coordenadas solo se ve el resumen. PedidosYa decide la cobertura por el punto (ADR-0013, addendum) y el servidor asigna
 * la sucursal: si es otra que la del carrito, `CartBranchGuard` muestra el plan de cambio. Sin cobertura no se avanza.
 * Con una dirección guardada el punto se guarda también en ella, porque el pedido copia las coordenadas de la dirección guardada.
 */
export function DeliveryLocation({ data }: { data: CheckoutData }) {
  const t = useTranslations('locationPicker');
  const root = useTranslations();
  const { draft, dispatch } = useCheckoutDraft();
  const update = useUpdateAddress();
  const { mode, update: updateMode } = useOrderMode();
  const invalidateOnBranchChange = useBranchChangeInvalidation();
  const modeLocation = mode.location ?? null;
  const hasDraftLocation = draft.location !== null;
  // El punto ya elegido al iniciar el pedido se reutiliza aquí (sin pedirlo de nuevo).
  useEffect(() => {
    if (!hasDraftLocation && modeLocation) dispatch({ type: 'location', location: modeLocation });
  }, [hasDraftLocation, modeLocation, dispatch]);
  const { notify } = useToast();

  const savedAddress =
    draft.addressId !== 'other' ? data.addresses.find((a) => a.id === draft.addressId) : undefined;

  const point = data.coverage.data;
  const coveredBranchId = point?.status === 'COVERED' ? (point.branch?.id ?? null) : null;
  // La sucursal que cubre se aplica UNA vez por punto (si el cliente cancela el plan de cambio, puede reabrirlo).
  const appliedFor = useRef<LocationValue | null>(null);
  useEffect(() => {
    if (!coveredBranchId || !draft.location || appliedFor.current === draft.location) return;
    appliedFor.current = draft.location;
    updateMode({ type: 'delivery', branchId: coveredBranchId, location: draft.location });
    invalidateOnBranchChange(mode.branchId, coveredBranchId);
  }, [coveredBranchId, draft.location, mode.branchId, updateMode, invalidateOnBranchChange]);

  const unknownReason = point?.status === 'UNKNOWN' ? point.reason : undefined;
  const unknownKey = (
    unknownReason === 'BRANCH_COORDINATES_MISSING'
      ? 'pointCoverage.unknownNoBranchPoint'
      : unknownReason === 'PROVIDER_DISABLED' || unknownReason === 'INTEGRATION_NOT_CONFIGURED'
        ? 'pointCoverage.unknownIntegrationOff'
        : 'pointCoverage.unknown'
  ) as 'pointCoverage.unknown';

  const change = (location: LocationValue | null) => {
    dispatch({ type: 'location', location });
    updateMode({ location });
    if (!savedAddress) return;
    // Dirección guardada: se persiste el punto en ella (el pedido lo copia del servidor). Un fallo no bloquea el pedido.
    update.mutate(
      {
        id: savedAddress.id,
        input: location
          ? {
              latitude: location.latitude,
              longitude: location.longitude,
              locationSource: location.source,
            }
          : { latitude: null, longitude: null },
      },
      { onError: () => notify(t('saveFailed')) },
    );
  };

  return (
    <LocationField
      value={draft.location}
      onChange={change}
      hint={t('purpose')}
      // Si el punto ya se había confirmado se copia enseguida: no hace falta montar el mapa.
      defaultOpen={!modeLocation}
      blockedReason={
        draft.address.line.trim().length < MIN_ADDRESS_LINE
          ? root('pointCoverage.addressFirst')
          : undefined
      }
    >
      {draft.showErrors && !draft.location ? (
        <p className="err m-0" role="alert" tabIndex={-1} data-focus-error>
          {root('pointCoverage.pickPoint')}
        </p>
      ) : null}
      {draft.location ? (
        <p
          className={`notice m-0 ${point?.status === 'COVERED' ? 'notice-ok' : 'notice-warn'}`}
          role="status"
          aria-live="polite"
          {...(draft.showErrors && !coveredBranchId
            ? { tabIndex: -1, 'data-focus-error': true }
            : {})}
        >
          {data.coverage.isPending
            ? root('pointCoverage.checking')
            : point?.status === 'COVERED'
              ? root('pointCoverage.covered', { branch: point.branch?.name ?? '' })
              : point?.status === 'NOT_COVERED'
                ? root('pointCoverage.notCovered')
                : root(unknownKey)}
          {coveredBranchId && data.branchId !== coveredBranchId ? (
            <button
              type="button"
              className="link-btn ml-2"
              onClick={() => updateMode({ branchId: coveredBranchId })}
            >
              {root('pointCoverage.reviewOrder')}
            </button>
          ) : null}
          {data.coverage.isError || point?.status === 'UNKNOWN' ? (
            <button
              type="button"
              className="link-btn ml-2"
              onClick={() => void data.coverage.refetch()}
            >
              {root('pointCoverage.retry')}
            </button>
          ) : null}
        </p>
      ) : null}
    </LocationField>
  );
}
