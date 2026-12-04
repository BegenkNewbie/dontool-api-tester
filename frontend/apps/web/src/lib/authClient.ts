import { desktopApiFetch } from './desktopBridge.js';
import { isDesktopRuntime } from './runtimeConfig.js';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  emailVerified?: boolean;
  isAdmin?: boolean;
  mustChangePassword?: boolean;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: AuthUser;
}

export interface OtpRequestResponse {
  ok: boolean;
  email: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

const STORAGE_KEY = 'api-space-session';

function getAuthBaseUrl(): string {
  const base = (import.meta.env.VITE_CONTROL_BASE_URL as string | undefined)?.trim() || '/api';
  return `${base.replace(/\/$/, '')}/v1/auth`;
}

export function loadStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: AuthSession | null): void {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function parseSessionPayload(data: {
  session?: {
    accessToken?: string;
    accessTokenExpiresIn?: number;
    refreshToken?: string;
    user?: AuthUser;
  } | null;
}): AuthSession | null {
  const s = data.session;
  if (!s?.accessToken || !s.refreshToken || !s.user?.id || !s.user?.email) return null;
  const ttlSec = Number(s.accessTokenExpiresIn ?? 3600);
  return {
    accessToken: s.accessToken,
    refreshToken: s.refreshToken,
    expiresAt: Date.now() + Math.max(60, ttlSec - 30) * 1000,
    user: {
      id: s.user.id,
      email: s.user.email,
      displayName: s.user.displayName?.trim() || s.user.email.split('@')[0] || 'Developer',
      emailVerified: s.user.emailVerified ?? true,
      isAdmin: Boolean(s.user.isAdmin),
      mustChangePassword: Boolean(s.user.mustChangePassword),
    },
  };
}

async function authFetch<T>(
  path: string,
  body: unknown,
  accessToken?: string,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let ok = false;
  let status = 0;
  let text = '';
  let retryHeader: string | null = null;

  if (isDesktopRuntime()) {
    const res = await desktopApiFetch(`/api/v1/auth${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    ok = res.ok;
    status = res.status;
    text = res.text;
  } else {
    const res = await fetch(`${getAuthBaseUrl()}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    ok = res.ok;
    status = res.status;
    text = await res.text();
    retryHeader = res.headers.get('retry-after');
  }

  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // non-JSON response
  }

  if (!ok) {
    const msg = typeof json.message === 'string' ? json.message : `Authentication error (HTTP ${status})`;
    const err = new Error(msg) as Error & { retryAfterSeconds?: number; code?: string };
    if (typeof json.code === 'string') err.code = json.code;
    if (retryHeader && /^\d+$/.test(retryHeader)) {
      err.retryAfterSeconds = Number(retryHeader);
    } else if (
      json.details &&
      typeof json.details === 'object' &&
      typeof (json.details as { retryAfterSeconds?: unknown }).retryAfterSeconds === 'number'
    ) {
      err.retryAfterSeconds = (json.details as { retryAfterSeconds: number }).retryAfterSeconds;
    }
    throw err;
  }

  return json as T;
}

export async function authSignIn(email: string, password: string): Promise<AuthSession> {
  const json = await authFetch<{ session?: Parameters<typeof parseSessionPayload>[0]['session'] }>(
    '/signin',
    { email: email.trim(), password },
  );
  const parsed = parseSessionPayload(json);
  if (!parsed) throw new Error('Server did not return an active session.');
  saveStoredSession(parsed);
  return parsed;
}

export async function authSignUpRequestOtp(
  email: string,
  password: string,
  displayName: string,
): Promise<OtpRequestResponse> {
  return authFetch<OtpRequestResponse>('/signup/request-otp', {
    email: email.trim(),
    password,
    displayName: displayName.trim() || email.split('@')[0],
  });
}

export async function authSignUpVerifyOtp(email: string, otp: string): Promise<AuthSession> {
  const json = await authFetch<{ session?: Parameters<typeof parseSessionPayload>[0]['session'] }>(
    '/signup/verify-otp',
    { email: email.trim(), otp: otp.trim() },
  );
  const parsed = parseSessionPayload(json);
  if (!parsed) throw new Error('Server did not return an active session.');
  saveStoredSession(parsed);
  return parsed;
}

export async function authPasswordResetRequestOtp(email: string): Promise<OtpRequestResponse> {
  return authFetch<OtpRequestResponse>('/password-reset/request-otp', {
    email: email.trim(),
  });
}

export async function authPasswordResetConfirm(
  email: string,
  otp: string,
  newPassword: string,
): Promise<void> {
  await authFetch<{ ok: boolean }>('/password-reset/confirm', {
    email: email.trim(),
    otp: otp.trim(),
    newPassword,
  });
}

export async function authRefreshSession(refreshToken: string): Promise<AuthSession | null> {
  if (!refreshToken) return null;
  try {
    const json = await authFetch<{ session?: Parameters<typeof parseSessionPayload>[0]['session'] }>(
      '/refresh',
      { refreshToken },
    );
    const parsed = parseSessionPayload(json);
    if (parsed) saveStoredSession(parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function authSignOut(refreshToken?: string): Promise<void> {
  saveStoredSession(null);
  if (!refreshToken) return;
  try {
    await authFetch('/signout', { refreshToken });
  } catch {
    // ignore signout network failures
  }
}

export async function authChangePassword(
  accessToken: string,
  newPassword: string,
): Promise<AuthSession | null> {
  const json = await authFetch<{
    ok: boolean;
    session?: Parameters<typeof parseSessionPayload>[0]['session'];
  }>('/change-password', { newPassword }, accessToken);
  const parsed = parseSessionPayload(json);
  if (parsed) saveStoredSession(parsed);
  return parsed;
}
