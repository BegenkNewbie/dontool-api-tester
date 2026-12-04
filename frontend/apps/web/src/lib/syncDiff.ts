import type { Environment, SavedRequest } from '@api-space/shared';
import type { PendingSyncSnapshot } from './db.js';

function getBodyPreview(req: SavedRequest): string {
  const b = req.template.body;
  if (b.type === 'none') return '';
  if (b.type === 'json' || b.type === 'text') {
    return (b.raw || '').slice(0, 12000);
  }
  if (b.type === 'urlencoded') {
    return b.rows
      .map((r) => `[${r.enabled ? '✓' : '✗'}] ${r.key}=${r.value}`)
      .join('\n')
      .slice(0, 12000);
  }
  if (b.type === 'multipart') {
    return b.fields
      .map((f) => `[${f.enabled ? '✓' : '✗'}] ${f.key}=${f.kind === 'file' ? `[file: ${f.fileName ?? 'file'}]` : f.value}`)
      .join('\n')
      .slice(0, 12000);
  }
  return '';
}

function formatKeyValueRows(rows: Array<{ key: string; value: string; enabled: boolean }>): string {
  return rows
    .map((r) => `[${r.enabled ? '✓' : '✗'}] ${r.key} = ${r.value}`)
    .join('\n')
    .slice(0, 12000);
}

function formatAuthSummary(auth: SavedRequest['template']['auth']): string {
  if (auth.type === 'none') return 'none';
  if (auth.type === 'bearer') return `bearer: ${auth.token || '(empty)'}`;
  if (auth.type === 'basic') return `basic: ${auth.username || ''}:${auth.password || ''}`;
  return `apiKey (${auth.in}): ${auth.key || ''} = ${auth.value || ''}`;
}

function formatExtractors(extractors: SavedRequest['template']['extractors']): string {
  return (extractors ?? [])
    .map((e) => `[${e.enabled ? '✓' : '✗'}] ${e.jsonPath} → {{${e.targetVar}}}`)
    .join('\n')
    .slice(0, 12000);
}

export function buildRequestSnapshot(req: SavedRequest): PendingSyncSnapshot {
  return {
    name: req.name,
    method: req.method,
    url: req.template.url,
    headerCount: req.template.headers.length,
    paramCount: req.template.params.length,
    authType: req.template.auth.type,
    bodyType: req.template.body.type,
    bodyPreview: getBodyPreview(req),
    headersText: formatKeyValueRows(req.template.headers),
    paramsText: formatKeyValueRows(req.template.params),
    authSummary: formatAuthSummary(req.template.auth),
    extractorsText: formatExtractors(req.template.extractors),
    locationKey: `${req.collectionId}/${req.folderId ?? 'root'}`,
  };
}

