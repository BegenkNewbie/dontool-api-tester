import type { HttpMethod } from '@api-space/shared';
import type { OrderedHeader } from '../normalize/index.js';

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'password',
  'auth',
]);

export function redactHeaders(headers: readonly OrderedHeader[]): OrderedHeader[] {
  return headers.map((h) => ({
    key: h.key,
    value: SENSITIVE_HEADER_KEYS.has(h.key.trim().toLowerCase()) ? '[REDACTED]' : h.value,
  }));
}

export function redactUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const [k] of u.searchParams.entries()) {
      if (SENSITIVE_QUERY_KEYS.has(k.toLowerCase())) {
        u.searchParams.set(k, 'REDACTED');
      }
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export interface RedactedHistoryEntry {
  id: string;
  workspaceId: string;
  requestId: string | null;
  requestName: string;
  method: HttpMethod;
  url: string;
  requestHeaders: OrderedHeader[];
  status: number | null;
  statusText: string;
  durationMs: number;
  bytes: number;
  errorCode: string | null;
  createdAt: string;
}

export function createRedactedHistoryEntry(input: {
  id: string;
  workspaceId: string;
  requestId: string | null;
  requestName: string;
  method: HttpMethod;
  url: string;
  requestHeaders: readonly OrderedHeader[];
  status: number | null;
  statusText: string;
  durationMs: number;
  bytes: number;
  errorCode: string | null;
}): RedactedHistoryEntry {
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    requestId: input.requestId,
    requestName: input.requestName,
    method: input.method,
    url: redactUrl(input.url),
    requestHeaders: redactHeaders(input.requestHeaders),
    status: input.status,
    statusText: input.statusText,
    durationMs: input.durationMs,
    bytes: input.bytes,
    errorCode: input.errorCode,
    createdAt: new Date().toISOString(),
  };
}
