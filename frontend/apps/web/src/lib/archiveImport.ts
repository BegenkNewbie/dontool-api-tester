import { unzipSync, strFromU8 } from 'fflate';
import {
  HTTP_METHODS,
  createEmptyRequestTemplate,
  type AuthConfig,
  type BodyConfig,
  type Collection,
  type Environment,
  type EnvironmentVariable,
  type Folder,
  type HttpMethod,
  type KeyValueRow,
  type ResponseExtractRule,
  type SavedRequest,
  type Workspace,
} from '@api-space/shared';

const MAX_ZIP_FILES = 200;
const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MiB safety cap
const MAX_FOLDER_DEPTH = 16;

interface ExternalKV {
  key?: string;
  value?: string;
  active?: boolean;
  description?: string;
}

interface ExternalAuth {
  authType?: string;
  authActive?: boolean;
  token?: string;
  username?: string;
  password?: string;
  key?: string;
  value?: string;
  addTo?: string;
}

interface ExternalMultipartRow {
  key?: string;
  value?: string;
  active?: boolean;
  isFile?: boolean;
}

interface ExternalRequest {
  name?: string;
  method?: string;
  endpoint?: string;
  params?: ExternalKV[];
  headers?: ExternalKV[];
  auth?: ExternalAuth;
  body?: {
    contentType?: string | null;
    body?: string | ExternalMultipartRow[] | null;
  };
  preRequestScript?: string;
  testScript?: string;
  responses?: Record<string, unknown>;
}

interface ExternalNode {
  name?: string;
  data?: { auth?: ExternalAuth } | string | null;
  folders?: ExternalNode[];
  requests?: ExternalRequest[];
}

interface ExternalEnvironment {
  name?: string;
  variables?: Array<{
    key?: string;
    initialValue?: string;
    currentValue?: string;
    secret?: boolean;
  }>;
}

interface ArchiveManifest {
  version?: number;
  workspaces?: Array<{
    id?: string;
    name?: string;
    folder?: string;
  }>;
}

export interface ImportedArchiveMember {
  email: string;
  displayName: string | null;
  role: 'owner' | 'editor' | 'viewer';
}

export interface ImportedWorkspaceBundle {
  workspace: Workspace;
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
  members: ImportedArchiveMember[];
  localOverridesByEnvId: Record<string, EnvironmentVariable[]>;
  stats: {
    strippedResponsesCount: number;
    inertScriptsCount: number;
    secretVarsCount: number;
    oauth2MappedCount: number;
  };
}

export interface ArchiveDryRunResult {
  format: 'workspace-archive-zip';
  workspaces: ImportedWorkspaceBundle[];
  warnings: string[];
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Converts <<variable>> placeholders to standard {{variable}} syntax.
 */
export function normalizeTemplateVars(input: string): string {
  return input.replace(/<<([a-zA-Z0-9_.-]+)>>/g, '{{$1}}');
}

function safeMethod(m: unknown): HttpMethod {
  const upper = String(m ?? 'GET').toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(upper) ? (upper as HttpMethod) : 'GET';
}

function mapKeyValueRows(rows: ExternalKV[] | undefined, prefix: string): KeyValueRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    id: uid(prefix),
    key: normalizeTemplateVars(String(r.key ?? '')),
    value: normalizeTemplateVars(String(r.value ?? '')),
    enabled: r.active !== false,
    description: r.description,
  }));
}

function resolveExternalAuth(
  rawAuth: ExternalAuth | undefined,
  inheritedAuth: ExternalAuth | undefined,
): { auth: AuthConfig; oauth2Mapped: boolean } {
  const effective =
    rawAuth?.authType === 'inherit' && inheritedAuth ? inheritedAuth : rawAuth;

  if (!effective || effective.authActive === false || effective.authType === 'none' || effective.authType === 'inherit') {
    return { auth: { type: 'none' }, oauth2Mapped: false };
  }

  if (effective.authType === 'bearer') {
    return {
      auth: { type: 'bearer', token: normalizeTemplateVars(String(effective.token ?? '')) },
      oauth2Mapped: false,
    };
  }

  if (effective.authType === 'basic') {
    return {
      auth: {
        type: 'basic',
        username: normalizeTemplateVars(String(effective.username ?? '')),
        password: normalizeTemplateVars(String(effective.password ?? '')),
      },
      oauth2Mapped: false,
    };
  }

  if (effective.authType === 'api-key') {
    return {
      auth: {
        type: 'apiKey',
        key: normalizeTemplateVars(String(effective.key ?? 'X-API-Key')),
        value: normalizeTemplateVars(String(effective.value ?? '')),
        in: effective.addTo === 'QUERY_PARAMS' ? 'query' : 'header',
      },
      oauth2Mapped: false,
    };
  }

  if (effective.authType === 'oauth-2') {
    return {
      auth: { type: 'bearer', token: '{{access_token}}' },
      oauth2Mapped: true,
    };
  }

  return { auth: { type: 'none' }, oauth2Mapped: false };
}

