import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Moni } from '@/components/art/Moni';

/** 404 de la tienda ("Este roll no existe") con enlace de vuelta al inicio. */
export default async function StoreNotFound() {
  const t = await getTranslations();
  return (
    <div className="wrap flex flex-col items-center gap-4 py-24 text-center">
      <Moni pose="cross" className="h-[300px] w-auto" />
      <h1 className="disp text-[44px]">{t('notFound.title')}</h1>
      <p className="m-0 text-muted">{t('notFound.sub')}</p>
      <Link href="/" className="btn btn-primary no-underline">
        {t('common.backHome')}
      </Link>
    </div>
  );
}
