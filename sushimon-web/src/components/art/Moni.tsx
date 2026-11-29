import Image from 'next/image';
import { cn } from '@/lib/cn';

/**
 * Moni, la mascota de MON SUSHI. Ilustraciones estáticas de diseño (no editables por el negocio):
 * viven en `public/illustrations/` (WebP con transparencia, lado mayor 900 px) y se versionan con el código.
 * Para contenido que sí edita el negocio (fotos, banners) se usa R2 (ADR-0020), no esto.
 */
const MONI = {
  /** Con taza de té y palillos (apaisada). */
  tea: { n: 1, w: 900, h: 847 },
  /** Cuerpo entero mirando de lado. */
  aside: { n: 2, w: 485, h: 900 },
  /** Cuerpo entero de pie. */
  standing: { n: 3, w: 455, h: 900 },
  /** Cabeza con lentes de corazón. */
  heartShades: { n: 4, w: 673, h: 900 },
  /** Cuerpo entero en pose de patada. */
  kick: { n: 5, w: 383, h: 900 },
  /** Seña de paz sobre una explosión (apaisada). */
  peace: { n: 6, w: 900, h: 850 },
  /** Mano en alto: «alto / no». */
  stop: { n: 7, w: 723, h: 900 },
  /** Brazos cruzados en «X». */
  cross: { n: 8, w: 796, h: 900 },
  /** Cuerpo entero con pose coqueta. */
  pose: { n: 9, w: 394, h: 900 },
  /** Recostada con los pies arriba. */
  lying: { n: 10, w: 629, h: 900 },
  /** Con palillos y sonriendo. */
  chopsticks: { n: 11, w: 696, h: 900 },
  /** Manos en las mejillas. */
  cheeks: { n: 12, w: 452, h: 900 },
  /** Comiendo una hamburguesa (busto ancho). */
  burgerWide: { n: 13, w: 736, h: 900 },
  /** Comiendo una hamburguesa. */
  burger: { n: 14, w: 435, h: 900 },
  /** Con un tazón de ramen. */
  ramen: { n: 15, w: 585, h: 900 },
  /** Cuerpo entero bailando. */
  dance: { n: 16, w: 334, h: 900 },
  /** Con corazones y ojos de espiral. */
  love: { n: 17, w: 794, h: 900 },
} as const;

export type MoniPose = keyof typeof MONI;

export interface MoniProps {
  pose: MoniPose;
  className?: string;
  /** Prioridad de carga (solo si se ve al abrir la página). */
  priority?: boolean;
  /** Texto alternativo; por defecto es decorativa (`alt=""`). */
  alt?: string;
}

/** Ilustración de Moni. Decorativa por defecto: sin `alt` no se anuncia a lectores de pantalla. */
export function Moni({ pose, className, priority = false, alt = '' }: MoniProps) {
  const m = MONI[pose];
  return (
    <Image
      src={`/illustrations/moni-${m.n}.webp`}
      alt={alt}
      width={m.w}
      height={m.h}
      priority={priority}
      unoptimized
      draggable={false}
      className={cn('block select-none object-contain', className)}
    />
  );
}
