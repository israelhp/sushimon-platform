'use client';

import { TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import type { PublicBranch } from '@/lib/data-access/models';
import { MIN_ADDRESS_LENGTH } from '@/features/order-mode/draft';
import { BranchNotAcceptingNotice } from '@/features/branch-schedule/components/BranchNotAcceptingNotice';
import { useBranchesAvailability } from '@/features/branch-schedule/hooks';
import { useAvailabilityText } from '@/features/branch-schedule/use-availability-text';
import { usePublicBranches } from '@/features/branches/hooks';
import { useBranchChangeInvalidation } from '@/features/order-mode/branch-selection';
import { useOrderMode } from '@/features/order-mode/order-mode-context';
import { LocationPicker } from '@/features/location/LocationPicker';
import { usePointCoverage } from '@/features/location/use-point-coverage';
import type { LocationValue } from '@/features/location/geo';
import { STORE_ROUTES } from '../nav';
import { useOrderSheet, type OrderSheetNotice } from '../store-shell-context';
import { ErrorNotice } from './ErrorNotice';

/**
 * Hoja «Pedir ahora» (ADR-0036: la tienda es solo a domicilio e inmediata). Pide el punto en el mapa y la
 * dirección exacta; PedidosYa decide la cobertura por coordenadas (ADR-0013, addendum) y el servidor asigna la sucursal. Si no hay cobertura o la sucursal está
 * cerrada solo informa (sin ofrecer recoger ni programar). Al confirmar guarda el modo (preferencia del dispositivo) y
 * lleva al menú; el servidor vuelve a validar todo al crear el pedido.
 */
export function OrderModeSheet() {
  const { isOpen, notice, close } = useOrderSheet();
  if (!isOpen) return null;
  return <OrderModeSheetDialog notice={notice} onClose={close} />;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="err">
      {message}
    </p>
  ) : null;
}

