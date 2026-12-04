import type { EnvironmentVariable, ResponseExtractRule } from '../schemas/index.js';

const VARIABLE_PATTERN = /\{\{([a-zA-Z0-9_.-]+)\}\}/g;

export interface VariableResolutionResult {
  resolved: string;
  unresolved: string[];
}

/**
 * Builds a flat variable map where personal overrides take precedence over shared variables.
 */
export function buildVariableMap(
  sharedVars: readonly EnvironmentVariable[],
  personalOverrides: readonly EnvironmentVariable[] = [],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const v of sharedVars) {
    if (v.enabled && v.key.trim().length > 0) {
      map[v.key] = v.value;
    }
  }
  for (const v of personalOverrides) {
    if (v.enabled && v.key.trim().length > 0) {
      map[v.key] = v.value;
    }
  }
  return map;
}

/**
 * Single-pass {{variable}} substitution.
 * Values are NOT recursively expanded; unresolved variables are collected.
 */
export function substituteVariables(
  input: string,
  variables: Readonly<Record<string, string>>,
): VariableResolutionResult {
  const unresolvedSet = new Set<string>();
  const resolved = input.replace(VARIABLE_PATTERN, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(variables, name)) {
      return variables[name] ?? '';
    }
    unresolvedSet.add(name);
    return match;
  });

  return {
    resolved,
    unresolved: Array.from(unresolvedSet),
  };
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Safely extracts a primitive value from parsed JSON using dot/bracket notation (e.g. DATA.ACCESS_TOKEN or items[0].id).
 * Never uses eval or dynamic code execution.
 */
export function extractJsonPath(data: unknown, rawPath: string): string | undefined {
  const cleaned = rawPath.trim().replace(/^\$\.?/, '');
  if (!cleaned) return undefined;

  const segments: string[] = [];
  for (const part of cleaned.split('.')) {
    if (!part) continue;
    const bracketMatches = part.matchAll(/([^\[\]]+)|\[(\d+)\]/g);
    for (const m of bracketMatches) {
      const seg = m[1] ?? m[2];
      if (seg !== undefined) segments.push(seg);
    }
  }

  let current: unknown = data;
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) return undefined;
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else if (typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, seg)) return undefined;
      current = (current as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }

  if (current === null || current === undefined) return undefined;
  if (typeof current === 'string') return current;
  if (typeof current === 'number' || typeof current === 'boolean') return String(current);
  return undefined;
}

const VALID_TARGET_VAR_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

export function isValidTargetVarName(name: string): boolean {
  return VALID_TARGET_VAR_REGEX.test(name.trim());
}

export function applyResponseExtractors(
  responseBody: string,
  rules: readonly ResponseExtractRule[],
): Array<{ targetVar: string; value: string }> {
  const activeRules = rules.filter(
    (r) => r.enabled && r.jsonPath.trim() && isValidTargetVarName(r.targetVar),
  );
  if (activeRules.length === 0) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    return [];
  }

  const results: Array<{ targetVar: string; value: string }> = [];
  for (const rule of activeRules) {
    const val = extractJsonPath(parsed, rule.jsonPath);
    if (val !== undefined) {
      results.push({ targetVar: rule.targetVar.trim(), value: val });
    }
  }
  return results;
}
