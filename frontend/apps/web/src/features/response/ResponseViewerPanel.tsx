import { useEffect, useMemo, useState } from 'react';
import { Copy, Download, ExternalLink, FileDown, Search, X } from 'lucide-react';
import type { RequestTab } from '../../stores/useWorkspaceStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';
import { JsonTreeView } from './JsonTreeView.js';
import { extractTabularRows, ResponseTableView } from './ResponseTableView.js';

interface ResponseViewerPanelProps {
  tab: RequestTab;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getHeaderValue(headers: Array<{ key: string; value: string }>, name: string): string {
  const target = name.toLowerCase();
  return headers.find((h) => h.key.toLowerCase() === target)?.value ?? '';
}

function mimeToExtension(mime: string): string {
  const clean = (mime.split(';')[0] ?? '').trim().toLowerCase();
  const map: Record<string, string> = {
    'application/json': 'json',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'application/gzip': 'gz',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/xml': 'xml',
    'text/xml': 'xml',
    'text/csv': 'csv',
    'text/html': 'html',
    'text/plain': 'txt',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  };
  return map[clean] || (clean.includes('octet-stream') ? 'bin' : 'txt');
}

function extractFileName(
  headers: Array<{ key: string; value: string }>,
  contentType: string,
  status: number,
  requestUrl?: string,
): string {
  const disp = getHeaderValue(headers, 'content-disposition');
  if (disp) {
    // RFC 5987 filename*=UTF-8''...
    const starMatch = disp.match(/filename\*\s*=\s*UTF-8''([^;\s]+)/i);
    if (starMatch?.[1]) {
      try {
        return decodeURIComponent(starMatch[1]).replace(/[/\\]/g, '_');
      } catch {
        // fallback below
      }
    }
    const quotedMatch = disp.match(/filename\s*=\s*"([^"]+)"/i) ?? disp.match(/filename\s*=\s*([^;\s]+)/i);
    if (quotedMatch?.[1]) {
      return quotedMatch[1].trim().replace(/[/\\]/g, '_');
    }
  }

  const ext = mimeToExtension(contentType);

  // Fallback 2: extract filename from the request URL path (e.g. /files/avatar.png?v=1 -> avatar.png)
  if (requestUrl) {
    try {
      const cleanUrl = requestUrl.split(/[?#]/)[0] ?? '';
      const lastSeg = cleanUrl.split('/').filter(Boolean).pop();
      if (lastSeg && !lastSeg.includes('{{') && !lastSeg.includes(':')) {
        const decoded = decodeURIComponent(lastSeg).trim().replace(/[/\\]/g, '_');
        if (decoded && decoded.length <= 160) {
          if (/\.[a-z0-9]{1,8}$/i.test(decoded)) {
            return decoded;
          }
          if (ext && ext !== 'txt') {
            return `${decoded}.${ext}`;
          }
        }
      }
    } catch {
      // ignore invalid URL
    }
  }

  return `response-${status}.${ext}`;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function ResponseViewerPanel({ tab }: ResponseViewerPanelProps) {
  const { showToast } = useWorkspaceStore();
  const [view, setView] = useState<'pretty' | 'table' | 'raw' | 'headers'>('pretty');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setSearchQuery('');
    setView((prev) => (prev === 'table' ? 'pretty' : prev));
  }, [tab.tabId]);

  const res = tab.response;

  const contentType = useMemo(() => {
    if (!res) return '';
    return (getHeaderValue(res.headers, 'content-type').split(';')[0] ?? '').trim().toLowerCase();
  }, [res]);

  const fileName = useMemo(() => {
    if (!res) return 'response.txt';
    return extractFileName(res.headers, contentType, res.status, tab.template.url);
  }, [res, contentType, tab.template.url]);

  const [binaryBlobUrl, setBinaryBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!res || res.encoding !== 'base64') {
      setBinaryBlobUrl(null);
      return;
    }
    try {
      const bytes = base64ToUint8Array(res.body);
      const blob = new Blob([bytes], { type: contentType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      setBinaryBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      setBinaryBlobUrl(null);
      return;
    }
  }, [res, contentType]);

  const parsedJson = useMemo(() => {
    if (!res || res.encoding === 'base64') return null;
    if (res.body.length > 512 * 1024) return null;
    try {
      return JSON.parse(res.body) as unknown;
    } catch {
      return null;
    }
  }, [res]);

  const hasTableData = useMemo(() => Boolean(extractTabularRows(parsedJson)), [parsedJson]);

  const prettyBody = useMemo(() => {
    if (!res || res.encoding === 'base64') return '';
    if (parsedJson !== null) return JSON.stringify(parsedJson, null, 2);
    return res.body;
  }, [res, parsedJson]);

  const handleCopyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    showToast('info', 'Copied to clipboard');
  };

