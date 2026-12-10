import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithIntl } from '@/test/render';
import { LocationField } from './LocationField';
import { LocationPicker, MAP_LOAD_TIMEOUT_MS } from './LocationPicker';
import type { LocationValue } from './geo';
import type { MapViewProps } from './map-view';

/** Proveedor de mapas de PRUEBA: ni Google ni red. Expone controles para simular lo que haría el mapa real. */
const spy = { mount: vi.fn(), render: vi.fn<(p: MapViewProps) => void>() };
const mounts = () => spy.mount.mock.calls.length;
const lastProps = (): MapViewProps | null => spy.render.mock.lastCall?.[0] ?? null;
function StubMap(props: MapViewProps) {
  spy.render(props);
  useEffect(() => {
    spy.mount();
    props.onReady();
    // solo al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div data-testid="map">
      <button type="button" onClick={() => props.onSettle({ latitude: 14.61, longitude: -90.52 })}>
        mover-mapa
      </button>
      <button type="button" onClick={props.onFailure}>
        fallar-mapa
      </button>
    </div>
  );
}
function SilentMap() {
  return <div data-testid="map-silent" />;
}

const GPS = { latitude: 14.6, longitude: -90.5, accuracy: 20 };
function stubGeolocation(
  result: 'ok' | { code: number } | { latitude: number; longitude: number; accuracy: number },
) {
  const getCurrentPosition = vi.fn((success: PositionCallback, error: PositionErrorCallback) => {
    if (result === 'ok' || 'latitude' in (result as object)) {
      const c = result === 'ok' ? GPS : (result as typeof GPS);
      success({ coords: c } as GeolocationPosition);
    } else {
      error({ code: (result as { code: number }).code } as GeolocationPositionError);
    }
  });
  Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition },
    configurable: true,
  });
  return getCurrentPosition;
}

