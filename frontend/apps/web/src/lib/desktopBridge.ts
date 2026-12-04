import type { ExecutionResponse, NormalizedRequest } from '@api-space/transport';
import { getAllowInsecureTls, getServerHost, hasWailsRuntime } from './runtimeConfig.js';

export interface DesktopHealthResult {
  ok: boolean;
  status: number;
  message?: string;
  service?: string;
}

export interface DesktopApiRequestPayload {
  host: string;
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface DesktopApiResponsePayload {
  status: number;
  body: string;
  headers?: Record<string, string>;
  error?: string;
}

export interface DesktopHttpExecPayload {
  method: string;
  url: string;
  headers: Array<{ key: string; value: string }>;
  body?: {
    kind: 'none' | 'text' | 'urlencoded' | 'multipart';
    text?: string;
    contentType?: string;
    entries?: Array<{ key: string; value: string }>;
    fields?: Array<{
      key: string;
      kind: 'text' | 'file';
      value?: string;
      fileName?: string;
      fileBase64?: string;
      mimeType?: string;
    }>;
  };
  timeoutMs: number;
  allowInsecureTls: boolean;
}

export interface DesktopHttpExecResult {
  status: number;
  statusText: string;
  headers: Array<{ key: string; value: string }>;
  durationMs: number;
  bytes: number;
  encoding: 'utf8' | 'base64';
  body: string;
  truncated: boolean;
  error?: string;
}

export interface DesktopFolderPickResult {
  cancelled: boolean;
  folderName?: string;
  files?: Record<string, string>;
  error?: string;
}

export interface DesktopFolderSaveResult {
  cancelled: boolean;
  path?: string;
  count?: number;
  error?: string;
}

interface WailsAppBinding {
  HealthCheck(host: string): Promise<DesktopHealthResult>;
  ApiRequest(req: DesktopApiRequestPayload): Promise<DesktopApiResponsePayload>;
  ExecuteHttpRequest(req: DesktopHttpExecPayload): Promise<DesktopHttpExecResult>;
  PickOpenCollectionFolder(): Promise<DesktopFolderPickResult>;
  SaveOpenCollectionFolder(files: Record<string, string>, suggestedName: string): Promise<DesktopFolderSaveResult>;
}

function getWailsApp(): WailsAppBinding | null {
  if (!hasWailsRuntime()) return null;
  const w = window as unknown as { go?: { main?: { App?: WailsAppBinding } } };
  return w.go?.main?.App ?? null;
}

export async function desktopHealthCheck(host: string): Promise<DesktopHealthResult> {
  const app = getWailsApp();
  if (app) {
    return app.HealthCheck(host);
  }
  // Browser fallback (e.g. VITE_APP_MODE=desktop preview in browser)
  try {
    const res = await fetch(`${host.replace(/\/+$/, '')}/health`, { method: 'GET' });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // ignore
    }
    return {
      ok: res.ok && json.ok !== false,
      status: res.status,
      service: typeof json.service === 'string' ? json.service : undefined,
      message: res.ok ? undefined : `Server returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Unable to reach server.',
    };
  }
}

export async function desktopApiFetch(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; text: string }> {
  const host = getServerHost();
  if (!host) {
    throw new Error('Server host is not configured. Please connect to a server first.');
  }

  const headers: Record<string, string> = {};
  if (init.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        headers[k] = v;
      });
    } else if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) headers[k] = v;
    } else {
      Object.assign(headers, init.headers);
    }
  }

  const body = typeof init.body === 'string' ? init.body : undefined;
  const method = (init.method || 'GET').toUpperCase();

  const app = getWailsApp();
  if (app) {
    const res = await app.ApiRequest({
      host,
      path,
      method,
      headers,
      body,
    });
    if (res.error && res.status === 0) {
      throw new Error(res.error);
    }
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: res.body || '',
    };
  }

  const res = await fetch(`${host.replace(/\/+$/, '')}${path}`, {
    ...init,
    method,
    headers,
    body,
  });
  return {
    ok: res.ok,
    status: res.status,
    text: await res.text(),
  };
}

async function fileToBase64(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function executeViaDesktopGo(request: NormalizedRequest): Promise<ExecutionResponse> {
  const app = getWailsApp();
  if (!app) {
    throw new Error('Desktop Go runtime is not available.');
  }

  let bodyPayload: DesktopHttpExecPayload['body'] = { kind: 'none' };
  if (request.body.kind === 'text') {
    bodyPayload = {
      kind: 'text',
      text: request.body.text,
      contentType: request.body.contentType,
    };
  } else if (request.body.kind === 'urlencoded') {
    bodyPayload = {
      kind: 'urlencoded',
      entries: request.body.entries.map((e) => ({ key: e.key, value: e.value })),
    };
  } else if (request.body.kind === 'multipart') {
    const fields: NonNullable<DesktopHttpExecPayload['body']>['fields'] = [];
    for (const f of request.body.fields) {
      if (f.kind === 'text') {
        fields.push({ key: f.key, kind: 'text', value: f.value });
      } else {
        fields.push({
          key: f.key,
          kind: 'file',
          fileName: f.fileName,
          fileBase64: await fileToBase64(f.file),
          mimeType: f.file.type || 'application/octet-stream',
        });
      }
    }
    bodyPayload = { kind: 'multipart', fields };
  }

  const res = await app.ExecuteHttpRequest({
    method: request.method,
    url: request.url,
    headers: request.headers.map((h) => ({ key: h.key, value: h.value })),
    body: bodyPayload,
    timeoutMs: request.timeoutMs,
    allowInsecureTls: getAllowInsecureTls(),
  });

  if (res.error) {
    throw new Error(res.error);
  }

  return {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers || [],
    durationMs: res.durationMs,
    bytes: res.bytes,
    encoding: res.encoding === 'base64' ? 'base64' : 'utf8',
    body: res.body || '',
    truncated: Boolean(res.truncated),
    transportMode: 'agent',
  };
}

export async function desktopPickOpenCollectionFolder(): Promise<DesktopFolderPickResult | null> {
  const app = getWailsApp();
  if (!app) return null;
  return app.PickOpenCollectionFolder();
}

export async function desktopSaveOpenCollectionFolder(
  files: Record<string, string>,
  suggestedName = 'opencollection',
): Promise<DesktopFolderSaveResult | null> {
  const app = getWailsApp();
  if (!app) return null;
  return app.SaveOpenCollectionFolder(files, suggestedName);
}