export function buildEnvironmentSnapshot(env: Environment): PendingSyncSnapshot {
  const sortedVars = [...env.variables].sort((a, b) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
  const variablesText = sortedVars
    .map((v) => `[${v.enabled ? '✓' : '✗'}] ${v.key} = ${v.value}`)
    .join('\n')
    .slice(0, 12000);
  return {
    name: env.name,
    variableCount: env.variables.length,
    variablesText,
  };
}

export function computeSyncChangeSummary(
  resourceType: 'collection' | 'folder' | 'request' | 'environment',
  before: PendingSyncSnapshot | undefined,
  after: PendingSyncSnapshot | undefined,
): string[] {
  if (!before || !after) return [];
  const changes: string[] = [];
  if (before.name !== after.name && after.name) {
    changes.push(`Name: "${before.name ?? ''}" → "${after.name}"`);
  }
  if (resourceType === 'request') {
    if (before.locationKey !== undefined && after.locationKey !== undefined && before.locationKey !== after.locationKey) {
      changes.push('Moved location');
    }
    if (before.method !== after.method) {
      changes.push(`Method: ${before.method ?? ''} → ${after.method ?? ''}`);
    }
    if (before.url !== after.url) {
      changes.push('URL');
    }
    if (before.paramsText !== undefined && after.paramsText !== undefined) {
      if (before.paramsText !== after.paramsText) {
        changes.push(`Params (${before.paramCount ?? 0} → ${after.paramCount ?? 0})`);
      }
    } else if (before.paramCount !== after.paramCount) {
      changes.push(`Params (${before.paramCount ?? 0} → ${after.paramCount ?? 0})`);
    }
    if (before.headersText !== undefined && after.headersText !== undefined) {
      if (before.headersText !== after.headersText) {
        changes.push(`Headers (${before.headerCount ?? 0} → ${after.headerCount ?? 0})`);
      }
    } else if (before.headerCount !== after.headerCount) {
      changes.push(`Headers (${before.headerCount ?? 0} → ${after.headerCount ?? 0})`);
    }
    if (before.authSummary !== undefined && after.authSummary !== undefined) {
      if (before.authSummary !== after.authSummary) {
        changes.push(
          before.authType !== after.authType
            ? `Auth: ${before.authType ?? 'none'} → ${after.authType ?? 'none'}`
            : `Auth (${after.authType ?? 'none'})`,
        );
      }
    } else if (before.authType !== after.authType) {
      changes.push(`Auth: ${before.authType ?? 'none'} → ${after.authType ?? 'none'}`);
    }
    if (before.bodyType !== after.bodyType || before.bodyPreview !== after.bodyPreview) {
      changes.push('Body');
    }
    if (
      before.extractorsText !== undefined &&
      after.extractorsText !== undefined &&
      before.extractorsText !== after.extractorsText
    ) {
      changes.push('Extractors');
    }
  } else if (resourceType === 'environment') {
    if (before.variableCount !== after.variableCount) {
      changes.push(`Variables (${before.variableCount ?? 0} → ${after.variableCount ?? 0})`);
    } else if (before.variablesText !== after.variablesText) {
      changes.push('Variables');
    }
  }
  return changes;
}

export interface DiffRow {
  field: string;
  before: string;
  after: string;
}

export function buildBeforeAfterRows(
  resourceType: 'collection' | 'folder' | 'request' | 'environment',
  before: PendingSyncSnapshot | undefined,
  after: PendingSyncSnapshot | undefined,
): DiffRow[] {
  if (!before || !after) return [];
  const rows: DiffRow[] = [];
  if (before.name !== after.name) {
    rows.push({ field: 'Name', before: before.name || '—', after: after.name || '—' });
  }
  if (resourceType === 'request') {
    if (before.locationKey !== undefined && after.locationKey !== undefined && before.locationKey !== after.locationKey) {
      rows.push({ field: 'Location', before: before.locationKey, after: after.locationKey });
    }
    if (before.method !== after.method) {
      rows.push({ field: 'Method', before: before.method || '—', after: after.method || '—' });
    }
    if (before.url !== after.url) {
      rows.push({ field: 'URL', before: before.url || '—', after: after.url || '—' });
    }
    if (before.paramsText !== undefined && after.paramsText !== undefined) {
      if (before.paramsText !== after.paramsText) {
        rows.push({
          field: 'Params',
          before: before.paramsText || '(empty)',
          after: after.paramsText || '(empty)',
        });
      }
    } else if (before.paramCount !== after.paramCount) {
      rows.push({ field: 'Params', before: `${before.paramCount ?? 0} item(s)`, after: `${after.paramCount ?? 0} item(s)` });
    }
    if (before.headersText !== undefined && after.headersText !== undefined) {
      if (before.headersText !== after.headersText) {
        rows.push({
          field: 'Headers',
          before: before.headersText || '(empty)',
          after: after.headersText || '(empty)',
        });
      }
    } else if (before.headerCount !== after.headerCount) {
      rows.push({ field: 'Headers', before: `${before.headerCount ?? 0} item(s)`, after: `${after.headerCount ?? 0} item(s)` });
    }
    if (before.authSummary !== undefined && after.authSummary !== undefined) {
      if (before.authSummary !== after.authSummary) {
        rows.push({ field: 'Auth', before: before.authSummary || 'none', after: after.authSummary || 'none' });
      }
    } else if (before.authType !== after.authType) {
      rows.push({ field: 'Auth', before: before.authType || 'none', after: after.authType || 'none' });
    }
    if (before.bodyType !== after.bodyType || before.bodyPreview !== after.bodyPreview) {
      rows.push({
        field: `Body (${after.bodyType || 'none'})`,
        before: before.bodyPreview || '(empty)',
        after: after.bodyPreview || '(empty)',
      });
    }
    if (
      before.extractorsText !== undefined &&
      after.extractorsText !== undefined &&
      before.extractorsText !== after.extractorsText
    ) {
      rows.push({
        field: 'Extractors',
        before: before.extractorsText || '(empty)',
        after: after.extractorsText || '(empty)',
      });
    }
  } else if (resourceType === 'environment') {
    if (
      before.variableCount !== after.variableCount ||
      before.variablesText !== after.variablesText
    ) {
      rows.push({
        field: 'Variables',
        before: before.variablesText ?? `${before.variableCount ?? 0} var(s)`,
        after: after.variablesText ?? `${after.variableCount ?? 0} var(s)`,
      });
    }
  }
  return rows;
}

export interface LineDiffItem {
  kind: 'same' | 'removed' | 'added';
  beforeLine?: number;
  afterLine?: number;
  text: string;
}

export function computeLineDiff(beforeText: string, afterText: string): LineDiffItem[] {
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);
  if (a.length * b.length > 160000) {
    // Fallback for huge payloads to keep UI instant
    const out: LineDiffItem[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (i < a.length && i < b.length && a[i] === b[i]) {
        out.push({ kind: 'same', beforeLine: i + 1, afterLine: i + 1, text: a[i]! });
      } else {
        if (i < a.length) out.push({ kind: 'removed', beforeLine: i + 1, text: a[i]! });
        if (i < b.length) out.push({ kind: 'added', afterLine: i + 1, text: b[i]! });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const result: LineDiffItem[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ kind: 'same', beforeLine: i + 1, afterLine: j + 1, text: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      result.push({ kind: 'removed', beforeLine: i + 1, text: a[i]! });
      i += 1;
    } else {
      result.push({ kind: 'added', afterLine: j + 1, text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    result.push({ kind: 'removed', beforeLine: i + 1, text: a[i]! });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: 'added', afterLine: j + 1, text: b[j]! });
    j += 1;
  }
  return result;
}

export interface SideBySideRow {
  left?: LineDiffItem;
  right?: LineDiffItem;
  changed: boolean;
}

export function buildSideBySideRows(lineDiff: LineDiffItem[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  while (i < lineDiff.length) {
    const cur = lineDiff[i]!;
    if (cur.kind === 'same') {
      rows.push({ left: cur, right: cur, changed: false });
      i += 1;
      continue;
    }
    const removed: LineDiffItem[] = [];
    const added: LineDiffItem[] = [];
    while (i < lineDiff.length && lineDiff[i]!.kind !== 'same') {
      if (lineDiff[i]!.kind === 'removed') removed.push(lineDiff[i]!);
      else added.push(lineDiff[i]!);
      i += 1;
    }
    const maxLen = Math.max(removed.length, added.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: removed[k], right: added[k], changed: true });
    }
  }
  return rows;
}
