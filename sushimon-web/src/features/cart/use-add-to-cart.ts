'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useToast } from '@/components/ui/Toast';
import type { CartRejection } from '@/lib/cart-rules';
import type { CatalogProduct } from '../catalog/catalog-product';
import { productName } from '../catalog/localized';
import { useOptionalOrderMode } from '../order-mode/order-mode-context';
import { useOrderSheet } from '../store-shell/store-shell-context';
import { buildAddInput } from './add-input';
import { useCartActions } from './cart-context';

/** Resultado de agregar/editar: la línea resultante y si se unificó con otra existente. */
export interface AddOutcome {
  lineId: string | null;
  merged: boolean;
}

export interface AddProductArgs {
  product: CatalogProduct;
  quantity: number;
  note?: string;
  /** Edición: reemplaza esta línea (se restaura si el reemplazo se rechaza). */
  replaceLineId?: string;
}

export const REJECTION_KEY = {
  INVALID_INPUT: 'cart.limit.invalid',
  INVALID_QUANTITY: 'cart.limit.invalid',
  LIMIT_QUANTITY: 'cart.limit.quantity',
  LIMIT_LINES: 'cart.limit.lines',
  LIMIT_UNITS: 'cart.limit.units',
  BRANCH_MISMATCH: 'cart.limit.branch',
  NOT_FOUND: 'cart.limit.invalid',
} as const satisfies Record<CartRejection, string>;

/**
 * F18 — Único camino para agregar al carrito desde la UI (tarjetas, ficha, repetir pedido). Exige sucursal elegida (si no, abre la
 * hoja de modo de pedido), construye la línea, unifica productos idénticos, avisa por
 * `aria-live` y explica con un mensaje cualquier tope o sucursal distinta (nunca recorta ni vacía en silencio).
 */
export function useAddToCart() {
  const cart = useCartActions();
  const t = useTranslations();
  const locale = useLocale();
  const { notify } = useToast();
  const mode = useOptionalOrderMode();
  const orderSheet = useOrderSheet();
  const branchId = mode?.mode.branchId ?? null;

  const addProduct = useCallback(
    ({ product, quantity, note, replaceLineId }: AddProductArgs): AddOutcome | null => {
      if (!branchId) {
        orderSheet.open();
        notify(t('cart.needBranch'), { tone: 'warn' });
        return null;
      }
      const input = buildAddInput({ product, branchId, quantity, note });
      if (!input) {
        notify(t('cart.limit.invalid'), { tone: 'warn' });
        return null;
      }
      // Editar es UNA operación atómica (misma posición y sucursal del carrito): nunca fija otra sucursal por su cuenta.
      const result = replaceLineId ? cart.replaceLine(replaceLineId, input) : cart.add(input);
      if (!result.ok) {
        notify(t(REJECTION_KEY[result.reason]), { tone: 'warn' });
        return null;
      }
      if (replaceLineId) {
        notify(t(result.merged ? 'cart.savedMerged' : 'cart.saved'));
      } else {
        notify(t('product.addedQty', { a: quantity, b: productName(product, locale) }));
      }
      return { lineId: result.lineId, merged: result.merged };
    },
    [branchId, cart, locale, notify, orderSheet, t],
  );

  /** «Agregar» de una tarjeta: agrega 1 unidad directo (sin sucursal elegida abre la hoja de modo de pedido). */
  const quickAdd = useCallback(
    (product: CatalogProduct) => {
      addProduct({ product, quantity: 1 });
    },
    [addProduct],
  );

  return { addProduct, quickAdd, hasBranch: branchId !== null };
}
