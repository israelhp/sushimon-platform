/**
 * `referenceId` determinista de un envío de PRUEBA: `SMT-<orderNumber>-<intento>`. El prefijo `SMT` («Sushi Mon TEST») hace
 * evidente en PedidosYa que es una prueba. Mismo pedido e intento => mismo id (idempotente); tras cancelar o fallar se
 * incrementa el intento. Solo caracteres seguros (letras, dígitos y guiones).
 */
export function buildTestReferenceId(
  orderNumber: bigint | number | string,
  attempt: number,
): string {
  const n = String(orderNumber);
  if (!/^[0-9]{1,18}$/.test(n)) throw new RangeError('orderNumber inválido');
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 99)
    throw new RangeError('attempt inválido');
  return `SMT-${n}-${attempt}`;
}
