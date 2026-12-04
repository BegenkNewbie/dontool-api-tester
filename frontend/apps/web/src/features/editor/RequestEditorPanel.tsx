import { useEffect, useRef, useState } from 'react';
import { Braces, Copy, Eraser, Maximize2, Pencil, Plus, Redo2, Save, Send, Square, Trash2, Undo2, WrapText } from 'lucide-react';
import {
  HTTP_METHODS,
  applyResponseExtractors,
  buildVariableMap,
  detectLiteralSecrets,
  formatJsonWithComments,
  isValidTargetVarName,
  stripJsonComments,
  substituteVariables,
  type HttpMethod,
  type RequestTemplate,
  type ResponseExtractRule,
} from '@api-space/shared';
import {
  createMockTransport,
  createRedactedHistoryEntry,
  executeDirectFetch,
  executeViaLocalAgent,
  executeViaServerProxy,
  normalizeRequest,
} from '@api-space/transport';
import { executeViaDesktopGo } from '../../lib/desktopBridge.js';
import { hasWailsRuntime } from '../../lib/runtimeConfig.js';
import { KeyValueGrid } from '../../components/KeyValueGrid.js';
import { VariableInput } from '../../components/VariableInput.js';
import { JsonCodeEditor } from './JsonCodeEditor.js';
import { Modal } from '../../components/Modal.js';
import { METHOD_TEXT_CLASSES } from '../../lib/methodColors.js';
import { generateCurlCommand } from '../../lib/importExport.js';
import { SaveRequestModal } from '../modals/SaveRequestModal.js';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore, type RequestTab } from '../../stores/useWorkspaceStore.js';

interface RequestEditorPanelProps {
  tab: RequestTab;
}

type EditorSubTab = 'params' | 'headers' | 'body' | 'auth' | 'extract';

