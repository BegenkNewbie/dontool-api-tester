import {
  ApiSpaceError,
  buildResolvedUrl,
  stripJsonComments,
  substituteVariables,
  type HttpMethod,
  type RequestTemplate,
} from '@api-space/shared';
import { DEFAULT_TIMEOUT_MS, MAX_REQUEST_BYTES, MAX_TIMEOUT_MS, isForbiddenBrowserHeader } from '../limits/index.js';

export interface OrderedHeader {
  key: string;
  value: string;
}

export type NormalizedBody =
  | { kind: 'none' }
  | { kind: 'text'; text: string; contentType: string }
  | { kind: 'urlencoded'; entries: Array<{ key: string; value: string }> }
  | {
      kind: 'multipart';
      fields: Array<
        | { key: string; kind: 'text'; value: string }
        | { key: string; kind: 'file'; file: File | Blob; fileName: string }
      >;
    };

export interface NormalizedRequest {
  method: HttpMethod;
  url: string;
  headers: OrderedHeader[];
  body: NormalizedBody;
  timeoutMs: number;
  forbiddenBrowserHeaders: string[];
}

function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

export function normalizeRequest(
  method: HttpMethod,
  template: RequestTemplate,
  variables: Readonly<Record<string, string>>,
  localFiles?: ReadonlyMap<string, File>,
): NormalizedRequest {
  const unresolved = new Set<string>();
  const urlResult = buildResolvedUrl(template.url, template.params, template.auth, variables);
  urlResult.unresolved.forEach((u) => unresolved.add(u));

  const headers: OrderedHeader[] = [];
  const forbiddenBrowserHeaders: string[] = [];

  for (const row of template.headers) {
    if (!row.enabled) continue;
    const kSub = substituteVariables(row.key, variables);
    const vSub = substituteVariables(row.value, variables);
    kSub.unresolved.forEach((u) => unresolved.add(u));
    vSub.unresolved.forEach((u) => unresolved.add(u));
    const key = kSub.resolved.trim();
    if (!key) continue;
    if (isForbiddenBrowserHeader(key)) {
      forbiddenBrowserHeaders.push(key);
    }
    headers.push({ key, value: vSub.resolved });
  }

  // Apply target auth headers (separate from app auth)
  if (template.auth.type === 'bearer') {
    const tSub = substituteVariables(template.auth.token, variables);
    tSub.unresolved.forEach((u) => unresolved.add(u));
    if (tSub.resolved.trim()) {
      headers.push({ key: 'Authorization', value: `Bearer ${tSub.resolved.trim()}` });
    }
  } else if (template.auth.type === 'basic') {
    const uSub = substituteVariables(template.auth.username, variables);
    const pSub = substituteVariables(template.auth.password, variables);
    uSub.unresolved.forEach((u) => unresolved.add(u));
    pSub.unresolved.forEach((u) => unresolved.add(u));
    const encoded = encodeBase64Utf8(`${uSub.resolved}:${pSub.resolved}`);
    headers.push({ key: 'Authorization', value: `Basic ${encoded}` });
  } else if (template.auth.type === 'apiKey' && template.auth.in === 'header') {
    const kSub = substituteVariables(template.auth.key, variables);
    const vSub = substituteVariables(template.auth.value, variables);
    kSub.unresolved.forEach((u) => unresolved.add(u));
    vSub.unresolved.forEach((u) => unresolved.add(u));
    if (kSub.resolved.trim()) {
      headers.push({ key: kSub.resolved.trim(), value: vSub.resolved });
    }
  }

  let body: NormalizedBody = { kind: 'none' };
  const canHaveBody = method !== 'GET' && method !== 'HEAD';

  if (canHaveBody && template.body.type === 'json') {
    const bSub = substituteVariables(template.body.raw, variables);
    bSub.unresolved.forEach((u) => unresolved.add(u));
    const cleanedJson = stripJsonComments(bSub.resolved);
    if (new TextEncoder().encode(cleanedJson).byteLength > MAX_REQUEST_BYTES) {
      throw new ApiSpaceError('INVALID_TEMPLATE', 'Request body exceeds 2 MiB limit.');
    }
    body = { kind: 'text', text: cleanedJson, contentType: 'application/json' };
  } else if (canHaveBody && template.body.type === 'text') {
    const bSub = substituteVariables(template.body.raw, variables);
    bSub.unresolved.forEach((u) => unresolved.add(u));
    if (new TextEncoder().encode(bSub.resolved).byteLength > MAX_REQUEST_BYTES) {
      throw new ApiSpaceError('INVALID_TEMPLATE', 'Request body exceeds 2 MiB limit.');
    }
    body = { kind: 'text', text: bSub.resolved, contentType: template.body.contentType || 'text/plain' };
  } else if (canHaveBody && template.body.type === 'urlencoded') {
    const entries: Array<{ key: string; value: string }> = [];
    for (const row of template.body.rows) {
      if (!row.enabled) continue;
      const kSub = substituteVariables(row.key, variables);
      const vSub = substituteVariables(row.value, variables);
      kSub.unresolved.forEach((u) => unresolved.add(u));
      vSub.unresolved.forEach((u) => unresolved.add(u));
      if (kSub.resolved) {
        entries.push({ key: kSub.resolved, value: vSub.resolved });
      }
    }
    body = { kind: 'urlencoded', entries };
  } else if (canHaveBody && template.body.type === 'multipart') {
    const fields: Extract<NormalizedBody, { kind: 'multipart' }>['fields'] = [];
    for (const field of template.body.fields) {
      if (!field.enabled) continue;
      const kSub = substituteVariables(field.key, variables);
      kSub.unresolved.forEach((u) => unresolved.add(u));
      if (!kSub.resolved) continue;
      if (field.kind === 'text') {
        const vSub = substituteVariables(field.value, variables);
        vSub.unresolved.forEach((u) => unresolved.add(u));
        fields.push({ key: kSub.resolved, kind: 'text', value: vSub.resolved });
      } else {
        const file = localFiles?.get(field.id);
        if (!file) {
          throw new ApiSpaceError(
            'INVALID_TEMPLATE',
            `Multipart file "${field.fileName || field.key}" must be reselected locally before sending.`,
          );
        }
        fields.push({ key: kSub.resolved, kind: 'file', file, fileName: file.name || field.fileName || 'file' });
      }
    }
    body = { kind: 'multipart', fields };
  }

  if (unresolved.size > 0) {
    const list = Array.from(unresolved);
    throw new ApiSpaceError(
      'UNRESOLVED_VARIABLES',
      `Unresolved environment variables: ${list.map((v) => `{{${v}}}`).join(', ')}`,
      { unresolved: list },
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlResult.url);
  } catch {
    throw new ApiSpaceError('INVALID_TEMPLATE', `Invalid URL: "${urlResult.url}"`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new ApiSpaceError('INVALID_TEMPLATE', `Unsupported protocol "${parsedUrl.protocol}". Only HTTP(S) is allowed.`);
  }

  const timeoutMs = Math.min(Math.max(template.timeoutMs || DEFAULT_TIMEOUT_MS, 100), MAX_TIMEOUT_MS);

  return {
    method,
    url: parsedUrl.toString(),
    headers,
    body,
    timeoutMs,
    forbiddenBrowserHeaders,
  };
}
