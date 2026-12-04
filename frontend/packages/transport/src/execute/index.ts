import { ApiSpaceError } from '@api-space/shared';
import { MAX_RESPONSE_BYTES, isForbiddenBrowserHeader } from '../limits/index.js';
import type { NormalizedRequest, OrderedHeader } from '../normalize/index.js';

export interface ExecutionResponse {
  status: number;
  statusText: string;
  headers: OrderedHeader[];
  durationMs: number;
  bytes: number;
  encoding: 'utf8' | 'base64';
  body: string;
  truncated: boolean;
  transportMode: 'direct' | 'proxy' | 'agent' | 'mock';
}

export type TransportExecutor = (
  request: NormalizedRequest,
  signal?: AbortSignal,
) => Promise<ExecutionResponse>;

function buildFetchBody(request: NormalizedRequest): { body?: BodyInit; extraContentType?: string } {
  if (request.body.kind === 'none') return {};
  if (request.body.kind === 'text') {
    return { body: request.body.text, extraContentType: request.body.contentType };
  }
  if (request.body.kind === 'urlencoded') {
    const params = new URLSearchParams();
    for (const entry of request.body.entries) {
      params.append(entry.key, entry.value);
    }
    return { body: params, extraContentType: 'application/x-www-form-urlencoded' };
  }
  const form = new FormData();
  for (const field of request.body.fields) {
    if (field.kind === 'text') {
      form.append(field.key, field.value);
    } else {
      form.append(field.key, field.file, field.fileName);
    }
  }
  return { body: form };
}

