import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloudUpload, Download, LogIn, PanelLeft, PanelRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { useAuthStore } from '../stores/useAuthStore.js';
import { controlApi } from '../lib/controlClient.js';
import { SidebarPanel } from '../features/sidebar/SidebarPanel.js';
import { RequestEditorPanel } from '../features/editor/RequestEditorPanel.js';
import { ResponseViewerPanel } from '../features/response/ResponseViewerPanel.js';
import { EnvironmentModal } from '../features/modals/EnvironmentModal.js';
import { ImportExportModal } from '../features/modals/ImportExportModal.js';
import { AppearanceModal } from '../features/modals/AppearanceModal.js';
import { SyncModal } from '../features/modals/SyncModal.js';
import { PersonalBackupModal } from '../features/modals/PersonalBackupModal.js';
import { AuthModal } from '../features/modals/AuthModal.js';
import { ChangePasswordModal } from '../features/modals/ChangePasswordModal.js';
import { MembersModal } from '../features/modals/MembersModal.js';
import { WhatsNewModal } from '../features/modals/WhatsNewModal.js';
import { useVersionCheck } from '../hooks/useVersionCheck.js';
import { usePwaInstall } from '../hooks/usePwaInstall.js';
import { LoginScreen } from '../features/auth/LoginScreen.js';
import { ServerConnectScreen } from '../features/desktop/ServerConnectScreen.js';
import { localDb } from '../lib/db.js';
import {
  getAllowInsecureTls,
  getServerHost,
  isDesktopRuntime,
  setAllowInsecureTls,
  setServerHost,
} from '../lib/runtimeConfig.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { EnvironmentSelector } from '../components/EnvironmentSelector.js';
import { TopProgressBar } from '../components/LoadingIndicators.js';
import { AppShellSkeleton, SplashScreen } from '../components/LoadingScreens.js';
import { UserMenuDropdown } from '../components/UserMenuDropdown.js';
import { PwaUpdateToast } from '../components/PwaUpdateToast.js';
import { ApiSpaceLogo } from '../components/ApiSpaceLogo.js';
import { RequestTabsBar } from '../components/RequestTabsBar.js';
import { WorkspaceSelector } from '../components/WorkspaceSelector.js';
import { ResizableSplit } from '../components/ResizableSplit.js';
import { OfflineBanner } from '../components/OfflineBanner.js';
import { applyAppFont } from '../lib/fonts.js';
import { applyAppTheme, getThemeDefinition } from '../lib/themes.js';

