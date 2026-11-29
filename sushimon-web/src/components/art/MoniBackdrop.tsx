'use client';

import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';
import { Moni, type MoniPose } from './Moni';

/** Pose de fondo (lado izquierdo) por sección de la tienda. Son siluetas de busto: quedan «paradas» sobre el footer. */
const POSE_BY_SECTION: Array<[prefix: string, pose: MoniPose]> = [
  ['/promociones', 'chopsticks'],
  ['/mis-pedidos', 'ramen'],
  ['/pedidos', 'ramen'],
  ['/cuenta', 'chopsticks'],
];

/** Un margen lateral libre = (ancho de pantalla − 1200 px de contenido) / 2. La Moni mide como máximo eso (menos 1 rem). */
function Side({
  pose,
  side,
  tall = false,
}: {
  pose: MoniPose;
  side: 'left' | 'right';
  /** Cuerpo entero (alta y angosta): tope de ancho menor para que no sea más alta que la pantalla. */
  tall?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute bottom-0 -z-10 hidden min-[1640px]:block',
        side === 'left' ? 'left-0' : 'right-0',
      )}
    >
      <Moni
        pose={pose}
        className={cn(
          'h-auto translate-y-[3%] opacity-30 dark:opacity-20',
          tall
            ? 'w-[min(340px,calc((100vw_-_1200px)/2_-_1rem))]'
            : 'w-[min(420px,calc((100vw_-_1200px)/2_-_1rem))]',
          side === 'left' ? 'ml-2' : 'mr-2',
        )}
      />
    </div>
  );
}

/**
 * Monis grandes en los márgenes laterales, justo encima del pie de página. Solo en pantallas ≥ 1640 px y con el ancho
 * de cada margen libre (el contenido mide 1200 px centrado), así no las tapan las tarjetas. NO son fijas: se desplazan
 * con la página. Van detrás del contenido (`-z-10` dentro del contexto `isolate` de `StoreShell`). Decorativas.
 * El inicio y el menú no llevan (el inicio ya tiene sus Monis dentro de las secciones); el resto, una a la izquierda.
 */
export function MoniBackdrop() {
  const pathname = usePathname();
  if (pathname.startsWith('/menu')) return null; // el menú pone sus propias Monis de fondo (menu-screen)
  if (pathname === '/') return null; // el inicio ya lleva sus Monis (hero, tarjetas, empleo): sin Monis de fondo
  const pose: MoniPose = POSE_BY_SECTION.find(([p]) => pathname.startsWith(p))?.[1] ?? 'burger';
  return <Side pose={pose} side="left" />;
}
