import YAML from 'yaml';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  HTTP_METHODS,
  createEmptyRequestTemplate,
  type AuthConfig,
  type BodyConfig,
  type Collection,
  type Environment,
  type Folder,
  type HttpMethod,
  type KeyValueRow,
  type MultipartField,
  type SavedRequest,
} from '@api-space/shared';
import { DEFAULT_LOCAL_WORKSPACE_ID } from './db.js';
import type { ImportDryRunResult } from './importExport.js';

export interface OpenCollectionExportOptions {
  includeSecrets?: boolean;
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function safeMethod(m: unknown): HttpMethod {
  const upper = String(m ?? 'GET').toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(upper) ? (upper as HttpMethod) : 'GET';
}

function isYamlPath(p: string): boolean {
  const lower = p.toLowerCase();
  return (lower.endsWith('.yml') || lower.endsWith('.yaml')) && !lower.includes('__macosx/');
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function stripCommonRoot(files: Record<string, string>): { rootName: string | null; normalized: Record<string, string> } {
  const entries = Object.entries(files)
    .map(([k, v]) => [normalizePath(k), v] as const)
    .filter(([k]) => Boolean(k) && !k.endsWith('/') && !k.startsWith('__MACOSX/'));

  if (entries.length === 0) return { rootName: null, normalized: {} };

  const firstSegs = entries.map(([k]) => (k.includes('/') ? k.split('/')[0]! : null));
  const commonRoot = firstSegs[0];
  if (commonRoot && firstSegs.every((s) => s === commonRoot)) {
    const out: Record<string, string> = {};
    for (const [k, v] of entries) {
      const rest = k.slice(commonRoot.length + 1);
      if (rest) out[rest] = v;
    }
    return { rootName: commonRoot, normalized: out };
  }

  const out: Record<string, string> = {};
  for (const [k, v] of entries) out[k] = v;
  return { rootName: null, normalized: out };
}

function slugifyFileName(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function uniqueSlug(base: string, used: Set<string>): string {
  let candidate = base;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function parseAuth(rawAuth: unknown): AuthConfig {
  const auth = asRecord(rawAuth);
  if (!auth) return { type: 'none' };
  const type = String(auth.type ?? 'none').toLowerCase();
  if (type === 'bearer') {
    return { type: 'bearer', token: String(auth.token ?? '') };
  }
  if (type === 'basic') {
    return {
      type: 'basic',
      username: String(auth.username ?? ''),
      password: String(auth.password ?? ''),
    };
  }
  if (type === 'apikey' || type === 'api-key') {
    const placement = String(auth.placement ?? auth.in ?? 'header').toLowerCase();
    return {
      type: 'apiKey',
      key: String(auth.key ?? auth.name ?? ''),
      value: String(auth.value ?? ''),
      in: placement === 'query' ? 'query' : 'header',
    };
  }
  return { type: 'none' };
}

function parseBody(rawBody: unknown): BodyConfig {
  const body = asRecord(rawBody);
  if (!body) return { type: 'none' };
  const type = String(body.type ?? 'none').toLowerCase();
  if (type === 'json') {
    const data = body.data;
    const raw = typeof data === 'string' ? data : data != null ? JSON.stringify(data, null, 2) : '';
    return { type: 'json', raw };
  }
  if (type === 'text' || type === 'xml' || type === 'sparql') {
    const ct = type === 'xml' ? 'application/xml' : 'text/plain';
    return { type: 'text', raw: String(body.data ?? ''), contentType: ct };
  }
  if (type === 'form-urlencoded' || type === 'urlencoded') {
    const rows: KeyValueRow[] = asArray(body.data)
      .map((item) => asRecord(item))
      .filter((r): r is Record<string, unknown> => r !== null)
      .map((r) => ({
        id: uid('b'),
        key: String(r.name ?? r.key ?? ''),
        value: String(r.value ?? ''),
        enabled: r.disabled === true ? false : r.enabled !== false,
      }));
    return { type: 'urlencoded', rows };
  }
  if (type === 'multipart-form' || type === 'multipart') {
    const fields: MultipartField[] = asArray(body.data)
      .map((item) => asRecord(item))
      .filter((r): r is Record<string, unknown> => r !== null)
      .map((r) => {
        const isFile = String(r.type ?? 'text').toLowerCase() === 'file';
        return {
          id: uid('m'),
          key: String(r.name ?? r.key ?? ''),
          kind: isFile ? 'file' : 'text',
          value: isFile ? '' : String(r.value ?? ''),
          fileName: isFile ? String(r.value ?? r.fileName ?? 'file-placeholder') : undefined,
          enabled: r.disabled === true ? false : r.enabled !== false,
        };
      });
    return { type: 'multipart', fields };
  }
  return { type: 'none' };
}

export function isOpenCollectionZip(zipBytes: Uint8Array): boolean {
  try {
    const entries = unzipSync(zipBytes);
    const paths = Object.keys(entries).map(normalizePath);
    // Workspace archive zips always contain workspaces.json
    if (paths.some((p) => p.toLowerCase().endsWith('workspaces.json'))) {
      return false;
    }
    return paths.some((p) => {
      const lower = p.toLowerCase();
      return (
        lower === 'opencollection.yml' ||
        lower === 'opencollection.yaml' ||
        lower.endsWith('/opencollection.yml') ||
        lower.endsWith('/opencollection.yaml') ||
        isYamlPath(p)
      );
    });
  } catch {
    return false;
  }
}

export function dryRunImportOpenCollectionFiles(
  rawFiles: Record<string, string>,
  targetWorkspaceId = DEFAULT_LOCAL_WORKSPACE_ID,
  fallbackCollectionName = 'Imported OpenCollection',
): ImportDryRunResult {
  const { rootName, normalized } = stripCommonRoot(rawFiles);
  const yamlEntries = Object.entries(normalized).filter(([p]) => isYamlPath(p));
  if (yamlEntries.length === 0) {
    throw new Error('No OpenCollection YAML (.yml / .yaml) files found.');
  }

  const warnings: string[] = [];
  let scriptIgnoredCount = 0;
  let unsupportedTypeCount = 0;

  // 1. Collection metadata from opencollection.yml
  let collectionName = rootName || fallbackCollectionName;
  const colMetaEntry = yamlEntries.find(([p]) => {
    const lower = p.toLowerCase();
    return lower === 'opencollection.yml' || lower === 'opencollection.yaml';
  });
  if (colMetaEntry) {
    try {
      const parsed = asRecord(YAML.parse(colMetaEntry[1]));
      const info = asRecord(parsed?.info);
      if (info?.name) collectionName = String(info.name);
    } catch {
      warnings.push(`Failed to parse ${colMetaEntry[0]}; using fallback collection name.`);
    }
  }

  const colId = uid('col');
  const collection: Collection = {
    id: colId,
    workspaceId: targetWorkspaceId,
    name: collectionName.slice(0, 120),
    sortKey: 0,
    version: 1,
  };

  // 2. Folder metadata from folder.yml files
  const folderMetaByDir = new Map<string, { name: string; seq: number }>();
  for (const [p, content] of yamlEntries) {
    const base = p.split('/').pop()?.toLowerCase() ?? '';
    if (base !== 'folder.yml' && base !== 'folder.yaml') continue;
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    if (!dir) continue;
    try {
      const parsed = asRecord(YAML.parse(content));
      const info = asRecord(parsed?.info);
      folderMetaByDir.set(dir, {
        name: String(info?.name || dir.split('/').pop() || 'Folder'),
        seq: Number(info?.seq ?? 0) || 0,
      });
    } catch {
      warnings.push(`Failed to parse ${p}; using folder directory name.`);
    }
  }

  const folders: Folder[] = [];
  const folderIdByDir = new Map<string, string>();

  const ensureFolderPath = (dirPath: string): string | null => {
    if (!dirPath) return null;
    const existing = folderIdByDir.get(dirPath);
    if (existing) return existing;

    const parts = dirPath.split('/');
    let parentId: string | null = null;
    let accum = '';
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      let id = folderIdByDir.get(accum);
      if (!id) {
        const meta = folderMetaByDir.get(accum);
        id = uid('fld');
        folderIdByDir.set(accum, id);
        folders.push({
          id,
          workspaceId: targetWorkspaceId,
          collectionId: colId,
          parentId,
          name: (meta?.name || part).slice(0, 120),
          sortKey: meta?.seq ?? folders.length,
          version: 1,
        });
      }
      parentId = id;
    }
    return parentId;
  };

  // Pre-create folders that have folder.yml even if empty
  for (const dir of [...folderMetaByDir.keys()].sort()) {
    ensureFolderPath(dir);
  }

  const requests: SavedRequest[] = [];
  const environments: Environment[] = [];

  for (const [p, content] of yamlEntries.sort(([a], [b]) => a.localeCompare(b))) {
    const lower = p.toLowerCase();
    const base = lower.split('/').pop() ?? '';
    if (
      base === 'opencollection.yml' ||
      base === 'opencollection.yaml' ||
      base === 'folder.yml' ||
      base === 'folder.yaml'
    ) {
      continue;
    }

    let doc: Record<string, unknown> | null = null;
    try {
      doc = asRecord(YAML.parse(content));
    } catch {
      warnings.push(`Skipped invalid YAML file: ${p}`);
      continue;
    }
    if (!doc) continue;

    // 3. Environments in environments/*.yml
    if (lower.startsWith('environments/')) {
      const envName = String(doc.name || base.replace(/\.ya?ml$/i, '') || 'Environment');
      const rawVars = asArray(doc.variables);
      const variables = rawVars
        .map((item) => asRecord(item))
        .filter((v): v is Record<string, unknown> => v !== null && Boolean(v.name ?? v.key))
        .map((v) => ({
          id: uid('v'),
          key: String(v.name ?? v.key),
          value: String(v.value ?? ''),
          isSecret: v.secret === true,
          enabled: v.disabled === true ? false : v.enabled !== false,
        }));
      environments.push({
        id: uid('env'),
        workspaceId: targetWorkspaceId,
        name: envName.slice(0, 120),
        variables,
        version: 1,
      });
      continue;
    }

    // 4. HTTP Requests
    const info = asRecord(doc.info);
    const http = asRecord(doc.http);
    const runtime = asRecord(doc.runtime);
    const reqType = String(info?.type ?? (http ? 'http' : '')).toLowerCase();

    if (reqType !== 'http' || !http) {
      if (reqType && reqType !== 'collection' && reqType !== 'folder') {
        unsupportedTypeCount += 1;
      }
      continue;
    }

    if (asArray(runtime?.scripts).length > 0 || asArray(runtime?.assertions).length > 0) {
      scriptIgnoredCount += 1;
    }

    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    const folderId = ensureFolderPath(dir);

    const tpl = createEmptyRequestTemplate();
    const rawUrl = String(http.url ?? '');
    tpl.url = rawUrl.split('?')[0] || '';

    const rawParams = asArray(http.params);
    tpl.params = rawParams
      .map((item) => asRecord(item))
      .filter((r): r is Record<string, unknown> => r !== null)
      .filter((r) => String(r.type ?? 'query').toLowerCase() === 'query')
      .map((r) => ({
        id: uid('p'),
        key: String(r.name ?? r.key ?? ''),
        value: String(r.value ?? ''),
        enabled: r.disabled === true ? false : r.enabled !== false,
      }));

    // Also pick up query params embedded in url if params list was empty
    if (tpl.params.length === 0 && rawUrl.includes('?')) {
      const qs = rawUrl.slice(rawUrl.indexOf('?') + 1);
      for (const pair of qs.split('&')) {
        if (!pair) continue;
        const eqIdx = pair.indexOf('=');
        const k = eqIdx >= 0 ? decodeURIComponent(pair.slice(0, eqIdx)) : decodeURIComponent(pair);
        const v = eqIdx >= 0 ? decodeURIComponent(pair.slice(eqIdx + 1)) : '';
        tpl.params.push({ id: uid('p'), key: k, value: v, enabled: true });
      }
    }

    tpl.headers = asArray(http.headers)
      .map((item) => asRecord(item))
      .filter((r): r is Record<string, unknown> => r !== null)
      .map((r) => ({
        id: uid('h'),
        key: String(r.name ?? r.key ?? ''),
        value: String(r.value ?? ''),
        enabled: r.disabled === true ? false : r.enabled !== false,
      }));

    tpl.auth = parseAuth(http.auth);
    tpl.body = parseBody(http.body);

    const settings = asRecord(http.settings);
    const timeoutVal = Number(settings?.timeout ?? 0);
    if (Number.isFinite(timeoutVal) && timeoutVal >= 100 && timeoutVal <= 60_000) {
      tpl.timeoutMs = Math.round(timeoutVal);
    }

    const fallbackReqName = (p.split('/').pop() ?? 'Imported Request').replace(/\.ya?ml$/i, '');
    requests.push({
      id: uid('req'),
      workspaceId: targetWorkspaceId,
      collectionId: colId,
      folderId,
      name: String(info?.name || fallbackReqName).slice(0, 120),
      method: safeMethod(http.method),
      template: tpl,
      sortKey: Number(info?.seq ?? requests.length) || requests.length,
      version: 1,
      updatedAt: new Date().toISOString(),
    });
  }

  if (requests.length === 0 && environments.length === 0) {
    throw new Error('No valid OpenCollection HTTP requests or environments found in YAML files.');
  }

  if (scriptIgnoredCount > 0) {
    warnings.push(`${scriptIgnoredCount} request(s) had runtime scripts/assertions that were ignored (kept inert).`);
  }
  if (unsupportedTypeCount > 0) {
    warnings.push(`${unsupportedTypeCount} non-HTTP item(s) (e.g. GraphQL/gRPC) were skipped.`);
  }

  return {
    format: 'opencollection',
    collections: requests.length > 0 || folders.length > 0 ? [collection] : [],
    folders,
    requests,
    environments,
    warnings,
  };
}

export function dryRunImportOpenCollectionZip(
  zipBytes: Uint8Array,
  targetWorkspaceId = DEFAULT_LOCAL_WORKSPACE_ID,
  fallbackName = 'Imported OpenCollection',
): ImportDryRunResult {
  const entries = unzipSync(zipBytes);
  const files: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(entries)) {
    if (!isYamlPath(path)) continue;
    files[path] = strFromU8(bytes);
  }
  return dryRunImportOpenCollectionFiles(files, targetWorkspaceId, fallbackName);
}

export function dryRunImportOpenCollectionYaml(
  rawYaml: string,
  targetWorkspaceId = DEFAULT_LOCAL_WORKSPACE_ID,
  fileName = 'request.yml',
): ImportDryRunResult {
  return dryRunImportOpenCollectionFiles({ [fileName]: rawYaml }, targetWorkspaceId);
}

function serializeAuth(auth: AuthConfig): Record<string, unknown> | undefined {
  if (auth.type === 'none') return undefined;
  if (auth.type === 'bearer') {
    return { type: 'bearer', token: auth.token };
  }
  if (auth.type === 'basic') {
    return { type: 'basic', username: auth.username, password: auth.password };
  }
  if (auth.type === 'apiKey') {
    return {
      type: 'apikey',
      key: auth.key,
      value: auth.value,
      placement: auth.in,
    };
  }
  return undefined;
}

function serializeBody(body: BodyConfig): Record<string, unknown> | undefined {
  if (body.type === 'none') return undefined;
  if (body.type === 'json') {
    return { type: 'json', data: body.raw };
  }
  if (body.type === 'text') {
    const isXml = body.contentType.toLowerCase().includes('xml');
    return { type: isXml ? 'xml' : 'text', data: body.raw };
  }
  if (body.type === 'urlencoded') {
    return {
      type: 'form-urlencoded',
      data: body.rows.map((r) => ({
        name: r.key,
        value: r.value,
        ...(r.enabled ? {} : { disabled: true }),
      })),
    };
  }
  if (body.type === 'multipart') {
    return {
      type: 'multipart-form',
      data: body.fields.map((f) => ({
        name: f.key,
        type: f.kind === 'file' ? 'file' : 'text',
        value: f.kind === 'file' ? f.fileName || 'file-placeholder' : f.value,
        ...(f.enabled ? {} : { disabled: true }),
      })),
    };
  }
  return undefined;
}

export function buildOpenCollectionFiles(
  data: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
  opts: OpenCollectionExportOptions = {},
): Record<string, string> {
  const includeSecrets = opts.includeSecrets === true;
  const files: Record<string, string> = {};
  const multiCollection = data.collections.length > 1;
  const usedColSlugs = new Set<string>();

  const serializeCollection = (col: Collection, prefix: string) => {
    const colMeta = {
      opencollection: '1.0.0',
      info: {
        name: col.name,
      },
    };
    files[`${prefix}opencollection.yml`] = YAML.stringify(colMeta);

    const colFolders = data.folders
      .filter((f) => f.collectionId === col.id)
      .sort((a, b) => a.sortKey - b.sortKey);
    const colRequests = data.requests
      .filter((r) => r.collectionId === col.id)
      .sort((a, b) => a.sortKey - b.sortKey);

    const folderPathById = new Map<string, string>();
    const usedChildNames = new Map<string, Set<string>>();
    const getUsed = (dir: string) => {
      let s = usedChildNames.get(dir);
      if (!s) {
        s = new Set<string>(['opencollection', 'folder', 'environments']);
        usedChildNames.set(dir, s);
      }
      return s;
    };

    const emitFolders = (parentId: string | null, parentDir: string) => {
      const children = colFolders.filter((f) => (f.parentId ?? null) === parentId);
      children.forEach((f, idx) => {
        const slug = uniqueSlug(slugifyFileName(f.name, `folder-${idx + 1}`), getUsed(parentDir));
        const dir = parentDir ? `${parentDir}/${slug}` : slug;
        folderPathById.set(f.id, dir);
        files[`${prefix}${dir}/folder.yml`] = YAML.stringify({
          info: {
            name: f.name,
            type: 'folder',
            seq: idx + 1,
          },
        });
        emitFolders(f.id, dir);
      });
    };

    emitFolders(null, '');

    colRequests.forEach((req, idx) => {
      const dir = req.folderId ? folderPathById.get(req.folderId) ?? '' : '';
      const slug = uniqueSlug(slugifyFileName(req.name, `request-${idx + 1}`), getUsed(dir));
      const relPath = dir ? `${dir}/${slug}.yml` : `${slug}.yml`;

      const httpObj: Record<string, unknown> = {
        method: req.method,
        url: req.template.url,
      };
      if (req.template.headers.length > 0) {
        httpObj.headers = req.template.headers.map((h) => ({
          name: h.key,
          value: h.value,
          ...(h.enabled ? {} : { disabled: true }),
        }));
      }
      if (req.template.params.length > 0) {
        httpObj.params = req.template.params.map((p) => ({
          name: p.key,
          value: p.value,
          type: 'query',
          ...(p.enabled ? {} : { disabled: true }),
        }));
      }
      const serializedBody = serializeBody(req.template.body);
      if (serializedBody) httpObj.body = serializedBody;
      const serializedAuth = serializeAuth(req.template.auth);
      if (serializedAuth) httpObj.auth = serializedAuth;

      const doc = {
        info: {
          name: req.name,
          type: 'http',
          seq: idx + 1,
        },
        http: httpObj,
        settings: {
          timeout: req.template.timeoutMs,
        },
      };
      files[`${prefix}${relPath}`] = YAML.stringify(doc);
    });
  };

  for (const col of data.collections) {
    const prefix = multiCollection
      ? `${uniqueSlug(slugifyFileName(col.name, 'collection'), usedColSlugs)}/`
      : '';
    serializeCollection(col, prefix);
  }

  if (data.environments.length > 0) {
    const usedEnvSlugs = new Set<string>();
    for (const env of data.environments) {
      const slug = uniqueSlug(slugifyFileName(env.name, 'environment'), usedEnvSlugs);
      const envDoc = {
        name: env.name,
        variables: env.variables.map((v) => ({
          name: v.key,
          value: v.isSecret && !includeSecrets ? '' : v.value,
          ...(v.isSecret ? { secret: true } : {}),
          ...(v.enabled ? {} : { disabled: true }),
        })),
      };
      files[`environments/${slug}.yml`] = YAML.stringify(envDoc);
    }
  }

  return files;
}

export function exportOpenCollectionZip(
  data: {
    collections: Collection[];
    folders: Folder[];
    requests: SavedRequest[];
    environments: Environment[];
  },
  opts: OpenCollectionExportOptions = {},
): Uint8Array {
  const files = buildOpenCollectionFiles(data, opts);
  const zipInput: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    zipInput[path] = strToU8(content);
  }
  return zipSync(zipInput, { level: 6 });
}