function isBinaryContentType(contentType: string, contentDisposition = ''): boolean {
  const lower = contentType.toLowerCase();
  const disp = contentDisposition.toLowerCase();
  if (lower.startsWith('text/') || lower.includes('json') || lower.includes('xml') || lower.includes('javascript')) {
    return false;
  }
  if (
    lower.startsWith('image/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('video/') ||
    lower.startsWith('font/') ||
    lower.includes('octet-stream') ||
    lower.includes('pdf') ||
    lower.includes('zip') ||
    lower.includes('gzip') ||
    lower.includes('x-tar') ||
    lower.includes('ms-excel') ||
    lower.includes('msword') ||
    lower.includes('spreadsheetml') ||
    lower.includes('wordprocessingml') ||
    lower.includes('presentationml') ||
    lower.includes('vnd.ms-')
  ) {
    return true;
  }
  return disp.includes('attachment') && !lower;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

export async function executeDirectFetch(
  request: NormalizedRequest,
  externalSignal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<ExecutionResponse> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new ApiSpaceError('CANCELLED', 'Request was cancelled.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, request.timeoutMs);

  const startedAt = performance.now();

  try {
    const headers = new Headers();
    for (const h of request.headers) {
      if (!isForbiddenBrowserHeader(h.key)) {
        headers.append(h.key, h.value);
      }
    }

    const { body, extraContentType } = buildFetchBody(request);
    if (extraContentType && !headers.has('content-type')) {
      headers.set('content-type', extraContentType);
    }

    const res = await fetchImpl(request.url, {
      method: request.method,
      headers,
      body,
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });

    const responseHeaders: OrderedHeader[] = [];
    res.headers.forEach((value, key) => {
      responseHeaders.push({ key, value });
    });

    let totalBytes = 0;
    let truncated = false;
    const chunks: Uint8Array[] = [];

    if (res.body) {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (totalBytes + value.byteLength > MAX_RESPONSE_BYTES) {
          const remaining = MAX_RESPONSE_BYTES - totalBytes;
          if (remaining > 0) {
            chunks.push(value.slice(0, remaining));
            totalBytes += remaining;
          }
          truncated = true;
          await reader.cancel();
          break;
        }
        chunks.push(value);
        totalBytes += value.byteLength;
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      totalBytes = buf.byteLength;
      if (buf.byteLength > MAX_RESPONSE_BYTES) {
        chunks.push(buf.slice(0, MAX_RESPONSE_BYTES));
        totalBytes = MAX_RESPONSE_BYTES;
        truncated = true;
      } else {
        chunks.push(buf);
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }

    const durationMs = Math.round(performance.now() - startedAt);
    const contentType = res.headers.get('content-type') ?? '';
    const contentDisposition = res.headers.get('content-disposition') ?? '';
    const binary = isBinaryContentType(contentType, contentDisposition);

    return {
      status: res.status,
      statusText: res.statusText || String(res.status),
      headers: responseHeaders,
      durationMs,
      bytes: totalBytes,
      encoding: binary ? 'base64' : 'utf8',
      body: binary ? bytesToBase64(merged) : new TextDecoder('utf-8', { fatal: false }).decode(merged),
      truncated,
      transportMode: 'direct',
    };
  } catch (err) {
    if (err instanceof ApiSpaceError) throw err;
    if (timedOut) {
      throw new ApiSpaceError('TIMEOUT', `Request timed out after ${request.timeoutMs} ms.`);
    }
    if (externalSignal?.aborted) {
      throw new ApiSpaceError('CANCELLED', 'Request was cancelled by user.');
    }
    const rawDetail = err instanceof Error ? err.message.replace(/\.+$/, '') : '';
    throw new ApiSpaceError(
      'CORS_OR_NETWORK',
      rawDetail
        ? `Unable to reach the target endpoint (${rawDetail}). Verify the server is running, reachable from your network, and allows browser CORS requests.`
        : 'Unable to reach the target endpoint. Verify the server is running, reachable from your network, and allows browser CORS requests.',
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function createMockTransport(
  responder: (req: NormalizedRequest) => Promise<Omit<ExecutionResponse, 'transportMode'>> | Omit<ExecutionResponse, 'transportMode'>,
): TransportExecutor {
  return async (request, signal) => {
    if (signal?.aborted) {
      throw new ApiSpaceError('CANCELLED', 'Request was cancelled.');
    }
    const res = await responder(request);
    return { ...res, transportMode: 'mock' };
  };
}

export async function executeViaLocalAgent(
  request: NormalizedRequest,
  agent: { baseUrl: string; token: string },
  externalSignal?: AbortSignal,
): Promise<ExecutionResponse> {
  if (externalSignal?.aborted) {
    throw new ApiSpaceError('CANCELLED', 'Request was cancelled.');
  }

  if (request.body.kind === 'multipart') {
    throw new ApiSpaceError(
      'INVALID_TEMPLATE',
      'Multipart file uploads via Local Agent are not yet supported; use Direct mode or JSON/urlencoded.',
    );
  }

  const requestId = crypto.randomUUID();
  const controller = new AbortController();

  const onAbort = () => {
    controller.abort();
    void fetch(`${agent.baseUrl}/v1/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Token': agent.token,
      },
      body: JSON.stringify({ requestId }),
    }).catch(() => {});
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(`${agent.baseUrl}/v1/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Token': agent.token,
      },
      body: JSON.stringify({
        requestId,
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: request.body,
        timeoutMs: request.timeoutMs,
      }),
      signal: controller.signal,
    });

    const data = (await res.json()) as Partial<ExecutionResponse> & { code?: string; message?: string };
    if (!res.ok) {
      const code = (data.code as ApiSpaceError['code']) || 'CORS_OR_NETWORK';
      throw new ApiSpaceError(code, data.message || `Local Agent returned HTTP ${res.status}.`);
    }

    return {
      status: data.status ?? 0,
      statusText: data.statusText ?? 'OK',
      headers: data.headers ?? [],
      durationMs: data.durationMs ?? 0,
      bytes: data.bytes ?? 0,
      encoding: data.encoding ?? 'utf8',
      body: data.body ?? '',
      truncated: Boolean(data.truncated),
      transportMode: 'agent',
    };
  } catch (err) {
    if (err instanceof ApiSpaceError) throw err;
    if (externalSignal?.aborted) {
      throw new ApiSpaceError('CANCELLED', 'Request was cancelled by user.');
    }
    throw new ApiSpaceError(
      'AGENT_UNPAIRED',
      `Could not reach Local Agent at ${agent.baseUrl}. Make sure it is running (pnpm dev:agent) and paired.`,
    );
  } finally {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

async function serializeBodyForProxy(body: NormalizedRequest['body']) {
  if (body.kind !== 'multipart') return body;
  const fields = await Promise.all(
    body.fields.map(async (f) => {
      if (f.kind === 'text') return f;
      const bytes = new Uint8Array(await f.file.arrayBuffer());
      return {
        kind: 'file' as const,
        key: f.key,
        fileName: f.fileName,
        mimeType: f.file.type || 'application/octet-stream',
        base64: bytesToBase64(bytes),
      };
    }),
  );
  return { kind: 'multipart' as const, fields };
}

export async function executeViaServerProxy(
  request: NormalizedRequest,
  proxy: { baseUrl: string; accessToken: string },
  externalSignal?: AbortSignal,
): Promise<ExecutionResponse> {
  if (externalSignal?.aborted) {
    throw new ApiSpaceError('CANCELLED', 'Request was cancelled.');
  }

  try {
    const serializedBody = await serializeBodyForProxy(request.body);
    const res = await fetch(`${proxy.baseUrl.replace(/\/$/, '')}/v1/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${proxy.accessToken}`,
      },
      body: JSON.stringify({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: serializedBody,
        timeoutMs: request.timeoutMs,
      }),
      signal: externalSignal,
    });

    const data = (await res.json().catch(() => ({}))) as Partial<ExecutionResponse> & {
      code?: string;
      message?: string;
    };
    if (!res.ok) {
      const code = (data.code as ApiSpaceError['code']) || 'CORS_OR_NETWORK';
      throw new ApiSpaceError(code, data.message || `Server proxy returned HTTP ${res.status}.`);
    }

    return {
      status: data.status ?? 0,
      statusText: data.statusText ?? 'OK',
      headers: data.headers ?? [],
      durationMs: data.durationMs ?? 0,
      bytes: data.bytes ?? 0,
      encoding: data.encoding ?? 'utf8',
      body: data.body ?? '',
      truncated: Boolean(data.truncated),
      transportMode: 'proxy',
    };
  } catch (err) {
    if (err instanceof ApiSpaceError) throw err;
    if (externalSignal?.aborted) {
      throw new ApiSpaceError('CANCELLED', 'Request was cancelled by user.');
    }
    const rawDetail = err instanceof Error ? err.message : 'Network error';
    throw new ApiSpaceError('CORS_OR_NETWORK', `Unable to reach API Space proxy (${rawDetail}).`);
  }
}
