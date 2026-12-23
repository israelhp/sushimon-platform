import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpyClient } from '@/test/spy-client';
import { cartInput } from '@/test/cart';
import { DELIVERY_POINT } from '@/test/delivery-point';
import { renderStore } from '@/test/store-providers';
import { CheckoutProvider } from '../checkout-context';
import { CHECKOUT_STORAGE_KEY } from '../checkout-model';
import { CheckoutFlow } from './CheckoutFlow';

vi.mock('next/navigation', async () => await import('@/test/next-navigation-mock'));

const NEW_USER = { email: 'invitado.nuevo@ejemplo.com', name: 'Invitado Nuevo' };
const POST_ADDRESS = /^\/v1\/me\/addresses$/;

const storedDraft = (step: number, line = '9a calle 5-55') =>
  JSON.stringify({
    step,
    contact: { name: 'Invitado Nuevo', phone: '5555-1234', email: NEW_USER.email },
    address: {
      department: 'Guatemala',
      municipality: 'Guatemala',
      zone: '10',
      line,
      references: '',
    },
    addressId: 'other',
    notes: '',
    pickupBranchId: null,
    deliveryBranchId: null,
    payment: 'cash',
  });

async function setup(draft = storedDraft(2)) {
  window.sessionStorage.setItem(CHECKOUT_STORAGE_KEY, draft);
  const spy = createSpyClient();
  const view = await renderStore(
    <CheckoutProvider>
      <CheckoutFlow />
    </CheckoutProvider>,
    { wrapClient: spy.wrap },
  );
  await act(async () => {
    view.api().cart.add(cartInput('dumplings', 1));
    view.api().mode.setMode({
      type: 'delivery',
      branchId: 'sucursal-1',
      address: null,
      location: DELIVERY_POINT,
    });
    view.api().session.signInCustomer(NEW_USER);
  });
  return { ...view, spy };
}

/**
 * La cuenta nueva no tiene teléfono (el prefill lo deja vacío): el primer «Continuar» solo muestra el error y abre los
 * campos; se completa y recién entonces se avanza (el guardado NO ocurre mientras el paso tenga errores).
 */
type User = ReturnType<typeof userEvent.setup>;
const continueOnce = async (user: User) =>
  user.click((await screen.findAllByRole('button', { name: /Continuar a/ }))[0]!);
async function continueFromDelivery(user: User) {
  await continueOnce(user);
  const phone = await screen.findByRole('textbox', { name: /Número de teléfono/ });
  await user.type(phone, '55551234');
  await continueOnce(user);
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('checkout · la dirección ya no se guarda al continuar desde Entrega', () => {
  it('no ofrece «guardar en Mis direcciones» y continuar no crea ninguna dirección (sin municipio no hay qué guardar)', async () => {
    const user = userEvent.setup();
    const { spy } = await setup();
    await screen.findAllByRole('button', { name: /Continuar a/ });
    expect(
      screen.queryByRole('checkbox', { name: /Guardar también en Mis direcciones/ }),
    ).not.toBeInTheDocument();
    await continueFromDelivery(user);
    await screen.findByRole('heading', { level: 1, name: /Envío/ });
    expect(spy.count('POST', POST_ADDRESS)).toBe(0);
  });
});
