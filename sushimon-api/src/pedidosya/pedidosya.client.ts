import { Inject, Injectable } from '@nestjs/common';
import {
  PEDIDOSYA_CONFIG,
  PEDIDOSYA_FETCH,
  PEDIDOSYA_OPERATION_LOG,
  PEDIDOSYA_TEST_IDS,
  type FetchLike,
  type PedidosYaConfig,
  type PedidosYaOperationLog,
  type PedidosYaTestIdRegistry,
} from './pedidosya.config.js';
import { PedidosYaError } from './pedidosya.errors.js';
import {
  PEDIDOSYA_OPERATIONS,
  type PedidosYaOperation,
  type PedidosYaOperationId,
} from './pedidosya-operations.js';

export interface PedidosYaCall {
  /** Parámetros de ruta (`{shippingId}`…). Solo `[A-Za-z0-9_-]{1,255}`. */
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  /** Solo para el registro de operaciones (nunca viaja a PedidosYa). */
  context?: { shipmentId?: string; actorId?: string };
}

export interface PedidosYaResult<T = unknown> {
  status: number;
  data: T;
}

/** `shippingId`/`estimateId` miden hasta 255 en el contrato (v3.json); solo caracteres seguros para una ruta. */
const PARAM_RE = /^[A-Za-z0-9_-]{1,255}$/;
const RETRY_BASE_MS = 200;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * ÚNICO punto de salida hacia PedidosYa Courier. Aplica la política TEST ONLY ANTES de cualquier llamada de red:
 * si algo no se puede garantizar como de prueba, lanza `PedidosYaError(stage='guard')` y no se envía nada.
 * El frontend jamás lo usa ni ve el token. No registra el token, cuerpos ni cabeceras.
 */
@Injectable()
export class PedidosYaClient {
  constructor(
    @Inject(PEDIDOSYA_CONFIG) private readonly config: PedidosYaConfig,
    @Inject(PEDIDOSYA_FETCH) private readonly fetchFn: FetchLike,
    @Inject(PEDIDOSYA_TEST_IDS) private readonly testIds: PedidosYaTestIdRegistry,
    @Inject(PEDIDOSYA_OPERATION_LOG) private readonly opLog: PedidosYaOperationLog,
  ) {}

  async execute<T = unknown>(
    operationId: PedidosYaOperationId,
    call: PedidosYaCall = {},
  ): Promise<PedidosYaResult<T>> {
    try {
      const result = await this.run<T>(operationId, call);
      await this.audit(operationId, call, 'OK', result.status);
      return result;
    } catch (e) {
      if (e instanceof PedidosYaError) {
        await this.audit(operationId, call, e.code, e.status);
      }
      throw e;
    }
  }

  /** Registra la operación (también las bloqueadas por guardas). Con el cliente apagado no hubo intento: no se registra. */
  private async audit(
    operation: string,
    call: PedidosYaCall,
    outcome: string,
    httpStatus?: number,
  ): Promise<void> {
    if (outcome === 'DISABLED') return;
    try {
      await this.opLog.record({
        operation,
        outcome,
        httpStatus: httpStatus ?? null,
        shipmentId: call.context?.shipmentId ?? null,
        actorId: call.context?.actorId ?? null,
      });
    } catch {
      // El registro nunca enmascara el resultado de la operación.
    }
  }

  private async run<T>(
    operationId: PedidosYaOperationId,
    call: PedidosYaCall,
  ): Promise<PedidosYaResult<T>> {
    const op = (PEDIDOSYA_OPERATIONS as Record<string, PedidosYaOperation | undefined>)[
      operationId
    ];
    // Una operación fuera del registro cerrado no existe: se trata como bloqueada (nada sale a la red).
    if (!op) throw new PedidosYaError('OPERATION_BLOCKED', 'guard');
    const prepared = await this.guard(op, call);
    const result = await this.send(op, prepared);
    return { status: result.status, data: this.verifyResponse(op, result.data) as T };
  }

  // ------------------------------------------------------------------ guardas (sin red)

  private async guard(
    op: PedidosYaOperation,
    call: PedidosYaCall,
  ): Promise<{ url: string; body: string | undefined }> {
    const c = this.config;
    if (!c.enabled) throw new PedidosYaError('DISABLED', 'guard');
    // Defensa en profundidad: `validateEnv` ya lo impide, pero un objeto de configuración mal construido no debe pasar.
    if (c.mode !== 'TEST' || c.isTest !== 'true' || c.allowProduction !== 'false') {
      throw new PedidosYaError('NOT_TEST_MODE', 'guard');
    }
    if (op.testSafety === 'BLOCKED') throw new PedidosYaError('OPERATION_BLOCKED', 'guard');
    // OWNER_AUTHORIZED solo es válido para consultas puras: una operación que muta nunca se ejecuta sin `isTest`/id TEST.
    if (op.testSafety === 'OWNER_AUTHORIZED' && op.mutates) {
      throw new PedidosYaError('OPERATION_BLOCKED', 'guard');
    }

    const path = this.buildPath(op, call.params ?? {});
    const body = this.prepareBody(op, call.body);

    if (op.testSafety === 'TEST_ID_REQUIRED' && op.idParam) {
      const id = (call.params ?? {})[op.idParam.name] as string;
      if (!(await this.testIds.isVerifiedTest(op.idParam.kind, id))) {
        throw new PedidosYaError('TEST_ID_NOT_VERIFIED', 'guard');
      }
    }

    if (!c.allowExternalRequests || !c.token) {
      throw new PedidosYaError('EXTERNAL_REQUESTS_DISABLED', 'guard');
    }
    return { url: this.buildUrl(path, call.query), body };
  }

