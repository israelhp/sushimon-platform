'use client';

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useBranchesAvailability } from '@/features/branch-schedule/hooks';
import { usePublicBranches } from '@/features/branches/hooks';
import { useCart } from '@/features/cart/cart-context';
import { queryKeys } from '@/features/query-keys';
import { useOrderMode } from './order-mode-context';

/**
 * Sucursal de la tienda (interna: el cliente no la elige). La lista pública (F07) trae SOLO sucursales activas. Al cambiar de
 * sucursal se invalidan solo las consultas dependientes (catálogo/disponibilidad y cotizaciones de envío), no toda la app.
 */

export const isBranchAvailable = (branchId: string | null, list: readonly { id: string }[]) =>
  branchId === null || list.some((b) => b.id === branchId);

export function invalidateBranchScopedQueries(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.catalog.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryCoverage.all }),
  ]);
}

/** Devuelve una función que invalida lo dependiente de la sucursal cuando esta cambia. */
export function useBranchChangeInvalidation() {
  const queryClient = useQueryClient();
  return (previous: string | null, next: string | null) => {
    if (previous !== next) void invalidateBranchScopedQueries(queryClient);
  };
}

/** Sucursal de trabajo cuando no hay ninguna: la del carrito, o la primera que recibe pedidos, o la primera activa. */
export function workingBranchId(
  list: readonly { id: string }[],
  cartBranchId: string | null,
  accepting: (id: string) => boolean | undefined,
): string | null {
  if (cartBranchId && list.some((b) => b.id === cartBranchId)) return cartBranchId;
  return (list.find((b) => accepting(b.id) !== false) ?? list[0])?.id ?? null;
}

/**
 * Componente sin UI: el cliente NO elige sucursal. Mientras no haya dirección se trabaja con una sucursal automática (catálogo y
 * carrito la necesitan); la definitiva la asigna la cobertura del punto en el paso «Entrega». Si la guardada deja de estar activa
 * se reemplaza igual (con líneas en el carrito, `CartBranchGuard` pide resolverlo). Se monta una vez en los overlays.
 */
export function BranchSelectionGuard() {
  const { mode, update } = useOrderMode();
  const cart = useCart();
  const queryClient = useQueryClient();
  const list = usePublicBranches().data;
  const current = mode.branchId;
  const needed = !!list && (current === null || !isBranchAvailable(current, list));
  const availability = useBranchesAvailability(needed ? list.map((b) => b.id) : []);

  useEffect(() => {
    if (!needed || !cart.ready || availability.isPending) return;
    const next = workingBranchId(
      list,
      cart.branchId,
      (id) => availability.byId[id]?.isAcceptingOrders,
    );
    if (next === current) return;
    update({ branchId: next });
    if (current !== null) void invalidateBranchScopedQueries(queryClient);
  }, [
    needed,
    list,
    current,
    cart.ready,
    cart.branchId,
    availability.isPending,
    availability.byId,
    update,
    queryClient,
  ]);

  return null;
}