  const handleCopy = async () => {
    if (!res) return;
    if (view === 'headers') {
      const text = res.headers.map((h) => `${h.key}: ${h.value}`).join('\n');
      await navigator.clipboard.writeText(text);
      showToast('info', 'Response headers copied to clipboard');
      return;
    }
    await navigator.clipboard.writeText(view === 'pretty' ? prettyBody : res.body);
    showToast('info', 'Response copied to clipboard');
  };

  const handleDownload = () => {
    if (!res) return;
    const blob =
      res.encoding === 'base64'
        ? new Blob([base64ToUint8Array(res.body)], { type: contentType || 'application/octet-stream' })
        : new Blob([res.body], { type: contentType ? `${contentType};charset=utf-8` : 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (tab.isSending) {
    return (
      <div className="p-4 space-y-2.5 animate-pulse">
        <div className="h-4 w-48 rounded bg-slate-200 dark:bg-zinc-800" />
        <div className="h-24 w-full rounded bg-slate-100 dark:bg-zinc-900" />
      </div>
    );
  }

  if (tab.error) {
    const isNetworkOrCors = tab.error.code === 'CORS_OR_NETWORK';
    return (
      <div className="p-4 as-panel-enter">
        <div className="p-4 rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-rose-800 dark:text-rose-200">
              {isNetworkOrCors ? 'Connection or CORS Error' : 'Request Failed'}
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-medium bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">
              {tab.error.code}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-rose-800/90 dark:text-rose-200/90">
            {tab.error.message}
          </p>
        </div>
      </div>
    );
  }

  if (!res) {
    return (
      <div className="h-full flex items-center justify-center p-6 text-xs text-slate-400 dark:text-zinc-500">
        Send a request (Ctrl+Enter) to inspect status, headers, and response body.
      </div>
    );
  }

  const isOk = res.status >= 200 && res.status < 300;
  const isErr = res.status >= 400;
  const isImage = res.encoding === 'base64' && contentType.startsWith('image/');
  const isPdf = res.encoding === 'base64' && contentType === 'application/pdf';
  const isAudio = res.encoding === 'base64' && contentType.startsWith('audio/');
  const isVideo = res.encoding === 'base64' && contentType.startsWith('video/');

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Status Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/40">
        <div className="flex items-center gap-3 text-xs font-mono">
          <span
            className={`font-semibold ${isOk
              ? 'text-emerald-600 dark:text-emerald-400'
              : isErr
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
              }`}
          >
            {res.status} {res.statusText}
          </span>
          <span className="text-slate-500 dark:text-zinc-400">{res.durationMs} ms</span>
          <span className="text-slate-500 dark:text-zinc-400">{formatBytes(res.bytes)}</span>
          {res.truncated && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px]">
              Truncated (size limit)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {res.encoding !== 'base64' || view === 'headers' ? (
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <Copy className="w-3 h-3" />
              Copy
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
          >
            <Download className="w-3 h-3" />
            Save
          </button>
        </div>
      </div>

      {/* View Switcher & In-Response Search */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 border-b border-slate-200 dark:border-zinc-800 text-xs font-medium">
        <div className="flex items-center gap-1">
          {(
            [
              ['pretty', res.encoding === 'base64' ? 'Preview' : 'Pretty'],
              ...(hasTableData ? [['table', 'Table'] as const] : []),
              ...(res.encoding !== 'base64' ? [['raw', 'Raw'] as const] : []),
              ['headers', `Headers (${res.headers.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`px-3 py-1.5 border-b-2 transition-colors ${view === id
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
                }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(view === 'pretty' || view === 'table') && res.encoding !== 'base64' && (
          <div className="relative flex items-center py-1">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter response..."
              className="pl-6 pr-6 py-0.5 text-[11px] w-36 sm:w-44 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {view === 'headers' ? (
          <div className="flex-1 overflow-auto p-3">
            <div className="border border-slate-200 dark:border-zinc-800 rounded-lg divide-y divide-slate-200 dark:divide-zinc-800 text-xs font-mono">
              {res.headers.map((h, i) => (
                <div key={`${h.key}-${i}`} className="flex gap-3 px-3 py-1.5">
                  <span className="w-1/3 shrink-0 font-semibold text-slate-700 dark:text-zinc-300 break-all">
                    {h.key}
                  </span>
                  <span className="flex-1 text-slate-600 dark:text-zinc-400 break-all">{h.value}</span>
                </div>
              ))}
            </div>
          </div>
        ) : res.encoding === 'base64' ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-auto p-3 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900/60 text-xs">
              <div className="min-w-0">
                <div className="font-mono font-semibold text-slate-800 dark:text-zinc-100 truncate">
                  {fileName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                  {contentType || 'application/octet-stream'} · {formatBytes(res.bytes)}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {binaryBlobUrl && (isImage || isPdf) && (
                  <a
                    href={binaryBlobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Tab
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download File
                </button>
              </div>
            </div>

            {isImage && binaryBlobUrl ? (
              <div className="flex-1 min-h-48 flex items-center justify-center p-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100/70 dark:bg-zinc-950/70 overflow-auto">
                <img
                  src={binaryBlobUrl}
                  alt={fileName}
                  className="max-w-full max-h-full object-contain rounded shadow-sm"
                />
              </div>
            ) : isPdf && binaryBlobUrl ? (
              <iframe
                src={binaryBlobUrl}
                title={fileName}
                className="flex-1 min-h-96 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white"
              />
            ) : isAudio && binaryBlobUrl ? (
              <div className="p-6 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/50 flex justify-center">
                <audio controls src={binaryBlobUrl} className="w-full max-w-md" />
              </div>
            ) : isVideo && binaryBlobUrl ? (
              <div className="flex-1 min-h-64 flex items-center justify-center p-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-black overflow-hidden">
                <video controls src={binaryBlobUrl} className="max-w-full max-h-full rounded" />
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-center text-xs text-slate-500 dark:text-zinc-400">
                <FileDown className="w-8 h-8 text-indigo-500/80" />
                <div className="font-medium text-slate-700 dark:text-zinc-200">
                  Binary file ready to download
                </div>
                <div>
                  Click <strong>Download File</strong> above to save <code>{fileName}</code>.
                </div>
              </div>
            )}
          </div>
        ) : view === 'table' && parsedJson !== null ? (
          <ResponseTableView data={parsedJson} searchQuery={searchQuery} />
        ) : view === 'pretty' && parsedJson !== null ? (
          <JsonTreeView data={parsedJson} searchQuery={searchQuery} onCopyValue={handleCopyText} />
        ) : (
          <div className="flex-1 overflow-auto p-3">
            <pre className="text-xs font-mono text-slate-800 dark:text-zinc-200 whitespace-pre-wrap break-words select-text">
              {view === 'pretty' ? prettyBody : res.body}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
