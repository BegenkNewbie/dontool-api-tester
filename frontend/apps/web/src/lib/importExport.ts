import {
  HTTP_METHODS,
  NativeExportV1Schema,
  createEmptyRequestTemplate,
  type Collection,
  type Environment,
  type Folder,
  type HttpMethod,
  type KeyValueRow,
  type NativeExportV1,
  type RequestTemplate,
  type SavedRequest,
} from '@api-space/shared';
import { DEFAULT_LOCAL_WORKSPACE_ID } from './db.js';
import {
  isExternalCollectionsArray,
  isExternalEnvironmentsArray,
  parseExternalCollections,
  parseExternalEnvironments,
} from './archiveImport.js';

export interface ImportDryRunResult {
  format: 'api-space-native' | 'postman-v2.1' | 'opencollection';
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
  warnings: string[];
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function safeMethod(m: unknown): HttpMethod {
  const upper = String(m ?? 'GET').toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(upper) ? (upper as HttpMethod) : 'GET';
}

export function exportNativeV1(data: {
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
}): NativeExportV1 {
  return {
    format: 'api-space-native',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    collections: data.collections,
    folders: data.folders,
    requests: data.requests.map((r) => ({
      ...r,
      template: {
        ...r.template,
        body:
          r.template.body.type === 'multipart'
            ? {
                type: 'multipart',
                fields: r.template.body.fields.map((f) =>
                  f.kind === 'file' ? { ...f, value: '', fileName: f.fileName || 'file-placeholder' } : f,
                ),
              }
            : r.template.body,
      },
    })),
    environments: data.environments.map((env) => ({
      ...env,
      variables: env.variables.map((v) => (v.isSecret ? { ...v, value: '' } : v)),
    })),
  };
}

interface PostmanItem {
  name?: string;
  item?: PostmanItem[];
  event?: unknown[];
  request?: {
    method?: string;
    header?: Array<{ key?: string; value?: string; disabled?: boolean }>;
    url?: string | { raw?: string; query?: Array<{ key?: string; value?: string; disabled?: boolean }> };
    body?: {
      mode?: string;
      raw?: string;
      urlencoded?: Array<{ key?: string; value?: string; disabled?: boolean }>;
    };
  };
}

export function dryRunImportJson(
  rawText: string,
  targetWorkspaceId = DEFAULT_LOCAL_WORKSPACE_ID,
): ImportDryRunResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON file. Please check syntax and try again.');
  }

  const nativeCheck = NativeExportV1Schema.safeParse(parsed);
  if (nativeCheck.success) {
    return {
      format: 'api-space-native',
      collections: nativeCheck.data.collections.map((c) => ({ ...c, workspaceId: targetWorkspaceId })),
      folders: nativeCheck.data.folders.map((f) => ({ ...f, workspaceId: targetWorkspaceId })),
      requests: nativeCheck.data.requests.map((r) => ({ ...r, workspaceId: targetWorkspaceId })),
      environments: nativeCheck.data.environments.map((e) => ({ ...e, workspaceId: targetWorkspaceId })),
      warnings: [],
    };
  }

  if (isExternalCollectionsArray(parsed)) {
    const res = parseExternalCollections(parsed, targetWorkspaceId);
    const warnings: string[] = [];
    if (res.strippedResponsesCount > 0) {
      warnings.push(`Stripped ${res.strippedResponsesCount} saved example response(s).`);
    }
    if (res.inertScriptsCount > 0) {
      warnings.push(`Ignored ${res.inertScriptsCount} pre-request/test script(s) (kept inert).`);
    }
    if (res.oauth2MappedCount > 0) {
      warnings.push(`Mapped ${res.oauth2MappedCount} OAuth2 request(s) to {{access_token}} bearer placeholder.`);
    }
    return {
      format: 'api-space-native',
      collections: res.collections,
      folders: res.folders,
      requests: res.requests,
      environments: [],
      warnings,
    };
  }

  if (isExternalEnvironmentsArray(parsed)) {
    const res = parseExternalEnvironments(parsed, targetWorkspaceId);
    return {
      format: 'api-space-native',
      collections: [],
      folders: [],
      requests: [],
      environments: res.environments,
      warnings:
        res.secretVarsCount > 0
          ? [`${res.secretVarsCount} secret variable(s) were stripped from shared templates.`]
          : [],
    };
  }

  // Try Postman v2.1
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'info' in parsed &&
    'item' in parsed &&
    Array.isArray((parsed as { item: unknown }).item)
  ) {
    const pm = parsed as { info?: { name?: string }; item: PostmanItem[]; event?: unknown[] };
    const warnings: string[] = [];
    if (pm.event && pm.event.length > 0) {
      warnings.push('Collection-level Postman scripts were ignored (scripts are never executed).');
    }

    const colId = uid('col');
    const collection: Collection = {
      id: colId,
      workspaceId: targetWorkspaceId,
      name: (pm.info?.name || 'Imported Postman Collection').slice(0, 120),
      sortKey: 0,
      version: 1,
    };

    const folders: Folder[] = [];
    const requests: SavedRequest[] = [];
    let scriptIgnoredCount = 0;

    const walk = (items: PostmanItem[], parentFolderId: string | null, depth: number) => {
      if (depth > 16) {
        warnings.push('Folder depth exceeded 16 levels; deeper items were flattened.');
        return;
      }
      items.forEach((item, idx) => {
        if (item.event && item.event.length > 0) {
          scriptIgnoredCount += 1;
        }
        if (Array.isArray(item.item)) {
          const fldId = uid('fld');
          folders.push({
            id: fldId,
            workspaceId: targetWorkspaceId,
            collectionId: colId,
            parentId: parentFolderId,
            name: (item.name || `Folder ${idx + 1}`).slice(0, 120),
            sortKey: idx,
            version: 1,
          });
          walk(item.item, fldId, depth + 1);
        } else if (item.request) {
          const tpl = createEmptyRequestTemplate();
          const rawUrl =
            typeof item.request.url === 'string'
              ? item.request.url
              : item.request.url?.raw || '';
          tpl.url = rawUrl.split('?')[0] || '';

          if (typeof item.request.url === 'object' && Array.isArray(item.request.url?.query)) {
            tpl.params = item.request.url.query.map((q) => ({
              id: uid('p'),
              key: q.key || '',
              value: q.value || '',
              enabled: !q.disabled,
            }));
          }

          if (Array.isArray(item.request.header)) {
            tpl.headers = item.request.header.map((h) => ({
              id: uid('h'),
              key: h.key || '',
              value: h.value || '',
              enabled: !h.disabled,
            }));
          }

          if (item.request.body?.mode === 'raw') {
            const raw = item.request.body.raw || '';
            const isJson = raw.trim().startsWith('{') || raw.trim().startsWith('[');
            tpl.body = isJson ? { type: 'json', raw } : { type: 'text', raw, contentType: 'text/plain' };
          } else if (item.request.body?.mode === 'urlencoded' && Array.isArray(item.request.body.urlencoded)) {
            tpl.body = {
              type: 'urlencoded',
              rows: item.request.body.urlencoded.map((r) => ({
                id: uid('b'),
                key: r.key || '',
                value: r.value || '',
                enabled: !r.disabled,
              })),
            };
          }

          requests.push({
            id: uid('req'),
            workspaceId: targetWorkspaceId,
            collectionId: colId,
            folderId: parentFolderId,
            name: (item.name || 'Imported Request').slice(0, 120),
            method: safeMethod(item.request.method),
            template: tpl,
            sortKey: idx,
            version: 1,
            updatedAt: new Date().toISOString(),
          });
        }
      });
    };

    walk(pm.item, null, 0);
    if (scriptIgnoredCount > 0) {
      warnings.push(`${scriptIgnoredCount} item script(s) were stripped and kept inert.`);
    }

    return {
      format: 'postman-v2.1',
      collections: [collection],
      folders,
      requests,
      environments: [],
      warnings,
    };
  }

  throw new Error('Unsupported format. Expected API Space Native v1 or Postman Collection v2.1 JSON.');
}

