import type { HttpMethod, RequestTemplate } from '@api-space/shared';
import { desktopApiFetch } from './desktopBridge.js';
import { isDesktopRuntime } from './runtimeConfig.js';

function getControlBaseUrl(): string {
  const base = (import.meta.env.VITE_CONTROL_BASE_URL as string | undefined)?.trim() || '/api';
  return base.replace(/\/$/, '');
}

async function apiRequest<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    ...(init.headers ?? {}),
  };

  let ok = false;
  let status = 0;
  let text = '';

  if (isDesktopRuntime()) {
    const res = await desktopApiFetch(`/api${path}`, { ...init, headers });
    ok = res.ok;
    status = res.status;
    text = res.text;
  } else {
    const res = await fetch(`${getControlBaseUrl()}${path}`, {
      ...init,
      headers,
    });
    ok = res.ok;
    status = res.status;
    text = await res.text();
  }

  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // non-json error response
  }
  if (!ok) {
    const msg = typeof json.message === 'string' ? json.message : `API error HTTP ${status}`;
    throw new Error(msg);
  }
  return json as T;
}

export interface RemoteWorkspaceDto {
  id: string;
  name: string;
  kind: 'personal' | 'shared';
  role: 'owner' | 'editor' | 'viewer';
  version: number;
  createdAt: string;
}

export interface RemotePullResponse {
  revision: number;
  serverTime: string;
  collections: Array<{ id: string; workspace_id: string; name: string; sort_key: number; version: number }>;
  folders: Array<{
    id: string;
    workspace_id: string;
    collection_id: string;
    parent_id: string | null;
    name: string;
    sort_key: number;
    version: number;
  }>;
  requests: Array<{
    id: string;
    workspace_id: string;
    collection_id: string;
    folder_id: string | null;
    name: string;
    method: HttpMethod;
    template: RequestTemplate;
    sort_key: number;
    version: number;
    updated_at: string;
  }>;
  activeRequestIds?: string[];
  environments: Array<{ id: string; workspace_id: string; name: string; version: number }>;
  environmentVariables: Array<{
    id: string;
    workspace_id: string;
    environment_id: string;
    key: string;
    value: string;
    enabled: boolean;
    version: number;
  }>;
}

export interface RemoteSyncConflict {
  resourceType: 'collection' | 'folder' | 'request' | 'environment';
  clientId: string;
  serverId: string;
  serverVersion: number;
  serverUpdatedBy: string;
  serverUpdatedAt: string;
  serverData: Record<string, unknown> | null;
}

export interface RemoteSyncResponse {
  revision: number;
  autoMerged: Array<{
    resourceType: 'collection' | 'folder' | 'request' | 'environment';
    clientId: string;
    serverId: string;
    action: string;
    version: number;
    syncedBy: string;
  }>;
  conflicts: RemoteSyncConflict[];
}

export interface RemoteMemberDto {
  userId: string;
  role: 'owner' | 'editor' | 'viewer';
  joinedAt: string;
  displayName: string;
  emailMasked?: string;
  isSelf: boolean;
}

export interface RemoteInvitationDto {
  id: string;
  email: string;
  role: 'editor' | 'viewer';
  expires_at: string;
  created_at: string;
}

export interface ProvisionMemberInputDto {
  email: string;
  displayName?: string | null;
  role: 'owner' | 'editor' | 'viewer';
}

export interface ProvisionMemberResultDto {
  email: string;
  displayName: string;
  role: 'owner' | 'editor' | 'viewer';
  status: 'NEW_ACCOUNT' | 'EXISTING_ACCOUNT' | 'ALREADY_MEMBER' | 'FAILED';
  temporaryPassword?: string;
  error?: string;
}