function mapExternalBody(rawBody: ExternalRequest['body']): BodyConfig {
  if (!rawBody || !rawBody.contentType) return { type: 'none' };
  const ct = rawBody.contentType.toLowerCase();

  if (ct.includes('json')) {
    return {
      type: 'json',
      raw: typeof rawBody.body === 'string' ? normalizeTemplateVars(rawBody.body) : '',
    };
  }

  if (ct.includes('multipart/form-data') && Array.isArray(rawBody.body)) {
    return {
      type: 'multipart',
      fields: rawBody.body.map((row) => ({
        id: uid('mp'),
        key: normalizeTemplateVars(String(row.key ?? '')),
        kind: row.isFile ? 'file' : 'text',
        value: row.isFile ? '' : normalizeTemplateVars(String(row.value ?? '')),
        fileName: row.isFile ? 'file-placeholder' : undefined,
        enabled: row.active !== false,
      })),
    };
  }

  if (ct.includes('x-www-form-urlencoded') && typeof rawBody.body === 'string') {
    const rows: KeyValueRow[] = rawBody.body
      .split('&')
      .filter(Boolean)
      .map((pair) => {
        const [k, v = ''] = pair.split('=');
        return {
          id: uid('ue'),
          key: normalizeTemplateVars(decodeURIComponent(k ?? '')),
          value: normalizeTemplateVars(decodeURIComponent(v)),
          enabled: true,
        };
      });
    return { type: 'urlencoded', rows };
  }

  if (typeof rawBody.body === 'string') {
    return {
      type: 'text',
      raw: normalizeTemplateVars(rawBody.body),
      contentType: rawBody.contentType,
    };
  }

  return { type: 'none' };
}

function extractNodeAuth(node: ExternalNode): ExternalAuth | undefined {
  if (!node.data) return undefined;
  if (typeof node.data === 'string') {
    try {
      const parsed = JSON.parse(node.data) as { auth?: ExternalAuth };
      return parsed.auth;
    } catch {
      return undefined;
    }
  }
  return node.data.auth;
}

/**
 * Statically parses simple pw.env.set("var", data.field) patterns from legacy post-response scripts
 * into safe declarative ResponseExtractRules without executing any JavaScript.
 */
