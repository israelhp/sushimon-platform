'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { IconBike, IconShop } from '@/components/icons/bo';
import { Banner } from '@/components/ui/Banner';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { useDeliverySettings } from '@/features/delivery-coverage/hooks';
import { errorMessage } from '@/features/bo-orders/error-message';
import type { AdminOrderSummary } from '@/lib/data-access/models';
import { useCourierShipment, useRequestCourier } from '../hooks';
import { useDeliveryActions } from '../use-delivery-actions';
import { DELIVERY_PARAM } from './OwnDeliveriesView';

const LIVE = ['PENDING', 'ESTIMATED', 'CREATED'];

/**
 * «Despachar» un pedido cotizado por PedidosYa (datos reales): el personal elige quién lo lleva.
 *  - Siempre: pedir el repartidor de PedidosYa. La API cotiza y confirma SOLO en TEST (`isTest: true`); aquí nada llama a PedidosYa.
 *  - Solo si la sucursal tiene el reparto propio habilitado (`ownDeliveryZonesEnabled`, apagado por defecto): asignar un motorista
 *    propio (se crea la entrega y se abre Entregas para elegir al motorista; el pedido pasa a reparto propio sin cambiar la tarifa).
 * El servidor decide y valida todo; la web solo refleja el interruptor de la sucursal. Un envío de PedidosYa vivo bloquea ambas.
 */
export function CourierDispatchModal({
  order,
  onClose,
}: {
  order: Pick<AdminOrderSummary, 'id' | 'displayNumber' | 'branchId' | 'branchName'>;
  onClose: () => void;
}) {
  const t = useTranslations('backoffice.dispatch.real');
  const tc = useTranslations('backoffice.dispatch');
  const router = useRouter();
  const toast = useToast();
  const settings = useDeliverySettings(order.branchId);
  const shipment = useCourierShipment(order.id);
  const request = useRequestCourier();
  const actions = useDeliveryActions();
  const [error, setError] = useState<string | null>(null);

  const ownEnabled = settings.data?.ownDeliveryZonesEnabled === true;
  const live = shipment.data?.shipment && LIVE.includes(shipment.data.shipment.state);
  const busy = request.isPending || actions.pending;
  const blocked = busy || !!live;

  const askCourier = () => {
    setError(null);
    request.mutate(order.id, {
      onSuccess: ({ shipment: s }) => {
        toast.notify(
          t('toastCourier', { order: order.displayNumber, code: s?.confirmationCode ?? '—' }),
        );
        onClose();
      },
      onError: (e) => setError(t('error', { message: errorMessage(e) })),
    });
  };

  const assignOwn = async () => {
    setError(null);
    const result = await actions.run({ kind: 'create', orderId: order.id }, order.displayNumber);
    if (result.ok) {
      onClose();
      router.push(
        `/backoffice/entregas?${DELIVERY_PARAM}=${encodeURIComponent(result.result.delivery.id)}`,
      );
    } else if (result.text) setError(t('error', { message: result.text }));
  };

  return (
    <Modal
      open
      zone="bo"
      iconTone="blue"
      icon={<IconBike />}
      title={tc('title')}
      description={`${order.displayNumber} · ${t('subtitle', { branch: order.branchName })}`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {tc('cancel')}
          </button>
        </>
      }
    >
      <Banner zone="bo" tone="info" role="note">
        {t('testNote')}
      </Banner>
      {live && shipment.data?.shipment ? (
        <Banner zone="bo" tone="success" role="status">
          {t('alreadyRequested', { code: shipment.data.shipment.confirmationCode ?? '—' })}
        </Banner>
      ) : null}
      <div className="opt-grid" role="group" aria-label={tc('optionsLabel')}>
        <button type="button" className="opt" disabled={blocked} onClick={askCourier}>
          <span
            className="opt-ic"
            style={{ background: 'var(--bo-secondary-soft)', color: 'var(--bo-text)' }}
          >
            <IconBike size="sm" />
          </span>
          <span className="opt-t">{t('courierOption')}</span>
          <span className="opt-d">{t('courierText')}</span>
        </button>
        {ownEnabled ? (
          <button type="button" className="opt" disabled={blocked} onClick={() => void assignOwn()}>
            <span
              className="opt-ic"
              style={{ background: 'var(--bo-primary-soft)', color: 'var(--bo-primary)' }}
            >
              <IconShop size="sm" />
            </span>
            <span className="opt-t">{t('ownOption')}</span>
            <span className="opt-d">{t('ownText')}</span>
          </button>
        ) : null}
      </div>
      {!ownEnabled ? (
        <p className="sm muted" style={{ fontWeight: 600 }} data-testid="own-riders-off">
          {t('ownOff', { branch: order.branchName })}
        </p>
      ) : null}
      {error ? (
        <Banner zone="bo" tone="danger" role="alert">
          {error}
        </Banner>
      ) : null}
    </Modal>
  );
}