beforeEach(() => {
  spy.mount.mockClear();
  spy.render.mockClear();
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'clave-de-prueba');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('LocationPicker', () => {
  it('sin ubicación: nada elegido y «Confirmar» deshabilitado', () => {
    renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
    expect(screen.getByText('Aún no has elegido un punto.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeDisabled();
  });

  it('mover el mapa fija el punto (origen «Mapa») y se confirma; el servidor no recibe nada antes', async () => {
    const onConfirm = vi.fn();
    renderWithIntl(<LocationPicker value={null} onConfirm={onConfirm} MapView={StubMap} />);
    await userEvent.click(screen.getByText('mover-mapa'));
    expect(screen.getByText(/14\.61000, -90\.52000/)).toBeInTheDocument();
    expect(screen.getByText('Mapa')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled(); // estado local hasta confirmar
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar ubicación' }));
    expect(onConfirm).toHaveBeenCalledWith({ latitude: 14.61, longitude: -90.52, source: 'MAP' });
  });

  describe('ubicación automática al abrir', () => {
    it('sin punto previo ubica al cliente solo: origen GPS y el mapa se centra ahí', async () => {
      const gps = stubGeolocation('ok');
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      expect(
        await screen.findByText('Encontramos tu ubicación. Ajusta el pin si hace falta.'),
      ).toBeInTheDocument();
      expect(gps).toHaveBeenCalled();
      expect(lastProps()?.recenter?.point).toEqual({ latitude: 14.6, longitude: -90.5 });
      expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeEnabled();
    });

    it('con un punto ya elegido NO consulta el GPS (no pide permiso otra vez)', () => {
      const gps = stubGeolocation('ok');
      const value: LocationValue = { latitude: 14.62, longitude: -90.51, source: 'MAP' };
      renderWithIntl(<LocationPicker value={value} onConfirm={vi.fn()} MapView={StubMap} />);
      expect(gps).not.toHaveBeenCalled();
    });

    it('permiso denegado: avisa y el cliente sigue con el mapa o las coordenadas', async () => {
      stubGeolocation({ code: 1 });
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      expect(await screen.findByText(/No diste permiso de ubicación/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeDisabled();
    });
  });

  describe('GPS (Geolocation API nativa)', () => {
    it('éxito preciso: punto con origen GPS y el mapa se recentra', async () => {
      stubGeolocation('ok');
      const onConfirm = vi.fn();
      renderWithIntl(<LocationPicker value={null} onConfirm={onConfirm} MapView={StubMap} />);
      await userEvent.click(screen.getByRole('button', { name: 'Usar mi ubicación actual' }));
      expect(
        await screen.findByText('Encontramos tu ubicación. Ajusta el pin si hace falta.'),
      ).toBeInTheDocument();
      expect(lastProps()?.recenter?.point).toEqual({ latitude: 14.6, longitude: -90.5 });
      await userEvent.click(screen.getByRole('button', { name: 'Confirmar ubicación' }));
      expect(onConfirm).toHaveBeenCalledWith({
        latitude: 14.6,
        longitude: -90.5,
        source: 'GPS',
        accuracyM: 20,
      });
    });

    it('ubicación imprecisa: avisa con la precisión y pide ajustar el pin', async () => {
      stubGeolocation({ latitude: 14.6, longitude: -90.5, accuracy: 400 });
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByRole('button', { name: 'Usar mi ubicación actual' }));
      expect(await screen.findByText(/poco precisa \(±400 m\)/)).toBeInTheDocument();
    });

    it.each([
      [{ code: 1 }, /No diste permiso de ubicación/],
      [{ code: 2 }, /No pudimos obtener tu ubicación/],
      [{ code: 3 }, /Tardamos demasiado/],
    ])('error %j: mensaje claro y sin punto', async (result, message) => {
      stubGeolocation(result);
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByRole('button', { name: 'Usar mi ubicación actual' }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeDisabled();
    });

    it('ubicación fuera de Guatemala: se rechaza y no se guarda', async () => {
      stubGeolocation({ latitude: 40.4, longitude: -3.7, accuracy: 10 });
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByRole('button', { name: 'Usar mi ubicación actual' }));
      expect(await screen.findByText(/fuera de Guatemala/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeDisabled();
    });

    it('navegador sin Geolocation: mensaje y el resto del selector sigue disponible', async () => {
      Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
      // `'geolocation' in navigator` sigue siendo true con undefined: se simula la ausencia real
      delete (navigator as unknown as { geolocation?: unknown }).geolocation;
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByRole('button', { name: 'Usar mi ubicación actual' }));
      expect(await screen.findByText(/no permite obtener la ubicación/)).toBeInTheDocument();
      expect(screen.getByTestId('map')).toBeInTheDocument();
    });
  });

  describe('coordenadas escritas a mano (respaldo)', () => {
    const fill = async (lat: string, lng: string) => {
      await userEvent.click(screen.getByText('Escribir coordenadas'));
      await userEvent.type(screen.getByLabelText('Latitud'), lat);
      await userEvent.type(screen.getByLabelText('Longitud'), lng);
      await userEvent.click(screen.getByRole('button', { name: 'Usar estas coordenadas' }));
    };

    it('válidas: punto con origen «Manual» y recentra el mapa', async () => {
      const onConfirm = vi.fn();
      renderWithIntl(<LocationPicker value={null} onConfirm={onConfirm} MapView={StubMap} />);
      await fill('14.6349', '-90.5069');
      expect(lastProps()?.recenter?.point).toEqual({ latitude: 14.6349, longitude: -90.5069 });
      await userEvent.click(screen.getByRole('button', { name: 'Confirmar ubicación' }));
      expect(onConfirm).toHaveBeenCalledWith({
        latitude: 14.6349,
        longitude: -90.5069,
        source: 'MANUAL',
      });
    });

    it.each([
      ['', '', /Escribe latitud y longitud/],
      ['abc', '-90.5', /solo números/],
      ['-34.9', '-56.2', /dentro de Guatemala/],
      ['-90.5126', '14.5948', /dentro de Guatemala/],
    ])('inválidas (%s, %s): error accesible y sin punto', async (lat, lng, message) => {
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByText('Escribir coordenadas'));
      if (lat) await userEvent.type(screen.getByLabelText('Latitud'), lat);
      if (lng) await userEvent.type(screen.getByLabelText('Longitud'), lng);
      await userEvent.click(screen.getByRole('button', { name: 'Usar estas coordenadas' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.getByRole('button', { name: 'Confirmar ubicación' })).toBeDisabled();
    });
  });

  describe('disponibilidad: el pedido nunca depende de Google', () => {
    it('sin clave configurada: no hay mapa, pero GPS y coordenadas siguen disponibles', () => {
      vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', '');
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      expect(screen.queryByTestId('map')).not.toBeInTheDocument();
      expect(screen.getByText(/El mapa no está disponible en este momento/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Usar mi ubicación actual' })).toBeEnabled();
      expect(screen.getByText('Escribir coordenadas')).toBeInTheDocument();
      expect(mounts()).toBe(0); // y no se instanció ningún mapa
    });

    it('error del proveedor (clave restringida, script bloqueado): aviso y reintento', async () => {
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />);
      await userEvent.click(screen.getByText('fallar-mapa'));
      expect(screen.queryByTestId('map')).not.toBeInTheDocument();
      expect(screen.getByText(/No se pudo cargar el mapa/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Usar mi ubicación actual' })).toBeEnabled();
      await userEvent.click(screen.getByRole('button', { name: 'Reintentar mapa' }));
      expect(await screen.findByTestId('map')).toBeInTheDocument();
    });

    it('conexión lenta: si el mapa no responde en %s ms se continúa sin él', async () => {
      vi.useFakeTimers();
      renderWithIntl(<LocationPicker value={null} onConfirm={vi.fn()} MapView={SilentMap} />);
      expect(screen.getByText('Cargando mapa…')).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAP_LOAD_TIMEOUT_MS + 1);
      });
      expect(screen.getByText(/No se pudo cargar el mapa/)).toBeInTheDocument();
    });
  });

  it('un punto externo nuevo se sincroniza SIN recrear el mapa', () => {
    const point: LocationValue = { latitude: 14.6, longitude: -90.5, source: 'GPS' };
    const { rerender } = renderWithIntl(
      <LocationPicker value={null} onConfirm={vi.fn()} MapView={StubMap} />,
    );
    expect(mounts()).toBe(1);
    rerender(<LocationPicker value={point} onConfirm={vi.fn()} MapView={StubMap} />);
    expect(screen.getByText(/14\.60000, -90\.50000/)).toBeInTheDocument();
    expect(lastProps()?.recenter?.point).toEqual({ latitude: 14.6, longitude: -90.5 });
    expect(mounts()).toBe(1);
  });
});

describe('LocationField', () => {
  const point: LocationValue = { latitude: 14.6349, longitude: -90.5069, source: 'MAP' };

  it('no monta el selector (ni el mapa) hasta que el cliente lo pide', async () => {
    renderWithIntl(<LocationField value={null} onChange={vi.fn()} MapView={StubMap} />);
    expect(mounts()).toBe(0);
    expect(screen.queryByTestId('map')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Marcar ubicación en el mapa' }));
    expect(await screen.findByTestId('map')).toBeInTheDocument();
    expect(mounts()).toBe(1);
  });

  it('con un punto ya confirmado muestra el resumen SIN cargar el mapa (dirección guardada)', () => {
    renderWithIntl(<LocationField value={point} onChange={vi.fn()} MapView={StubMap} />);
    expect(screen.getByText('Ubicación confirmada')).toBeInTheDocument();
    expect(screen.getByText(/14\.63490, -90\.50690/)).toBeInTheDocument();
    expect(mounts()).toBe(0);
  });

  it('confirmar entrega el punto y cierra; reabrir reutiliza la MISMA instancia del mapa', async () => {
    const onChange = vi.fn();
    const { rerender } = renderWithIntl(
      <LocationField value={null} onChange={onChange} MapView={StubMap} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Marcar ubicación en el mapa' }));
    await userEvent.click(await screen.findByText('mover-mapa'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar ubicación' }));
    expect(onChange).toHaveBeenCalledWith({ latitude: 14.61, longitude: -90.52, source: 'MAP' });

    rerender(
      <LocationField
        value={{ latitude: 14.61, longitude: -90.52, source: 'MAP' }}
        onChange={onChange}
        MapView={StubMap}
      />,
    );
    expect(screen.getByTestId('map').parentElement?.closest('[hidden]')).not.toBeNull(); // oculto, no destruido
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar ubicación' }));
    expect(mounts()).toBe(1); // sigue siendo la primera (y única) inicialización
  });

  it('«Quitar» limpia el punto', async () => {
    const onChange = vi.fn();
    renderWithIntl(<LocationField value={point} onChange={onChange} MapView={StubMap} />);
    await userEvent.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