export function extractRulesFromScript(script: string | undefined): ResponseExtractRule[] {
  if (!script || !script.trim()) return [];

  // Detect alias like: const data = pw.response.body.DATA; or const res = pw.response.body;
  const aliasMap = new Map<string, string>();
  const aliasRegex = /(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*pw\.response\.body(?:\.([a-zA-Z0-9_$.]+))?/g;
  for (const m of script.matchAll(aliasRegex)) {
    const varName = m[1];
    const subPath = m[2] ?? '';
    if (varName) aliasMap.set(varName, subPath);
  }

  const rules: ResponseExtractRule[] = [];
  const seenTargets = new Set<string>();
  const setRegex = /pw\.env\.set\(\s*["']([a-zA-Z0-9_.-]+)["']\s*,\s*([a-zA-Z0-9_$.]+)\s*\)/g;

  for (const m of script.matchAll(setRegex)) {
    const targetVar = m[1];
    const expr = m[2];
    if (!targetVar || !expr || seenTargets.has(targetVar)) continue;

    let jsonPath: string | null = null;
    if (expr.startsWith('pw.response.body.')) {
      jsonPath = expr.slice('pw.response.body.'.length);
    } else {
      const dotIdx = expr.indexOf('.');
      if (dotIdx > 0) {
        const root = expr.slice(0, dotIdx);
        const rest = expr.slice(dotIdx + 1);
        if (aliasMap.has(root)) {
          const prefix = aliasMap.get(root)!;
          jsonPath = prefix ? `${prefix}.${rest}` : rest;
        }
      }
    }

    if (jsonPath) {
      seenTargets.add(targetVar);
      rules.push({
        id: uid('ext'),
        jsonPath,
        targetVar,
        enabled: true,
      });
    }
  }

  return rules;
}

export function parseExternalCollections(
  nodes: ExternalNode[],
  workspaceId: string,
): {
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  strippedResponsesCount: number;
  inertScriptsCount: number;
  oauth2MappedCount: number;
  depthTruncated: boolean;
} {
  const collections: Collection[] = [];
  const folders: Folder[] = [];
  const requests: SavedRequest[] = [];
  let strippedResponsesCount = 0;
  let inertScriptsCount = 0;
  let oauth2MappedCount = 0;
  let depthTruncated = false;

  nodes.forEach((colNode, colIdx) => {
    const colId = uid('col');
    collections.push({
      id: colId,
      workspaceId,
      name: (colNode.name || `Collection ${colIdx + 1}`).slice(0, 120),
      sortKey: colIdx,
      version: 1,
    });

    const colAuth = extractNodeAuth(colNode);

    const walk = (
      node: ExternalNode,
      parentFolderId: string | null,
      inheritedAuth: ExternalAuth | undefined,
      depth: number,
    ) => {
      const nodeAuth = extractNodeAuth(node) ?? inheritedAuth;

      if (Array.isArray(node.requests)) {
        node.requests.forEach((req, reqIdx) => {
          if (req.responses && Object.keys(req.responses).length > 0) {
            strippedResponsesCount += Object.keys(req.responses).length;
          }
          if (req.preRequestScript?.trim() || req.testScript?.trim()) {
            inertScriptsCount += 1;
          }

          const tpl = createEmptyRequestTemplate();
          tpl.url = normalizeTemplateVars(String(req.endpoint ?? ''));
          tpl.params = mapKeyValueRows(req.params, 'p');
          tpl.headers = mapKeyValueRows(req.headers, 'h');
          const authRes = resolveExternalAuth(req.auth, nodeAuth);
          if (authRes.oauth2Mapped) oauth2MappedCount += 1;
          tpl.auth = authRes.auth;
          tpl.body = mapExternalBody(req.body);
          const autoExtractors = extractRulesFromScript(req.testScript);
          if (autoExtractors.length > 0) {
            tpl.extractors = autoExtractors;
          }

          requests.push({
            id: uid('req'),
            workspaceId,
            collectionId: colId,
            folderId: parentFolderId,
            name: (req.name || 'Imported Request').slice(0, 120),
            method: safeMethod(req.method),
            template: tpl,
            sortKey: reqIdx,
            version: 1,
            updatedAt: new Date().toISOString(),
          });
        });
      }

      if (Array.isArray(node.folders)) {
        if (depth >= MAX_FOLDER_DEPTH) {
          depthTruncated = true;
          return;
        }
        node.folders.forEach((sub, subIdx) => {
          const fldId = uid('fld');
          folders.push({
            id: fldId,
            workspaceId,
            collectionId: colId,
            parentId: parentFolderId,
            name: (sub.name || `Folder ${subIdx + 1}`).slice(0, 120),
            sortKey: subIdx,
            version: 1,
          });
          walk(sub, fldId, nodeAuth, depth + 1);
        });
      }
    };

    walk(colNode, null, colAuth, 0);
  });

  return {
    collections,
    folders,
    requests,
    strippedResponsesCount,
    inertScriptsCount,
    oauth2MappedCount,
    depthTruncated,
  };
}

export function parseExternalEnvironments(
  rawEnvs: ExternalEnvironment[],
  workspaceId: string,
): {
  environments: Environment[];
  localOverridesByEnvId: Record<string, EnvironmentVariable[]>;
  secretVarsCount: number;
} {
  const environments: Environment[] = [];
  const localOverridesByEnvId: Record<string, EnvironmentVariable[]> = {};
  let secretVarsCount = 0;

  rawEnvs.forEach((raw, idx) => {
    const envId = uid('env');
    const sharedVars: EnvironmentVariable[] = [];
    const overrideVars: EnvironmentVariable[] = [];

    for (const v of raw.variables ?? []) {
      const key = String(v.key ?? '').trim();
      if (!key) continue;
      const isSecret = Boolean(v.secret);
      if (isSecret) {
        secretVarsCount += 1;
        sharedVars.push({
          id: uid('v'),
          key,
          value: '',
          enabled: true,
          isSecret: true,
        });
        const secretVal =
          (v.currentValue && v.currentValue.length > 0 ? v.currentValue : v.initialValue) ?? '';
        if (secretVal) {
          overrideVars.push({
            id: uid('ov'),
            key,
            value: secretVal,
            enabled: true,
            isSecret: true,
          });
        }
      } else {
        const val =
          (v.currentValue && v.currentValue.length > 0 ? v.currentValue : v.initialValue) ?? '';
        sharedVars.push({
          id: uid('v'),
          key,
          value: val,
          enabled: true,
          isSecret: false,
        });
      }
    }

    environments.push({
      id: envId,
      workspaceId,
      name: (raw.name || `Environment ${idx + 1}`).slice(0, 120),
      variables: sharedVars,
    });

    if (overrideVars.length > 0) {
      localOverridesByEnvId[envId] = overrideVars;
    }
  });

  return { environments, localOverridesByEnvId, secretVarsCount };
}

function assertSafeZipPath(entryPath: string): void {
  if (
    entryPath.startsWith('/') ||
    entryPath.startsWith('\\') ||
    entryPath.includes('..') ||
    entryPath.includes('\0')
  ) {
    throw new Error(`Unsafe zip entry path rejected: "${entryPath}"`);
  }
}

export function dryRunWorkspaceArchiveZip(zipBytes: Uint8Array): ArchiveDryRunResult {
  const entries = unzipSync(zipBytes);
  const entryNames = Object.keys(entries);
  if (entryNames.length > MAX_ZIP_FILES) {
    throw new Error(`Zip archive exceeds maximum allowed ${MAX_ZIP_FILES} entries.`);
  }

  let totalBytes = 0;
  for (const name of entryNames) {
    assertSafeZipPath(name);
    totalBytes += entries[name]?.byteLength ?? 0;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Zip archive uncompressed size exceeds 100 MiB safety limit.');
    }
  }

  const manifestEntry = entries['manifest.json'];
  if (!manifestEntry) {
    throw new Error('Invalid workspace archive zip: missing manifest.json.');
  }

  const manifest = JSON.parse(strFromU8(manifestEntry)) as ArchiveManifest;
  if (!Array.isArray(manifest.workspaces) || manifest.workspaces.length === 0) {
    throw new Error('No workspaces found in archive manifest.json.');
  }

  const workspaces: ImportedWorkspaceBundle[] = [];
  const warnings: string[] = [];

  for (const wsMeta of manifest.workspaces) {
    const folderPrefix = (wsMeta.folder || '').replace(/\/+$/, '');
    if (!folderPrefix) continue;

    const wsId = uid('ws');
    const workspace: Workspace = {
      id: wsId,
      name: (wsMeta.name || 'Imported Workspace').slice(0, 120),
      kind: 'shared',
      createdAt: new Date().toISOString(),
    };

    const colEntry = entries[`${folderPrefix}/collections.json`];
    const envEntry = entries[`${folderPrefix}/environments.json`];
    const membersEntry = entries[`${folderPrefix}/members.json`];

    const rawCols = colEntry ? (JSON.parse(strFromU8(colEntry)) as ExternalNode[]) : [];
    const rawEnvs = envEntry ? (JSON.parse(strFromU8(envEntry)) as ExternalEnvironment[]) : [];
    const rawMembers = membersEntry
      ? (JSON.parse(strFromU8(membersEntry)) as Array<{ email?: string; displayName?: string | null; role?: string }>)
      : [];

    const colParsed = parseExternalCollections(Array.isArray(rawCols) ? rawCols : [], wsId);
    const envParsed = parseExternalEnvironments(Array.isArray(rawEnvs) ? rawEnvs : [], wsId);
    const members: ImportedArchiveMember[] = Array.isArray(rawMembers)
      ? rawMembers
          .filter((m) => m && typeof m.email === 'string' && m.email.includes('@'))
          .map((m) => {
            const r = String(m.role ?? 'EDITOR').toLowerCase();
            const role: ImportedArchiveMember['role'] =
              r === 'owner' ? 'owner' : r === 'viewer' ? 'viewer' : 'editor';
            return {
              email: m.email!.trim().toLowerCase(),
              displayName: m.displayName ? String(m.displayName).trim() : null,
              role,
            };
          })
      : [];

    if (colParsed.depthTruncated) {
      warnings.push(`${workspace.name}: folder depth > ${MAX_FOLDER_DEPTH} was truncated.`);
    }

    workspaces.push({
      workspace,
      collections: colParsed.collections,
      folders: colParsed.folders,
      requests: colParsed.requests,
      environments: envParsed.environments,
      members,
      localOverridesByEnvId: envParsed.localOverridesByEnvId,
      stats: {
        strippedResponsesCount: colParsed.strippedResponsesCount,
        inertScriptsCount: colParsed.inertScriptsCount,
        secretVarsCount: envParsed.secretVarsCount,
        oauth2MappedCount: colParsed.oauth2MappedCount,
      },
    });
  }

  return {
    format: 'workspace-archive-zip',
    workspaces,
    warnings,
  };
}

export function isExternalCollectionsArray(parsed: unknown): parsed is ExternalNode[] {
  return (
    Array.isArray(parsed) &&
    parsed.length > 0 &&
    typeof parsed[0] === 'object' &&
    parsed[0] !== null &&
    'folders' in parsed[0] &&
    'requests' in parsed[0]
  );
}

export function isExternalEnvironmentsArray(parsed: unknown): parsed is ExternalEnvironment[] {
  return (
    Array.isArray(parsed) &&
    parsed.length > 0 &&
    typeof parsed[0] === 'object' &&
    parsed[0] !== null &&
    'variables' in parsed[0] &&
    !('requests' in parsed[0])
  );
}