function OrderModeSheetDialog({
  notice,
  onClose,
}: {
  notice: OrderSheetNotice | null;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const uid = useId();
  const { mode, setMode } = useOrderMode();
  const publicQuery = usePublicBranches();
  const invalidateOnBranchChange = useBranchChangeInvalidation();
  const publicBranches = useMemo(() => publicQuery.data ?? [], [publicQuery.data]);

  const availability = useBranchesAvailability(publicBranches.map((b) => b.id));
  const accepting = (id: string) => availability.byId[id]?.isAcceptingOrders;
  const availabilityText = useAvailabilityText();

  const [line, setLine] = useState(mode.address?.line ?? '');
  const [location, setLocation] = useState<LocationValue | null>(mode.location ?? null);
  const [lineError, setLineError] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // La cobertura la decide PedidosYa con el punto confirmado (ADR-0013, addendum): sin departamento, municipio ni zona.
  const coverage = usePointCoverage(location);
  const point = coverage.data;
  const assignedId = point?.status === 'COVERED' ? (point.branch?.id ?? null) : null;
  const activeBranch: PublicBranch | undefined = assignedId
    ? publicBranches.find((b) => b.id === assignedId)
    : undefined;

  // Sucursal cerrada: informativo (ADR-0036 D5), sin ofrecer programar.
  const closedNow = !!activeBranch && accepting(activeBranch.id) === false ? activeBranch : null;
  const allClosed =
    publicBranches.length > 0 && publicBranches.every((b) => accepting(b.id) === false);
  const soonestOpens = useMemo(() => {
    const list = Object.values(availability.byId).flatMap((a) =>
      a?.nextOpensAt ? [{ at: a.nextOpensAt, serverTime: a.serverTime }] : [],
    );
    return list.sort((x, y) => x.at.localeCompare(y.at))[0] ?? null;
  }, [availability.byId]);

  const unknownReason = point?.status === 'UNKNOWN' ? point.reason : undefined;
  const unknownKey = (
    unknownReason === 'BRANCH_COORDINATES_MISSING'
      ? 'pointCoverage.unknownNoBranchPoint'
      : unknownReason === 'PROVIDER_DISABLED' || unknownReason === 'INTEGRATION_NOT_CONFIGURED'
        ? 'pointCoverage.unknownIntegrationOff'
        : 'pointCoverage.unknown'
  ) as 'pointCoverage.unknown';

  const submit = () => {
    const lineMissing = line.trim().length < MIN_ADDRESS_LENGTH;
    setLineError(lineMissing);
    setLocationError(!location);
    setSubmitError('');
    if (lineMissing || !location) return;
    if (!assignedId) {
      setSubmitError(
        coverage.isPending
          ? t('pointCoverage.checking')
          : point?.status === 'NOT_COVERED'
            ? t('pointCoverage.notCovered')
            : t(unknownKey),
      );
      return;
    }
    setMode({
      type: 'delivery',
      branchId: assignedId,
      // Sin municipio ni zona: la cobertura es por punto. El checkout sigue pidiéndolos hasta su propia migración.
      address: {
        department: '',
        municipality: '',
        zone: '',
        line: line.trim(),
        references: mode.address?.references ?? '',
      },
      location,
    });
    invalidateOnBranchChange(mode.branchId, assignedId);
    onClose();
    router.push(STORE_ROUTES.menu);
  };

  const loadFailed = publicQuery.isError;
  const loading = !loadFailed && publicQuery.isPending;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('mode.orderNow')}
      titleClassName="text-[26px]"
      className="md:w-[520px]!"
      footer={
        <button
          type="button"
          className="btn btn-primary w-full"
          onClick={submit}
          disabled={!publicQuery.data}
        >
          {t('mode.seeMenu')}
        </button>
      }
    >
      <div className="flex flex-col gap-5">
        {notice === 'branchRemoved' ? (
          <p className="notice notice-warn" role="status">
            <TriangleAlert className="mt-0.5 h-[18px] w-[18px] flex-none" aria-hidden="true" />
            {t('mode.branchRemoved')}
          </p>
        ) : null}

        {loadFailed ? (
          <ErrorNotice
            message={t('mode.branchesError')}
            onRetry={() => void publicQuery.refetch()}
          />
        ) : null}

        <fieldset className="flex flex-col gap-3">
          <legend className="lbl">{t('mode.where')}</legend>
          {loading ? (
            <div className="grid gap-3" aria-busy="true">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <>
              <LocationPicker
                value={location}
                onConfirm={(v) => {
                  setLocation(v);
                  setLocationError(false);
                  setSubmitError('');
                }}
              />
              {locationError ? (
                <p className="err" role="alert">
                  {t('pointCoverage.pickPoint')}
                </p>
              ) : null}

              <div>
                <label className="lbl" htmlFor={`${uid}-addr`}>
                  {t('checkout.exactAddress')}
                </label>
                <input
                  id={`${uid}-addr`}
                  className="input"
                  autoComplete="off"
                  aria-invalid={lineError}
                  aria-describedby={lineError ? `${uid}-addr-error` : undefined}
                  placeholder={t('mode.addressPh')}
                  value={line}
                  onChange={(e) => {
                    setLine(e.target.value);
                    setLineError(false);
                  }}
                />
                <FieldError
                  id={`${uid}-addr-error`}
                  message={lineError ? t('mode.errAddress') : undefined}
                />
              </div>

              {location ? (
                <p
                  className={`notice ${point?.status === 'COVERED' ? 'notice-ok' : 'notice-warn'}`}
                  role="status"
                  aria-live="polite"
                >
                  {coverage.isPending
                    ? t('pointCoverage.checking')
                    : point?.status === 'COVERED'
                      ? t('pointCoverage.covered', { branch: point.branch?.name ?? '' })
                      : point?.status === 'NOT_COVERED'
                        ? t('pointCoverage.notCovered')
                        : t(unknownKey)}
                  {coverage.isError || point?.status === 'UNKNOWN' ? (
                    <button
                      type="button"
                      className="link-btn ml-2"
                      onClick={() => void coverage.refetch()}
                    >
                      {t('pointCoverage.retry')}
                    </button>
                  ) : null}
                </p>
              ) : null}
              <p className="text-[12px] text-muted">{t('mode.savedNote')}</p>
            </>
          )}
        </fieldset>

        {closedNow ? (
          <BranchNotAcceptingNotice
            name={closedNow.name}
            availability={availability.byId[closedNow.id]}
          />
        ) : allClosed ? (
          <p className="notice notice-warn" role="status">
            <TriangleAlert className="mt-0.5 h-[18px] w-[18px] flex-none" aria-hidden="true" />
            <span>
              {t('mode.allClosed')}
              {soonestOpens
                ? ` ${t('branchSchedule.notice.opensLater', { when: availabilityText.when(soonestOpens.at, soonestOpens.serverTime) })}`
                : ''}
            </span>
          </p>
        ) : null}

        {submitError ? (
          <p className="err" role="alert">
            {submitError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