  private buildPath(op: PedidosYaOperation, params: Record<string, string>): string {
    const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string);
    if (Object.keys(params).some((k) => !names.includes(k))) {
      throw new PedidosYaError('INVALID_PARAMETER', 'guard');
    }
    let path = op.path;
    for (const name of names) {
      const value = params[name];
      if (value === undefined || !PARAM_RE.test(value)) {
        throw new PedidosYaError('INVALID_PARAMETER', 'guard');
      }
      path = path.replace(`{${name}}`, encodeURIComponent(value));
    }
    return path;
  }

  private prepareBody(
    op: PedidosYaOperation,
    body: Record<string, unknown> | undefined,
  ): string | undefined {
    if (op.testSafety !== 'BODY_FLAG') {
      return body === undefined ? undefined : JSON.stringify(body);
    }
    if (!isRecord(body)) throw new PedidosYaError('INVALID_PARAMETER', 'guard');
    if (op.path === '/v3/webhooks-configuration') {
      const list = body['webhooksConfiguration'];
      if (
        !Array.isArray(list) ||
        list.length === 0 ||
        !list.every((w) => isRecord(w) && w['isTest'] === true)
      ) {
        throw new PedidosYaError('IS_TEST_NOT_TRUE', 'guard');
      }
      return JSON.stringify(body);
    }
    // `isTest` ausente se fuerza a true; presente con cualquier valor distinto de `true` se rechaza.
    if ('isTest' in body && body['isTest'] !== true) {
      throw new PedidosYaError('IS_TEST_NOT_TRUE', 'guard');
    }
    return JSON.stringify({ ...body, isTest: true });
  }

  private buildUrl(path: string, query: Record<string, string> | undefined): string {
    const url = new URL(this.config.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    // El destino jamás puede salir del origen configurado (que `validateEnv` fija al oficial).
    if (url.origin !== new URL(this.config.baseUrl).origin) {
      throw new PedidosYaError('INVALID_PARAMETER', 'guard');
    }
    return url.toString();
  }

  // ------------------------------------------------------------------ transporte

  private async send(
    op: PedidosYaOperation,
    prepared: { url: string; body: string | undefined },
  ): Promise<{ status: number; data: unknown }> {
    // Solo las lecturas puras se reintentan; crear/cancelar/modificar se intenta UNA vez (sin idempotencia documentada).
    const attempts = op.retryable ? this.config.maxRetries + 1 : 1;
    let last: PedidosYaError = new PedidosYaError('NETWORK', 'transport');
    for (let i = 0; i < attempts; i += 1) {
      if (i > 0) await new Promise((r) => setTimeout(r, RETRY_BASE_MS * 2 ** (i - 1)));
      try {
        return await this.once(op, prepared);
      } catch (e) {
        if (!(e instanceof PedidosYaError)) throw e;
        last = e;
        const transient =
          e.code === 'TIMEOUT' ||
          e.code === 'NETWORK' ||
          e.code === 'PROVIDER_ERROR' ||
          e.status === 429;
        if (!transient) throw e;
      }
    }
    throw last;
  }

  private async once(
    op: PedidosYaOperation,
    prepared: { url: string; body: string | undefined },
  ): Promise<{ status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(prepared.url, {
        method: op.method,
        headers: {
          Authorization: this.config.token as string,
          Accept: 'application/json',
          ...(prepared.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(prepared.body === undefined ? {} : { body: prepared.body }),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (e) {
      throw new PedidosYaError(
        e instanceof Error && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
        'transport',
      );
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 500) throw new PedidosYaError('PROVIDER_ERROR', 'transport', res.status);
    if (res.status >= 400) {
      throw new PedidosYaError(
        'PROVIDER_REJECTED',
        'transport',
        res.status,
        await this.errorDetail(res),
      );
    }
    const text = await res.text();
    if (text === '') return { status: res.status, data: null };
    try {
      return { status: res.status, data: JSON.parse(text) as unknown };
    } catch {
      throw new PedidosYaError('INVALID_RESPONSE', 'transport', res.status);
    }
  }

  private async errorDetail(
    res: Response,
  ): Promise<{ code?: string; message?: string } | undefined> {
    try {
      const body: unknown = JSON.parse(await res.text());
      if (!isRecord(body)) return undefined;
      const code = typeof body['code'] === 'string' ? body['code'].slice(0, 120) : undefined;
      const message =
        typeof body['message'] === 'string' ? body['message'].slice(0, 200) : undefined;
      return { ...(code ? { code } : {}), ...(message ? { message } : {}) };
    } catch {
      return undefined;
    }
  }

  // ------------------------------------------------------------------ verificación de la respuesta

  /** Una respuesta que no confirma `isTest: true` se descarta: podría ser un envío real. */
  private verifyResponse(op: PedidosYaOperation, data: unknown): unknown {
    if (op.responseMustBeTest && !(isRecord(data) && data['isTest'] === true)) {
      throw new PedidosYaError('RESPONSE_NOT_TEST', 'transport');
    }
    if (op.testSafety === 'RESPONSE_FILTER') {
      if (!isRecord(data) || !Array.isArray(data['items'])) {
        throw new PedidosYaError('INVALID_RESPONSE', 'transport');
      }
      return { ...data, items: data['items'].filter((i) => isRecord(i) && i['isTest'] === true) };
    }
    if (op.path === '/v3/shippings/{shippingId}' && op.method === 'GET') {
      if (!(isRecord(data) && data['isTest'] === true)) {
        throw new PedidosYaError('RESPONSE_NOT_TEST', 'transport');
      }
    }
    return data;
  }
}
