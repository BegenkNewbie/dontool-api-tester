import { useEffect, useState } from 'react';
import { CheckSquare, CloudUpload, Copy, KeyRound, MoreHorizontal, Search, Shield, Trash2, UserPlus, Users } from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { InlineSpinner, SkeletonRow } from '../../components/LoadingIndicators.js';
import { Modal } from '../../components/Modal.js';
import { ProvisionResultsPanel, type WorkspaceProvisionSummary } from './ProvisionResultsPanel.js';
import {
  controlApi,
  type RemoteInvitationDto,
  type RemoteMemberDto,
} from '../../lib/controlClient.js';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface MembersModalProps {
  open: boolean;
  onClose: () => void;
}

export function MembersModal({ open, onClose }: MembersModalProps) {
  if (!open) return null;
  return <MembersModalContent onClose={onClose} />;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function MembersModalContent({ onClose }: { onClose: () => void }) {
  const { activeWorkspaceId, workspaces, promoteLocalWorkspaceToRemoteId, showToast } = useWorkspaceStore();
  const { session, remoteWorkspaces, getValidToken, bootstrapRemote } = useAuthStore();
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
  const isRemoteLinked =
    UUID_REGEX.test(activeWorkspaceId) &&
    (remoteWorkspaces.length === 0 || remoteWorkspaces.some((w) => w.id === activeWorkspaceId));

  const [members, setMembers] = useState<RemoteMemberDto[]>([]);
  const [invitations, setInvitations] = useState<RemoteInvitationDto[]>([]);
  const [inviteResults, setInviteResults] = useState<
    Array<{
      email: string;
      emailStatus: 'sent' | 'failed' | 'already_member';
      fallbackLink?: string;
      emailError?: string;
    }>
  >([]);
  const [emailsInput, setEmailsInput] = useState('');
  const [inviteRole, setInviteRole] = useState<'owner' | 'editor' | 'viewer'>('editor');
  const [loading, setLoading] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'owner' | 'editor' | 'viewer'>('all');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkActionsOpen, setBulkActionsOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'remove'; userIds: string[]; label?: string }
    | { type: 'reset-password'; userIds: string[]; label?: string }
    | { type: 'change-role'; userIds: string[]; role: 'owner' | 'editor' | 'viewer'; label?: string }
    | { type: 'revoke-invite'; inviteId: string; email: string }
    | null
  >(null);
  const [tempPasswordSummary, setTempPasswordSummary] = useState<WorkspaceProvisionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isOwner = Boolean(session?.user.isAdmin) || members.some((m) => m.isSelf && m.role === 'owner');
  const filteredMembers = members.filter((m) => {
    if (roleFilter !== 'all' && m.role !== roleFilter) return false;
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.displayName.toLowerCase().includes(q) ||
      (m.emailMasked && m.emailMasked.toLowerCase().includes(q))
    );
  });
  const selectableMembers = filteredMembers.filter((m) => !m.isSelf);
  const selectedUserIds = members
    .filter((m) => !m.isSelf && selectedIds[m.userId])
    .map((m) => m.userId);

  const loadData = async () => {
    const token = await getValidToken();
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const mRes = await controlApi.listMembers(token, activeWorkspaceId);
      setMembers(mRes.members);
      if (Boolean(session?.user.isAdmin) || mRes.members.some((m) => m.isSelf && m.role === 'owner')) {
        const iRes = await controlApi.listInvitations(token, activeWorkspaceId);
        setInvitations(iRes.invitations);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace members');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (session && isRemoteLinked) loadData();
  }, [activeWorkspaceId, session?.user.id, isRemoteLinked]);

  const handlePublishToCloud = async () => {
    const token = await getValidToken();
    if (!token || !activeWs) return;
    setLoading(true);
    setError(null);
    try {
      const { workspace } = await controlApi.createWorkspace(token, activeWs.name);
      await promoteLocalWorkspaceToRemoteId(activeWs.id, workspace);
      await bootstrapRemote();
      showToast('success', `Published "${workspace.name}" to Dontool - API Cloud. You can now invite members & sync.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish organization to cloud');
    } finally {
      setLoading(false);
    }
  };

  const handleResetTempPasswords = async (userIds: string[]) => {
    if (userIds.length === 0) return;
    const token = await getValidToken();
    if (!token) return;
    setBulkBusy(true);
    setError(null);
    try {
      const allResults: WorkspaceProvisionSummary['results'] = [];
      for (let i = 0; i < userIds.length; i += 10) {
        const chunk = userIds.slice(i, i + 10);
        const res = await controlApi.resetMembersTempPasswords(token, activeWorkspaceId, chunk);
        allResults.push(...res.results);
      }
      setTempPasswordSummary({
        workspaceId: activeWorkspaceId,
        workspaceName: activeWs?.name ?? 'Workspace',
        results: allResults,
      });
      setSelectedIds({});
      showToast('success', `Generated temporary password for ${allResults.length} member(s)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset temporary passwords');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkSetRole = async (userIds: string[], role: 'owner' | 'editor' | 'viewer') => {
    if (userIds.length === 0) return;
    const token = await getValidToken();
    if (!token) return;
    setBulkBusy(true);
    setError(null);
    try {
      if (userIds.length === 1) {
        await controlApi.updateMemberRole(token, activeWorkspaceId, userIds[0]!, role);
      } else {
        await controlApi.bulkUpdateMembers(token, activeWorkspaceId, {
          action: 'set-role',
          userIds,
          role,
        });
      }
      setSelectedIds({});
      setSelectMode(false);
      await loadData();
      showToast('success', `Updated ${userIds.length} member(s) to ${role}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update roles');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCreateInvites = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = emailsInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (emails.length === 0) return;

    const token = await getValidToken();
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await controlApi.createInvitations(token, activeWorkspaceId, emails, inviteRole);
      const mapped = res.invitations.map((inv) => ({
        email: inv.email,
        emailStatus: inv.emailStatus,
        fallbackLink:
          inv.emailStatus === 'failed' && inv.token
            ? `${window.location.origin}/?invite=${encodeURIComponent(inv.token)}`
            : undefined,
        emailError: inv.emailError,
      }));
      setInviteResults(mapped);
      setEmailsInput('');
      await loadData();
      const sentCount = mapped.filter((r) => r.emailStatus === 'sent').length;
      const failedCount = mapped.filter((r) => r.emailStatus === 'failed').length;
      if (failedCount > 0) {
        showToast('info', `Sent ${sentCount} invite(s), ${failedCount} failed (manual copy link available)`);
      } else if (sentCount > 0) {
        showToast('success', `Invitation email sent to ${sentCount} developer(s)`);
      } else {
        showToast('info', 'All entered emails are already members of this organization');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invitations');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Organization Members: ${activeWs?.name ?? 'Workspace'}`}
      subtitle="Invite developers using one-time links (valid 72h). Email matches on verified Dontool - API account."
      maxWidthClass="max-w-2xl"
    >
      {!session ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
          Sign in to Dontool - API Cloud first to manage team members and invite links.
        </div>
      ) : !isRemoteLinked ? (
        <div className="space-y-4 text-xs">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 space-y-2">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Local-Only Organization ({activeWs?.name})
            </div>
            <p className="text-amber-800 dark:text-amber-300">
              This workspace was created or imported locally before connecting to Dontool - API Cloud. Publish it to Dontool - API Cloud first so you can invite developers and sync changes.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handlePublishToCloud}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              {loading ? <InlineSpinner /> : <CloudUpload className="w-3.5 h-3.5" />}
              {loading ? 'Publishing...' : 'Publish Organization to Cloud'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-xs">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Invite form (Owner only or shown cleanly) */}
          {isOwner && (
            <form
              onSubmit={handleCreateInvites}
              className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-2.5"
            >
              <div className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                <UserPlus className="w-3.5 h-3.5 text-indigo-500" />
                Invite Developers (Single or Bulk Emails)
              </div>
              <textarea
                rows={2}
                value={emailsInput}
                onChange={(e) => setEmailsInput(e.target.value)}
                placeholder="rina@company.com, budi@company.com (pisahkan koma, spasi, atau baris baru)"
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <div className="flex items-center justify-between gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'owner' | 'editor' | 'viewer')}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                >
                  <option value="owner">Owner (Full admin)</option>
                  <option value="editor">Editor (Can edit &amp; sync)</option>
                  <option value="viewer">Viewer (Read &amp; run only)</option>
                </select>
                <button
                  type="submit"
                  disabled={loading || !emailsInput.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40"
                >
                  {loading && <InlineSpinner />}
                  {loading ? 'Sending...' : 'Send Invitation(s)'}
                </button>
              </div>
            </form>
          )}

          {inviteResults.length > 0 && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-zinc-200">
                Invitation Delivery Status
              </div>
              {inviteResults.map((item) => (
                <div key={item.email} className="flex items-center justify-between gap-2 py-0.5">
                  <div className="min-w-0">
                    <span className="truncate font-mono text-[11px] text-slate-700 dark:text-zinc-300">
                      {item.email}
                    </span>
                    {item.emailError && (
                      <div className="text-[10px] text-rose-600 dark:text-rose-400">{item.emailError}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.emailStatus === 'sent' ? (
                      <span className="px-2 py-0.5 rounded font-medium text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        Sent
                      </span>
                    ) : item.emailStatus === 'already_member' ? (
                      <span className="px-2 py-0.5 rounded font-medium text-[10px] bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                        Already member
                      </span>
                    ) : (
                      <>
                        <span className="px-2 py-0.5 rounded font-medium text-[10px] bg-rose-500/15 text-rose-700 dark:text-rose-300">
                          Email failed
                        </span>
                        {item.fallbackLink && (
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(item.fallbackLink!);
                              showToast('info', `Copied invite link for ${item.email}`);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-white dark:bg-zinc-900 text-rose-700 dark:text-rose-300"
                          >
                            <Copy className="w-3 h-3" />
                            Copy Link
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tempPasswordSummary && (
            <ProvisionResultsPanel
              summaries={[tempPasswordSummary]}
              onDone={() => setTempPasswordSummary(null)}
            />
          )}

          {/* Active Members */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Members ({members.length})
              </div>
              {isOwner && selectableMembers.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  {!selectMode ? (
                    <button
                      type="button"
                      onClick={() => setSelectMode(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      Select
                    </button>
                  ) : (
                    <>
                      <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-zinc-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800/60">
                        <input
                          type="checkbox"
                          checked={selectedUserIds.length > 0 && selectedUserIds.length === selectableMembers.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const all: Record<string, boolean> = {};
                              selectableMembers.forEach((m) => {
                                all[m.userId] = true;
                              });
                              setSelectedIds(all);
                            } else {
                              setSelectedIds({});
                            }
                          }}
                          className="h-3.5 w-3.5 accent-indigo-600"
                        />
                        <span className="text-slate-700 dark:text-zinc-200">
                          All ({selectableMembers.length})
                        </span>
                      </label>
                      <button
                        type="button"
                        disabled={selectedUserIds.length === 0 || bulkBusy}
                        onClick={() => setBulkActionsOpen(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-medium disabled:opacity-40 transition-colors"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                        Actions ({selectedUserIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectMode(false);
                          setSelectedIds({});
                        }}
                        className="px-2 py-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                      >
                        Done
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {members.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-44">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search member name or email..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-800 dark:text-zinc-200 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <select
                  aria-label="Filter role"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value as 'all' | 'owner' | 'editor' | 'viewer')}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="all">All Roles</option>
                  <option value="owner">Owner</option>
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
              </div>
            )}

            <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800">
              {members.length === 0 ? (
                loading ? (
                  <div className="p-2.5 space-y-2">
                    <SkeletonRow lines={2} />
                    <SkeletonRow lines={2} />
                  </div>
                ) : (
                  <div className="p-4 text-center text-slate-400">
                    No remote members loaded (sync workspace first or check connection).
                  </div>
                )
              ) : filteredMembers.length === 0 ? (
                <div className="p-4 text-center text-slate-400">
                  No members match your search or role filter.
                </div>
              ) : (
                filteredMembers.map((m) => (
                  <div key={m.userId} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div
                      onClick={() => {
                        if (selectMode && isOwner && !m.isSelf) {
                          setSelectedIds((prev) => ({ ...prev, [m.userId]: !prev[m.userId] }));
                        }
                      }}
                      className={`flex items-center gap-2.5 min-w-0 flex-1 ${
                        selectMode && isOwner && !m.isSelf ? 'cursor-pointer' : ''
                      }`}
                    >
                      {selectMode && isOwner && !m.isSelf && (
                        <input
                          type="checkbox"
                          checked={Boolean(selectedIds[m.userId])}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({ ...prev, [m.userId]: e.target.checked }))
                          }
                          onClick={(e) => e.stopPropagation()}
                          className="h-3.5 w-3.5 accent-indigo-600 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-zinc-200 truncate">
                          {m.displayName} {m.isSelf ? '(You)' : ''}
                        </div>
                        {m.emailMasked && (
                          <div className="text-[11px] text-slate-400">{m.emailMasked}</div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isOwner && !m.isSelf ? (
                        <>
                          <select
                            value={m.role}
                            disabled={bulkBusy}
                            onChange={(e) => {
                              const nextRole = e.target.value as 'owner' | 'editor' | 'viewer';
                              if (nextRole === m.role) return;
                              setConfirmAction({
                                type: 'change-role',
                                userIds: [m.userId],
                                role: nextRole,
                                label: m.displayName,
                              });
                            }}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] disabled:opacity-50"
                          >
                            <option value="owner">Owner</option>
                            <option value="editor">Editor</option>
                            <option value="viewer">Viewer</option>
                          </select>
                          <button
                            type="button"
                            disabled={bulkBusy}
                            onClick={() =>
                              setConfirmAction({
                                type: 'reset-password',
                                userIds: [m.userId],
                                label: m.displayName,
                              })
                            }
                            className="p-1 rounded text-slate-400 hover:text-indigo-600 disabled:opacity-50"
                            title="Reset temporary password"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={bulkBusy}
                            onClick={() =>
                              setConfirmAction({
                                type: 'remove',
                                userIds: [m.userId],
                                label: m.displayName,
                              })
                            }
                            className="p-1 rounded text-slate-400 hover:text-rose-600 disabled:opacity-50"
                            title="Remove member"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="px-2 py-0.5 rounded font-mono text-[10px] uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                          {m.role}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {isOwner && invitations.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-zinc-300">
                Pending Invitations ({invitations.length})
              </div>
              <div className="max-h-32 overflow-y-auto border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800">
                {invitations.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between px-3 py-1.5">
                    <span className="text-slate-700 dark:text-zinc-300">
                      {inv.email} ({inv.role})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          type: 'revoke-invite',
                          inviteId: inv.id,
                          email: inv.email,
                        })
                      }
                      className="text-[11px] text-rose-600 hover:underline"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <Modal
        open={bulkActionsOpen}
        onClose={() => setBulkActionsOpen(false)}
        title={`Bulk Actions (${selectedUserIds.length} selected)`}
        subtitle="Choose an action for the selected members."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              Change Role
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setBulkActionsOpen(false);
                  setConfirmAction({ type: 'change-role', userIds: selectedUserIds, role: 'editor' });
                }}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800 font-medium text-slate-800 dark:text-zinc-200 transition-colors"
              >
                Set as Editor
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setBulkActionsOpen(false);
                  setConfirmAction({ type: 'change-role', userIds: selectedUserIds, role: 'viewer' });
                }}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800 font-medium text-slate-800 dark:text-zinc-200 transition-colors"
              >
                Set as Viewer
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 space-y-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => {
                setBulkActionsOpen(false);
                setConfirmAction({ type: 'reset-password', userIds: selectedUserIds });
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Reset Temporary Password
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => {
                setBulkActionsOpen(false);
                setConfirmAction({ type: 'remove', userIds: selectedUserIds });
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-medium transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove Selected Members
            </button>
          </div>
        </div>
      </Modal>

      {confirmAction && (
        <ConfirmDialog
          open
          title={
            confirmAction.type === 'remove'
              ? confirmAction.label
                ? `Remove ${confirmAction.label}?`
                : `Remove ${confirmAction.userIds.length} member(s)?`
              : confirmAction.type === 'reset-password'
                ? confirmAction.label
                  ? `Reset password for ${confirmAction.label}?`
                  : `Reset password for ${confirmAction.userIds.length} member(s)?`
                : confirmAction.type === 'change-role'
                  ? confirmAction.label
                    ? `Change ${confirmAction.label} to ${confirmAction.role}?`
                    : `Set ${confirmAction.userIds.length} member(s) to ${confirmAction.role}?`
                  : `Revoke invitation for ${confirmAction.email}?`
          }
          message={
            confirmAction.type === 'remove'
              ? 'Selected member(s) will lose access to this shared workspace on Dontool - API Cloud.'
              : confirmAction.type === 'reset-password'
                ? 'This will generate new temporary password(s) and require password change on next login.'
                : confirmAction.type === 'change-role'
                  ? `Selected member(s) will have ${confirmAction.role} permissions in this workspace.`
                  : 'The invite link will immediately stop working.'
          }
          confirmLabel={
            confirmAction.type === 'remove'
              ? 'Remove'
              : confirmAction.type === 'reset-password'
                ? 'Reset Password'
                : confirmAction.type === 'change-role'
                  ? 'Update Role'
                  : 'Revoke'
          }
          confirmVariant={
            confirmAction.type === 'remove' || confirmAction.type === 'revoke-invite'
              ? 'danger'
              : 'primary'
          }
          onCancel={() => setConfirmAction(null)}
          onConfirm={async () => {
            const action = confirmAction;
            setConfirmAction(null);
            if (action.type === 'reset-password') {
              await handleResetTempPasswords(action.userIds);
              setSelectMode(false);
              return;
            }
            if (action.type === 'change-role') {
              await handleBulkSetRole(action.userIds, action.role);
              return;
            }
            const token = await getValidToken();
            if (!token) return;
            setBulkBusy(true);
            setError(null);
            try {
              if (action.type === 'revoke-invite') {
                await controlApi.revokeInvitation(token, activeWorkspaceId, action.inviteId);
                await loadData();
                showToast('info', `Revoked invitation for ${action.email}`);
              } else {
                await controlApi.bulkUpdateMembers(token, activeWorkspaceId, {
                  action: 'remove',
                  userIds: action.userIds,
                });
                setSelectedIds({});
                setSelectMode(false);
                await loadData();
                showToast('info', `Removed ${action.userIds.length} member(s)`);
              }
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Action failed');
            } finally {
              setBulkBusy(false);
            }
          }}
        />
      )}
    </Modal>
  );
}
