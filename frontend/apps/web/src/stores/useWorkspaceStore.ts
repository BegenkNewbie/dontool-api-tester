import { create } from 'zustand';
import {
  createEmptyRequestTemplate,
  type BodyConfig,
  type Collection,
  type Environment,
  type EnvironmentVariable,
  type Folder,
  type HttpMethod,
  type RequestTemplate,
  type SavedRequest,
  type Workspace,
} from '@api-space/shared';
import type { ExecutionResponse, RedactedHistoryEntry } from '@api-space/transport';
import {
  DEFAULT_LOCAL_WORKSPACE_ID,
  localDb,
  seedInitialLocalWorkspaceIfEmpty,
  type PendingSyncRecord,
  type PendingSyncSnapshot,
} from '../lib/db.js';
import {
  buildEnvironmentSnapshot,
  buildRequestSnapshot,
  computeSyncChangeSummary,
} from '../lib/syncDiff.js';
import {
  collectCascadeAncestorSyncIds,
  collectCascadeDescendantSyncIds,
} from '../lib/syncTree.js';
import type { ImportedWorkspaceBundle } from '../lib/archiveImport.js';
import { buildCreateNewImportPlan, buildSmartMergePlan, type SmartMergeResult } from '../lib/smartMergeImport.js';
import { findAutoReconcilablePendingItems } from '../lib/pullReconcile.js';
import type { AppFontId } from '../lib/fonts.js';
import { normalizeAppThemeId, type AppThemeId } from '../lib/themes.js';

function loadInitialTheme(): AppThemeId {
  const raw = localStorage.getItem('api-space-theme-v2');
  const normalized = normalizeAppThemeId(raw);
  if (raw && raw !== normalized) {
    localStorage.setItem('api-space-theme-v2', normalized);
  }
  return normalized;
}

export type ThemePreference = AppThemeId;
export type FontPreference = AppFontId;
export type TransportMode = 'proxy' | 'direct' | 'agent' | 'mock';
export type LayoutOrientation = 'side-by-side' | 'stacked' | 'tabbed';
export type SidebarPosition = 'left' | 'right';
export type UiDensity = 'compact' | 'comfortable';

export interface RequestTab {
  tabId: string;
  workspaceId: string;
  requestId: string | null;
  name: string;
  method: HttpMethod;
  template: RequestTemplate;
  savedSnapshotJson: string;
  dirty: boolean;
  isDraft?: boolean;
  undoStack: Array<{ name: string; method: HttpMethod; template: RequestTemplate }>;
  redoStack: Array<{ name: string; method: HttpMethod; template: RequestTemplate }>;
  bodyDraftCache: Partial<Record<BodyConfig['type'], BodyConfig>>;
  response: ExecutionResponse | null;
  error: { code: string; message: string } | null;
  isSending: boolean;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
}

interface WorkspaceState {
  initialized: boolean;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  collections: Collection[];
  folders: Folder[];
  requests: SavedRequest[];
  environments: Environment[];
  activeEnvironmentId: string | null;
  personalOverrides: Record<string, EnvironmentVariable[]>;
  history: RedactedHistoryEntry[];
  pendingSync: PendingSyncRecord[];
  draftRequestIds: Record<string, boolean>;
  tabs: RequestTab[];
  activeTabId: string | null;
  searchQuery: string;
  theme: ThemePreference;
  font: FontPreference;
  layoutOrientation: LayoutOrientation;
  sidebarPosition: SidebarPosition;
  uiDensity: UiDensity;
  sidebarCollapsed: boolean;
  transportMode: TransportMode;
  agentPort: number;
  agentToken: string | null;
  toast: ToastMessage | null;
  isSwitchingWorkspace: boolean;

  init: () => Promise<void>;
  switchWorkspace: (workspaceId: string, opts?: { silent?: boolean }) => Promise<void>;
  createWorkspace: (name: string, kind?: 'personal' | 'shared') => Promise<Workspace>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  setSearchQuery: (q: string) => void;
  setTheme: (theme: ThemePreference) => void;
  setLayoutOrientation: (orientation: LayoutOrientation) => void;
  setSidebarPosition: (pos: SidebarPosition) => void;
  setUiDensity: (density: UiDensity) => void;
  previewAppearancePreferences: (prefs: {
    theme: ThemePreference;
    font: FontPreference;
    layoutOrientation: LayoutOrientation;
    sidebarPosition: SidebarPosition;
    uiDensity: UiDensity;
  }) => void;
  saveAppearancePreferences: (prefs: {
    theme: ThemePreference;
    font: FontPreference;
    layoutOrientation: LayoutOrientation;
    sidebarPosition: SidebarPosition;
    uiDensity: UiDensity;
  }) => void;
  toggleSidebarCollapsed: () => void;
  setTransportMode: (mode: TransportMode) => void;
  setAgentConnection: (port: number, token: string | null) => void;
  setActiveEnvironment: (envId: string | null) => void;
  showToast: (kind: ToastMessage['kind'], text: string) => void;
  clearToast: () => void;

  openRequestTab: (req: SavedRequest) => void;
  createScratchTab: () => void;
  closeTab: (tabId: string) => void;
  closeTabs: (tabIds: string[]) => void;
  setActiveTab: (tabId: string) => void;
  updateActiveTabDraft: (patch: Partial<Pick<RequestTab, 'name' | 'method' | 'template'>>) => void;
  switchActiveBodyType: (bodyType: BodyConfig['type']) => void;
  undoActiveTab: () => void;
  redoActiveTab: () => void;
  setTabExecutionState: (
    tabId: string,
    patch: Partial<Pick<RequestTab, 'isSending' | 'response' | 'error'>>,
  ) => void;

  saveActiveTab: (targetCollectionId?: string, targetFolderId?: string | null) => Promise<void>;
  createCollection: (name: string) => Promise<Collection>;
  renameCollection: (collectionId: string, name: string) => Promise<void>;
  reorderCollections: (sourceId: string, targetId: string) => Promise<void>;
  duplicateCollection: (collectionId: string) => Promise<Collection | null>;
  deleteCollection: (collectionId: string) => Promise<void>;
  createFolder: (collectionId: string, parentId: string | null, name: string) => Promise<Folder>;
  renameFolder: (folderId: string, name: string) => Promise<void>;
  duplicateFolder: (folderId: string) => Promise<Folder | null>;
  deleteFolder: (folderId: string) => Promise<void>;
  createRequest: (collectionId: string, folderId: string | null, name: string) => Promise<SavedRequest>;
  renameRequest: (requestId: string, name: string) => Promise<void>;
  duplicateRequest: (requestId: string) => Promise<SavedRequest | null>;
  deleteRequest: (requestId: string) => Promise<void>;
  bulkDeleteTreeItems: (items: {
    collectionIds: string[];
    folderIds: string[];
    requestIds: string[];
  }) => Promise<void>;
  moveTreeItems: (params: {
    folderIds: string[];
    requestIds: string[];
    targetCollectionId: string;
    targetParentFolderId: string | null;
  }) => Promise<boolean>;
  upsertEnvironment: (env: Environment) => Promise<void>;
  duplicateEnvironment: (envId: string) => Promise<Environment | null>;
  deleteEnvironments: (envIds: string[]) => Promise<void>;
  setPersonalOverrides: (environmentId: string, vars: EnvironmentVariable[]) => Promise<void>;
  applyExtractedVariables: (
    environmentId: string,
    extracted: Array<{ targetVar: string; value: string }>,
  ) => Promise<void>;
  addHistoryEntry: (entry: RedactedHistoryEntry) => Promise<void>;
  clearHistory: () => Promise<void>;
  importItems: (
    payload: {
      collections: Collection[];
      folders: Folder[];
      requests: SavedRequest[];
      environments: Environment[];
    },
    upsertByName?: boolean,
  ) => Promise<void>;
  importArchiveBundles: (
    bundles: ImportedWorkspaceBundle[],
    keepSecretOverrides: boolean,
    upsertByName?: boolean,
  ) => Promise<void>;
  markSyncItemsResolved: (syncIds: string[]) => Promise<void>;
  applySyncedVersions: (
    workspaceId: string,
    updates: Array<{ resourceType: PendingSyncRecord['resourceType']; resourceId: string; version: number }>,
  ) => Promise<void>;
  setSyncItemIgnored: (syncIds: string[], ignored: boolean) => Promise<void>;
  syncRemoteWorkspacesToLocal: (
    remote: Array<{ id: string; name: string; kind: 'personal' | 'shared'; createdAt: string }>,
    pruneMissing?: boolean,
  ) => Promise<void>;
  promoteLocalWorkspaceToRemoteId: (localId: string, remote: { id: string; name: string; kind: 'personal' | 'shared'; createdAt: string }) => Promise<void>;
  mergePulledRemoteData: (workspaceId: string, pull: {
    collections: Array<{ id: string; workspace_id: string; name: string; sort_key: number; version: number }>;
    folders: Array<{ id: string; workspace_id: string; collection_id: string; parent_id: string | null; name: string; sort_key: number; version: number }>;
    requests: Array<{ id: string; workspace_id: string; collection_id: string; folder_id: string | null; name: string; method: HttpMethod; template: RequestTemplate; sort_key: number; version: number; updated_at: string }>;
    activeRequestIds?: string[];
    environments: Array<{ id: string; workspace_id: string; name: string; version: number }>;
    environmentVariables: Array<{ id: string; workspace_id: string; environment_id: string; key: string; value: string; enabled: boolean }>;
  }) => Promise<number>;
  replaceWorkspaceFromServer: (
    workspaceId: string,
    pull: {
      collections: Array<{ id: string; workspace_id: string; name: string; sort_key: number; version: number }>;
      folders: Array<{ id: string; workspace_id: string; collection_id: string; parent_id: string | null; name: string; sort_key: number; version: number }>;
      requests: Array<{ id: string; workspace_id: string; collection_id: string; folder_id: string | null; name: string; method: HttpMethod; template: RequestTemplate; sort_key: number; version: number; updated_at: string }>;
      environments: Array<{ id: string; workspace_id: string; name: string; version: number }>;
      environmentVariables: Array<{ id: string; workspace_id: string; environment_id: string; key: string; value: string; enabled: boolean }>;
    },
  ) => Promise<number>;
}

function makeScratchTab(workspaceId: string): RequestTab {
  const tpl = createEmptyRequestTemplate();
  return {
    tabId: `tab-${crypto.randomUUID().slice(0, 8)}`,
    workspaceId,
    requestId: null,
    name: 'Untitled Request',
    method: 'GET',
    template: tpl,
    savedSnapshotJson: JSON.stringify({ method: 'GET', template: tpl }),
    dirty: false,
    isDraft: true,
    undoStack: [],
    redoStack: [],
    bodyDraftCache: {},
    response: null,
    error: null,
    isSending: false,
  };
}

