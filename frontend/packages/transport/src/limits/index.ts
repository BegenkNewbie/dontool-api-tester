export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_TIMEOUT_MS = 60_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_IN_FLIGHT_REQUESTS = 4;

const FORBIDDEN_HEADER_EXACT = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
]);

export function isForbiddenBrowserHeader(headerName: string): boolean {
  const lower = headerName.trim().toLowerCase();
  if (!lower) return false;
  if (FORBIDDEN_HEADER_EXACT.has(lower)) return true;
  return lower.startsWith('sec-') || lower.startsWith('proxy-');
}
