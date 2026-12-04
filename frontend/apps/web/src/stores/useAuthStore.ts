import { create } from 'zustand';
import {
  authChangePassword,
  authPasswordResetConfirm,
  authPasswordResetRequestOtp,
  authRefreshSession,
  authSignIn,
  authSignOut,
  authSignUpRequestOtp,
  authSignUpVerifyOtp,
  loadStoredSession,
  saveStoredSession,
  type AuthSession,
  type OtpRequestResponse,
} from '../lib/authClient.js';
import { controlApi, type RemoteWorkspaceDto } from '../lib/controlClient.js';
import { localDb } from '../lib/db.js';

interface AuthState {
  session: AuthSession | null;
  remoteWorkspaces: RemoteWorkspaceDto[];
  personalWorkspaceId: string | null;
  pendingInviteToken: string | null;
  lastJoinedWorkspaceId: string | null;
  needsPasswordReset: boolean;
  mustChangePassword: boolean;
  isBootstrapping: boolean;
  configured: boolean;

  initAuth: () => Promise<void>;
  getValidToken: () => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<void>;
  requestSignUpOtp: (email: string, password: string, displayName: string) => Promise<OtpRequestResponse>;
  verifySignUpOtp: (email: string, otp: string) => Promise<void>;
  requestPasswordResetOtp: (email: string) => Promise<OtpRequestResponse>;
  confirmPasswordReset: (email: string, otp: string, newPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<void>;
  changePassword: (newPassword: string) => Promise<void>;
  bootstrapRemote: () => Promise<void>;
  acceptInviteIfPresent: (explicitToken?: string) => Promise<{ workspaceId: string } | null>;
  clearPendingInvite: () => void;
  clearLastJoinedWorkspace: () => void;
  clearPasswordResetFlag: () => void;
}

const INVITE_STORAGE_KEY = 'api-space-pending-invite';

function stripParamsFromUrl(keys: readonly string[]) {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const k of keys) {
      if (url.searchParams.has(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // ignore history API errors
  }
}

function readInviteFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('invite')?.trim();
    if (fromUrl) {
      localStorage.setItem(INVITE_STORAGE_KEY, fromUrl);
      stripParamsFromUrl(['invite']);
      return fromUrl;
    }
    return localStorage.getItem(INVITE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session: loadStoredSession(),
  remoteWorkspaces: [],
  personalWorkspaceId: null,
  pendingInviteToken: readInviteFromUrl(),
  lastJoinedWorkspaceId: null,
  needsPasswordReset: false,
  mustChangePassword: false,
  isBootstrapping: false,
  configured: true,

  initAuth: async () => {
    const token = await get().getValidToken();
    if (!token) return;
    await get().bootstrapRemote();
    if (get().pendingInviteToken) {
      await get().acceptInviteIfPresent();
    }
  },

  getValidToken: async () => {
    const cur = get().session;
    if (!cur) return null;
    if (cur.expiresAt > Date.now()) return cur.accessToken;
    const refreshed = await authRefreshSession(cur.refreshToken);
    if (!refreshed) {
      saveStoredSession(null);
      set({ session: null });
      return null;
    }
    set({ session: refreshed });
    return refreshed.accessToken;
  },

  signIn: async (email, password) => {
    const session = await authSignIn(email, password);
    set({ session, mustChangePassword: Boolean(session.user.mustChangePassword) });
    await get().bootstrapRemote();
    if (get().pendingInviteToken) {
      await get().acceptInviteIfPresent();
    }
  },

  requestSignUpOtp: async (email, password, displayName) => {
    return authSignUpRequestOtp(email, password, displayName);
  },

  verifySignUpOtp: async (email, otp) => {
    const session = await authSignUpVerifyOtp(email, otp);
    set({ session, mustChangePassword: false });
    await get().bootstrapRemote();
    if (get().pendingInviteToken) {
      await get().acceptInviteIfPresent();
    }
  },

  requestPasswordResetOtp: async (email) => {
    return authPasswordResetRequestOtp(email);
  },

  confirmPasswordReset: async (email, otp, newPassword) => {
    await authPasswordResetConfirm(email, otp, newPassword);
  },

  signOut: async () => {
    const refresh = get().session?.refreshToken;
    await authSignOut(refresh);
    await localDb.transaction(
      'rw',
      [
        localDb.workspaces,
        localDb.collections,
        localDb.folders,
        localDb.requests,
        localDb.environments,
        localDb.personalOverrides,
        localDb.history,
        localDb.pendingSync,
      ],
      async () => {
        await localDb.workspaces.clear();
        await localDb.collections.clear();
        await localDb.folders.clear();
        await localDb.requests.clear();
        await localDb.environments.clear();
        await localDb.personalOverrides.clear();
        await localDb.history.clear();
        await localDb.pendingSync.clear();
      },
    );
    try {
      localStorage.removeItem('api-space-active-workspace');
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('api-space-last-sync:') || k.startsWith('api-space-env:'))) {
          localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore storage errors
    }
    set({
      session: null,
      remoteWorkspaces: [],
      personalWorkspaceId: null,
      lastJoinedWorkspaceId: null,
      mustChangePassword: false,
    });
  },

  bootstrapRemote: async () => {
    const token = await get().getValidToken();
    if (!token) return;
    set({ isBootstrapping: true });
    try {
      const data = await controlApi.bootstrap(token);
      set({
        personalWorkspaceId: data.personalWorkspaceId,
        remoteWorkspaces: data.workspaces,
        mustChangePassword: Boolean(data.mustChangePassword),
      });
    } catch {
      // Allow UI to continue gracefully if Control API is temporarily unreachable
    } finally {
      set({ isBootstrapping: false });
    }
  },

  acceptInviteIfPresent: async (explicitToken) => {
    const inv = explicitToken ?? get().pendingInviteToken;
    const token = await get().getValidToken();
    if (!inv || !token) return null;
    const res = await controlApi.acceptInvitation(token, inv);
    set({ pendingInviteToken: null });
    try {
      localStorage.removeItem(INVITE_STORAGE_KEY);
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors
    }
    await get().bootstrapRemote();
    set({ lastJoinedWorkspaceId: res.workspaceId });
    return { workspaceId: res.workspaceId };
  },

  clearPendingInvite: () => set({ pendingInviteToken: null }),
  clearLastJoinedWorkspace: () => set({ lastJoinedWorkspaceId: null }),
  clearPasswordResetFlag: () => set({ needsPasswordReset: false }),

  updateDisplayName: async (displayName) => {
    const token = await get().getValidToken();
    const cur = get().session;
    if (!token || !cur) throw new Error('Sign in required.');
    const res = await controlApi.updateProfile(token, displayName);
    const nextSession: AuthSession = {
      ...cur,
      user: { ...cur.user, displayName: res.displayName },
    };
    saveStoredSession(nextSession);
    set({ session: nextSession });
  },

  changePassword: async (newPassword) => {
    const token = await get().getValidToken();
    if (!token) throw new Error('Sign in required.');
    const updatedSession = await authChangePassword(token, newPassword);
    if (updatedSession) {
      set({ session: updatedSession, needsPasswordReset: false, mustChangePassword: false });
    } else {
      set({ needsPasswordReset: false, mustChangePassword: false });
    }
  },
}));
