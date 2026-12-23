'use client';

import { ArrowRight, LifeBuoy, PackageSearch, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Moni, type MoniPose } from '@/components/art/Moni';
import { cn } from '@/lib/cn';
import { STORE_ROUTES } from '@/features/store-shell/nav';

const CARD =
  'relative flex min-h-[100px] min-w-0 flex-col items-start justify-between gap-2 rounded-3xl p-3 text-left shadow-card transition hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0.5 max-[359px]:min-h-[92px] min-[400px]:p-3.5 sm:min-h-[96px] sm:flex-row sm:items-center sm:justify-start sm:gap-4 sm:p-5';
const OUTLINE = 'border-[1.5px] border-secondary/70 bg-surface text-fg no-underline';
const ICON_BOX =
  'flex h-9 w-9 flex-none items-center justify-center rounded-xl min-[400px]:h-10 min-[400px]:w-10 sm:h-14 sm:w-14 sm:rounded-2xl';
const TITLE =
  'disp block text-[clamp(14px,4.6vw,20px)] leading-[1.05] sm:text-[22px] sm:leading-none lg:text-[28px]';
const SUB =
  'mt-1 block text-[11.5px] font-semibold leading-tight max-[359px]:text-[10px] min-[400px]:text-[12.5px] sm:text-sm';
const ARROW = 'absolute right-3 top-3 h-5 w-5 flex-none sm:static sm:h-6 sm:w-6';

function CardBody({
  icon,
  iconClass,
  title,
  sub,
  subClass,
  nowrap,
  moni,
  moniClass,
}: {
  icon: ReactNode;
  iconClass: string;
  title: string;
  sub: string;
  subClass?: string;
  nowrap?: boolean;
  /** Moni decorativa asomando por el borde derecho de la tarjeta (solo pantallas anchas, ver `moniClass`). */
  moni?: MoniPose;
  moniClass?: string;
}) {
  return (
    <>
      {moni ? (
        <Moni
          pose={moni}
          className={cn(
            'pointer-events-none absolute bottom-0 hidden h-[165%] w-auto translate-y-[14%]',
            moniClass,
          )}
        />
      ) : null}
      <span className={cn(ICON_BOX, iconClass)}>{icon}</span>
      <span className="min-w-0 sm:flex-1">
        <strong className={cn(TITLE, nowrap && 'whitespace-nowrap')}>{title}</strong>
        <span className={cn(SUB, subClass ?? 'text-muted')}>{sub}</span>
      </span>
      <ArrowRight className={ARROW} aria-hidden="true" />
    </>
  );
}

/** "¿Tenés hambre?": Pedir ahora, Consultá tu orden y Reclamo. */
export function ActionCards() {
  const t = useTranslations();

  return (
    <section aria-labelledby="hambre" className="grid grid-cols-2 gap-3 sm:gap-4">
      <div className="col-span-2 -mb-1 flex items-baseline gap-2">
        <h2 id="hambre" className="disp text-[22px] sm:text-[28px]">
          {t('home.hungry')}
        </h2>
        <p className="text-[14px] font-semibold text-fg max-[379px]:hidden">
          {t('home.chooseOption')}
        </p>
      </div>
      <div className="col-span-2 grid auto-rows-fr grid-cols-2 gap-3 sm:gap-4">
        <Link
          href={STORE_ROUTES.menu}
          className={cn(CARD, 'col-span-2 overflow-hidden bg-primary text-onprimary')}
        >
          <CardBody
            moni="ramen"
            moniClass="right-24 md:block"
            nowrap
            icon={<ShoppingBag className="h-5 w-5 sm:h-7 sm:w-7" aria-hidden="true" />}
            iconClass="bg-white/20"
            title={t('home.orderNow')}
            sub={t('home.orderNowSub')}
            subClass="text-white dark:text-[rgb(var(--on-band-amber))]"
          />
        </Link>
        <Link href={STORE_ROUTES.track} className={cn(CARD, OUTLINE, 'overflow-hidden')}>
          <CardBody
            moni="cheeks"
            moniClass="right-16 xl:block"
            icon={<PackageSearch className="h-5 w-5 sm:h-7 sm:w-7" aria-hidden="true" />}
            iconClass="bg-primary text-onprimary"
            title={t('home.trackTitle')}
            sub={t('home.trackSub')}
          />
        </Link>
        <Link href={STORE_ROUTES.incidents} className={cn(CARD, OUTLINE, 'overflow-hidden')}>
          <CardBody
            moni="stop"
            moniClass="right-16 xl:block"
            icon={<LifeBuoy className="h-5 w-5 sm:h-7 sm:w-7" aria-hidden="true" />}
            iconClass="bg-secondary text-onsecondary"
            title={t('home.helpTitle')}
            sub={t('home.helpSub')}
          />
        </Link>
      </div>
    </section>
  );
}
