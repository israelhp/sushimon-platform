import { demoNow } from './demo-clock';

/**
 * Carrito `monsushi-cart-v2` para sembrar `localStorage` en las pruebas (F18). Mismo esquema que `lib/cart-rules.ts`; se escribe
 * aquí a mano para que las pruebas NO dependan del código bajo prueba. Los ids del mock no son UUID (el carrito no los exige).
 */
export const CART_KEY = 'monsushi-cart-v2';

export interface SeedLine {
  productId: string;
  quantity?: number;
  note?: string;
  /** Precio provisional por unidad (centavos). */
  unitCents: number;
  name?: string;
}

/** Siembra un carrito de UNA sucursal; `updatedAt` = ahora (el TTL es de 7 días). */
export function cartV2(branchId: string, lines: SeedLine[], updatedAt = demoNow()): string {
  return JSON.stringify({
    v: 2,
    branchId,
    updatedAt,
    lines: lines.map((l) => ({
      productId: l.productId,
      slug: l.productId,
      quantity: l.quantity ?? 1,
      note: l.note ?? '',
      display: {
        name: l.name ?? l.productId,
        imageUrl: null,
        unitCents: l.unitCents,
        currency: 'GTQ',
        seenAt: updatedAt,
      },
    })),
  });
}

/** Punto de entrega confirmado (obligatorio en «Entrega»). */
export const DELIVERY_POINT = { latitude: 14.6349, longitude: -90.5069, source: 'GPS' } as const;

/** Modo de pedido guardado (ADR-0036: la tienda es solo a domicilio e inmediata). */
export const deliveryMode = (branchId: string) =>
  JSON.stringify({
    type: 'delivery',
    branchId,
    address: {
      department: 'Guatemala',
      municipality: 'Guatemala',
      zone: '10',
      line: '6a avenida 10-50',
      references: '',
    },
    location: DELIVERY_POINT,
  });

export const DUMPLINGS = { productId: 'dumplings', name: 'Dumplings', unitCents: 5300 } as const;
