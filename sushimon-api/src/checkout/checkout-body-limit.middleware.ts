import type { Request, Response } from 'express';
import { MAX_BODY_BYTES, MAX_LINES, quoteLimitsExceeded } from './checkout-policy.js';

/** Cantidad de líneas del cuerpo YA parseado, sin confiar en su forma (la validación fina viene después, en los pipes). */
function lineCountOf(body: unknown): number {
  const cart = (body as { cart?: unknown } | null | undefined)?.cart;
  const lines = (cart as { lines?: unknown } | null | undefined)?.lines;
  return Array.isArray(lines) ? lines.length : 0;
}

/**
 * Topes del cuerpo de la cotización ANTES de los pipes y de la validación profunda (P43): 64 KB, 30 líneas
 * => 400 `QUOTE_LIMITS_EXCEEDED` (así un cuerpo enorme no cuesta validar miles de
 * objetos anidados). Corre DESPUÉS del parser JSON: comprueba `Content-Length` y, si falta (chunked), el tamaño del JSON
 * ya parseado. Lanza dentro del middleware de Nest, así que lo trata `AllExceptionsFilter`.
 */
export function checkoutBodyLimitMiddleware(req: Request, _res: Response, next: () => void): void {
  const declared = Number(req.header('content-length'));
  const tooBig =
    (Number.isFinite(declared) && declared > MAX_BODY_BYTES) ||
    (req.body !== undefined && Buffer.byteLength(JSON.stringify(req.body)) > MAX_BODY_BYTES);
  if (tooBig) throw quoteLimitsExceeded('El cuerpo de la cotización supera 64 KB');
  if (lineCountOf(req.body) > MAX_LINES) {
    throw quoteLimitsExceeded(`Máximo ${MAX_LINES} líneas por cotización`);
  }
  next();
}
