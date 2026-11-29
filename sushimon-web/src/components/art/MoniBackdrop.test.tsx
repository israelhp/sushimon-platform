import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MoniBackdrop } from './MoniBackdrop';

const pathname = vi.hoisted(() => ({ value: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.value }));

describe('MoniBackdrop', () => {
  it.each(['/', '/menu', '/menu/rolls'])('%s: sin Monis de fondo', (path) => {
    pathname.value = path;
    const { container } = render(<MoniBackdrop />);
    expect(container).toBeEmptyDOMElement();
  });

  it('en el resto de secciones deja una Moni decorativa a la izquierda', () => {
    pathname.value = '/promociones';
    const { container } = render(<MoniBackdrop />);
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });
});
