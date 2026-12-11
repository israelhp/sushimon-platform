import { QueryClient } from '@tanstack/react-query';
import { renderHook, waitFor, act } from '@testing-library/react';
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/data-access/errors';
import { DataProvider } from '@/lib/data-access/provider';
import { withShortcuts, type DataClient } from '@/lib/data-access/types';
import { renderWithIntl } from '@/test/render';
import { PedidosYaCoverageNote } from './PedidosYaCoverageNote';
import type { LocationValue } from './geo';
import { usePedidosYaCoverage } from './use-pedidosya-coverage';

const A: LocationValue = { latitude: 14.6349, longitude: -90.5069, source: 'MAP' };
const B: LocationValue = { latitude: 14.6, longitude: -90.52, source: 'GPS' };

type Pedidosya = { coverageStatus: string; integrationStatus: string; reason?: string };

/** Cliente de prueba: registra cada petición con su cuerpo y responde lo que se le indique. */
function makeClient(respond: () => Pedidosya | Error) {
  const requests: { path: string; body: unknown }[] = [];
  const client: DataClient = withShortcuts('http', async (path, options) => {
    requests.push({ path, body: options?.body });
    const r = respond();
    if (r instanceof Error) throw r;
    return {
      branchId: 'b',
      providers: { PEDIDOSYA: { enabled: true, quoteStatus: 'NOT_AVAILABLE', ...r }, OWN: {} },
    } as never;
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataProvider
      client={client}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </DataProvider>
  );
  return { requests, client, wrapper };
}

const input = (over: Partial<Parameters<typeof usePedidosYaCoverage>[0]> = {}) => ({
  branchId: 'branch-1',
  municipalityId: 'muni-1',
  zone: 'Zona 10',
  location: A,
  ...over,
});

describe('usePedidosYaCoverage', () => {
  it('sin punto confirmado, sin sucursal o sin municipio NO consulta nada', async () => {
    const { requests, wrapper } = makeClient(() => ({
      coverageStatus: 'AVAILABLE',
      integrationStatus: 'TEST',
    }));
    for (const over of [{ location: null }, { branchId: null }, { municipalityId: null }]) {
      renderHook(() => usePedidosYaCoverage(input(over)), { wrapper });
    }
    await act(async () => {
      await Promise.resolve();
    });
    expect(requests).toEqual([]);
  });

  it('con punto confirmado envía sucursal, municipio, zona y coordenadas (nada de importes ni cobertura propia)', async () => {
    const { requests, wrapper } = makeClient(() => ({
      coverageStatus: 'AVAILABLE',
      integrationStatus: 'TEST',
    }));
    const { result } = renderHook(() => usePedidosYaCoverage(input()), { wrapper });
    await waitFor(() => expect(result.current.data?.coverageStatus).toBe('AVAILABLE'));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      path: '/v1/delivery-coverage/check',
      body: {
        branchId: 'branch-1',
        municipalityId: 'muni-1',
        zone: 'Zona 10',
        latitude: 14.6349,
        longitude: -90.5069,
      },
    });
  });

  it('otro punto u otra sucursal es OTRA consulta: la respuesta anterior ya no aplica', async () => {
    const { requests, wrapper } = makeClient(() => ({
      coverageStatus: 'AVAILABLE',
      integrationStatus: 'TEST',
    }));
    const { result, rerender } = renderHook(
      (p: Parameters<typeof usePedidosYaCoverage>[0]) => usePedidosYaCoverage(p),
      {
        wrapper,
        initialProps: input(),
      },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    rerender(input({ location: B }));
    await waitFor(() => expect(requests).toHaveLength(2));
    rerender(input({ location: B, branchId: 'branch-2' }));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests.map((r) => (r.body as { latitude: number }).latitude)).toEqual([
      14.6349, 14.6, 14.6,
    ]);
    // volver a un punto ya consultado reutiliza la caché (no repite la llamada)
    rerender(input({ location: B }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(requests).toHaveLength(3);
  });

  it('sin zona no envía la clave `zone`', async () => {
    const { requests, wrapper } = makeClient(() => ({
      coverageStatus: 'AVAILABLE',
      integrationStatus: 'TEST',
    }));
    const { result } = renderHook(() => usePedidosYaCoverage(input({ zone: null })), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(requests[0]?.body).not.toHaveProperty('zone');
  });
});

describe('PedidosYaCoverageNote (informativa; nunca bloquea)', () => {
  const render = (respond: () => Pedidosya | Error, location: LocationValue | null = A) => {
    const { wrapper: Wrapper } = makeClient(respond);
    return renderWithIntl(
      <Wrapper>
        <PedidosYaCoverageNote branchId="b" municipalityId="m" zone={null} location={location} />
      </Wrapper>,
    );
  };

  it('sin punto confirmado no muestra nada', () => {
    const { container } = render(
      () => ({ coverageStatus: 'AVAILABLE', integrationStatus: 'TEST' }),
      null,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('disponible, sin cobertura y no verificable', async () => {
    render(() => ({ coverageStatus: 'AVAILABLE', integrationStatus: 'TEST' }));
    expect(
      await screen.findByText(/PedidosYa puede entregar en este punto \(modo de prueba\)/),
    ).toBeInTheDocument();
  });

  it('UNAVAILABLE => avisa que no cubre el punto', async () => {
    render(() => ({
      coverageStatus: 'UNAVAILABLE',
      integrationStatus: 'TEST',
      reason: 'NO_ZONE_COVERAGE',
    }));
    expect(await screen.findByText('PedidosYa no cubre este punto.')).toBeInTheDocument();
  });

  it('UNKNOWN o error de red => mensaje neutro que permite continuar', async () => {
    render(() => ({
      coverageStatus: 'UNKNOWN',
      integrationStatus: 'BLOCKED_EXTERNAL',
      reason: 'INTEGRATION_NOT_CONFIGURED',
    }));
    expect(await screen.findByText(/Puedes continuar con tu pedido/)).toBeInTheDocument();
  });

  it('un error del servidor (422/429/5xx) tampoco bloquea: mensaje neutro', async () => {
    render(() => new ApiError(503, 'server_error', 'boom'));
    expect(await screen.findByText(/Puedes continuar con tu pedido/)).toBeInTheDocument();
  });

  it('sucursal sin ubicación registrada: lo explica', async () => {
    render(() => ({
      coverageStatus: 'UNKNOWN',
      integrationStatus: 'TEST',
      reason: 'BRANCH_COORDINATES_MISSING',
    }));
    expect(await screen.findByText(/no tiene su ubicación registrada/)).toBeInTheDocument();
  });
});