export function RequestEditorPanel({ tab }: RequestEditorPanelProps) {
  const {
    activeWorkspaceId,
    environments,
    activeEnvironmentId,
    personalOverrides,
    transportMode,
    agentPort,
    agentToken,
    updateActiveTabDraft,
    switchActiveBodyType,
    undoActiveTab,
    redoActiveTab,
    setTabExecutionState,
    saveActiveTab,
    applyExtractedVariables,
    addHistoryEntry,
    showToast,
  } = useWorkspaceStore();

  const [subTab, setSubTab] = useState<EditorSubTab>('params');
  const [wrapBody, setWrapBody] = useState(true);
  const [bodyFullscreenOpen, setBodyFullscreenOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const localFilesRef = useRef<Map<string, File>>(new Map());

  useEffect(() => {
    localFilesRef.current.clear();
  }, [activeWorkspaceId]);

  const activeEnv = environments.find((e) => e.id === activeEnvironmentId);
  const variableMap = buildVariableMap(
    activeEnv?.variables ?? [],
    activeEnvironmentId ? personalOverrides[activeEnvironmentId] ?? [] : [],
  );

  const secretWarnings = detectLiteralSecrets(tab.template);
  const urlPreview = tab.template.url.includes('{{')
    ? substituteVariables(tab.template.url, variableMap)
    : null;

  const updateTemplate = (patch: Partial<RequestTemplate>) => {
    updateActiveTabDraft({ template: { ...tab.template, ...patch } });
  };

  const handleSend = async () => {
    if (tab.isSending) {
      abortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setTabExecutionState(tab.tabId, { isSending: true, error: null });

    let normalizedUrl = tab.template.url;
    let normalizedHeaders: Array<{ key: string; value: string }> = [];

    try {
      const normalized = normalizeRequest(
        tab.method,
        tab.template,
        variableMap,
        localFilesRef.current,
      );
      normalizedUrl = normalized.url;
      normalizedHeaders = normalized.headers;

      const isDesktopGo = hasWailsRuntime();

      if (!isDesktopGo && transportMode === 'agent' && !agentToken) {
        throw Object.assign(
          new Error('Local Agent is not paired yet. Click "Local Agent" in the bottom bar to pair.'),
          { code: 'AGENT_UNPAIRED' },
        );
      }

      const proxyToken =
        !isDesktopGo && transportMode === 'proxy' ? await useAuthStore.getState().getValidToken() : null;
      const controlBaseUrl =
        ((import.meta.env.VITE_CONTROL_BASE_URL as string | undefined)?.trim() || '/api').replace(/\/$/, '');

      const executor = isDesktopGo
        ? (req: typeof normalized) => executeViaDesktopGo(req)
        : transportMode === 'mock'
          ? createMockTransport(async (req) => ({
            status: 200,
            statusText: 'OK (Mock)',
            headers: [
              { key: 'content-type', value: 'application/json' },
              { key: 'x-api-space-mock', value: 'true' },
            ],
            durationMs: 18,
            bytes: 128,
            encoding: 'utf8',
            body: JSON.stringify(
              {
                mock: true,
                method: req.method,
                url: req.url,
                headerCount: req.headers.length,
              },
              null,
              2,
            ),
            truncated: false,
          }))
          : transportMode === 'agent'
            ? (req: typeof normalized, sig?: AbortSignal) =>
              executeViaLocalAgent(
                req,
                { baseUrl: `http://127.0.0.1:${agentPort}`, token: agentToken! },
                sig,
              )
            : transportMode === 'proxy' && proxyToken
              ? (req: typeof normalized, sig?: AbortSignal) =>
                executeViaServerProxy(req, { baseUrl: controlBaseUrl, accessToken: proxyToken }, sig)
              : (req: typeof normalized, sig?: AbortSignal) => executeDirectFetch(req, sig);

      const response = await executor(normalized, controller.signal);
      setTabExecutionState(tab.tabId, { isSending: false, response, error: null });

      if (
        response.status >= 200 &&
        response.status < 300 &&
        response.encoding === 'utf8' &&
        tab.template.extractors &&
        tab.template.extractors.length > 0
      ) {
        const extracted = applyResponseExtractors(response.body, tab.template.extractors);
        if (extracted.length > 0) {
          if (activeEnvironmentId) {
            await applyExtractedVariables(activeEnvironmentId, extracted);
            const names = extracted.slice(0, 3).map((e) => e.targetVar.slice(0, 24)).join(', ');
            showToast(
              'success',
              extracted.length === 1
                ? `Saved "${extracted[0]!.targetVar.slice(0, 32)}" to Local Overrides`
                : `Saved ${extracted.length} variables to Local Overrides (${names}${extracted.length > 3 ? ', ...' : ''
                })`,
            );
          } else {
            showToast('info', 'Select an environment to save extracted variables.');
          }
        }
      }

      await addHistoryEntry(
        createRedactedHistoryEntry({
          id: `hist-${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: activeWorkspaceId,
          requestId: tab.requestId,
          requestName: tab.name,
          method: tab.method,
          url: normalizedUrl,
          requestHeaders: normalizedHeaders,
          status: response.status,
          statusText: response.statusText,
          durationMs: response.durationMs,
          bytes: response.bytes,
          errorCode: null,
        }),
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: string }).code)
          : 'CORS_OR_NETWORK';
      const message = err instanceof Error ? err.message : 'Request failed.';
      setTabExecutionState(tab.tabId, {
        isSending: false,
        error: { code, message },
      });
      await addHistoryEntry(
        createRedactedHistoryEntry({
          id: `hist-${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: activeWorkspaceId,
          requestId: tab.requestId,
          requestName: tab.name,
          method: tab.method,
          url: normalizedUrl,
          requestHeaders: normalizedHeaders,
          status: null,
          statusText: 'ERROR',
          durationMs: 0,
          bytes: 0,
          errorCode: code,
        }),
      );
    } finally {
      abortRef.current = null;
    }
  };

  const handleCopyCurl = async () => {
    const cmd = generateCurlCommand(tab.method, tab.template, true);
    await navigator.clipboard.writeText(cmd);
    showToast('info', 'Copied redacted cURL command');
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Request Name + Save + Copy cURL */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-zinc-800">
        <div className="relative flex items-center min-w-0 flex-1">
          <input
            type="text"
            value={tab.name}
            onChange={(e) => updateActiveTabDraft({ name: e.target.value })}
            aria-label="Request name"
            title="Edit request name"
            className="w-full text-xs font-medium text-slate-800 dark:text-zinc-200 bg-slate-50/70 dark:bg-zinc-950/50 border border-slate-200 dark:border-zinc-700/80 hover:border-slate-300 dark:hover:border-zinc-600 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 rounded-md pl-2.5 pr-7 py-1 min-w-0"
          />
          <Pencil className="w-3 h-3 text-slate-400 pointer-events-none absolute right-2" />
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {tab.undoStack.length > 0 && (
            <button
              type="button"
              onClick={undoActiveTab}
              title="Undo last change in this tab"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
          )}
          {tab.redoStack.length > 0 && (
            <button
              type="button"
              onClick={redoActiveTab}
              title="Redo last undone change in this tab"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <Redo2 className="w-3 h-3" />
              Redo
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyCurl}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <Copy className="w-3 h-3" />
            cURL
          </button>
          <button
            type="button"
            onClick={() => {
              if (!tab.requestId) {
                setSaveModalOpen(true);
              } else {
                saveActiveTab();
              }
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors ${tab.dirty
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40'
              : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
              }`}
          >
            <Save className="w-3 h-3" />
            Save
          </button>
        </div>
      </div>

      {/* URL Bar */}
      <div
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-3 border-b"
        style={{ borderColor: 'var(--as-border)' }}
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <select
            value={tab.method}
            onChange={(e) => updateActiveTabDraft({ method: e.target.value as HttpMethod })}
            aria-label="HTTP Method"
            className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${METHOD_TEXT_CLASSES[tab.method]}`}
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <VariableInput
            value={tab.template.url}
            onChange={(val) => updateTemplate({ url: val })}
            variables={variableMap}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="https://api.example.com/v1/resource or {{base_url}}/users"
            aria-label="Request URL"
            wrapperClassName="flex-1 rounded-md bg-white dark:bg-zinc-950"
            className="px-3 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <button
          type="button"
          onClick={handleSend}
          style={!tab.isSending ? { backgroundColor: 'var(--as-accent)' } : undefined}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg text-white transition-all duration-150 active:scale-[0.98] shrink-0 ${tab.isSending ? 'bg-rose-600 hover:bg-rose-500' : 'hover:opacity-90'
            }`}
        >
          {tab.isSending ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              Cancel
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              Send
            </>
          )}
        </button>
      </div>

      {urlPreview && (
        <div
          className="px-3 py-1 border-b text-[11px] font-mono flex items-center justify-between gap-2 truncate"
          style={{ borderColor: 'var(--as-border)' }}
        >
          {urlPreview.unresolved.length > 0 ? (
            <span className="text-rose-600 dark:text-rose-400 truncate">
              Unresolved variable(s): {urlPreview.unresolved.map((v) => `{{${v}}}`).join(', ')}
            </span>
          ) : (
            <span className="text-slate-500 dark:text-zinc-400 truncate" title={urlPreview.resolved}>
              Resolved: {urlPreview.resolved || '(empty string)'}
            </span>
          )}
        </div>
      )}

      {secretWarnings.length > 0 && (
        <div className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 text-[11px] text-amber-800 dark:text-amber-300">
          Literal secret warning: {secretWarnings[0]?.reason}
        </div>
      )}

      {/* Sub-tabs */}
      <div
        className="flex items-center gap-1 px-3 border-b text-xs font-medium overflow-x-auto"
        style={{ borderColor: 'var(--as-border)' }}
      >
        {(
          [
            ['params', `Params (${tab.template.params.filter((p) => p.enabled).length})`],
            ['headers', `Headers (${tab.template.headers.filter((h) => h.enabled).length})`],
            ['body', `Body (${tab.template.body.type})`],
            ['auth', `Auth (${tab.template.auth.type})`],
            ['extract', `Extract (${(tab.template.extractors ?? []).filter((x) => x.enabled).length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={(e) => {
              setSubTab(id);
              e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            }}
            style={
              subTab === id
                ? { borderBottomColor: 'var(--as-accent)', color: 'var(--as-accent)' }
                : undefined
            }
            className={`px-3 py-2 border-b-2 whitespace-nowrap transition-colors duration-150 ${subTab === id
              ? 'font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Sub-tab Body */}
      <div
        key={subTab}
        className={`flex-1 min-h-0 p-3 as-panel-enter ${subTab === 'body' && (tab.template.body.type === 'json' || tab.template.body.type === 'text')
          ? 'flex flex-col overflow-hidden'
          : 'overflow-y-auto'
          }`}
      >
        {subTab === 'params' && (
          <KeyValueGrid
            rows={tab.template.params}
            onChange={(params) => updateTemplate({ params })}
            variables={variableMap}
            keyPlaceholder="Query key"
            valuePlaceholder="Value"
            addLabel="Add query param"
          />
        )}

        {subTab === 'headers' && (
          <KeyValueGrid
            rows={tab.template.headers}
            onChange={(headers) => updateTemplate({ headers })}
            variables={variableMap}
            keyPlaceholder="Header name"
            valuePlaceholder="Header value"
            addLabel="Add header"
          />
        )}

        {subTab === 'body' && (
          <div
            className={
              tab.template.body.type === 'json' || tab.template.body.type === 'text'
                ? 'flex flex-col flex-1 min-h-0 gap-3'
                : 'space-y-3'
            }
          >
            <div className="@container flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 hidden @[540px]:inline shrink-0">
                  Body Type
                </label>
                <select
                  aria-label="Body Type"
                  value={tab.template.body.type}
                  onChange={(e) =>
                    switchActiveBodyType(
                      e.target.value as 'none' | 'json' | 'text' | 'urlencoded' | 'multipart',
                    )
                  }
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="none">none</option>
                  <option value="json">json</option>
                  <option value="text">text</option>
                  <option value="urlencoded">urlencoded</option>
                  <option value="multipart">multipart</option>
                </select>
              </div>

              {(tab.template.body.type === 'json' || tab.template.body.type === 'text') && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {tab.template.body.type === 'json' && (
                    <button
                      type="button"
                      title="Format JSONC"
                      aria-label="Format JSONC"
                      onClick={() => {
                        if (tab.template.body.type !== 'json') return;
                        try {
                          const formatted = formatJsonWithComments(tab.template.body.raw, 2);
                          updateTemplate({ body: { type: 'json', raw: formatted } });
                        } catch {
                          showToast('error', 'Invalid JSON — cannot format');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 @[540px]:px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <Braces className="w-3.5 h-3.5" />
                      <span className="hidden @[540px]:inline">Format</span>
                    </button>
                  )}
                  <button
                    type="button"
                    title={wrapBody ? 'Wrap: On (click to turn off)' : 'Wrap: Off (click to turn on)'}
                    aria-label={wrapBody ? 'Wrap: On' : 'Wrap: Off'}
                    onClick={() => setWrapBody((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 @[540px]:px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${wrapBody
                      ? 'border-indigo-500/50 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 @[540px]:border-slate-200 @[540px]:dark:border-zinc-800 @[540px]:bg-white @[540px]:dark:bg-zinc-900 @[540px]:text-slate-700 @[540px]:dark:text-zinc-300'
                      : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300'
                      } hover:bg-slate-100 dark:hover:bg-zinc-800`}
                  >
                    <WrapText className="w-3.5 h-3.5" />
                    <span className="hidden @[540px]:inline">{wrapBody ? 'Wrap: On' : 'Wrap: Off'}</span>
                  </button>
                  <button
                    type="button"
                    title="Clear body"
                    aria-label="Clear body"
                    onClick={() => {
                      if (tab.template.body.type === 'json') {
                        updateTemplate({ body: { type: 'json', raw: '' } });
                      } else if (tab.template.body.type === 'text') {
                        updateTemplate({
                          body: { type: 'text', raw: '', contentType: tab.template.body.contentType },
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 @[540px]:px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span className="hidden @[540px]:inline">Clear</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBodyFullscreenOpen(true)}
                    title="Open fullscreen body editor"
                    aria-label="Open fullscreen body editor"
                    className="inline-flex items-center gap-1 px-2 @[540px]:px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden @[540px]:inline">Fullscreen</span>
                  </button>
                </div>
              )}
            </div>

            {tab.template.body.type === 'none' && (
              <p className="text-xs text-slate-500 dark:text-zinc-400">This request does not have a body.</p>
            )}

            {tab.template.body.type === 'json' && (
              <JsonCodeEditor
                value={tab.template.body.raw}
                onChange={(val) => updateTemplate({ body: { type: 'json', raw: val } })}
                wrap={wrapBody}
                fillHeight
              />
            )}

            {tab.template.body.type === 'text' && (
              <textarea
                value={tab.template.body.raw}
                onChange={(e) => {
                  if (tab.template.body.type !== 'text') return;
                  updateTemplate({
                    body: { type: 'text', raw: e.target.value, contentType: tab.template.body.contentType },
                  });
                }}
                spellCheck={false}
                wrap={wrapBody ? 'soft' : 'off'}
                className={`w-full flex-1 min-h-0 resize-none p-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${wrapBody ? 'whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto'
                  }`}
              />
            )}

            {tab.template.body.type === 'urlencoded' && (
              <KeyValueGrid
                rows={tab.template.body.rows}
                onChange={(rows) => updateTemplate({ body: { type: 'urlencoded', rows } })}
                variables={variableMap}
                addLabel="Add form field"
              />
            )}

            {tab.template.body.type === 'multipart' && (
              <div className="space-y-2">
                {tab.template.body.fields.map((field) => (
                  <div key={field.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={field.enabled}
                      onChange={(e) => {
                        if (tab.template.body.type !== 'multipart') return;
                        updateTemplate({
                          body: {
                            type: 'multipart',
                            fields: tab.template.body.fields.map((f) =>
                              f.id === field.id ? { ...f, enabled: e.target.checked } : f,
                            ),
                          },
                        });
                      }}
                      aria-label={`Enable field ${field.key || 'row'}`}
                      className="rounded border-slate-300 dark:border-zinc-700 accent-indigo-600 shrink-0"
                    />
                    <input
                      type="text"
                      value={field.key}
                      onChange={(e) => {
                        if (tab.template.body.type !== 'multipart') return;
                        updateTemplate({
                          body: {
                            type: 'multipart',
                            fields: tab.template.body.fields.map((f) =>
                              f.id === field.id ? { ...f, key: e.target.value } : f,
                            ),
                          },
                        });
                      }}
                      placeholder="Field key"
                      className="w-1/3 px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                    />
                    {field.kind === 'text' ? (
                      <VariableInput
                        value={field.value}
                        onChange={(val) => {
                          if (tab.template.body.type !== 'multipart') return;
                          updateTemplate({
                            body: {
                              type: 'multipart',
                              fields: tab.template.body.fields.map((f) =>
                                f.id === field.id ? { ...f, value: val } : f,
                              ),
                            },
                          });
                        }}
                        variables={variableMap}
                        placeholder="Value"
                        wrapperClassName="flex-1 rounded bg-white dark:bg-zinc-950"
                        className="px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                      />
                    ) : (
                      <input
                        type="file"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file || tab.template.body.type !== 'multipart') return;
                          localFilesRef.current.set(field.id, file);
                          updateTemplate({
                            body: {
                              type: 'multipart',
                              fields: tab.template.body.fields.map((f) =>
                                f.id === field.id ? { ...f, fileName: file.name } : f,
                              ),
                            },
                          });
                        }}
                        className="flex-1 text-xs"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (tab.template.body.type !== 'multipart') return;
                        localFilesRef.current.delete(field.id);
                        updateTemplate({
                          body: {
                            type: 'multipart',
                            fields: tab.template.body.fields.filter((f) => f.id !== field.id),
                          },
                        });
                      }}
                      aria-label={`Delete field ${field.key || 'row'}`}
                      title="Delete row"
                      className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (tab.template.body.type !== 'multipart') return;
                      updateTemplate({
                        body: {
                          type: 'multipart',
                          fields: [
                            ...tab.template.body.fields,
                            { id: `mp-${crypto.randomUUID().slice(0, 6)}`, key: '', kind: 'text', value: '', enabled: true },
                          ],
                        },
                      });
                    }}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    + Text field
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (tab.template.body.type !== 'multipart') return;
                      updateTemplate({
                        body: {
                          type: 'multipart',
                          fields: [
                            ...tab.template.body.fields,
                            { id: `mp-${crypto.randomUUID().slice(0, 6)}`, key: 'file', kind: 'file', value: '', enabled: true },
                          ],
                        },
                      });
                    }}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    + Local file
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'auth' && (
          <div className="space-y-3 max-w-md">
            <select
              value={tab.template.auth.type}
              onChange={(e) => {
                const t = e.target.value as RequestTemplate['auth']['type'];
                if (t === 'none') updateTemplate({ auth: { type: 'none' } });
                else if (t === 'bearer') updateTemplate({ auth: { type: 'bearer', token: '{{access_token}}' } });
                else if (t === 'basic') updateTemplate({ auth: { type: 'basic', username: '', password: '{{password}}' } });
                else updateTemplate({ auth: { type: 'apiKey', key: 'X-API-Key', value: '{{api_key}}', in: 'header' } });
              }}
              className="w-full px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            >
              <option value="none">No Auth</option>
              <option value="bearer">Bearer Token</option>
              <option value="basic">Basic Auth</option>
              <option value="apiKey">API Key</option>
            </select>

            {tab.template.auth.type === 'bearer' && (
              <input
                type="text"
                value={tab.template.auth.token}
                onChange={(e) => updateTemplate({ auth: { type: 'bearer', token: e.target.value } })}
                placeholder="{{access_token}}"
                className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
              />
            )}

            {tab.template.auth.type === 'basic' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={tab.template.auth.username}
                  onChange={(e) =>
                    tab.template.auth.type === 'basic' &&
                    updateTemplate({ auth: { ...tab.template.auth, username: e.target.value } })
                  }
                  placeholder="Username"
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={tab.template.auth.password}
                  onChange={(e) =>
                    tab.template.auth.type === 'basic' &&
                    updateTemplate({ auth: { ...tab.template.auth, password: e.target.value } })
                  }
                  placeholder="{{password}}"
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                />
              </div>
            )}

            {tab.template.auth.type === 'apiKey' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={tab.template.auth.key}
                  onChange={(e) =>
                    tab.template.auth.type === 'apiKey' &&
                    updateTemplate({ auth: { ...tab.template.auth, key: e.target.value } })
                  }
                  placeholder="Header or Query Key"
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={tab.template.auth.value}
                  onChange={(e) =>
                    tab.template.auth.type === 'apiKey' &&
                    updateTemplate({ auth: { ...tab.template.auth, value: e.target.value } })
                  }
                  placeholder="{{api_key}}"
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                />
                <select
                  value={tab.template.auth.in}
                  onChange={(e) =>
                    tab.template.auth.type === 'apiKey' &&
                    updateTemplate({ auth: { ...tab.template.auth, in: e.target.value as 'header' | 'query' } })
                  }
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="header">Send in Header</option>
                  <option value="query">Send in Query Param</option>
                </select>
              </div>
            )}
          </div>
        )}

        {subTab === 'extract' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Extract values from a <code className="font-mono">2xx</code> JSON response directly into{' '}
              <strong>Local Personal Overrides</strong> for the active environment (no scripts executed).
            </p>

            {(tab.template.extractors ?? []).length > 0 && (
              <div className="border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden divide-y divide-slate-200 dark:divide-zinc-800">
                {(tab.template.extractors ?? []).map((rule) => {
                  const updateRule = (patch: Partial<ResponseExtractRule>) => {
                    updateTemplate({
                      extractors: (tab.template.extractors ?? []).map((r) =>
                        r.id === rule.id ? { ...r, ...patch } : r,
                      ),
                    });
                  };
                  return (
                    <div key={rule.id} className="flex items-center gap-2 px-2.5 py-1.5 bg-white dark:bg-zinc-900">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateRule({ enabled: e.target.checked })}
                        className="h-3.5 w-3.5 accent-indigo-600 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={rule.jsonPath}
                        onChange={(e) => updateRule({ jsonPath: e.target.value })}
                        placeholder="JSON Path (e.g. DATA.ACCESS_TOKEN)"
                        className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 rounded px-1.5 py-1"
                      />
                      <span className="text-xs text-slate-400">→</span>
                      <input
                        type="text"
                        value={rule.targetVar}
                        onChange={(e) => updateRule({ targetVar: e.target.value })}
                        placeholder="Env var (e.g. token)"
                        className={`w-2/5 min-w-0 bg-transparent text-xs font-mono placeholder:text-slate-400 focus:outline-none focus:ring-1 rounded px-1.5 py-1 ${rule.targetVar.trim() && !isValidTargetVarName(rule.targetVar)
                          ? 'text-rose-600 dark:text-rose-400 focus:ring-rose-500'
                          : 'text-slate-700 dark:text-zinc-300 focus:ring-indigo-500'
                          }`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateTemplate({
                            extractors: (tab.template.extractors ?? []).filter((r) => r.id !== rule.id),
                          })
                        }
                        aria-label="Delete extractor rule"
                        className="p-1 text-slate-400 hover:text-rose-500 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                updateTemplate({
                  extractors: [
                    ...(tab.template.extractors ?? []),
                    {
                      id: `ext-${crypto.randomUUID().slice(0, 6)}`,
                      jsonPath: '',
                      targetVar: '',
                      enabled: true,
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-400 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800/70 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add extractor rule
            </button>
          </div>
        )}
      </div>

      <SaveRequestModal
        open={saveModalOpen}
        initialName={tab.name}
        onClose={() => setSaveModalOpen(false)}
        onSave={async (colId, folderId) => {
          await saveActiveTab(colId, folderId);
        }}
      />

      <Modal
        open={bodyFullscreenOpen}
        onClose={() => setBodyFullscreenOpen(false)}
        title={`Body Editor · ${tab.name}`}
        subtitle={
          tab.template.body.type === 'json'
            ? 'JSONC supported (//, /* */, # comments preserved on Format)'
            : 'Plain text request body'
        }
        fullscreen
      >
        <div className="flex flex-col flex-1 min-h-0 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-mono uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
              {tab.template.body.type}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={tab.undoStack.length === 0}
                onClick={undoActiveTab}
                title="Undo"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 transition-colors"
              >
                <Undo2 className="w-3 h-3" />
                Undo
              </button>
              <button
                type="button"
                disabled={tab.redoStack.length === 0}
                onClick={redoActiveTab}
                title="Redo"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 transition-colors"
              >
                <Redo2 className="w-3 h-3" />
                Redo
              </button>
              {tab.template.body.type === 'json' && (
                <button
                  type="button"
                  onClick={() => {
                    if (tab.template.body.type !== 'json') return;
                    try {
                      const formatted = formatJsonWithComments(tab.template.body.raw, 2);
                      updateTemplate({ body: { type: 'json', raw: formatted } });
                    } catch {
                      showToast('error', 'Invalid JSON — cannot format');
                    }
                  }}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  Format
                </button>
              )}
              <button
                type="button"
                onClick={() => setWrapBody((v) => !v)}
                className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
              >
                {wrapBody ? 'Wrap: On' : 'Wrap: Off'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tab.template.body.type === 'json') {
                    updateTemplate({ body: { type: 'json', raw: '' } });
                  } else if (tab.template.body.type === 'text') {
                    updateTemplate({
                      body: { type: 'text', raw: '', contentType: tab.template.body.contentType },
                    });
                  }
                }}
                className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
              >
                Clear
              </button>
            </div>
          </div>

          {tab.template.body.type === 'json' && (
            <JsonCodeEditor
              value={tab.template.body.raw}
              onChange={(val) => updateTemplate({ body: { type: 'json', raw: val } })}
              wrap={wrapBody}
              fillHeight
            />
          )}

          {tab.template.body.type === 'text' && (
            <textarea
              value={tab.template.body.raw}
              onChange={(e) => {
                if (tab.template.body.type !== 'text') return;
                updateTemplate({
                  body: { type: 'text', raw: e.target.value, contentType: tab.template.body.contentType },
                });
              }}
              spellCheck={false}
              wrap={wrapBody ? 'soft' : 'off'}
              className={`w-full flex-1 min-h-0 resize-none p-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${wrapBody ? 'whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto'
                }`}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}
