import AxeBuilder from '@axe-core/playwright';
import { confirmDeliveryPoint, expect, test, type Page } from './support/test';

/**
 * F09 · Geografía, zonas propias y cobertura (datos simulados, sin red externa). El mock emula las reglas del servidor
 * (spec 008): normalización de etiqueta, unicidad, prioridad específica > general y tarifa decimal. La hoja «Pedir ahora»
 * decide la cobertura por el punto de entrega (ADR-0013, addendum): el mock cubre con la primera sucursal activa.
 * La sesión del backoffice es de DEMOSTRACIÓN: la API real decide permisos y alcance.
 *   CI=1 NEXT_PUBLIC_AUTH_SOURCE=mock NEXT_PUBLIC_DATA_SOURCE=mock pnpm --filter sushimon-web exec playwright test --project=e2e delivery-coverage
 */

async function enterAs(page: Page, profile: RegExp) {
  await page.goto('/backoffice/login');
  await page.getByRole('button', { name: profile }).click();
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/backoffice\/(panel|pedidos)$/);
}

async function openDelivery(page: Page, branch: string) {
  await page.goto('/backoffice/sucursales');
  await page.getByRole('button', { name: `Entrega y zonas de ${branch}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Entrega y zonas' });
  await expect(dialog.getByRole('switch', { name: `Entrega propia en ${branch}` })).toBeVisible();
  return dialog;
}

async function openDeliverySheet(page: Page) {
  await page.goto('/');
  await page.getByRole('heading', { name: /hambre/i }).waitFor();
  await page
    .getByRole('button', { name: /Iniciar pedido/ })
    .first()
    .click();
  // ADR-0036: la hoja «Pedir ahora» es solo a domicilio; el selector de ubicación ya está visible.
  return page.getByRole('dialog', { name: 'Pedir ahora' });
}

test('admin crea una zona propia con tarifa validada', async ({ page }) => {
  test.setTimeout(150_000);
  await enterAs(page, /Ana Lucía Pérez/);
  const dialog = await openDelivery(page, 'Sucursal 2');

  // PedidosYa: integración pendiente, sin ningún indicador de conexión.
  const integration = dialog.getByTestId('pedidosya-integration');
  await expect(integration).toContainText('Integración pendiente de documentación y credenciales');
  await expect(integration).not.toContainText(/conectad/i);

  await dialog.getByRole('tab', { name: 'Zonas propias' }).click();
  await expect(dialog.getByText('20 zonas', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Nueva zona' }).click();
  const form = page.getByRole('dialog', { name: 'Nueva zona de entrega' });
  await form.getByRole('button', { name: 'Crear zona' }).click();
  await expect(form.getByText('Elige el municipio.')).toBeVisible();
  await expect(form.getByLabel('Departamento')).toBeFocused();
  await form.getByLabel('Departamento').selectOption({ label: 'Guatemala' });
  await form.getByLabel('Municipio').selectOption({ label: 'Palencia' });
  await form.getByLabel('Tarifa de envío (GTQ)').fill('15.001');
  await form.getByRole('button', { name: 'Crear zona' }).click();
  await expect(form.getByText(/hasta 2 decimales/).first()).toBeVisible();
  await form.getByLabel('Tarifa de envío (GTQ)').fill('12.5');
  await form.getByRole('button', { name: 'Crear zona' }).click();
  await expect(page.locator('.toast', { hasText: 'Zona creada' })).toBeVisible();
  await expect(dialog.getByText('21 zonas', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Q12.50')).toBeVisible();
});

test('la tienda comprueba la cobertura del punto confirmado y asigna la sucursal', async ({
  page,
}) => {
  const sheet = await openDeliverySheet(page);
  await expect(sheet.getByLabel('Municipio')).toHaveCount(0);
  await sheet.getByLabel('Dirección exacta').fill('Calle principal 123');
  await confirmDeliveryPoint(sheet);
  await expect(sheet.getByText('¡Llegamos a tu ubicación! Te atiende Sucursal 1.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Ver el menú' }).click();
  await expect(page).toHaveURL(/\/menu$/);
});

test('sin confirmar el punto de entrega no se puede continuar; sin ofrecer recoger', async ({
  page,
}) => {
  const sheet = await openDeliverySheet(page);
  await sheet.getByLabel('Dirección exacta').fill('Calle principal 123');
  await sheet.getByRole('button', { name: 'Ver el menú' }).click();
  await expect(
    sheet.getByText('Marcá en el mapa dónde recibís tu pedido para continuar.'),
  ).toBeVisible();
  await expect(page).not.toHaveURL(/\/menu$/);
  // Sin alternativas: ni recoger en sucursal ni programar.
  await expect(sheet.getByRole('button', { name: /Recoger|Programar/ })).toHaveCount(0);
});

test('admin desactiva la entrega propia y PedidosYa con confirmación', async ({ page }) => {
  test.setTimeout(150_000);
  await enterAs(page, /Ana Lucía Pérez/);
  const dialog = await openDelivery(page, 'Sucursal 1');
  await dialog.getByRole('switch', { name: 'Entrega propia en Sucursal 1' }).click();
  await page
    .getByRole('dialog', { name: 'Desactivar la entrega propia' })
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await expect(
    page.locator('.toast', { hasText: 'Entrega propia desactivada en Sucursal 1' }),
  ).toBeVisible();
  await dialog.getByRole('switch', { name: 'PedidosYa habilitado en Sucursal 1' }).click();
  await page
    .getByRole('dialog', { name: 'Deshabilitar PedidosYa' })
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await expect(
    page.locator('.toast', { hasText: 'PedidosYa deshabilitado en Sucursal 1' }),
  ).toBeVisible();
});

test('un duplicado se rechaza con un mensaje claro y el formulario sigue abierto', async ({
  page,
}) => {
  test.setTimeout(150_000);
  await enterAs(page, /Ana Lucía Pérez/);
  const dialog = await openDelivery(page, 'Sucursal 1');
  await dialog.getByRole('tab', { name: 'Zonas propias' }).click();
  await dialog.getByRole('button', { name: 'Nueva zona' }).click();
  const form = page.getByRole('dialog', { name: 'Nueva zona de entrega' });
  await form.getByLabel('Departamento').selectOption({ label: 'Guatemala' });
  await form.getByLabel('Municipio').selectOption({ label: 'Guatemala' });
  await form.getByLabel('Zona (opcional)').fill('  zona   10 ');
  await form.getByLabel('Tarifa de envío (GTQ)').fill('10');
  await form.getByRole('button', { name: 'Crear zona' }).click();
  await expect(form.getByText(/Ya existe una zona con esa etiqueta/)).toBeVisible();
  await expect(form.getByLabel('Zona (opcional)')).toHaveAttribute('aria-invalid', 'true');
  await expect(form).toBeVisible();
});

test('un encargado solo lee: sin crear ni editar zonas', async ({ page }) => {
  test.setTimeout(150_000);
  await enterAs(page, /Marco Antonio Gómez/);
  const dialog = await openDelivery(page, 'Sucursal 1');
  await expect(
    dialog.getByText(/Solo lectura: no tienes permiso para modificar la entrega/),
  ).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Entrega propia en Sucursal 1' })).toBeDisabled();
  await dialog.getByRole('tab', { name: 'Zonas propias' }).click();
  await expect(dialog.getByRole('table', { name: 'Zonas de entrega propias' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Nueva zona' })).toHaveCount(0);
});

test('accesibilidad: cobertura en la hoja de pedido y formulario de zona sin violaciones serias', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const sheet = await openDeliverySheet(page);
  await confirmDeliveryPoint(sheet);
  await expect(sheet.getByText(/¡Llegamos a tu ubicación!/)).toBeVisible();
  const store = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(store.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
    [],
  );

  await enterAs(page, /Ana Lucía Pérez/);
  const dialog = await openDelivery(page, 'Sucursal 1');
  await dialog.getByRole('tab', { name: 'Zonas propias' }).click();
  await dialog.getByRole('button', { name: 'Nueva zona' }).click();
  const form = page.getByRole('dialog', { name: 'Nueva zona de entrega' });
  await form.getByRole('button', { name: 'Crear zona' }).click();
  await expect(form.getByText('Elige el municipio.')).toBeVisible();
  const bo = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(bo.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
    [],
  );
});