export const controlApi = {
  bootstrap: (token: string) =>
    apiRequest<{ personalWorkspaceId: string; workspaces: RemoteWorkspaceDto[]; mustChangePassword?: boolean }>(
      '/v1/bootstrap',
      token,
      { method: 'POST', body: '{}' },
    ),

  createWorkspace: (token: string, name: string) =>
    apiRequest<{ workspace: RemoteWorkspaceDto }>('/v1/workspaces', token, {
      method: 'POST',
      body: JSON.stringify({ name, kind: 'shared' }),
    }),

  deleteWorkspace: (token: string, workspaceId: string, expectedVersion: number) =>
    apiRequest<{ deleted: boolean; id: string }>(`/v1/workspaces/${workspaceId}`, token, {
      method: 'DELETE',
      body: JSON.stringify({ confirm: true, expectedVersion }),
    }),

  pullWorkspace: (token: string, workspaceId: string, since?: string) =>
    apiRequest<RemotePullResponse>(
      `/v1/workspaces/${workspaceId}/pull${since ? `?since=${encodeURIComponent(since)}` : ''}`,
      token,
      { method: 'GET' },
    ),

  syncWorkspace: (
    token: string,
    workspaceId: string,
    changes: Array<{
      resourceType: 'collection' | 'folder' | 'request' | 'environment';
      resourceId: string;
      action: 'upsert' | 'delete';
      expectedVersion?: number;
      data?: Record<string, unknown>;
    }>,
  ) =>
    apiRequest<RemoteSyncResponse>(`/v1/workspaces/${workspaceId}/sync`, token, {
      method: 'POST',
      body: JSON.stringify({ changes }),
    }),

  listMembers: (token: string, workspaceId: string) =>
    apiRequest<{ members: RemoteMemberDto[] }>(`/v1/workspaces/${workspaceId}/members`, token, {
      method: 'GET',
    }),

  listInvitations: (token: string, workspaceId: string) =>
    apiRequest<{ invitations: RemoteInvitationDto[] }>(
      `/v1/workspaces/${workspaceId}/invitations`,
      token,
      { method: 'GET' },
    ),

  createInvitations: (token: string, workspaceId: string, emails: string[], role: 'owner' | 'editor' | 'viewer') =>
    apiRequest<{
      invitations: Array<{
        id?: string;
        email: string;
        role: string;
        expiresAt?: string;
        emailStatus: 'sent' | 'failed' | 'already_member';
        token?: string;
        emailError?: string;
      }>;
    }>(`/v1/workspaces/${workspaceId}/invitations`, token, {
      method: 'POST',
      body: JSON.stringify({ emails, role }),
    }),

  revokeInvitation: (token: string, workspaceId: string, invitationId: string) =>
    apiRequest<{ revoked: boolean }>(`/v1/workspaces/${workspaceId}/invitations/${invitationId}`, token, {
      method: 'DELETE',
    }),

  acceptInvitation: (token: string, inviteToken: string) =>
    apiRequest<{ joined: boolean; workspaceId: string; role: string }>('/v1/invitations/accept', token, {
      method: 'POST',
      body: JSON.stringify({ token: inviteToken }),
    }),

  updateProfile: (token: string, displayName: string) =>
    apiRequest<{ displayName: string }>('/v1/me', token, {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    }),

  markPasswordChanged: (token: string) =>
    apiRequest<{ mustChangePassword: boolean }>('/v1/me/password-changed', token, {
      method: 'POST',
      body: '{}',
    }),

  provisionMembers: (token: string, workspaceId: string, members: ProvisionMemberInputDto[]) =>
    apiRequest<{ results: ProvisionMemberResultDto[] }>(`/v1/workspaces/${workspaceId}/members/provision`, token, {
      method: 'POST',
      body: JSON.stringify({ members }),
    }),

  bulkUpdateMembers: (
    token: string,
    workspaceId: string,
    payload: { action: 'set-role' | 'remove'; userIds: string[]; role?: 'owner' | 'editor' | 'viewer' },
  ) =>
    apiRequest<{ affected: number }>(`/v1/workspaces/${workspaceId}/members/bulk`, token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetMembersTempPasswords: (token: string, workspaceId: string, userIds: string[]) =>
    apiRequest<{ results: ProvisionMemberResultDto[] }>(
      `/v1/workspaces/${workspaceId}/members/reset-temp-passwords`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ userIds }),
      },
    ),

  updateMemberRole: (token: string, workspaceId: string, userId: string, role: 'owner' | 'editor' | 'viewer') =>
    apiRequest<{ updated: boolean }>(`/v1/workspaces/${workspaceId}/members/${userId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  removeMember: (token: string, workspaceId: string, userId: string) =>
    apiRequest<{ removed: boolean }>(`/v1/workspaces/${workspaceId}/members/${userId}`, token, {
      method: 'DELETE',
    }),
};