/**
 * Safe, non-executing limited cURL parser.
 */
export function parseCurlCommand(rawCurl: string): { method: HttpMethod; template: RequestTemplate } {
  const cleaned = rawCurl.replace(/\\\r?\n/g, ' ').trim();
  if (!cleaned.toLowerCase().startsWith('curl')) {
    throw new Error('Command must start with "curl".');
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);

  const tpl = createEmptyRequestTemplate();
  let method: HttpMethod = 'GET';
  let hasExplicitMethod = false;
  const headers: KeyValueRow[] = [];

  for (let i = 1; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if ((t === '-X' || t === '--request') && tokens[i + 1]) {
      method = safeMethod(tokens[i + 1]);
      hasExplicitMethod = true;
      i += 1;
    } else if ((t === '-H' || t === '--header') && tokens[i + 1]) {
      const rawH = tokens[i + 1]!;
      const colonIdx = rawH.indexOf(':');
      if (colonIdx > 0) {
        headers.push({
          id: uid('h'),
          key: rawH.slice(0, colonIdx).trim(),
          value: rawH.slice(colonIdx + 1).trim(),
          enabled: true,
        });
      }
      i += 1;
    } else if ((t === '-d' || t === '--data' || t === '--data-raw') && tokens[i + 1]) {
      const rawBody = tokens[i + 1]!;
      if (!hasExplicitMethod) method = 'POST';
      const isJson = rawBody.trim().startsWith('{') || rawBody.trim().startsWith('[');
      tpl.body = isJson
        ? { type: 'json', raw: rawBody }
        : { type: 'text', raw: rawBody, contentType: 'text/plain' };
      i += 1;
    } else if (!t.startsWith('-') && (t.startsWith('http://') || t.startsWith('https://') || t.includes('{{'))) {
      tpl.url = t;
    }
  }

  tpl.headers = headers;
  return { method, template: tpl };
}

export function generateCurlCommand(
  method: HttpMethod,
  template: RequestTemplate,
  redactSecrets = true,
): string {
  const parts = [`curl -X ${method} "${template.url || 'https://example.com'}"`];
  for (const h of template.headers) {
    if (!h.enabled || !h.key.trim()) continue;
    const isSensitive = /^(authorization|x-api-key|api-key|cookie|x-auth-token)$/i.test(h.key.trim());
    const val = redactSecrets && isSensitive ? '[REDACTED]' : h.value;
    parts.push(`  -H "${h.key}: ${val}"`);
  }
  if (template.auth.type === 'bearer') {
    parts.push(`  -H "Authorization: Bearer ${redactSecrets ? '[REDACTED]' : template.auth.token}"`);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    if (template.body.type === 'json' || template.body.type === 'text') {
      parts.push(`  -d '${template.body.raw.replace(/'/g, "\\'")}'`);
    }
  }
  return parts.join(' \\\n');
}