function loadDraftRequestIds(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem('api-space-draft-request-ids');
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function persistDraftRequestIds(map: Record<string, boolean>) {
  try {
    localStorage.setItem('api-space-draft-request-ids', JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function closeDeletedRequestTabs(
  tabs: RequestTab[],
  activeTabId: string | null,
  deletedReqIds: Set<string>,
  workspaceId: string,
): { tabs: RequestTab[]; activeTabId: string | null } {
  if (deletedReqIds.size === 0) return { tabs, activeTabId };
  const remaining = tabs.filter((t) => !(t.requestId && deletedReqIds.has(t.requestId)));
  if (remaining.length === 0) {
    const fresh = makeScratchTab(workspaceId);
    return { tabs: [fresh], activeTabId: fresh.tabId };
  }
  const activeStillExists = activeTabId && remaining.some((t) => t.tabId === activeTabId);
  return {
    tabs: remaining,
    activeTabId: activeStillExists ? activeTabId : remaining[remaining.length - 1]!.tabId,
  };
}

function resolveSavedEnvironmentId(workspaceId: string, environments: Environment[]): string | null {
  const key = `api-space-active-env:${workspaceId}`;
  const saved = localStorage.getItem(key);
  if (saved === null) return environments[0]?.id ?? null;
  if (saved === '') return null;
  return environments.some((e) => e.id === saved) ? saved : environments[0]?.id ?? null;
}

async function loadWorkspaceSlice(workspaceId: string) {
  const [collections, folders, requests, environments, overrides, history, pendingSync] = await Promise.all([
    localDb.collections.where('workspaceId').equals(workspaceId).sortBy('sortKey'),
    localDb.folders.where('workspaceId').equals(workspaceId).sortBy('sortKey'),
    localDb.requests.where('workspaceId').equals(workspaceId).sortBy('sortKey'),
    localDb.environments.where('workspaceId').equals(workspaceId).toArray(),
    localDb.personalOverrides.toArray(),
    localDb.history.where('workspaceId').equals(workspaceId).reverse().limit(100).toArray(),
    localDb.pendingSync.where('workspaceId').equals(workspaceId).toArray(),
  ]);

  const envIdSet = new Set(environments.map((e) => e.id));
  const overrideMap: Record<string, EnvironmentVariable[]> = {};
  for (const rec of overrides) {
    if (!envIdSet.has(rec.environmentId)) continue;
    const list = overrideMap[rec.environmentId] ?? [];
    list.push(rec.variable);
    overrideMap[rec.environmentId] = list;
  }

  return { collections, folders, requests, environments, overrideMap, history, pendingSync };
}

async function queuePendingSync(
  workspaceId: string,
  entries: Array<{
    resourceType: PendingSyncRecord['resourceType'];
    resourceId: string;
    action: 'upsert' | 'delete';
    name: string;
    createdLocally?: boolean;
    beforeSnapshot?: PendingSyncSnapshot;
    afterSnapshot?: PendingSyncSnapshot;
    parentCollectionId?: string;
    parentFolderId?: string | null;
  }>,
): Promise<PendingSyncRecord[]> {
  const ws = await localDb.workspaces.get(workspaceId);
  if (ws?.kind === 'personal') return [];
  if (entries.length === 0) return localDb.pendingSync.where('workspaceId').equals(workspaceId).toArray();
  const existing = await localDb.pendingSync.where('workspaceId').equals(workspaceId).toArray();
  const existingMap = new Map(existing.map((r) => [r.id, r]));
  const now = new Date().toISOString();

  const toPut: PendingSyncRecord[] = [];
  const toDeleteIds: string[] = [];

  for (const e of entries) {
    const id = `${workspaceId}:${e.resourceType}:${e.resourceId}`;
    const prev = existingMap.get(id);
    if (e.action === 'delete' && prev?.createdLocally) {
      // Created locally and deleted before ever syncing -> net zero diff, cancel pending entry
      toDeleteIds.push(id);
      continue;
    }
    let baseVersion = prev?.baseVersion;
    if (baseVersion === undefined && e.action === 'upsert' && !e.createdLocally && !prev?.createdLocally) {
      if (e.resourceType === 'collection') {
        const cur = await localDb.collections.get(e.resourceId);
        if (cur) baseVersion = Math.max(1, cur.version - 1);
      } else if (e.resourceType === 'folder') {
        const cur = await localDb.folders.get(e.resourceId);
        if (cur) baseVersion = Math.max(1, cur.version - 1);
      } else if (e.resourceType === 'request') {
        const cur = await localDb.requests.get(e.resourceId);
        if (cur) baseVersion = Math.max(1, cur.version - 1);
      } else if (e.resourceType === 'environment') {
        const cur = await localDb.environments.get(e.resourceId);
        if (cur && cur.version) baseVersion = Math.max(1, cur.version - 1);
      }
    }
    const isCreatedLocally = e.action === 'upsert' ? (e.createdLocally ?? prev?.createdLocally ?? false) : false;
    const beforeSnapshot = isCreatedLocally || e.action === 'delete'
      ? undefined
      : (prev?.beforeSnapshot ?? e.beforeSnapshot);
    const changeSummary = beforeSnapshot && e.afterSnapshot
      ? computeSyncChangeSummary(e.resourceType, beforeSnapshot, e.afterSnapshot)
      : prev?.changeSummary;
    let parentCollectionId = e.parentCollectionId ?? prev?.parentCollectionId;
    let parentFolderId = e.parentFolderId !== undefined ? e.parentFolderId : prev?.parentFolderId;
    if (!parentCollectionId && e.resourceType === 'folder') {
      const cur = await localDb.folders.get(e.resourceId);
      if (cur) {
        parentCollectionId = cur.collectionId;
        parentFolderId = cur.parentId;
      }
    } else if (!parentCollectionId && e.resourceType === 'request') {
      const cur = await localDb.requests.get(e.resourceId);
      if (cur) {
        parentCollectionId = cur.collectionId;
        parentFolderId = cur.folderId;
      }
    }
    toPut.push({
      id,
      workspaceId,
      resourceType: e.resourceType,
      resourceId: e.resourceId,
      action: e.action,
      name: e.name,
      updatedAt: now,
      createdLocally: isCreatedLocally,
      baseVersion,
      ignored: prev?.ignored ?? false,
      ...(beforeSnapshot ? { beforeSnapshot } : {}),
      ...(changeSummary && changeSummary.length > 0 ? { changeSummary } : {}),
      ...(parentCollectionId ? { parentCollectionId } : {}),
      ...(parentFolderId !== undefined ? { parentFolderId } : {}),
    });
  }

  await localDb.transaction('rw', localDb.pendingSync, async () => {
    if (toDeleteIds.length) await localDb.pendingSync.bulkDelete(toDeleteIds);
    if (toPut.length) await localDb.pendingSync.bulkPut(toPut);
  });

  return localDb.pendingSync.where('workspaceId').equals(workspaceId).toArray();
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  initialized: false,
  isSwitchingWorkspace: false,
  workspaces: [],
  activeWorkspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
  collections: [],
  folders: [],
  requests: [],
  environments: [],
  activeEnvironmentId: null,
  personalOverrides: {},
  history: [],
  pendingSync: [],
  draftRequestIds: loadDraftRequestIds(),
  tabs: [],
  activeTabId: null,
  searchQuery: '',
  theme: loadInitialTheme(),
  font: (localStorage.getItem('api-space-font') as FontPreference) || 'modern-dev',
  layoutOrientation: (localStorage.getItem('api-space-layout-orientation') as LayoutOrientation) || 'side-by-side',
  sidebarPosition: (localStorage.getItem('api-space-sidebar-pos') as SidebarPosition) || 'left',
  uiDensity: (localStorage.getItem('api-space-ui-density') as UiDensity) || 'compact',
  sidebarCollapsed: localStorage.getItem('api-space-sidebar-collapsed') === 'true',
  transportMode: 'proxy',
  agentPort: Number(localStorage.getItem('api-space-agent-port')) || 47831,
  agentToken: null,
  toast: null,

  init: async () => {
    await seedInitialLocalWorkspaceIfEmpty();
    const workspaces = await localDb.workspaces.toArray();
    const savedWsId = localStorage.getItem('api-space-active-workspace');
    const activeWorkspaceId =
      workspaces.find((w) => w.id === savedWsId)?.id ??
      workspaces[0]?.id ??
      DEFAULT_LOCAL_WORKSPACE_ID;

    const slice = await loadWorkspaceSlice(activeWorkspaceId);
    const firstReq = slice.requests[0];
    const initialTabs: RequestTab[] = firstReq
      ? [
        {
          tabId: `tab-${firstReq.id}`,
          workspaceId: activeWorkspaceId,
          requestId: firstReq.id,
          name: firstReq.name,
          method: firstReq.method,
          template: structuredClone(firstReq.template),
          savedSnapshotJson: JSON.stringify({ method: firstReq.method, template: firstReq.template }),
          dirty: false,
          undoStack: [],
    redoStack: [],
          bodyDraftCache: { [firstReq.template.body.type]: structuredClone(firstReq.template.body) },
          response: null,
          error: null,
          isSending: false,
        },
      ]
      : [makeScratchTab(activeWorkspaceId)];

    set({
      initialized: true,
      workspaces,
      activeWorkspaceId,
      collections: slice.collections,
      folders: slice.folders,
      requests: slice.requests,
      environments: slice.environments,
      activeEnvironmentId: resolveSavedEnvironmentId(activeWorkspaceId, slice.environments),
      personalOverrides: slice.overrideMap,
      history: slice.history,
      pendingSync: slice.pendingSync,
      tabs: initialTabs,
      activeTabId: initialTabs[0]?.tabId ?? null,
    });
  },

  switchWorkspace: async (workspaceId, opts) => {
    const showSkeleton = !opts?.silent;
    if (showSkeleton) {
      set({ isSwitchingWorkspace: true });
    }
    try {
      localStorage.setItem('api-space-active-workspace', workspaceId);
      const [slice] = await Promise.all([
        loadWorkspaceSlice(workspaceId),
        showSkeleton ? new Promise<void>((r) => setTimeout(r, 220)) : Promise.resolve(),
      ]);
      const firstReq = slice.requests[0];
      const nextTabs: RequestTab[] = firstReq
        ? [
          {
            tabId: `tab-${firstReq.id}`,
            workspaceId,
            requestId: firstReq.id,
            name: firstReq.name,
            method: firstReq.method,
            template: structuredClone(firstReq.template),
            savedSnapshotJson: JSON.stringify({ method: firstReq.method, template: firstReq.template }),
            dirty: false,
            undoStack: [],
    redoStack: [],
            bodyDraftCache: { [firstReq.template.body.type]: structuredClone(firstReq.template.body) },
            response: null,
            error: null,
            isSending: false,
          },
        ]
        : [makeScratchTab(workspaceId)];

      set({
        activeWorkspaceId: workspaceId,
        collections: slice.collections,
        folders: slice.folders,
        requests: slice.requests,
        environments: slice.environments,
        activeEnvironmentId: resolveSavedEnvironmentId(workspaceId, slice.environments),
        personalOverrides: slice.overrideMap,
        history: slice.history,
        pendingSync: slice.pendingSync,
        tabs: nextTabs,
        activeTabId: nextTabs[0]?.tabId ?? null,
        searchQuery: '',
      });
    } finally {
      if (showSkeleton) {
        set({ isSwitchingWorkspace: false });
      }
    }
  },

  createWorkspace: async (name, kind = 'shared') => {
    const ws: Workspace = {
      id: `ws-${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim() || 'Team Workspace',
      kind,
      createdAt: new Date().toISOString(),
    };
    await localDb.workspaces.put(ws);
    set((s) => ({ workspaces: [...s.workspaces, ws] }));
    await get().switchWorkspace(ws.id);
    get().showToast('success', `Workspace "${ws.name}" created`);
    return ws;
  },

  deleteWorkspace: async (workspaceId) => {
    const { workspaces, activeWorkspaceId } = get();
    if (workspaces.length <= 1) {
      get().showToast('error', 'Cannot delete the last remaining workspace.');
      return;
    }
    const target = workspaces.find((w) => w.id === workspaceId);
    if (!target) return;
    if (target.kind === 'personal') {
      get().showToast('error', 'Personal workspace cannot be deleted.');
      return;
    }

    const envIds = (await localDb.environments.where('workspaceId').equals(workspaceId).toArray()).map(
      (e) => e.id,
    );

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
        await localDb.workspaces.delete(workspaceId);
        await localDb.collections.where('workspaceId').equals(workspaceId).delete();
        await localDb.folders.where('workspaceId').equals(workspaceId).delete();
        await localDb.requests.where('workspaceId').equals(workspaceId).delete();
        await localDb.environments.where('workspaceId').equals(workspaceId).delete();
        if (envIds.length) {
          await localDb.personalOverrides.where('environmentId').anyOf(envIds).delete();
        }
        await localDb.history.where('workspaceId').equals(workspaceId).delete();
        await localDb.pendingSync.where('workspaceId').equals(workspaceId).delete();
      },
    );

    try {
      localStorage.removeItem(`api-space-last-sync:${workspaceId}`);
      localStorage.removeItem(`api-space-env:${workspaceId}`);
    } catch {
      // ignore storage errors
    }

    const remaining = workspaces.filter((w) => w.id !== workspaceId);
    set({ workspaces: remaining });
    if (activeWorkspaceId === workspaceId && remaining[0]) {
      await get().switchWorkspace(remaining[0].id);
    }
    get().showToast('info', `Deleted workspace "${target.name}"`);
  },

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setTheme: (theme) => {
    localStorage.setItem('api-space-theme-v2', theme);
    set({ theme });
  },
  setLayoutOrientation: (layoutOrientation) => {
    localStorage.setItem('api-space-layout-orientation', layoutOrientation);
    set({ layoutOrientation });
  },
  setSidebarPosition: (sidebarPosition) => {
    localStorage.setItem('api-space-sidebar-pos', sidebarPosition);
    set({ sidebarPosition });
  },
  setUiDensity: (uiDensity) => {
    localStorage.setItem('api-space-ui-density', uiDensity);
    set({ uiDensity });
  },
  previewAppearancePreferences: (prefs) => {
    set(prefs);
  },
  saveAppearancePreferences: (prefs) => {
    localStorage.setItem('api-space-theme-v2', prefs.theme);
    localStorage.setItem('api-space-font', prefs.font);
    localStorage.setItem('api-space-layout-orientation', prefs.layoutOrientation);
    localStorage.setItem('api-space-sidebar-pos', prefs.sidebarPosition);
    localStorage.setItem('api-space-ui-density', prefs.uiDensity);
    set(prefs);
    get().showToast('success', 'Appearance & layout saved');
  },
  toggleSidebarCollapsed: () => {
    const next = !get().sidebarCollapsed;
    localStorage.setItem('api-space-sidebar-collapsed', String(next));
    set({ sidebarCollapsed: next });
  },
  setTransportMode: (transportMode) => set({ transportMode }),
  setAgentConnection: (agentPort, agentToken) => {
    localStorage.setItem('api-space-agent-port', String(agentPort));
    set({ agentPort, agentToken, ...(agentToken ? { transportMode: 'agent' } : {}) });
  },
  setActiveEnvironment: (activeEnvironmentId) => {
    const wsId = get().activeWorkspaceId;
    localStorage.setItem(`api-space-active-env:${wsId}`, activeEnvironmentId ?? '');
    set({ activeEnvironmentId });
  },

  showToast: (kind, text) => {
    const id = crypto.randomUUID().slice(0, 8);
    set({ toast: { id, kind, text } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 3200);
  },
  clearToast: () => set({ toast: null }),

  openRequestTab: (req) => {
    const { tabs, draftRequestIds } = get();
    const existing = tabs.find((t) => t.requestId === req.id);
    if (existing) {
      set({ activeTabId: existing.tabId });
      return;
    }
    const isDraft = Boolean(draftRequestIds[req.id]);
    const newTab: RequestTab = {
      tabId: `tab-${req.id}`,
      workspaceId: req.workspaceId,
      requestId: req.id,
      name: req.name,
      method: req.method,
      template: structuredClone(req.template),
      savedSnapshotJson: JSON.stringify({ method: req.method, template: req.template }),
      dirty: isDraft,
      isDraft,
      undoStack: [],
    redoStack: [],
      bodyDraftCache: { [req.template.body.type]: structuredClone(req.template.body) },
      response: null,
      error: null,
      isSending: false,
    };
    set({ tabs: [...tabs, newTab], activeTabId: newTab.tabId });
  },

  createScratchTab: () => {
    const tab = makeScratchTab(get().activeWorkspaceId);
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.tabId }));
  },

  closeTab: (tabId) => {
    get().closeTabs([tabId]);
  },

  closeTabs: (tabIds) => {
    const { tabs, activeTabId, activeWorkspaceId, draftRequestIds } = get();
    const closeSet = new Set(tabIds);
    const closedDraftReqIds = tabs
      .filter((t) => closeSet.has(t.tabId) && t.requestId && (t.isDraft || draftRequestIds[t.requestId]))
      .map((t) => t.requestId!);
    const remaining = tabs.filter((t) => !closeSet.has(t.tabId));
    if (remaining.length === 0) {
      const fresh = makeScratchTab(activeWorkspaceId);
      set({ tabs: [fresh], activeTabId: fresh.tabId });
    } else {
      const nextActive =
        activeTabId && closeSet.has(activeTabId)
          ? remaining[remaining.length - 1]?.tabId ?? null
          : activeTabId;
      set({ tabs: remaining, activeTabId: nextActive });
    }
    for (const reqId of closedDraftReqIds) {
      void get().deleteRequest(reqId);
    }
  },

  setActiveTab: (activeTabId) => set({ activeTabId }),

  updateActiveTabDraft: (patch) => {
    const { tabs, activeTabId } = get();
    if (!activeTabId) return;
    set({
      tabs: tabs.map((t) => {
        if (t.tabId !== activeTabId) return t;
        const nextMethod = patch.method ?? t.method;
        const nextTemplate = patch.template ?? t.template;
        const nextSnap = JSON.stringify({ method: nextMethod, template: nextTemplate });

        // Preserve previous body in per-tab cache so switching types never loses data
        const nextCache = { ...t.bodyDraftCache };
        nextCache[t.template.body.type] = structuredClone(t.template.body);
        if (patch.template) {
          nextCache[patch.template.body.type] = structuredClone(patch.template.body);
        }

        const prevEntry = {
          name: t.name,
          method: t.method,
          template: structuredClone(t.template),
        };
        const nextUndo = [...t.undoStack, prevEntry].slice(-30);

        return {
          ...t,
          ...patch,
          bodyDraftCache: nextCache,
          undoStack: nextUndo,
          redoStack: [],
          dirty: nextSnap !== t.savedSnapshotJson,
        };
      }),
    });
  },

  switchActiveBodyType: (bodyType) => {
    const { tabs, activeTabId } = get();
    if (!activeTabId) return;
    set({
      tabs: tabs.map((t) => {
        if (t.tabId !== activeTabId || t.template.body.type === bodyType) return t;
        const nextCache = { ...t.bodyDraftCache };
        nextCache[t.template.body.type] = structuredClone(t.template.body);

        const cached = nextCache[bodyType];
        const nextBody: BodyConfig = cached
          ? structuredClone(cached)
          : bodyType === 'none'
            ? { type: 'none' }
            : bodyType === 'json'
              ? { type: 'json', raw: '{\n  \n}' }
              : bodyType === 'text'
                ? { type: 'text', raw: '', contentType: 'text/plain' }
                : bodyType === 'urlencoded'
                  ? { type: 'urlencoded', rows: [] }
                  : { type: 'multipart', fields: [] };

        return {
          ...t,
          bodyDraftCache: nextCache,
          template: { ...t.template, body: nextBody },
          // Do not mark dirty or push to undoStack just from switching body sub-tabs
        };
      }),
    });
  },

  undoActiveTab: () => {
    const { tabs, activeTabId } = get();
    if (!activeTabId) return;
    set({
      tabs: tabs.map((t) => {
        if (t.tabId !== activeTabId || t.undoStack.length === 0) return t;
        const prev = t.undoStack[t.undoStack.length - 1]!;
        const rest = t.undoStack.slice(0, -1);
        const currentEntry = {
          name: t.name,
          method: t.method,
          template: structuredClone(t.template),
        };
        const nextRedo = [...t.redoStack, currentEntry].slice(-30);
        const nextSnap = JSON.stringify({ method: prev.method, template: prev.template });
        return {
          ...t,
          name: prev.name,
          method: prev.method,
          template: prev.template,
          undoStack: rest,
          redoStack: nextRedo,
          dirty: nextSnap !== t.savedSnapshotJson,
        };
      }),
    });
  },

  redoActiveTab: () => {
    const { tabs, activeTabId } = get();
    if (!activeTabId) return;
    set({
      tabs: tabs.map((t) => {
        if (t.tabId !== activeTabId || t.redoStack.length === 0) return t;
        const next = t.redoStack[t.redoStack.length - 1]!;
        const rest = t.redoStack.slice(0, -1);
        const currentEntry = {
          name: t.name,
          method: t.method,
          template: structuredClone(t.template),
        };
        const nextUndo = [...t.undoStack, currentEntry].slice(-30);
        const nextSnap = JSON.stringify({ method: next.method, template: next.template });
        return {
          ...t,
          name: next.name,
          method: next.method,
          template: next.template,
          undoStack: nextUndo,
          redoStack: rest,
          dirty: nextSnap !== t.savedSnapshotJson,
        };
      }),
    });
  },

  setTabExecutionState: (tabId, patch) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.tabId === tabId ? { ...t, ...patch } : t)),
    }));
  },

  saveActiveTab: async (targetCollectionId, targetFolderId = null) => {
    const { tabs, activeTabId, requests, collections, activeWorkspaceId, draftRequestIds } = get();
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab) return;

    const now = new Date().toISOString();
    if (tab.requestId) {
      const existing = requests.find((r) => r.id === tab.requestId);
      if (!existing) return;
      const updated: SavedRequest = {
        ...existing,
        name: tab.name.trim() || existing.name,
        method: tab.method,
        template: structuredClone(tab.template),
        version: existing.version + 1,
        updatedAt: now,
      };
      await localDb.requests.put(updated);
      const wasDraft = Boolean(draftRequestIds[updated.id]);
      const nextDrafts = { ...draftRequestIds };
      delete nextDrafts[updated.id];
      persistDraftRequestIds(nextDrafts);
      const pendingSync = await queuePendingSync(existing.workspaceId, [
        {
          resourceType: 'request',
          resourceId: updated.id,
          action: 'upsert',
          name: updated.name,
          ...(wasDraft ? { createdLocally: true } : {}),
          beforeSnapshot: buildRequestSnapshot(existing),
          afterSnapshot: buildRequestSnapshot(updated),
        },
      ]);
      const snap = JSON.stringify({ method: updated.method, template: updated.template });
      set((s) => ({
        requests: s.requests.map((r) => (r.id === updated.id ? updated : r)),
        draftRequestIds: nextDrafts,
        pendingSync,
        tabs: s.tabs.map((t) =>
          t.tabId === tab.tabId
            ? { ...t, dirty: false, isDraft: false, savedSnapshotJson: snap, name: updated.name }
            : t,
        ),
      }));
      get().showToast('success', `Saved "${updated.name}"`);
    } else {
      const colId = targetCollectionId || collections[0]?.id;
      if (!colId) return;
      const created: SavedRequest = {
        id: `req-${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: activeWorkspaceId,
        collectionId: colId,
        folderId: targetFolderId ?? null,
        name: tab.name.trim() || 'New Request',
        method: tab.method,
        template: structuredClone(tab.template),
        sortKey: requests.length,
        version: 1,
        updatedAt: now,
      };
      await localDb.requests.put(created);
      const pendingSync = await queuePendingSync(activeWorkspaceId, [
        {
          resourceType: 'request',
          resourceId: created.id,
          action: 'upsert',
          name: created.name,
          createdLocally: true,
        },
      ]);
      const snap = JSON.stringify({ method: created.method, template: created.template });
      set((s) => ({
        requests: [...s.requests, created],
        pendingSync,
        tabs: s.tabs.map((t) =>
          t.tabId === tab.tabId
            ? { ...t, requestId: created.id, dirty: false, isDraft: false, savedSnapshotJson: snap, name: created.name }
            : t,
        ),
      }));
      get().showToast('success', `Saved "${created.name}" to collection`);
    }
  },

  createCollection: async (name) => {
    const col: Collection = {
      id: `col-${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: get().activeWorkspaceId,
      name: name.trim() || 'New Collection',
      sortKey: get().collections.length,
      version: 1,
    };
    await localDb.collections.put(col);
    const pendingSync = await queuePendingSync(col.workspaceId, [
      {
        resourceType: 'collection',
        resourceId: col.id,
        action: 'upsert',
        name: col.name,
        createdLocally: true,
      },
    ]);
    set((s) => ({ collections: [...s.collections, col], pendingSync }));
    return col;
  },

  renameCollection: async (collectionId, name) => {
    const existing = get().collections.find((c) => c.id === collectionId);
    const nextName = name.trim().slice(0, 120);
    if (!existing || !nextName || nextName === existing.name) return;
    const updated: Collection = { ...existing, name: nextName, version: existing.version + 1 };
    await localDb.collections.put(updated);
    const pendingSync = await queuePendingSync(updated.workspaceId, [
      {
        resourceType: 'collection',
        resourceId: updated.id,
        action: 'upsert',
        name: updated.name,
        beforeSnapshot: { name: existing.name },
        afterSnapshot: { name: updated.name },
      },
    ]);
    set((s) => ({
      collections: s.collections.map((c) => (c.id === collectionId ? updated : c)),
      pendingSync,
    }));
  },

  reorderCollections: async (sourceId, targetId) => {
    if (sourceId === targetId) return;
    const { collections, activeWorkspaceId } = get();
    const ordered = [...collections].sort((a, b) => a.sortKey - b.sortKey);
    const fromIdx = ordered.findIndex((c) => c.id === sourceId);
    const toIdx = ordered.findIndex((c) => c.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;

    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved!);
    const updatedCols = ordered.map((c, idx) =>
      c.sortKey === idx ? c : { ...c, sortKey: idx, version: c.version + 1 },
    );
    const changed = updatedCols.filter((c, i) => c.sortKey !== collections[i]?.sortKey || c.id === sourceId);

    await localDb.collections.bulkPut(updatedCols);
    const pendingSync = await queuePendingSync(
      activeWorkspaceId,
      changed.map((c) => ({
        resourceType: 'collection' as const,
        resourceId: c.id,
        action: 'upsert' as const,
        name: c.name,
      })),
    );
    set({ collections: updatedCols, pendingSync });
  },

  duplicateCollection: async (collectionId) => {
    const { collections, folders, requests } = get();
    const srcCol = collections.find((c) => c.id === collectionId);
    if (!srcCol) return null;

    const newColId = `col-${crypto.randomUUID().slice(0, 8)}`;
    const newCol: Collection = {
      ...srcCol,
      id: newColId,
      name: `${srcCol.name} (Copy)`.slice(0, 120),
      sortKey: collections.length,
      version: 1,
    };

    const srcFolders = folders.filter((f) => f.collectionId === collectionId);
    const folderIdMap = new Map<string, string>();
    for (const f of srcFolders) {
      folderIdMap.set(f.id, `fld-${crypto.randomUUID().slice(0, 8)}`);
    }

    const newFolders: Folder[] = srcFolders.map((f) => ({
      ...f,
      id: folderIdMap.get(f.id)!,
      collectionId: newColId,
      parentId: f.parentId ? folderIdMap.get(f.parentId) ?? null : null,
      version: 1,
    }));

    const now = new Date().toISOString();
    const srcRequests = requests.filter((r) => r.collectionId === collectionId);
    const newRequests: SavedRequest[] = srcRequests.map((r) => ({
      ...r,
      id: `req-${crypto.randomUUID().slice(0, 8)}`,
      collectionId: newColId,
      folderId: r.folderId ? folderIdMap.get(r.folderId) ?? null : null,
      template: structuredClone(r.template),
      version: 1,
      updatedAt: now,
    }));

    await localDb.transaction('rw', [localDb.collections, localDb.folders, localDb.requests], async () => {
      await localDb.collections.put(newCol);
      if (newFolders.length) await localDb.folders.bulkPut(newFolders);
      if (newRequests.length) await localDb.requests.bulkPut(newRequests);
    });

    const pendingSync = await queuePendingSync(newCol.workspaceId, [
      {
        resourceType: 'collection',
        resourceId: newCol.id,
        action: 'upsert',
        name: newCol.name,
        createdLocally: true,
      },
      ...newFolders.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'upsert' as const,
        name: f.name,
        createdLocally: true,
      })),
      ...newRequests.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'upsert' as const,
        name: r.name,
        createdLocally: true,
      })),
    ]);

    set((s) => ({
      collections: [...s.collections, newCol],
      folders: [...s.folders, ...newFolders],
      requests: [...s.requests, ...newRequests],
      pendingSync,
    }));
    get().showToast('success', `Duplicated "${srcCol.name}"`);
    return newCol;
  },

  deleteCollection: async (collectionId) => {
    const existingCol = get().collections.find((c) => c.id === collectionId);
    const targetFolders = get().folders.filter((f) => f.collectionId === collectionId);
    const targetRequests = get().requests.filter((r) => r.collectionId === collectionId);
    const folderIds = targetFolders.map((f) => f.id);
    const requestIds = targetRequests.map((r) => r.id);
    const reqSet = new Set(requestIds);
    const nextDrafts = { ...get().draftRequestIds };
    const nonDraftRequests = targetRequests.filter((r) => {
      if (nextDrafts[r.id]) {
        delete nextDrafts[r.id];
        return false;
      }
      return true;
    });
    persistDraftRequestIds(nextDrafts);

    await localDb.transaction('rw', [localDb.collections, localDb.folders, localDb.requests], async () => {
      await localDb.collections.delete(collectionId);
      if (folderIds.length) await localDb.folders.bulkDelete(folderIds);
      if (requestIds.length) await localDb.requests.bulkDelete(requestIds);
    });

    const pendingSync = await queuePendingSync(get().activeWorkspaceId, [
      {
        resourceType: 'collection',
        resourceId: collectionId,
        action: 'delete',
        name: existingCol?.name ?? 'Collection',
      },
      ...targetFolders.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'delete' as const,
        name: f.name,
        parentCollectionId: f.collectionId,
        parentFolderId: f.parentId,
      })),
      ...nonDraftRequests.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'delete' as const,
        name: r.name,
        parentCollectionId: r.collectionId,
        parentFolderId: r.folderId,
      })),
    ]);

    set((s) => {
      const tabState = closeDeletedRequestTabs(s.tabs, s.activeTabId, reqSet, s.activeWorkspaceId);
      return {
        collections: s.collections.filter((c) => c.id !== collectionId),
        folders: s.folders.filter((f) => f.collectionId !== collectionId),
        requests: s.requests.filter((r) => r.collectionId !== collectionId),
        draftRequestIds: nextDrafts,
        tabs: tabState.tabs,
        activeTabId: tabState.activeTabId,
        pendingSync,
      };
    });
    get().showToast('info', 'Collection deleted');
  },

  createFolder: async (collectionId, parentId, name) => {
    const folder: Folder = {
      id: `fld-${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: get().activeWorkspaceId,
      collectionId,
      parentId,
      name: name.trim() || 'New Sub-collection',
      sortKey: get().folders.length,
      version: 1,
    };
    await localDb.folders.put(folder);
    const pendingSync = await queuePendingSync(folder.workspaceId, [
      {
        resourceType: 'folder',
        resourceId: folder.id,
        action: 'upsert',
        name: folder.name,
        createdLocally: true,
      },
    ]);
    set((s) => ({ folders: [...s.folders, folder], pendingSync }));
    return folder;
  },

  renameFolder: async (folderId, name) => {
    const existing = get().folders.find((f) => f.id === folderId);
    const nextName = name.trim().slice(0, 120);
    if (!existing || !nextName || nextName === existing.name) return;
    const updated: Folder = { ...existing, name: nextName, version: existing.version + 1 };
    await localDb.folders.put(updated);
    const pendingSync = await queuePendingSync(updated.workspaceId, [
      {
        resourceType: 'folder',
        resourceId: updated.id,
        action: 'upsert',
        name: updated.name,
        beforeSnapshot: { name: existing.name },
        afterSnapshot: { name: updated.name },
      },
    ]);
    set((s) => ({ folders: s.folders.map((f) => (f.id === folderId ? updated : f)), pendingSync }));
  },

  duplicateFolder: async (folderId) => {
    const { folders, requests } = get();
    const rootFolder = folders.find((f) => f.id === folderId);
    if (!rootFolder) return null;

    // Collect folder + all descendants
    const subtreeIds = new Set<string>([folderId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && subtreeIds.has(f.parentId) && !subtreeIds.has(f.id)) {
          subtreeIds.add(f.id);
          added = true;
        }
      }
    }

    const folderIdMap = new Map<string, string>();
    for (const id of subtreeIds) {
      folderIdMap.set(id, `fld-${crypto.randomUUID().slice(0, 8)}`);
    }

    const newFolders: Folder[] = folders
      .filter((f) => subtreeIds.has(f.id))
      .map((f) => ({
        ...f,
        id: folderIdMap.get(f.id)!,
        name: f.id === folderId ? `${f.name} (Copy)`.slice(0, 120) : f.name,
        parentId: f.id === folderId ? f.parentId : folderIdMap.get(f.parentId!) ?? null,
        version: 1,
      }));

    const now = new Date().toISOString();
    const newRequests: SavedRequest[] = requests
      .filter((r) => r.folderId && subtreeIds.has(r.folderId))
      .map((r) => ({
        ...r,
        id: `req-${crypto.randomUUID().slice(0, 8)}`,
        folderId: folderIdMap.get(r.folderId!)!,
        template: structuredClone(r.template),
        version: 1,
        updatedAt: now,
      }));

    await localDb.transaction('rw', [localDb.folders, localDb.requests], async () => {
      if (newFolders.length) await localDb.folders.bulkPut(newFolders);
      if (newRequests.length) await localDb.requests.bulkPut(newRequests);
    });

    const pendingSync = await queuePendingSync(rootFolder.workspaceId, [
      ...newFolders.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'upsert' as const,
        name: f.name,
        createdLocally: true,
      })),
      ...newRequests.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'upsert' as const,
        name: r.name,
        createdLocally: true,
      })),
    ]);

    set((s) => ({
      folders: [...s.folders, ...newFolders],
      requests: [...s.requests, ...newRequests],
      pendingSync,
    }));
    get().showToast('success', `Duplicated "${rootFolder.name}"`);
    return newFolders.find((f) => f.id === folderIdMap.get(folderId)) ?? null;
  },

  deleteFolder: async (folderId) => {
    const { folders, requests } = get();
    const subtreeIds = new Set<string>([folderId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && subtreeIds.has(f.parentId) && !subtreeIds.has(f.id)) {
          subtreeIds.add(f.id);
          added = true;
        }
      }
    }

    const delFolders = folders.filter((f) => subtreeIds.has(f.id));
    const delFolderIds = delFolders.map((f) => f.id);
    const delRequests = requests.filter((r) => r.folderId && subtreeIds.has(r.folderId));
    const delReqIds = delRequests.map((r) => r.id);
    const delReqSet = new Set(delReqIds);
    const nextDrafts = { ...get().draftRequestIds };
    const nonDraftRequests = delRequests.filter((r) => {
      if (nextDrafts[r.id]) {
        delete nextDrafts[r.id];
        return false;
      }
      return true;
    });
    persistDraftRequestIds(nextDrafts);

    await localDb.transaction('rw', [localDb.folders, localDb.requests], async () => {
      await localDb.folders.bulkDelete(delFolderIds);
      if (delReqIds.length) await localDb.requests.bulkDelete(delReqIds);
    });

    const pendingSync = await queuePendingSync(get().activeWorkspaceId, [
      ...delFolders.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'delete' as const,
        name: f.name,
        parentCollectionId: f.collectionId,
        parentFolderId: f.parentId,
      })),
      ...nonDraftRequests.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'delete' as const,
        name: r.name,
        parentCollectionId: r.collectionId,
        parentFolderId: r.folderId,
      })),
    ]);

    set((s) => {
      const tabState = closeDeletedRequestTabs(s.tabs, s.activeTabId, delReqSet, s.activeWorkspaceId);
      return {
        folders: s.folders.filter((f) => !subtreeIds.has(f.id)),
        requests: s.requests.filter((r) => !delReqSet.has(r.id)),
        draftRequestIds: nextDrafts,
        tabs: tabState.tabs,
        activeTabId: tabState.activeTabId,
        pendingSync,
      };
    });
    get().showToast('info', 'Sub-collection deleted');
  },

  createRequest: async (collectionId, folderId, name) => {
    const req: SavedRequest = {
      id: `req-${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: get().activeWorkspaceId,
      collectionId,
      folderId,
      name: name.trim() || 'New Request',
      method: 'GET',
      template: createEmptyRequestTemplate(),
      sortKey: get().requests.length,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    await localDb.requests.put(req);
    const nextDrafts = { ...get().draftRequestIds, [req.id]: true };
    persistDraftRequestIds(nextDrafts);
    set((s) => ({ requests: [...s.requests, req], draftRequestIds: nextDrafts }));
    get().openRequestTab(req);
    return req;
  },

  renameRequest: async (requestId, name) => {
    const existing = get().requests.find((r) => r.id === requestId);
    const nextName = name.trim().slice(0, 120);
    if (!existing || !nextName || nextName === existing.name) return;
    const updated: SavedRequest = {
      ...existing,
      name: nextName,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    await localDb.requests.put(updated);
    const pendingSync = await queuePendingSync(updated.workspaceId, [
      {
        resourceType: 'request',
        resourceId: updated.id,
        action: 'upsert',
        name: updated.name,
        beforeSnapshot: buildRequestSnapshot(existing),
        afterSnapshot: buildRequestSnapshot(updated),
      },
    ]);
    set((s) => ({
      requests: s.requests.map((r) => (r.id === requestId ? updated : r)),
      tabs: s.tabs.map((t) => (t.requestId === requestId ? { ...t, name: updated.name } : t)),
      pendingSync,
    }));
  },

  duplicateRequest: async (requestId) => {
    const src = get().requests.find((r) => r.id === requestId);
    if (!src) return null;
    const copy: SavedRequest = {
      ...src,
      id: `req-${crypto.randomUUID().slice(0, 8)}`,
      name: `${src.name} (Copy)`.slice(0, 120),
      template: structuredClone(src.template),
      sortKey: get().requests.length,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    await localDb.requests.put(copy);
    const pendingSync = await queuePendingSync(copy.workspaceId, [
      {
        resourceType: 'request',
        resourceId: copy.id,
        action: 'upsert',
        name: copy.name,
        createdLocally: true,
      },
    ]);
    set((s) => ({ requests: [...s.requests, copy], pendingSync }));
    get().openRequestTab(copy);
    get().showToast('success', `Duplicated "${src.name}"`);
    return copy;
  },

  deleteRequest: async (requestId) => {
    const existing = get().requests.find((r) => r.id === requestId);
    const nextDrafts = { ...get().draftRequestIds };
    const wasDraft = Boolean(nextDrafts[requestId]);
    if (wasDraft) {
      delete nextDrafts[requestId];
      persistDraftRequestIds(nextDrafts);
    }
    await localDb.requests.delete(requestId);
    const pendingSync = wasDraft
      ? get().pendingSync
      : await queuePendingSync(get().activeWorkspaceId, [
          {
            resourceType: 'request',
            resourceId: requestId,
            action: 'delete',
            name: existing?.name ?? 'Request',
            parentCollectionId: existing?.collectionId,
            parentFolderId: existing?.folderId,
          },
        ]);
    const delSet = new Set([requestId]);
    set((s) => {
      const tabState = closeDeletedRequestTabs(s.tabs, s.activeTabId, delSet, s.activeWorkspaceId);
      return {
        requests: s.requests.filter((r) => r.id !== requestId),
        draftRequestIds: nextDrafts,
        tabs: tabState.tabs,
        activeTabId: tabState.activeTabId,
        pendingSync,
      };
    });
  },

  bulkDeleteTreeItems: async ({ collectionIds, folderIds, requestIds }) => {
    const { folders, requests } = get();
    const colSet = new Set(collectionIds);
    const folderSet = new Set(folderIds);

    // Collect folders belonging to deleted collections
    for (const f of folders) {
      if (colSet.has(f.collectionId)) folderSet.add(f.id);
    }

    // Collect nested descendant folders
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && folderSet.has(f.parentId) && !folderSet.has(f.id)) {
          folderSet.add(f.id);
          added = true;
        }
      }
    }

    const reqSet = new Set(requestIds);
    for (const r of requests) {
      if (colSet.has(r.collectionId) || (r.folderId && folderSet.has(r.folderId))) {
        reqSet.add(r.id);
      }
    }

    const delCols = Array.from(colSet);
    const delFlds = Array.from(folderSet);
    const delReqs = Array.from(reqSet);
    const nextDrafts = { ...get().draftRequestIds };
    const nonDraftReqs = delReqs.filter((id) => {
      if (nextDrafts[id]) {
        delete nextDrafts[id];
        return false;
      }
      return true;
    });
    persistDraftRequestIds(nextDrafts);

    const { collections } = get();
    const colNameMap = new Map(collections.map((c) => [c.id, c.name]));
    const fldMap = new Map(folders.map((f) => [f.id, f]));
    const reqMap = new Map(requests.map((r) => [r.id, r]));

    await localDb.transaction('rw', [localDb.collections, localDb.folders, localDb.requests], async () => {
      if (delCols.length) await localDb.collections.bulkDelete(delCols);
      if (delFlds.length) await localDb.folders.bulkDelete(delFlds);
      if (delReqs.length) await localDb.requests.bulkDelete(delReqs);
    });

    const pendingSync = await queuePendingSync(get().activeWorkspaceId, [
      ...delCols.map((id) => ({
        resourceType: 'collection' as const,
        resourceId: id,
        action: 'delete' as const,
        name: colNameMap.get(id) ?? 'Collection',
      })),
      ...delFlds.map((id) => {
        const f = fldMap.get(id);
        return {
          resourceType: 'folder' as const,
          resourceId: id,
          action: 'delete' as const,
          name: f?.name ?? 'Sub-collection',
          parentCollectionId: f?.collectionId,
          parentFolderId: f?.parentId,
        };
      }),
      ...nonDraftReqs.map((id) => {
        const r = reqMap.get(id);
        return {
          resourceType: 'request' as const,
          resourceId: id,
          action: 'delete' as const,
          name: r?.name ?? 'Request',
          parentCollectionId: r?.collectionId,
          parentFolderId: r?.folderId,
        };
      }),
    ]);

    set((s) => {
      const tabState = closeDeletedRequestTabs(s.tabs, s.activeTabId, reqSet, s.activeWorkspaceId);
      return {
        collections: s.collections.filter((c) => !colSet.has(c.id)),
        folders: s.folders.filter((f) => !folderSet.has(f.id)),
        requests: s.requests.filter((r) => !reqSet.has(r.id)),
        draftRequestIds: nextDrafts,
        tabs: tabState.tabs,
        activeTabId: tabState.activeTabId,
        pendingSync,
      };
    });
    get().showToast('info', 'Selected items deleted');
  },

  moveTreeItems: async ({ folderIds, requestIds, targetCollectionId, targetParentFolderId }) => {
    const { folders, requests } = get();
    if (folderIds.length === 0 && requestIds.length === 0) return false;

    const selectedFolderSet = new Set(folderIds);
    // Only move top-most selected folders (if both parent and child were selected)
    const rootMovedFolders = folderIds.filter((fid) => {
      let cur = folders.find((f) => f.id === fid)?.parentId ?? null;
      let guard = 0;
      while (cur && guard < 16) {
        if (selectedFolderSet.has(cur)) return false;
        cur = folders.find((f) => f.id === cur)?.parentId ?? null;
        guard += 1;
      }
      return true;
    });
    const rootMovedSet = new Set(rootMovedFolders);

    // Collect all descendants of moved folders
    const subtreeFolderIds = new Set<string>(rootMovedFolders);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && subtreeFolderIds.has(f.parentId) && !subtreeFolderIds.has(f.id)) {
          subtreeFolderIds.add(f.id);
          added = true;
        }
      }
    }

    // Prevent folder cycles
    if (targetParentFolderId && subtreeFolderIds.has(targetParentFolderId)) {
      get().showToast('error', 'Cannot move a sub-collection into itself or its own child.');
      return false;
    }

    // Check target depth
    let targetDepth = 0;
    let curParent = targetParentFolderId;
    while (curParent && targetDepth <= 16) {
      targetDepth += 1;
      curParent = folders.find((f) => f.id === curParent)?.parentId ?? null;
    }
    if (targetDepth + (rootMovedFolders.length > 0 ? 1 : 0) > 16) {
      get().showToast('error', 'Maximum folder depth of 16 exceeded.');
      return false;
    }

    const now = new Date().toISOString();
    const updatedFolders: Folder[] = [];
    for (const f of folders) {
      if (rootMovedSet.has(f.id)) {
        updatedFolders.push({
          ...f,
          collectionId: targetCollectionId,
          parentId: targetParentFolderId,
          version: f.version + 1,
        });
      } else if (subtreeFolderIds.has(f.id)) {
        updatedFolders.push({
          ...f,
          collectionId: targetCollectionId,
          version: f.version + 1,
        });
      }
    }

    const explicitReqSet = new Set(requestIds);
    const updatedRequests: SavedRequest[] = [];
    for (const r of requests) {
      if (r.folderId && subtreeFolderIds.has(r.folderId)) {
        updatedRequests.push({
          ...r,
          collectionId: targetCollectionId,
          version: r.version + 1,
          updatedAt: now,
        });
      } else if (explicitReqSet.has(r.id)) {
        updatedRequests.push({
          ...r,
          collectionId: targetCollectionId,
          folderId: targetParentFolderId,
          version: r.version + 1,
          updatedAt: now,
        });
      }
    }

    await localDb.transaction('rw', [localDb.folders, localDb.requests], async () => {
      if (updatedFolders.length) await localDb.folders.bulkPut(updatedFolders);
      if (updatedRequests.length) await localDb.requests.bulkPut(updatedRequests);
    });

    const pendingSync = await queuePendingSync(get().activeWorkspaceId, [
      ...updatedFolders.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'upsert' as const,
        name: f.name,
      })),
      ...updatedRequests.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'upsert' as const,
        name: r.name,
      })),
    ]);

    const folderMap = new Map(updatedFolders.map((f) => [f.id, f]));
    const reqMap = new Map(updatedRequests.map((r) => [r.id, r]));

    set((s) => ({
      folders: s.folders.map((f) => folderMap.get(f.id) ?? f),
      requests: s.requests.map((r) => reqMap.get(r.id) ?? r),
      pendingSync,
    }));

    get().showToast(
      'success',
      `Moved ${rootMovedFolders.length + updatedRequests.filter((r) => explicitReqSet.has(r.id) && !(r.folderId && subtreeFolderIds.has(r.folderId))).length} item(s)`,
    );
    return true;
  },

  upsertEnvironment: async (env) => {
    const existing = get().environments.find((e) => e.id === env.id);
    const exists = Boolean(existing);
    const nextEnv: Environment = {
      ...env,
      version: exists ? ((existing?.version ?? 1) + 1) : 1,
    };
    await localDb.environments.put(nextEnv);
    const pendingSync = await queuePendingSync(nextEnv.workspaceId, [
      {
        resourceType: 'environment',
        resourceId: nextEnv.id,
        action: 'upsert',
        name: nextEnv.name,
        ...(!exists ? { createdLocally: true } : {}),
        ...(existing ? { beforeSnapshot: buildEnvironmentSnapshot(existing), afterSnapshot: buildEnvironmentSnapshot(nextEnv) } : {}),
      },
    ]);
    set((s) => ({
      environments: exists ? s.environments.map((e) => (e.id === nextEnv.id ? nextEnv : e)) : [...s.environments, nextEnv],
      activeEnvironmentId: s.activeEnvironmentId ?? nextEnv.id,
      pendingSync,
    }));
  },

  duplicateEnvironment: async (envId) => {
    const src = get().environments.find((e) => e.id === envId);
    if (!src) return null;

    const newEnvId = `env-${crypto.randomUUID().slice(0, 8)}`;
    const copy: Environment = {
      id: newEnvId,
      workspaceId: src.workspaceId,
      name: `${src.name} (Copy)`.slice(0, 120),
      variables: src.variables.map((v) => ({
        ...v,
        id: `v-${crypto.randomUUID().slice(0, 6)}`,
      })),
    };

    const srcOverrides = get().personalOverrides[envId] ?? [];
    const copyOverrides: EnvironmentVariable[] = srcOverrides.map((v) => ({
      ...v,
      id: `ov-${crypto.randomUUID().slice(0, 6)}`,
    }));

    await localDb.transaction('rw', [localDb.environments, localDb.personalOverrides], async () => {
      await localDb.environments.put(copy);
      if (copyOverrides.length > 0) {
        await localDb.personalOverrides.bulkPut(
          copyOverrides.map((variable) => ({
            id: `${newEnvId}:${variable.id}`,
            environmentId: newEnvId,
            variable,
          })),
        );
      }
    });

    const pendingSync = await queuePendingSync(copy.workspaceId, [
      {
        resourceType: 'environment',
        resourceId: copy.id,
        action: 'upsert',
        name: copy.name,
        createdLocally: true,
      },
    ]);

    set((s) => ({
      environments: [...s.environments, copy],
      personalOverrides:
        copyOverrides.length > 0
          ? { ...s.personalOverrides, [newEnvId]: copyOverrides }
          : s.personalOverrides,
      pendingSync,
    }));
    get().showToast('success', `Duplicated "${src.name}"`);
    return copy;
  },

  deleteEnvironments: async (envIds) => {
    if (envIds.length === 0) return;
    const idSet = new Set(envIds);
    const envNameMap = new Map(get().environments.map((e) => [e.id, e.name]));

    await localDb.transaction('rw', [localDb.environments, localDb.personalOverrides], async () => {
      await localDb.environments.bulkDelete(envIds);
      await localDb.personalOverrides.where('environmentId').anyOf(envIds).delete();
    });

    const pendingSync = await queuePendingSync(
      get().activeWorkspaceId,
      envIds.map((id) => ({
        resourceType: 'environment' as const,
        resourceId: id,
        action: 'delete' as const,
        name: envNameMap.get(id) ?? 'Environment',
      })),
    );

    set((s) => {
      const remaining = s.environments.filter((e) => !idSet.has(e.id));
      const nextOverrides = { ...s.personalOverrides };
      for (const id of envIds) delete nextOverrides[id];
      const nextActive =
        s.activeEnvironmentId && idSet.has(s.activeEnvironmentId)
          ? remaining[0]?.id ?? null
          : s.activeEnvironmentId;
      return {
        environments: remaining,
        personalOverrides: nextOverrides,
        activeEnvironmentId: nextActive,
        pendingSync,
      };
    });
    get().showToast('info', `Deleted ${envIds.length} environment(s)`);
  },

  setPersonalOverrides: async (environmentId, vars) => {
    await localDb.personalOverrides.where('environmentId').equals(environmentId).delete();
    await localDb.personalOverrides.bulkPut(
      vars.map((v) => ({ id: `${environmentId}:${v.id}`, environmentId, variable: v })),
    );
    set((s) => ({
      personalOverrides: { ...s.personalOverrides, [environmentId]: vars },
    }));
  },

  applyExtractedVariables: async (environmentId, extracted) => {
    if (extracted.length === 0) return;
    const current = [...(get().personalOverrides[environmentId] ?? [])];
    for (const item of extracted) {
      const idx = current.findIndex((v) => v.key === item.targetVar);
      if (idx >= 0) {
        current[idx] = { ...current[idx]!, value: item.value, enabled: true };
      } else {
        current.push({
          id: `ext-${crypto.randomUUID().slice(0, 6)}`,
          key: item.targetVar,
          value: item.value,
          enabled: true,
          isSecret: true,
        });
      }
    }
    await get().setPersonalOverrides(environmentId, current);
  },

  addHistoryEntry: async (entry) => {
    await localDb.history.put(entry);
    set((s) => ({ history: [entry, ...s.history].slice(0, 100) }));
  },

  clearHistory: async () => {
    const wsId = get().activeWorkspaceId;
    await localDb.history.where('workspaceId').equals(wsId).delete();
    set({ history: [] });
  },

  importItems: async (payload, upsertByName = true) => {
    const wsId = get().activeWorkspaceId;
    const existing = {
      collections: await localDb.collections.where('workspaceId').equals(wsId).toArray(),
      folders: await localDb.folders.where('workspaceId').equals(wsId).toArray(),
      requests: await localDb.requests.where('workspaceId').equals(wsId).toArray(),
      environments: await localDb.environments.where('workspaceId').equals(wsId).toArray(),
    };

    const plan = upsertByName
      ? buildSmartMergePlan(wsId, existing, payload)
      : buildCreateNewImportPlan(wsId, payload);

    const { collections: cols, folders: flds, requests: reqs, environments: envs, createdIds, changedIds, beforeSnapshots, afterSnapshots } = plan;
    const shouldQueue = (id: string) => !upsertByName || createdIds.has(id) || changedIds.has(id);
    const colsToSave = cols.filter((c) => shouldQueue(c.id));
    const fldsToSave = flds.filter((f) => shouldQueue(f.id));
    const reqsToSave = reqs.filter((r) => shouldQueue(r.id));
    const envsToSave = envs.filter((e) => shouldQueue(e.id));

    await localDb.transaction(
      'rw',
      [localDb.collections, localDb.folders, localDb.requests, localDb.environments],
      async () => {
        if (colsToSave.length) await localDb.collections.bulkPut(colsToSave);
        if (fldsToSave.length) await localDb.folders.bulkPut(fldsToSave);
        if (reqsToSave.length) await localDb.requests.bulkPut(reqsToSave);
        if (envsToSave.length) await localDb.environments.bulkPut(envsToSave);
      },
    );

    const pendingSync = await queuePendingSync(wsId, [
      ...colsToSave.map((c) => ({
        resourceType: 'collection' as const,
        resourceId: c.id,
        action: 'upsert' as const,
        name: c.name,
        createdLocally: createdIds.has(c.id),
        beforeSnapshot: beforeSnapshots.get(c.id),
        afterSnapshot: afterSnapshots.get(c.id),
      })),
      ...fldsToSave.map((f) => ({
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'upsert' as const,
        name: f.name,
        createdLocally: createdIds.has(f.id),
        beforeSnapshot: beforeSnapshots.get(f.id),
        afterSnapshot: afterSnapshots.get(f.id),
        parentCollectionId: f.collectionId,
        parentFolderId: f.parentId,
      })),
      ...reqsToSave.map((r) => ({
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'upsert' as const,
        name: r.name,
        createdLocally: createdIds.has(r.id),
        beforeSnapshot: beforeSnapshots.get(r.id),
        afterSnapshot: afterSnapshots.get(r.id),
        parentCollectionId: r.collectionId,
        parentFolderId: r.folderId,
      })),
      ...envsToSave.map((e) => ({
        resourceType: 'environment' as const,
        resourceId: e.id,
        action: 'upsert' as const,
        name: e.name,
        createdLocally: createdIds.has(e.id),
        beforeSnapshot: beforeSnapshots.get(e.id),
        afterSnapshot: afterSnapshots.get(e.id),
      })),
    ]);

    const slice = await loadWorkspaceSlice(wsId);
    set({
      collections: slice.collections,
      folders: slice.folders,
      requests: slice.requests,
      environments: slice.environments,
      pendingSync,
      activeEnvironmentId: get().activeEnvironmentId ?? slice.environments[0]?.id ?? null,
    });
    get().showToast(
      'success',
      `${upsertByName ? 'Merged' : 'Imported'} ${reqs.length} request(s), ${envs.length} env(s)`,
    );
  },

  importArchiveBundles: async (bundles, keepSecretOverrides, upsertByName = true) => {
    if (bundles.length === 0) return;

    const existingWorkspaces = await localDb.workspaces.toArray();
    const targetWorkspaceIds: string[] = [];
    const importedSyncBatches: Array<{
      wsId: string;
      plan: SmartMergeResult;
      cols: Collection[];
      flds: Folder[];
      reqs: SavedRequest[];
      envs: Environment[];
    }> = [];

    await localDb.transaction(
      'rw',
      [
        localDb.workspaces,
        localDb.collections,
        localDb.folders,
        localDb.requests,
        localDb.environments,
        localDb.personalOverrides,
      ],
      async () => {
        for (const b of bundles) {
          const match = upsertByName
            ? existingWorkspaces.find(
              (w) => w.name.trim().toLowerCase() === b.workspace.name.trim().toLowerCase(),
            )
            : undefined;

          const wsId = match ? match.id : b.workspace.id;
          targetWorkspaceIds.push(wsId);

          let plan: SmartMergeResult;
          if (match) {
            const existing = {
              collections: await localDb.collections.where('workspaceId').equals(wsId).toArray(),
              folders: await localDb.folders.where('workspaceId').equals(wsId).toArray(),
              requests: await localDb.requests.where('workspaceId').equals(wsId).toArray(),
              environments: await localDb.environments.where('workspaceId').equals(wsId).toArray(),
            };
            plan = buildSmartMergePlan(wsId, existing, {
              collections: b.collections,
              folders: b.folders,
              requests: b.requests,
              environments: b.environments,
            });
          } else {
            await localDb.workspaces.put({ ...b.workspace, id: wsId });
            const createdIds = new Set<string>([
              ...b.collections.map((c) => c.id),
              ...b.folders.map((f) => f.id),
              ...b.requests.map((r) => r.id),
              ...b.environments.map((e) => e.id),
            ]);
            plan = {
              collections: b.collections.map((c) => ({ ...c, workspaceId: wsId })),
              folders: b.folders.map((f) => ({ ...f, workspaceId: wsId })),
              requests: b.requests.map((r) => ({ ...r, workspaceId: wsId })),
              environments: b.environments.map((e) => ({ ...e, workspaceId: wsId })),
              createdIds,
              changedIds: new Set<string>(),
              beforeSnapshots: new Map(),
              afterSnapshots: new Map(),
            };
          }

          const shouldQueue = (id: string) => !match || plan.createdIds.has(id) || plan.changedIds.has(id);
          const colsToSave = plan.collections.filter((c) => shouldQueue(c.id));
          const fldsToSave = plan.folders.filter((f) => shouldQueue(f.id));
          const reqsToSave = plan.requests.filter((r) => shouldQueue(r.id));
          const envsToSave = plan.environments.filter((e) => shouldQueue(e.id));

          if (colsToSave.length) await localDb.collections.bulkPut(colsToSave);
          if (fldsToSave.length) await localDb.folders.bulkPut(fldsToSave);
          if (reqsToSave.length) await localDb.requests.bulkPut(reqsToSave);
          if (envsToSave.length) await localDb.environments.bulkPut(envsToSave);

          importedSyncBatches.push({
            wsId,
            plan,
            cols: colsToSave,
            flds: fldsToSave,
            reqs: reqsToSave,
            envs: envsToSave,
          });

          if (keepSecretOverrides) {
            const matchedEnvByName = new Map(
              plan.environments.map((e) => [e.name.trim().toLowerCase(), e.id]),
            );
            const srcEnvById = new Map(b.environments.map((e) => [e.id, e]));
            const overrideRows = Object.entries(b.localOverridesByEnvId).flatMap(
              ([origEnvId, vars]) => {
                const srcEnv = srcEnvById.get(origEnvId);
                const targetEnvId =
                  (srcEnv && matchedEnvByName.get(srcEnv.name.trim().toLowerCase())) ?? origEnvId;
                return vars.map((variable) => ({
                  id: `${targetEnvId}:${variable.id}`,
                  environmentId: targetEnvId,
                  variable,
                }));
              },
            );
            if (overrideRows.length) await localDb.personalOverrides.bulkPut(overrideRows);
          }
        }
      },
    );

    for (const batch of importedSyncBatches) {
      const { plan } = batch;
      await queuePendingSync(batch.wsId, [
        ...batch.cols.map((c) => ({
          resourceType: 'collection' as const,
          resourceId: c.id,
          action: 'upsert' as const,
          name: c.name,
          createdLocally: plan.createdIds.has(c.id),
          beforeSnapshot: plan.beforeSnapshots.get(c.id),
          afterSnapshot: plan.afterSnapshots.get(c.id),
        })),
        ...batch.flds.map((f) => ({
          resourceType: 'folder' as const,
          resourceId: f.id,
          action: 'upsert' as const,
          name: f.name,
          createdLocally: plan.createdIds.has(f.id),
          beforeSnapshot: plan.beforeSnapshots.get(f.id),
          afterSnapshot: plan.afterSnapshots.get(f.id),
          parentCollectionId: f.collectionId,
          parentFolderId: f.parentId,
        })),
        ...batch.reqs.map((r) => ({
          resourceType: 'request' as const,
          resourceId: r.id,
          action: 'upsert' as const,
          name: r.name,
          createdLocally: plan.createdIds.has(r.id),
          beforeSnapshot: plan.beforeSnapshots.get(r.id),
          afterSnapshot: plan.afterSnapshots.get(r.id),
          parentCollectionId: r.collectionId,
          parentFolderId: r.folderId,
        })),
        ...batch.envs.map((e) => ({
          resourceType: 'environment' as const,
          resourceId: e.id,
          action: 'upsert' as const,
          name: e.name,
          createdLocally: plan.createdIds.has(e.id),
          beforeSnapshot: plan.beforeSnapshots.get(e.id),
          afterSnapshot: plan.afterSnapshots.get(e.id),
        })),
      ]);
    }

    const allWorkspaces = await localDb.workspaces.toArray();
    set({ workspaces: allWorkspaces });
    const firstId = targetWorkspaceIds[0];
    if (firstId) await get().switchWorkspace(firstId);
    const totalReqs = bundles.reduce((sum, b) => sum + b.requests.length, 0);
    get().showToast(
      'success',
      `${upsertByName ? 'Upserted' : 'Imported'} ${bundles.length} workspace(s), ${totalReqs} request(s)`,
    );
  },

  markSyncItemsResolved: async (syncIds) => {
    if (syncIds.length === 0) return;
    await localDb.pendingSync.bulkDelete(syncIds);
    const idSet = new Set(syncIds);
    set((s) => ({
      pendingSync: s.pendingSync.filter((p) => !idSet.has(p.id)),
    }));
  },

  applySyncedVersions: async (workspaceId, updates) => {
    if (updates.length === 0) return;
    const colUpdates = new Map<string, number>();
    const fldUpdates = new Map<string, number>();
    const reqUpdates = new Map<string, number>();
    const envUpdates = new Map<string, number>();
    for (const u of updates) {
      if (u.version <= 0) continue;
      if (u.resourceType === 'collection') colUpdates.set(u.resourceId, u.version);
      else if (u.resourceType === 'folder') fldUpdates.set(u.resourceId, u.version);
      else if (u.resourceType === 'request') reqUpdates.set(u.resourceId, u.version);
      else if (u.resourceType === 'environment') envUpdates.set(u.resourceId, u.version);
    }

    await localDb.transaction(
      'rw',
      [localDb.collections, localDb.folders, localDb.requests, localDb.environments],
      async () => {
        if (colUpdates.size > 0) {
          const cols = await localDb.collections.bulkGet(Array.from(colUpdates.keys()));
          const toPut = cols.filter((c): c is Collection => Boolean(c)).map((c) => ({ ...c, version: colUpdates.get(c.id)! }));
          if (toPut.length) await localDb.collections.bulkPut(toPut);
        }
        if (fldUpdates.size > 0) {
          const flds = await localDb.folders.bulkGet(Array.from(fldUpdates.keys()));
          const toPut = flds.filter((f): f is Folder => Boolean(f)).map((f) => ({ ...f, version: fldUpdates.get(f.id)! }));
          if (toPut.length) await localDb.folders.bulkPut(toPut);
        }
        if (reqUpdates.size > 0) {
          const reqs = await localDb.requests.bulkGet(Array.from(reqUpdates.keys()));
          const toPut = reqs.filter((r): r is SavedRequest => Boolean(r)).map((r) => ({ ...r, version: reqUpdates.get(r.id)! }));
          if (toPut.length) await localDb.requests.bulkPut(toPut);
        }
        if (envUpdates.size > 0) {
          const envs = await localDb.environments.bulkGet(Array.from(envUpdates.keys()));
          const toPut = envs.filter((e): e is Environment => Boolean(e)).map((e) => ({ ...e, version: envUpdates.get(e.id)! }));
          if (toPut.length) await localDb.environments.bulkPut(toPut);
        }
      },
    );

    if (get().activeWorkspaceId === workspaceId) {
      set((s) => ({
        collections: s.collections.map((c) => (colUpdates.has(c.id) ? { ...c, version: colUpdates.get(c.id)! } : c)),
        folders: s.folders.map((f) => (fldUpdates.has(f.id) ? { ...f, version: fldUpdates.get(f.id)! } : f)),
        requests: s.requests.map((r) => (reqUpdates.has(r.id) ? { ...r, version: reqUpdates.get(r.id)! } : r)),
        environments: s.environments.map((e) => (envUpdates.has(e.id) ? { ...e, version: envUpdates.get(e.id)! } : e)),
      }));
    }
  },

  setSyncItemIgnored: async (syncIds, ignored) => {
    if (syncIds.length === 0) return;
    const { pendingSync, folders, requests } = get();
    const expandedIds = ignored
      ? collectCascadeDescendantSyncIds(syncIds, pendingSync, folders, requests)
      : collectCascadeAncestorSyncIds(syncIds, pendingSync, folders, requests);
    const idSet = new Set(expandedIds);
    const updated = pendingSync
      .filter((p) => idSet.has(p.id))
      .map((p) => ({ ...p, ignored }));
    if (updated.length === 0) return;
    await localDb.pendingSync.bulkPut(updated);
    set((s) => ({
      pendingSync: s.pendingSync.map((p) => (idSet.has(p.id) ? { ...p, ignored } : p)),
    }));
  },

  syncRemoteWorkspacesToLocal: async (remote, pruneMissing = false) => {
    if (remote.length === 0) return;
    const remotePersonal = remote.find((r) => r.kind === 'personal');
    const remoteIds = new Set(remote.map((r) => r.id));
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const localList = await localDb.workspaces.toArray();
    const hasDummyLocalPersonal = localList.some((w) => w.id === DEFAULT_LOCAL_WORKSPACE_ID);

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
        // Merge/remove legacy Phase 1 'ws-local-personal' when server Personal Workspace exists
        if (hasDummyLocalPersonal && remotePersonal) {
          await localDb.workspaces.delete(DEFAULT_LOCAL_WORKSPACE_ID);
          // Remove starter demo seed items so new cloud users get a clean workspace
          await localDb.collections.bulkDelete(['col-starter']);
          await localDb.folders.bulkDelete(['fld-users']);
          await localDb.requests.bulkDelete(['req-get-users', 'req-create-post']);
          await localDb.environments.bulkDelete(['env-local-demo']);

          // Migrate any user-created items from ws-local-personal to remotePersonal.id
          const [cols, flds, reqs, envs, hist] = await Promise.all([
            localDb.collections.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).toArray(),
            localDb.folders.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).toArray(),
            localDb.requests.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).toArray(),
            localDb.environments.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).toArray(),
            localDb.history.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).toArray(),
          ]);
          if (cols.length) await localDb.collections.bulkPut(cols.map((c) => ({ ...c, workspaceId: remotePersonal.id })));
          if (flds.length) await localDb.folders.bulkPut(flds.map((f) => ({ ...f, workspaceId: remotePersonal.id })));
          if (reqs.length) await localDb.requests.bulkPut(reqs.map((r) => ({ ...r, workspaceId: remotePersonal.id })));
          if (envs.length) await localDb.environments.bulkPut(envs.map((e) => ({ ...e, workspaceId: remotePersonal.id })));
          if (hist.length) await localDb.history.bulkPut(hist.map((h) => ({ ...h, workspaceId: remotePersonal.id })));
          await localDb.pendingSync.where('workspaceId').equals(DEFAULT_LOCAL_WORKSPACE_ID).delete();
        }

        // Remove stale personal workspaces (different UUID from previous account/server)
        // and stale remote-synced shared workspaces that no longer exist on the server
        if (pruneMissing) {
          const currentAll = await localDb.workspaces.toArray();
          const staleIds = currentAll
            .filter((w) => {
              if (remoteIds.has(w.id)) return false;
              if (w.kind === 'personal' && remotePersonal) return true;
              if (w.kind === 'shared' && uuidRegex.test(w.id)) return true;
              return false;
            })
            .map((w) => w.id);

          for (const staleId of staleIds) {
            const envIds = (await localDb.environments.where('workspaceId').equals(staleId).toArray()).map((e) => e.id);
            await localDb.workspaces.delete(staleId);
            await localDb.collections.where('workspaceId').equals(staleId).delete();
            await localDb.folders.where('workspaceId').equals(staleId).delete();
            await localDb.requests.where('workspaceId').equals(staleId).delete();
            await localDb.environments.where('workspaceId').equals(staleId).delete();
            if (envIds.length) {
              await localDb.personalOverrides.where('environmentId').anyOf(envIds).delete();
            }
            await localDb.history.where('workspaceId').equals(staleId).delete();
            await localDb.pendingSync.where('workspaceId').equals(staleId).delete();
          }
        }

        const existingMap = new Map((await localDb.workspaces.toArray()).map((w) => [w.id, w]));
        const toPut: Workspace[] = [];
        for (const r of remote) {
          const prev = existingMap.get(r.id);
          if (!prev || prev.name !== r.name || prev.kind !== r.kind) {
            toPut.push({
              id: r.id,
              name: r.name,
              kind: r.kind,
              createdAt: r.createdAt,
            });
          }
        }
        if (toPut.length > 0) {
          await localDb.workspaces.bulkPut(toPut);
        }
      },
    );

    const updated = await localDb.workspaces.toArray();
    set({ workspaces: updated });
    let savedWsId: string | null = null;
    try {
      savedWsId = localStorage.getItem('api-space-active-workspace');
    } catch {
      // ignore storage error
    }
    const currentActiveId = get().activeWorkspaceId;
    const targetId =
      (savedWsId && updated.some((w) => w.id === savedWsId) ? savedWsId : null) ??
      (currentActiveId !== DEFAULT_LOCAL_WORKSPACE_ID && updated.some((w) => w.id === currentActiveId)
        ? currentActiveId
        : null) ??
      remotePersonal?.id ??
      updated[0]?.id;
    if (targetId) {
      await get().switchWorkspace(targetId, { silent: true });
    }
  },

  promoteLocalWorkspaceToRemoteId: async (localId, remote) => {
    const [cols, flds, reqs, envs, hist] = await Promise.all([
      localDb.collections.where('workspaceId').equals(localId).toArray(),
      localDb.folders.where('workspaceId').equals(localId).toArray(),
      localDb.requests.where('workspaceId').equals(localId).toArray(),
      localDb.environments.where('workspaceId').equals(localId).toArray(),
      localDb.history.where('workspaceId').equals(localId).toArray(),
    ]);

    const newCols = cols.map((c) => ({ ...c, workspaceId: remote.id }));
    const newFlds = flds.map((f) => ({ ...f, workspaceId: remote.id }));
    const newReqs = reqs.map((r) => ({ ...r, workspaceId: remote.id }));
    const newEnvs = envs.map((e) => ({ ...e, workspaceId: remote.id }));
    const newHist = hist.map((h) => ({ ...h, workspaceId: remote.id }));
    const now = new Date().toISOString();
    const pendingEntries: PendingSyncRecord[] = [
      ...newCols.map((c) => ({
        id: `${remote.id}:collection:${c.id}`,
        workspaceId: remote.id,
        resourceType: 'collection' as const,
        resourceId: c.id,
        action: 'upsert' as const,
        name: c.name,
        updatedAt: now,
        createdLocally: true,
      })),
      ...newFlds.map((f) => ({
        id: `${remote.id}:folder:${f.id}`,
        workspaceId: remote.id,
        resourceType: 'folder' as const,
        resourceId: f.id,
        action: 'upsert' as const,
        name: f.name,
        updatedAt: now,
        createdLocally: true,
      })),
      ...newReqs.map((r) => ({
        id: `${remote.id}:request:${r.id}`,
        workspaceId: remote.id,
        resourceType: 'request' as const,
        resourceId: r.id,
        action: 'upsert' as const,
        name: r.name,
        updatedAt: now,
        createdLocally: true,
      })),
      ...newEnvs.map((e) => ({
        id: `${remote.id}:environment:${e.id}`,
        workspaceId: remote.id,
        resourceType: 'environment' as const,
        resourceId: e.id,
        action: 'upsert' as const,
        name: e.name,
        updatedAt: now,
        createdLocally: true,
      })),
    ];

    await localDb.transaction(
      'rw',
      [
        localDb.workspaces,
        localDb.collections,
        localDb.folders,
        localDb.requests,
        localDb.environments,
        localDb.history,
        localDb.pendingSync,
      ],
      async () => {
        await localDb.workspaces.delete(localId);
        await localDb.workspaces.put({
          id: remote.id,
          name: remote.name,
          kind: remote.kind,
          createdAt: remote.createdAt,
        });
        if (newCols.length) await localDb.collections.bulkPut(newCols);
        if (newFlds.length) await localDb.folders.bulkPut(newFlds);
        if (newReqs.length) await localDb.requests.bulkPut(newReqs);
        if (newEnvs.length) await localDb.environments.bulkPut(newEnvs);
        if (newHist.length) await localDb.history.bulkPut(newHist);
        await localDb.pendingSync.where('workspaceId').equals(localId).delete();
        if (pendingEntries.length) await localDb.pendingSync.bulkPut(pendingEntries);
      },
    );

    const allWorkspaces = await localDb.workspaces.toArray();
    set({ workspaces: allWorkspaces });
    await get().switchWorkspace(remote.id);
  },

  mergePulledRemoteData: async (workspaceId, pull) => {
    const [pendingItems, localCols, localFolders, localReqs, localEnvs] = await Promise.all([
      localDb.pendingSync.where('workspaceId').equals(workspaceId).toArray(),
      localDb.collections.where('workspaceId').equals(workspaceId).toArray(),
      localDb.folders.where('workspaceId').equals(workspaceId).toArray(),
      localDb.requests.where('workspaceId').equals(workspaceId).toArray(),
      localDb.environments.where('workspaceId').equals(workspaceId).toArray(),
    ]);
    const reconcile = findAutoReconcilablePendingItems({
      pendingItems,
      pull,
      localCols,
      localFolders,
      localReqs,
      localEnvs,
    });
    const pendingSet = new Set(pendingItems.map((p) => p.resourceId));
    const cols: Collection[] = pull.collections
      .filter((c) => !pendingSet.has(c.id))
      .map((c) => ({
        id: c.id,
        workspaceId,
        name: c.name,
        sortKey: c.sort_key,
        version: c.version,
      }));
    const flds: Folder[] = pull.folders
      .filter((f) => !pendingSet.has(f.id))
      .map((f) => ({
        id: f.id,
        workspaceId,
        collectionId: f.collection_id,
        parentId: f.parent_id,
        name: f.name,
        sortKey: f.sort_key,
        version: f.version,
      }));
    const reqs: SavedRequest[] = pull.requests
      .filter((r) => !pendingSet.has(r.id))
      .map((r) => ({
        id: r.id,
        workspaceId,
        collectionId: r.collection_id,
        folderId: r.folder_id,
        name: r.name,
        method: r.method,
        template: r.template,
        sortKey: r.sort_key,
        version: r.version,
        updatedAt: r.updated_at,
      }));
    const localEnvSecretKeysByEnvId = new Map<string, Set<string>>();
    for (const le of localEnvs) {
      const secrets = new Set(le.variables.filter((v) => v.isSecret).map((v) => v.key));
      if (secrets.size > 0) localEnvSecretKeysByEnvId.set(le.id, secrets);
    }

    const envs: Environment[] = pull.environments
      .filter((e) => !pendingSet.has(e.id))
      .map((e) => {
        const secretKeys = localEnvSecretKeysByEnvId.get(e.id);
        return {
          id: e.id,
          workspaceId,
          name: e.name,
          version: e.version,
          variables: pull.environmentVariables
            .filter((v) => v.environment_id === e.id)
            .sort((a, b) => a.key.localeCompare(b.key))
            .map((v) => ({
              id: v.id,
              key: v.key,
              value: v.value,
              enabled: v.enabled,
              isSecret: secretKeys?.has(v.key) ?? false,
            })),
        };
      });

    // Also update environment version for auto-reconciled environments
    const resolvedEnvIds = new Set(
      reconcile.summaryItems.filter((s) => s.resourceType === 'environment').map((s) => s.id),
    );
    const localEnvMap = new Map(localEnvs.map((e) => [e.id, e]));
    const envsVersionUpdates: Environment[] = [];
    for (const re of pull.environments) {
      if (resolvedEnvIds.has(re.id)) {
        const le = localEnvMap.get(re.id);
        if (le && le.version !== re.version) {
          envsVersionUpdates.push({ ...le, version: re.version });
        }
      }
    }

    // Detect resources deleted on server (only delete locally if NOT in pendingSet)
    const remoteColIds = new Set(pull.collections.map((c) => c.id));
    const remoteFldIds = new Set(pull.folders.map((f) => f.id));
    const remoteEnvIds = new Set(pull.environments.map((e) => e.id));
    const remoteReqIds = Array.isArray(pull.activeRequestIds) ? new Set(pull.activeRequestIds) : null;

    const deletedColIds = localCols.filter((c) => !remoteColIds.has(c.id) && !pendingSet.has(c.id)).map((c) => c.id);
    const deletedFldIds = localFolders.filter((f) => !remoteFldIds.has(f.id) && !pendingSet.has(f.id)).map((f) => f.id);
    const deletedReqIds = remoteReqIds
      ? localReqs.filter((r) => !remoteReqIds.has(r.id) && !pendingSet.has(r.id)).map((r) => r.id)
      : [];
    const deletedEnvIds = localEnvs.filter((e) => !remoteEnvIds.has(e.id) && !pendingSet.has(e.id)).map((e) => e.id);
    const deletedCount = deletedColIds.length + deletedFldIds.length + deletedReqIds.length + deletedEnvIds.length;

    const colsToPut = [...cols, ...reconcile.versionUpdates.cols];
    const fldsToPut = [...flds, ...reconcile.versionUpdates.flds];
    const reqsToPut = [...reqs, ...reconcile.versionUpdates.reqs];
    const envsToPut = [...envs, ...envsVersionUpdates];

    await localDb.transaction(
      'rw',
      [localDb.collections, localDb.folders, localDb.requests, localDb.environments, localDb.pendingSync],
      async () => {
        if (colsToPut.length) await localDb.collections.bulkPut(colsToPut);
        if (fldsToPut.length) await localDb.folders.bulkPut(fldsToPut);
        if (reqsToPut.length) await localDb.requests.bulkPut(reqsToPut);
        if (envsToPut.length) await localDb.environments.bulkPut(envsToPut);
        if (deletedColIds.length) await localDb.collections.bulkDelete(deletedColIds);
        if (deletedFldIds.length) await localDb.folders.bulkDelete(deletedFldIds);
        if (deletedReqIds.length) await localDb.requests.bulkDelete(deletedReqIds);
        if (deletedEnvIds.length) await localDb.environments.bulkDelete(deletedEnvIds);
        if (reconcile.resolvedSyncIds.length) await localDb.pendingSync.bulkDelete(reconcile.resolvedSyncIds);
      },
    );

    if (get().activeWorkspaceId === workspaceId) {
      const slice = await loadWorkspaceSlice(workspaceId);
      const reqMap = new Map(slice.requests.map((r) => [r.id, r]));
      const delReqSet = new Set(deletedReqIds);
      set((s) => {
        const closedTabsState = delReqSet.size > 0
          ? closeDeletedRequestTabs(s.tabs, s.activeTabId, delReqSet, workspaceId)
          : { tabs: s.tabs, activeTabId: s.activeTabId };
        const onlyEmptyScratch =
          closedTabsState.tabs.length === 1 &&
          closedTabsState.tabs[0]!.requestId === null &&
          !closedTabsState.tabs[0]!.dirty &&
          slice.requests.length > 0;
        if (onlyEmptyScratch) {
          const firstReq = slice.requests[0]!;
          const freshTab: RequestTab = {
            tabId: `tab-${firstReq.id}`,
            workspaceId,
            requestId: firstReq.id,
            name: firstReq.name,
            method: firstReq.method,
            template: structuredClone(firstReq.template),
            savedSnapshotJson: JSON.stringify({ method: firstReq.method, template: firstReq.template }),
            dirty: false,
            undoStack: [],
    redoStack: [],
            bodyDraftCache: { [firstReq.template.body.type]: structuredClone(firstReq.template.body) },
            response: null,
            error: null,
            isSending: false,
          };
          return {
            collections: slice.collections,
            folders: slice.folders,
            requests: slice.requests,
            environments: slice.environments,
            pendingSync: slice.pendingSync,
            activeEnvironmentId: resolveSavedEnvironmentId(workspaceId, slice.environments),
            tabs: [freshTab],
            activeTabId: freshTab.tabId,
          };
        }
        return {
          collections: slice.collections,
          folders: slice.folders,
          requests: slice.requests,
          environments: slice.environments,
          pendingSync: slice.pendingSync,
          activeEnvironmentId: resolveSavedEnvironmentId(workspaceId, slice.environments),
          activeTabId: closedTabsState.activeTabId,
          tabs: closedTabsState.tabs.map((tab) => {
            if (tab.workspaceId !== workspaceId || !tab.requestId || tab.dirty) return tab;
            const fresh = reqMap.get(tab.requestId);
            if (!fresh) return tab;
            return {
              ...tab,
              name: fresh.name,
              method: fresh.method,
              template: structuredClone(fresh.template),
              savedSnapshotJson: JSON.stringify({ method: fresh.method, template: fresh.template }),
            };
          }),
        };
      });
    }
    return cols.length + flds.length + reqs.length + envs.length + deletedCount;
  },

  replaceWorkspaceFromServer: async (workspaceId, pull) => {
    const cols: Collection[] = pull.collections.map((c) => ({
      id: c.id,
      workspaceId,
      name: c.name,
      sortKey: c.sort_key,
      version: c.version,
    }));
    const flds: Folder[] = pull.folders.map((f) => ({
      id: f.id,
      workspaceId,
      collectionId: f.collection_id,
      parentId: f.parent_id,
      name: f.name,
      sortKey: f.sort_key,
      version: f.version,
    }));
    const reqs: SavedRequest[] = pull.requests.map((r) => ({
      id: r.id,
      workspaceId,
      collectionId: r.collection_id,
      folderId: r.folder_id,
      name: r.name,
      method: r.method,
      template: r.template,
      sortKey: r.sort_key,
      version: r.version,
      updatedAt: r.updated_at,
    }));
    const envs: Environment[] = pull.environments.map((e) => ({
      id: e.id,
      workspaceId,
      name: e.name,
      version: e.version,
      variables: pull.environmentVariables
        .filter((v) => v.environment_id === e.id)
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((v) => ({
          id: v.id,
          key: v.key,
          value: v.value,
          enabled: v.enabled,
          isSecret: false,
        })),
    }));

    const existingReqIds = await localDb.requests.where('workspaceId').equals(workspaceId).primaryKeys();
    const nextDrafts = { ...get().draftRequestIds };
    for (const rid of existingReqIds) {
      delete nextDrafts[String(rid)];
    }
    persistDraftRequestIds(nextDrafts);
    set({ draftRequestIds: nextDrafts });

    await localDb.transaction(
      'rw',
      [localDb.collections, localDb.folders, localDb.requests, localDb.environments, localDb.pendingSync],
      async () => {
        await localDb.collections.where('workspaceId').equals(workspaceId).delete();
        await localDb.folders.where('workspaceId').equals(workspaceId).delete();
        await localDb.requests.where('workspaceId').equals(workspaceId).delete();
        await localDb.environments.where('workspaceId').equals(workspaceId).delete();
        await localDb.pendingSync.where('workspaceId').equals(workspaceId).delete();

        if (cols.length) await localDb.collections.bulkPut(cols);
        if (flds.length) await localDb.folders.bulkPut(flds);
        if (reqs.length) await localDb.requests.bulkPut(reqs);
        if (envs.length) await localDb.environments.bulkPut(envs);
      },
    );

    if (get().activeWorkspaceId === workspaceId) {
      await get().switchWorkspace(workspaceId);
    }
    return cols.length + flds.length + reqs.length + envs.length;
  },
}));
