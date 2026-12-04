import type { AuthConfig, KeyValueRow, RequestTemplate } from '../schemas/index.js';
import { substituteVariables } from '../variables/index.js';

export function createEmptyRequestTemplate(): RequestTemplate {
  return {
    schemaVersion: 1,
    url: '',
    params: [],
    headers: [],
    auth: { type: 'none' },
    body: { type: 'none' },
    timeoutMs: 30_000,
  };
}

export interface SecretWarning {
  field: string;
  reason: string;
}

const LITERAL_SECRET_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /^Bearer\s+(?!\{\{)[A-Za-z0-9\-._~+/]+=*$/i, reason: 'Literal Bearer token detected; use {{variable}} placeholder.' },
  { pattern: /^sk-[A-Za-z0-9]{16,}$/, reason: 'Literal API secret key detected; use {{variable}} placeholder.' },
  { pattern: /^ghp_[A-Za-z0-9]{20,}$/, reason: 'Literal GitHub token detected; use {{variable}} placeholder.' },
  { pattern: /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, reason: 'Literal JWT detected; use {{variable}} placeholder.' },
];

const SENSITIVE_KEY_REGEX = /^(authorization|x-api-key|api-key|token|secret|password|x-auth-token)$/i;

/**
 * Scans template fields for obvious literal credentials so shared templates stay secret-free.
 */
export function detectLiteralSecrets(template: RequestTemplate): SecretWarning[] {
  const warnings: SecretWarning[] = [];

  const checkValue = (field: string, val: string) => {
    const trimmed = val.trim();
    if (!trimmed || /^\{\{[^}]+\}\}$/.test(trimmed)) return;
    for (const { pattern, reason } of LITERAL_SECRET_PATTERNS) {
      if (pattern.test(trimmed)) {
        warnings.push({ field, reason });
        return;
      }
    }
  };

  if (template.auth.type === 'bearer' && template.auth.token.trim()) {
    if (!/^\{\{[^}]+\}\}$/.test(template.auth.token.trim())) {
      warnings.push({ field: 'auth.token', reason: 'Use a {{variable}} placeholder instead of a literal bearer token.' });
    }
  } else if (template.auth.type === 'basic' && template.auth.password.trim()) {
    if (!/^\{\{[^}]+\}\}$/.test(template.auth.password.trim())) {
      warnings.push({ field: 'auth.password', reason: 'Use a {{variable}} placeholder instead of a literal password.' });
    }
  } else if (template.auth.type === 'apiKey' && template.auth.value.trim()) {
    if (!/^\{\{[^}]+\}\}$/.test(template.auth.value.trim())) {
      warnings.push({ field: 'auth.value', reason: 'Use a {{variable}} placeholder instead of a literal API key.' });
    }
  }

  for (const h of template.headers) {
    if (!h.enabled) continue;
    checkValue(`header:${h.key}`, h.value);
    if (SENSITIVE_KEY_REGEX.test(h.key.trim()) && h.value.trim() && !/\{\{[^}]+\}\}/.test(h.value)) {
      if (!warnings.some((w) => w.field === `header:${h.key}`)) {
        warnings.push({ field: `header:${h.key}`, reason: 'Sensitive header contains a literal value; prefer {{variable}}.' });
      }
    }
  }

  for (const p of template.params) {
    if (!p.enabled) continue;
    checkValue(`param:${p.key}`, p.value);
  }

  return warnings;
}

/**
 * Contextually builds a URL with query parameters (preserving duplicate keys) and optional API key query auth.
 */
export function buildResolvedUrl(
  rawUrl: string,
  params: readonly KeyValueRow[],
  auth: AuthConfig,
  variables: Readonly<Record<string, string>>,
): { url: string; unresolved: string[] } {
  const unresolved = new Set<string>();

  const urlSub = substituteVariables(rawUrl.trim(), variables);
  urlSub.unresolved.forEach((u) => unresolved.add(u));

  const queryParts: string[] = [];

  for (const row of params) {
    if (!row.enabled) continue;
    const kSub = substituteVariables(row.key, variables);
    const vSub = substituteVariables(row.value, variables);
    kSub.unresolved.forEach((u) => unresolved.add(u));
    vSub.unresolved.forEach((u) => unresolved.add(u));
    if (kSub.resolved.length === 0) continue;
    queryParts.push(`${encodeURIComponent(kSub.resolved)}=${encodeURIComponent(vSub.resolved)}`);
  }

  if (auth.type === 'apiKey' && auth.in === 'query') {
    const kSub = substituteVariables(auth.key, variables);
    const vSub = substituteVariables(auth.value, variables);
    kSub.unresolved.forEach((u) => unresolved.add(u));
    vSub.unresolved.forEach((u) => unresolved.add(u));
    if (kSub.resolved.length > 0) {
      queryParts.push(`${encodeURIComponent(kSub.resolved)}=${encodeURIComponent(vSub.resolved)}`);
    }
  }

  let finalUrl = urlSub.resolved;
  if (queryParts.length > 0) {
    const separator = finalUrl.includes('?') ? (finalUrl.endsWith('?') || finalUrl.endsWith('&') ? '' : '&') : '?';
    finalUrl = `${finalUrl}${separator}${queryParts.join('&')}`;
  }

  return {
    url: finalUrl,
    unresolved: Array.from(unresolved),
  };
}
