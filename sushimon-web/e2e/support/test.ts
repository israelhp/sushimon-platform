import { test as base, expect, type Locator } from '@playwright/test';
import { DEMO_OFFSET_MS } from './demo-clock';

/**
 * `test` de Playwright con la fecha del navegador anclada al reloj de la demo.
 *
 * El mock emite las credenciales de los pedidos con el reloj de la demo (`DEMO_BASE_TIME` + 14 días),
 * pero la app las compara con `Date.now()`. Sin esto, cuando el calendario real supera esa vigencia el
 * seguimiento y el recibo muestran «Se perdió el acceso a este pedido». El tiempo sigue corriendo
 * (solo se desplaza `Date`), así que los temporizadores y las esperas no cambian.
 */
export const test = base.extend({
  context: async ({ context }, provide) => {
    await context.addInitScript((offset: number) => {
      const RealDate = Date;
      const shifted = () => RealDate.now() + offset;
      class ShiftedDate extends RealDate {
        constructor(...args: unknown[]) {
          if (args.length === 0) super(shifted());
          else super(...(args as ConstructorParameters<typeof RealDate>));
        }
        static now() {
          return shifted();
        }
      }
      globalThis.Date = ShiftedDate as unknown as DateConstructor;
    }, DEMO_OFFSET_MS);
    // GPS simulado en Ciudad de Guatemala: el punto de entrega es obligatorio y en CI no hay clave de Google Maps (sin mapa).
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 14.6349, longitude: -90.5069, accuracy: 15 });
    await provide(context);
  },
});

/** Confirma el punto de entrega de la hoja «Pedir ahora» con el GPS simulado (no depende del mapa de Google). */
export async function confirmDeliveryPoint(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Marcar ubicación en el mapa' }).click();
  await sheet.getByRole('button', { name: 'Usar mi ubicación actual' }).click();
  await sheet.getByRole('button', { name: 'Confirmar ubicación' }).click();
}

export { expect };
export type { Page } from '@playwright/test';
