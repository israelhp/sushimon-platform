import Image from 'next/image';
import type { CSSProperties } from 'react';

export interface BoLogoProps {
  /** Nombre accesible; por defecto la marca. Pasar `null` para uso decorativo. */
  label?: string | null;
  className?: string;
  style?: CSSProperties;
}

/**
 * Logotipo MON SUSHI del backoffice (PNG oficial rojo 1687×422). El rojo coincide con `--bo-brand-red`
 * y se ve bien sobre el sidebar azul, la píldora blanca del login y la tarjeta de acceso.
 * Clases: `logo-full` (sidebar), `auth-mlogo` (login móvil), o dentro de `.auth-logo`.
 */
export function BoLogo({ label = 'MON SUSHI', className, style }: BoLogoProps) {
  return (
    <Image
      src="/brand/logo-red.png"
      alt={label ?? ''}
      width={1687}
      height={422}
      className={className}
      style={style}
    />
  );
}
