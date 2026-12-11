'use client';

import { useTranslations } from 'next-intl';
import { LocationField } from '@/features/location/LocationField';
import { PedidosYaCoverageNote } from '@/features/location/PedidosYaCoverageNote';
import type { LocationValue } from '@/features/location/geo';
import { useUpdateAddress } from '@/features/account/hooks';
import { useToast } from '@/components/ui/Toast';
import { useOrderMode } from '@/features/order-mode/order-mode-context';
import { useEffect } from 'react';
import { useCheckoutDraft } from '../checkout-context';
import type { CheckoutData } from '../use-checkout-data';

/**
 * Ubicación de entrega del checkout. El mapa se carga SOLO si el cliente lo pide: con una dirección guardada que ya trae
 * coordenadas solo se muestra el resumen; sin mapa en la portada, el catálogo, el carrito ni al usar una dirección guardada.
 *
 * La ubicación es OPCIONAL para el pedido (nunca bloquea el checkout): sirve para verificar si PedidosYa llega al punto. Con una
 * dirección guardada el punto se guarda también en ella, porque el pedido copia las coordenadas de la dirección guardada.
 */
export function DeliveryLocation({ data }: { data: CheckoutData }) {
  const t = useTranslations('locationPicker');
  const { draft, dispatch } = useCheckoutDraft();
  const update = useUpdateAddress();
  const { mode, update: updateMode } = useOrderMode();
  const modeLocation = mode.location ?? null;
  const hasDraftLocation = draft.location !== null;
  // El punto ya elegido al iniciar el pedido se reutiliza aquí (sin pedirlo de nuevo).
  useEffect(() => {
    if (!hasDraftLocation && modeLocation) dispatch({ type: 'location', location: modeLocation });
  }, [hasDraftLocation, modeLocation, dispatch]);
  const { notify } = useToast();

  const q = data.quoteInputs;
  const savedAddress =
    draft.addressId !== 'other' ? data.addresses.find((a) => a.id === draft.addressId) : undefined;
  const municipalityId = q?.fulfillment.municipalityId ?? savedAddress?.municipalityId ?? null;
  const zone = q?.fulfillment.zone ?? null;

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
    <LocationField value={draft.location} onChange={change} hint={t('purpose')}>
      <PedidosYaCoverageNote
        branchId={q?.cart.branchId ?? null}
        municipalityId={municipalityId}
        zone={zone}
        location={draft.location}
      />
    </LocationField>
  );
}