export function App() {
  const {
    initialized,
    isSwitchingWorkspace,
    init,
    workspaces,
    activeWorkspaceId,
    switchWorkspace,
    createWorkspace,
    deleteWorkspace,
    tabs,
    activeTabId,
    setActiveTab,
    createScratchTab,
    closeTabs,
    environments,
    activeEnvironmentId,
    setActiveEnvironment,
    theme,
    font,
    layoutOrientation,
    sidebarPosition,
    uiDensity,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    pendingSync,
    syncRemoteWorkspacesToLocal,
    mergePulledRemoteData,
    saveActiveTab,
    showToast,
    toast,
  } = useWorkspaceStore();

  const {
    session,
    configured: authConfigured,
    remoteWorkspaces,
    pendingInviteToken,
    lastJoinedWorkspaceId,
    needsPasswordReset,
    mustChangePassword,
    isBootstrapping,
    initAuth,
    getValidToken,
    bootstrapRemote,
    clearLastJoinedWorkspace,
    clearPasswordResetFlag,
    updateDisplayName,
    signOut,
  } = useAuthStore();

  const [bgSyncing, setBgSyncing] = useState(false);
  const [initialCloudLoading, setInitialCloudLoading] = useState(false);

  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [changePwModalOpen, setChangePwModalOpen] = useState(false);
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const [confirmChangeServerOpen, setConfirmChangeServerOpen] = useState(false);
  const desktopMode = isDesktopRuntime();
  const [desktopHost, setDesktopHost] = useState<string | null>(() => (desktopMode ? getServerHost() : null));
  const [allowInsecureTls, setAllowInsecureTlsState] = useState<boolean>(() => getAllowInsecureTls());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('api-space-sidebar-width'));
      return Number.isFinite(saved) && saved >= 220 && saved <= 540 ? saved : 288;
    } catch {
      return 288;
    }
  });
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false);
  const {
    currentVersion,
    currentBuildId,
    manifest,
    updateAvailable,
    whatsNewOpen,
    openWhatsNew,
    dismissWhatsNew,
    reloadApp,
  } = useVersionCheck();
  const [mobilePane, setMobilePane] = useState<'request' | 'response'>('request');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    init().then(() => {
      if (!desktopMode || getServerHost()) {
        void initAuth();
      }
    });
  }, [init, initAuth, desktopMode]);

  useEffect(() => {
    if (remoteWorkspaces.length === 0) return;
    const needsInitialPull = remoteWorkspaces.some(
      (rw) => !localStorage.getItem(`api-space-last-sync:${rw.id}`),
    );
    (async () => {
      setBgSyncing(true);
      if (needsInitialPull) setInitialCloudLoading(true);
      try {
        await syncRemoteWorkspacesToLocal(remoteWorkspaces, true);
        const token = await getValidToken();
        if (!token) return;
        for (const rw of remoteWorkspaces) {
          const alreadyPulled = localStorage.getItem(`api-space-last-sync:${rw.id}`);
          if (alreadyPulled) continue;
          try {
            const pull = await controlApi.pullWorkspace(token, rw.id);
            await mergePulledRemoteData(rw.id, pull);
            localStorage.setItem(`api-space-last-sync:${rw.id}`, pull.serverTime || new Date().toISOString());
          } catch {
            // ignore offline pull
          }
        }
      } finally {
        setBgSyncing(false);
        setInitialCloudLoading(false);
      }
    })();
  }, [remoteWorkspaces, syncRemoteWorkspacesToLocal, getValidToken, mergePulledRemoteData]);

  useEffect(() => {
    if (!lastJoinedWorkspaceId) return;
    const exists = workspaces.some((w) => w.id === lastJoinedWorkspaceId);
    if (!exists) return;
    switchWorkspace(lastJoinedWorkspaceId).then(() => {
      showToast('success', 'Joined organization workspace!');
      clearLastJoinedWorkspace();
    });
  }, [lastJoinedWorkspaceId, workspaces, switchWorkspace, showToast, clearLastJoinedWorkspace]);

  useEffect(() => {
    if (session) {
      setAuthModalOpen(false);
    } else if (!authConfigured && pendingInviteToken) {
      setAuthModalOpen(true);
    }
  }, [pendingInviteToken, session, authConfigured]);

  useEffect(() => {
    applyAppTheme(theme);
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyAppTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  useEffect(() => {
    applyAppFont(font);
  }, [font]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveActiveTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveActiveTab]);

  const handleToggleSidebar = () => {
    if (window.innerWidth < 768) {
      setMobileSidebarOpen((v) => !v);
    } else {
      toggleSidebarCollapsed();
    }
  };

  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? tabs[0] ?? null;
  const activeTheme = getThemeDefinition(theme);

  const { canInstall: canInstallPwa, promptInstall: promptInstallPwa } = usePwaInstall();

  if (!initialized) {
    return <SplashScreen />;
  }

  const handleCompleteServerSwitch = async () => {
    setConfirmChangeServerOpen(false);
    try {
      await signOut();
    } catch {
      // ignore sign-out errors if server is unreachable
    }
    try {
      await localDb.delete();
    } catch {
      // ignore IndexedDB delete errors
    }
    setServerHost(null);
    window.location.reload();
  };

  if (desktopMode && !desktopHost) {
    return (
      <ServerConnectScreen
        onConnected={(host) => {
          setDesktopHost(host);
          void initAuth();
        }}
      />
    );
  }

  if (authConfigured && !session) {
    return (
      <>
        <LoginScreen
          serverHost={desktopHost}
          onChangeServer={
            desktopMode
              ? () => {
                  setServerHost(null);
                  setDesktopHost(null);
                }
              : undefined
          }
        />
        {!desktopMode && <PwaUpdateToast />}
      </>
    );
  }

  if ((isBootstrapping || initialCloudLoading || isSwitchingWorkspace) && !importModalOpen && !syncModalOpen) {
    return (
      <AppShellSkeleton
        message={
          isSwitchingWorkspace
            ? 'Switching workspace...'
            : 'Loading your workspace...'
        }
      />
    );
  }

  return (
    <div
      className="h-screen flex flex-col overflow-hidden text-slate-900 dark:text-zinc-100"
      style={{ backgroundColor: 'var(--as-canvas-bg)' }}
    >
      <OfflineBanner />
      {/* Programmer-Colored Header */}
      <header
        className="h-12 shrink-0 flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 border-b"
        style={{
          backgroundColor: 'var(--as-header-bg)',
          borderColor: 'var(--as-header-border)',
          color: 'var(--as-header-text)',
        }}
      >
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
          {sidebarPosition === 'left' && (
            <button
              type="button"
              onClick={handleToggleSidebar}
              aria-label="Toggle collections sidebar"
              title="Toggle sidebar"
              style={{ color: 'var(--as-header-muted)' }}
              className="p-1.5 rounded-md hover:opacity-80 transition-opacity"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-center gap-2 min-w-0">
            <ApiSpaceLogo className="w-6 h-6 shrink-0" />
            <span className="text-sm font-semibold tracking-tight truncate hidden sm:inline">Dontool - API</span>
            <WorkspaceSelector
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              onSelect={switchWorkspace}
              onCreate={async (name) => {
                const token = await getValidToken();
                if (token) {
                  try {
                    const { workspace } = await controlApi.createWorkspace(token, name);
                    await syncRemoteWorkspacesToLocal([workspace]);
                    await bootstrapRemote();
                    await switchWorkspace(workspace.id);
                    showToast('success', `Organization "${workspace.name}" created on Dontool - API Cloud`);
                    return;
                  } catch {
                    // Fallback to local creation if API unreachable
                  }
                }
                await createWorkspace(name, 'shared');
              }}
              onDelete={async (workspaceId) => {
                const remoteWs = remoteWorkspaces.find((w) => w.id === workspaceId);
                if (remoteWs) {
                  const token = await getValidToken();
                  if (!token) {
                    showToast('error', 'Please sign in to delete a shared organization.');
                    return;
                  }
                  try {
                    await controlApi.deleteWorkspace(token, workspaceId, remoteWs.version);
                  } catch (err) {
                    showToast('error', err instanceof Error ? err.message : 'Failed to delete organization on server.');
                    return;
                  }
                }
                await deleteWorkspace(workspaceId);
                if (remoteWs) {
                  await bootstrapRemote();
                }
              }}
            />
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            aria-label="Import or export collections and environments"
            title="Import / Export Collections & Environments"
            style={{
              backgroundColor: 'var(--as-header-chip-bg)',
              borderColor: 'var(--as-header-chip-border)',
              color: 'var(--as-header-text)',
            }}
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Import</span>
          </button>

          <EnvironmentSelector
            environments={environments}
            activeEnvironmentId={activeEnvironmentId}
            onSelect={setActiveEnvironment}
            onManage={() => setEnvModalOpen(true)}
          />

          {workspaces.find((w) => w.id === activeWorkspaceId)?.kind === 'personal' ? (
            <button
              type="button"
              onClick={() => setBackupModalOpen(true)}
              aria-label="Sync personal workspace"
              title="Sync personal workspace"
              style={{
                backgroundColor: 'var(--as-header-chip-bg)',
                borderColor: 'var(--as-header-chip-border)',
                color: 'var(--as-header-text)',
              }}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sync</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              aria-label="Sync workspace changes"
              title="Review and sync organization changes"
              style={{
                backgroundColor: 'var(--as-header-chip-bg)',
                borderColor: 'var(--as-header-chip-border)',
                color: 'var(--as-header-text)',
              }}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sync</span>
              {(() => {
                const activeCount = pendingSync.filter((p) => !p.ignored).length;
                return activeCount > 0 ? (
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-semibold text-white"
                    style={{ backgroundColor: 'var(--as-accent)' }}
                  >
                    {activeCount}
                  </span>
                ) : null;
              })()}
            </button>
          )}

          {session ? (
            <UserMenuDropdown
              displayName={session.user.displayName}
              email={session.user.email}
              isOrgWorkspace={workspaces.find((w) => w.id === activeWorkspaceId)?.kind !== 'personal'}
              activeThemeName={activeTheme.name}
              appVersion={currentVersion}
              canInstallPwa={!desktopMode && canInstallPwa}
              onInstallPwa={() => void promptInstallPwa()}
              desktopServerHost={desktopHost}
              onRequestChangeServer={desktopMode ? () => setConfirmChangeServerOpen(true) : undefined}
              allowInsecureTls={allowInsecureTls}
              onToggleInsecureTls={
                desktopMode
                  ? (next) => {
                      setAllowInsecureTls(next);
                      setAllowInsecureTlsState(next);
                      showToast(
                        'info',
                        next
                          ? 'Insecure TLS enabled for local requests (self-signed certs allowed)'
                          : 'Strict TLS verification enabled',
                      );
                    }
                  : undefined
              }
              onOpenMembers={() => setMembersModalOpen(true)}
              onOpenAppearance={() => setThemeModalOpen(true)}
              onOpenWhatsNew={openWhatsNew}
              onUpdateDisplayName={async (nextName) => {
                try {
                  await updateDisplayName(nextName);
                  showToast('success', 'Display name updated');
                } catch (err) {
                  showToast('error', err instanceof Error ? err.message : 'Failed to update name');
                  throw err;
                }
              }}
              onOpenChangePassword={() => setChangePwModalOpen(true)}
              onRequestSignOut={() => setConfirmSignOutOpen(true)}
            />
          ) : (
            <>
              <button
                type="button"
                onClick={() => setThemeModalOpen(true)}
                aria-label="Appearance and layout settings"
                title={`Appearance: ${activeTheme.name}`}
                style={{
                  backgroundColor: 'var(--as-header-chip-bg)',
                  borderColor: 'var(--as-header-chip-border)',
                  color: 'var(--as-header-text)',
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Appearance</span>
              </button>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                aria-label="Sign in to Dontool - API Cloud"
                title="Sign in or register account"
                style={{
                  backgroundColor: 'var(--as-header-chip-bg)',
                  borderColor: 'var(--as-header-chip-border)',
                  color: 'var(--as-header-text)',
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border hover:opacity-85 transition-opacity"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign In</span>
              </button>
            </>
          )}

          {sidebarPosition === 'right' && (
            <button
              type="button"
              onClick={handleToggleSidebar}
              aria-label="Toggle collections sidebar"
              title="Toggle sidebar"
              style={{ color: 'var(--as-header-muted)' }}
              className="p-1.5 rounded-md hover:opacity-80 transition-opacity"
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>
      <TopProgressBar active={isBootstrapping || bgSyncing} label="Syncing workspace data from Dontool - API Cloud" />

      {/* Main Split Shell */}
      <div className={`flex-1 flex min-h-0 relative ${uiDensity === 'comfortable' ? 'leading-relaxed' : ''}`}>
        {/* Desktop Collapsible & Resizable Sidebar */}
        <div
          style={{ width: sidebarCollapsed ? 0 : sidebarWidth }}
          className={`hidden md:block shrink-0 h-full min-h-0 overflow-hidden ${isDraggingSidebar ? '' : 'as-sidebar-transition'
            } ${sidebarPosition === 'right' ? 'md:order-last' : ''}`}
        >
          <div style={{ width: sidebarWidth }} className="h-full">
            <SidebarPanel
              searchInputRef={searchInputRef}
              onOpenEnvironments={() => setEnvModalOpen(true)}
            />
          </div>
        </div>

        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            title="Drag to resize sidebar (double-click to reset)"
            onDoubleClick={() => {
              setSidebarWidth(288);
              localStorage.setItem('api-space-sidebar-width', '288');
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = sidebarWidth;
              let latestW = startW;
              setIsDraggingSidebar(true);
              const onMove = (ev: MouseEvent) => {
                const delta = sidebarPosition === 'right' ? startX - ev.clientX : ev.clientX - startX;
                latestW = Math.min(540, Math.max(220, startW + delta));
                setSidebarWidth(latestW);
              };
              const onUp = () => {
                setIsDraggingSidebar(false);
                localStorage.setItem('api-space-sidebar-width', String(latestW));
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
            className={`hidden md:block w-1.5 shrink-0 cursor-col-resize hover:bg-indigo-500/40 active:bg-indigo-500/60 transition-colors z-30 ${sidebarPosition === 'right' ? 'md:order-2' : ''
              }`}
          />
        )}

        {/* Mobile Drawer Sidebar */}
        {mobileSidebarOpen && (
          <div
            className={`md:hidden fixed inset-0 z-40 flex bg-slate-950/60 ${sidebarPosition === 'right' ? 'justify-end' : 'justify-start'
              }`}
            onClick={() => setMobileSidebarOpen(false)}
          >
            <div
              className="w-72 h-full shadow-xl"
              style={{ backgroundColor: 'var(--as-sidebar-bg)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <SidebarPanel
                searchInputRef={searchInputRef}
                onOpenEnvironments={() => {
                  setMobileSidebarOpen(false);
                  setEnvModalOpen(true);
                }}
              />
            </div>
          </div>
        )}

        {/* Workspace Area */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <RequestTabsBar
            tabs={tabs}
            activeTabId={activeTab?.tabId ?? null}
            onSelectTab={setActiveTab}
            onCreateTab={createScratchTab}
            onCloseTabs={closeTabs}
          />

          {/* Mobile Request / Response Switch */}
          <div
            className="md:hidden flex border-b text-xs font-medium"
            style={{
              backgroundColor: 'var(--as-surface-bg)',
              borderColor: 'var(--as-border)',
            }}
          >
            <button
              type="button"
              onClick={() => setMobilePane('request')}
              className={`flex-1 py-2 border-b-2 ${mobilePane === 'request' ? 'text-slate-900 dark:text-white' : 'border-transparent text-slate-500'
                }`}
              style={mobilePane === 'request' ? { borderColor: 'var(--as-accent)' } : undefined}
            >
              Request
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('response')}
              className={`flex-1 py-2 border-b-2 ${mobilePane === 'response' ? 'text-slate-900 dark:text-white' : 'border-transparent text-slate-500'
                }`}
              style={mobilePane === 'response' ? { borderColor: 'var(--as-accent)' } : undefined}
            >
              Response {activeTab?.response ? `(${activeTab.response.status})` : ''}
            </button>
          </div>

          {/* Fluid Split Editor + Response (Side-by-Side, Stacked, or Single Pane) */}
          {activeTab && (
            <ResizableSplit
              orientation={layoutOrientation}
              mobilePane={mobilePane}
              onMobilePaneChange={setMobilePane}
              left={<RequestEditorPanel tab={activeTab} />}
              right={<ResponseViewerPanel tab={activeTab} />}
            />
          )}
        </main>
      </div>

      {/* Status Footer */}
      <footer
        className="h-6 shrink-0 flex items-center justify-between px-3 border-t text-[11px] text-slate-500 dark:text-zinc-400"
        style={{
          backgroundColor: 'var(--as-surface-bg)',
          borderColor: 'var(--as-border)',
        }}
      >
        <span className="flex items-center gap-1.5">
          <span>© 2026 Dontool - API ·</span>
          <button
            type="button"
            onClick={openWhatsNew}
            title="View release notes & build version"
            className="font-mono hover:underline hover:text-slate-800 dark:hover:text-zinc-200"
          >
            v{currentVersion}
          </button>
          <span>· {session ? `Cloud Sync (${session.user.email})` : 'Local Mode'} · {activeTheme.name}</span>
        </span>
      </footer>

      {/* Toast (portaled above modal backdrops) */}
      {toast &&
        createPortal(
          <div
            className={`fixed bottom-6 right-5 z-[120] px-4 py-2.5 rounded-lg border text-xs font-medium shadow-xl transition-all ${toast.kind === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950 dark:border-rose-800 dark:text-rose-200'
              : 'bg-white border-slate-200 text-slate-800 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100'
              }`}
          >
            {toast.text}
          </div>,
          document.body,
        )}

      {updateAvailable && (
        <div className="fixed bottom-8 left-4 z-[120] flex items-center gap-3 px-3.5 py-2.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-zinc-900 shadow-xl text-xs">
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-900 dark:text-zinc-100">
              Update Available (v{manifest?.version ?? currentVersion})
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400">
              New features or fixes are live. Reload to stay in sync.
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openWhatsNew}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 font-medium"
            >
              What&apos;s New
            </button>
            <button
              type="button"
              onClick={reloadApp}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
            >
              <RefreshCw className="w-3 h-3" />
              Reload Now
            </button>
          </div>
        </div>
      )}

      <EnvironmentModal open={envModalOpen} onClose={() => setEnvModalOpen(false)} />
      <ImportExportModal open={importModalOpen} onClose={() => setImportModalOpen(false)} />
      <AppearanceModal open={themeModalOpen} onClose={() => setThemeModalOpen(false)} />
      <SyncModal open={syncModalOpen} onClose={() => setSyncModalOpen(false)} />
      <PersonalBackupModal open={backupModalOpen} onClose={() => setBackupModalOpen(false)} />
      <AuthModal open={!session && authModalOpen} onClose={() => setAuthModalOpen(false)} />
      <ChangePasswordModal
        open={Boolean(session) && (changePwModalOpen || needsPasswordReset || mustChangePassword)}
        isRecovery={needsPasswordReset}
        forced={Boolean(session) && mustChangePassword}
        onClose={() => {
          if (mustChangePassword) return;
          setChangePwModalOpen(false);
          clearPasswordResetFlag();
        }}
      />
      <MembersModal open={membersModalOpen} onClose={() => setMembersModalOpen(false)} />
      <WhatsNewModal
        open={whatsNewOpen}
        onClose={dismissWhatsNew}
        manifest={manifest}
        currentVersion={currentVersion}
        currentBuildId={currentBuildId}
        updateAvailable={updateAvailable}
        onReload={reloadApp}
      />
      <ConfirmDialog
        open={confirmSignOutOpen}
        title="Sign Out of Dontool - API"
        message="Are you sure you want to sign out? Any unsynced local changes in this browser cache will be cleared."
        confirmLabel="Sign Out"
        onCancel={() => setConfirmSignOutOpen(false)}
        onConfirm={async () => {
          setConfirmSignOutOpen(false);
          await signOut();
          showToast('info', 'Signed out of Dontool - API');
        }}
      />
      <ConfirmDialog
        open={confirmChangeServerOpen}
        title="Switch Dontool - API Server"
        message={`Disconnect from ${desktopHost ?? 'current server'}? Your current session and local workspace cache will be completely cleared so you start clean on the new server.`}
        confirmLabel="Clear Cache & Switch"
        onCancel={() => setConfirmChangeServerOpen(false)}
        onConfirm={() => void handleCompleteServerSwitch()}
      />
      {!desktopMode && <PwaUpdateToast />}
    </div>
  );
}
