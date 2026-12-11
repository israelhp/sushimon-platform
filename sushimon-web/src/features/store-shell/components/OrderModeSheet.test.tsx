import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchSelectionGuard } from '@/features/order-mode/branch-selection';
import { withShortcuts, type RequestOptions } from '@/lib/data-access/types';
import { renderStore } from '@/test/store-providers';
import { OrderModeSheet } from './OrderModeSheet';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push }),
}));

async function openSheet(scenario?: 'branch-closed' | 'error') {
  const view = await renderStore(<OrderModeSheet />, { scenario });
  await act(async () => view.api().shell.openOrderSheet());
  const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
  // Espera a que lleguen las sucursales (el botón se habilita).
  await waitFor(() =>
    expect(within(dialog).getByRole('button', { name: 'Ver el menú' })).toBeEnabled(),
  );
  return { view, dialog };
}

/** El punto llega por el GPS automático del selector (el mapa real no existe en pruebas); se confirma con el botón. */
function stubGps() {
  Object.defineProperty(navigator, 'geolocation', {
    value: {
      getCurrentPosition: (ok: PositionCallback) =>
        ok({
          coords: { latitude: 14.6349, longitude: -90.5069, accuracy: 20 },
        } as GeolocationPosition),
    },
    configurable: true,
  });
}
async function confirmPoint(dialog: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
  stubGps();
  await user.click(within(dialog).getByRole('button', { name: 'Usar mi ubicación actual' }));
  await user.click(await within(dialog).findByRole('button', { name: 'Confirmar ubicación' }));
}

beforeEach(() => {
  push.mockClear();
});

describe('OrderModeSheet (solo a domicilio e inmediato, ADR-0036; cobertura por punto, ADR-0013 addendum)', () => {
  it('muestra el selector de ubicación de una vez y SOLO pide la dirección exacta (sin departamento, municipio ni zona)', async () => {
    const { dialog } = await openSheet();
    expect(within(dialog).getByText('Ubicación de entrega')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Usar mi ubicación actual' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Dirección exacta')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Departamento')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Municipio')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Zona')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Recoger' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Programar' })).not.toBeInTheDocument();
  });

  it('sin punto ni dirección no continúa y avisa con mensajes accesibles', async () => {
    const user = userEvent.setup();
    const { dialog } = await openSheet();
    await user.click(within(dialog).getByRole('button', { name: 'Ver el menú' }));
    expect(within(dialog).getByText('Escribí la dirección de entrega.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Marcá en el mapa dónde recibís/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Dirección exacta')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('con punto confirmado PedidosYa cubre: asigna la sucursal y guarda el modo con el punto', async () => {
    const user = userEvent.setup();
    const { view, dialog } = await openSheet();
    await user.type(within(dialog).getByLabelText('Dirección exacta'), '6a avenida 10-50');
    await confirmPoint(dialog, user);
    expect(await within(dialog).findByText(/Te atiende Sucursal 1/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Ver el menú' }));
    expect(view.api().mode.mode).toEqual({
      type: 'delivery',
      branchId: 'sucursal-1',
      address: {
        department: '',
        municipality: '',
        zone: '',
        line: '6a avenida 10-50',
        references: '',
      },
      location: { latitude: 14.6349, longitude: -90.5069, source: 'GPS', accuracyM: 20 },
    });
    expect(push).toHaveBeenCalledWith('/menu');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([
    ['NOT_COVERED', 'Por ahora no llegamos a ese punto de entrega.'],
    ['UNKNOWN', 'No pudimos comprobar la cobertura ahora. Intentá de nuevo en un momento.'],
  ])('cobertura %s: avisa con su propio mensaje y no continúa', async (status, message) => {
    const user = userEvent.setup();
    const view = await renderStore(<OrderModeSheet />, {
      wrapClient: (client) =>
        withShortcuts('mock', <T,>(path: string, o?: RequestOptions) =>
          path === '/v1/delivery-coverage/point'
            ? Promise.resolve({ status, branch: null } as T)
            : client.request<T>(path, o),
        ),
    });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Ver el menú' })).toBeEnabled(),
    );
    await user.type(within(dialog).getByLabelText('Dirección exacta'), '6a avenida 10-50');
    await confirmPoint(dialog, user);
    expect(await within(dialog).findByText(message)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Ver el menú' }));
    expect(push).not.toHaveBeenCalled();
  });

  it('sucursal cerrada: avisa que no recibe pedidos con la próxima apertura, sin ofrecer programar', async () => {
    const user = userEvent.setup();
    const { dialog } = await openSheet('branch-closed');
    // Aún sin dirección: ninguna sucursal abierta.
    expect(
      await within(dialog).findByText(/No hay sucursales abiertas en este momento\./),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Dirección exacta'), '6a avenida 10-50');
    await confirmPoint(dialog, user);
    expect(
      await within(dialog).findByText(/Sucursal 1 no recibe pedidos en este momento\./),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Programar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Programar pedido' })).not.toBeInTheDocument();
  });

  it('error de carga: muestra el aviso con reintento', async () => {
    const view = await renderStore(<OrderModeSheet />, { scenario: 'error' });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    const alert = await within(dialog).findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ver el menú' })).toBeDisabled();
  });

  it('carga: muestra esqueletos y deshabilita continuar', async () => {
    const view = await renderStore(<OrderModeSheet />, { scenario: 'loading' });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    expect(within(dialog).getByRole('button', { name: 'Ver el menú' })).toBeDisabled();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('error al cargar las sucursales: aviso específico con reintento', async () => {
    const view = await renderStore(<OrderModeSheet />, { scenario: 'error' });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('No pudimos cargar las sucursales.');
  });

  it('en inglés usa los textos de i18n', async () => {
    const view = await renderStore(<OrderModeSheet />, { locale: 'en' });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Where should we deliver?')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Pickup' })).not.toBeInTheDocument();
  });

  it('la sucursal persistida que ya no está activa se limpia y se pide elegir otra', async () => {
    const view = await renderStore(
      <>
        <BranchSelectionGuard />
        <OrderModeSheet />
      </>,
      {
        prepareStore: (store) => {
          store.branches.find((b) => b.id === 'sucursal-2')!.active = false;
        },
      },
    );
    await act(async () =>
      view.api().mode.setMode({
        type: 'delivery',
        branchId: 'sucursal-2',
        address: null,
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    expect(within(dialog).getByText(/ya no está disponible/)).toBeInTheDocument();
    expect(view.api().mode.mode).toMatchObject({ type: null, branchId: null });
  });

  it('una sucursal persistida que sigue activa no se toca', async () => {
    const view = await renderStore(<BranchSelectionGuard />);
    await act(async () =>
      view.api().mode.setMode({
        type: 'delivery',
        branchId: 'sucursal-3',
        address: null,
      }),
    );
    await act(async () => {});
    expect(view.api().mode.mode.branchId).toBe('sucursal-3');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('con la API real (http) `/v1/store/config` no existe: la hoja sigue usable, sin «Algo salió mal»', async () => {
    const view = await renderStore(<OrderModeSheet />, {
      wrapClient: (client) =>
        withShortcuts('http', <T,>(path: string, o?: RequestOptions) => client.request<T>(path, o)),
    });
    await act(async () => view.api().shell.openOrderSheet());
    const dialog = await screen.findByRole('dialog', { name: 'Pedir ahora' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Ver el menú' })).toBeEnabled(),
    );
    expect(within(dialog).queryByText('Algo salió mal')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Dirección exacta')).toBeInTheDocument();
  });
});
