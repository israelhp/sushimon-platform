import { amountToCents, type AddToCartInput, type LiveCard } from '@/lib/cart-rules';
import { safeMediaUrl } from '@/lib/product-rules';
import type { CatalogProduct } from '../catalog/catalog-product';

/** URL de la imagen principal apta para guardar (https, ≤ 500) o `null`. Misma regla al agregar y al revalidar. */
export function productImageUrl(product: Pick<CatalogProduct, 'media'>): string | null {
  for (const media of product.media ?? []) {
    const url = safeMediaUrl(media.url);
    if (url && url.length <= 500) return url;
  }
  return null;
}

/** Tarjeta del menú (UI) → lo que el carrito necesita para evaluar una línea. */
export function productToLiveCard(product: CatalogProduct): LiveCard {
  // Un importe no canónico NO descarta la tarjeta: `priceCents = null` deja la revalidación en error (no se afirma nada).
  const priceCents = amountToCents(product.effectivePrice);
  return {
    productId: product.id,
    slug: product.slug,
    name: product.name,
    imageUrl: productImageUrl(product),
    priceCents,
    available: product.available,
  };
}

/**
 * Arma la entrada del carrito desde la ficha: datos de CONFIANZA (producto, sucursal, cantidad) y de presentación (nombre e
 * imagen del servidor, nunca los que escribe el cliente). `null` si falta algo.
 */
export function buildAddInput(args: {
  product: CatalogProduct;
  branchId: string;
  quantity: number;
  note?: string;
}): AddToCartInput | null {
  const { product, branchId, quantity, note = '' } = args;
  const unitCents = amountToCents(product.effectivePrice);
  if (unitCents === null) return null;
  return {
    productId: product.id,
    slug: product.slug,
    branchId,
    quantity,
    note,
    display: { name: product.name, imageUrl: productImageUrl(product), unitCents },
  };
}
