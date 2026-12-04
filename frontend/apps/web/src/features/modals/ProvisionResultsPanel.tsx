import { useState } from 'react';
import { Check, Copy, Download, RefreshCw, Users } from 'lucide-react';
import type { ProvisionMemberResultDto } from '../../lib/controlClient.js';

export interface WorkspaceProvisionSummary {
  workspaceId: string;
  workspaceName: string;
  results: ProvisionMemberResultDto[];
}

interface ProvisionResultsPanelProps {
  summaries: WorkspaceProvisionSummary[];
  retrying?: boolean;
  onRetryFailed?: () => void;
  onDone: () => void;
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function ProvisionResultsPanel({
  summaries,
  retrying = false,
  onRetryFailed,
  onDone,
}: ProvisionResultsPanelProps) {
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);

  const flatRows = summaries.flatMap((s) =>
    s.results.map((r) => ({ workspaceName: s.workspaceName, ...r })),
  );
  const newCount = flatRows.filter((r) => r.status === 'NEW_ACCOUNT').length;
  const existingCount = flatRows.filter((r) => r.status === 'EXISTING_ACCOUNT').length;
  const alreadyCount = flatRows.filter((r) => r.status === 'ALREADY_MEMBER').length;
  const failedCount = flatRows.filter((r) => r.status === 'FAILED').length;

  const handleDownloadExcel = () => {
    const headers = ['Workspace', 'Email', 'Display Name', 'Role', 'Status', 'Temporary Password', 'Note / Error'];
    const headerRow = `<Row>${headers
      .map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
      .join('')}</Row>`;
    const dataRows = flatRows
      .map((r) => {
        const cols = [
          r.workspaceName,
          r.email,
          r.displayName,
          r.role,
          r.status,
          r.temporaryPassword ?? '',
          r.error ?? '',
        ];
        return `<Row>${cols
          .map((c) => `<Cell><Data ss:Type="String">${escapeXml(c)}</Data></Cell>`)
          .join('')}</Row>`;
      })
      .join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr"><Font ss:Bold="1"/></Style>
 </Styles>
 <Worksheet ss:Name="Provisioned Members">
  <Table>${headerRow}${dataRows}</Table>
 </Worksheet>
</Workbook>`;

    const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `api-space-provisioned-members-${new Date().toISOString().slice(0, 10)}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyPassword = async (email: string, pw: string) => {
    await navigator.clipboard.writeText(pw).catch(() => {});
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail((cur) => (cur === email ? null : cur)), 1800);
  };

  return (
    <div className="p-3.5 rounded-lg border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
          <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <span>Members Provisioned ({flatRows.length})</span>
        </div>
        <div className="flex items-center gap-2">
          {failedCount > 0 && onRetryFailed && (
            <button
              type="button"
              disabled={retrying}
              onClick={onRetryFailed}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-medium disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              {retrying ? 'Retrying...' : `Retry Failed (${failedCount})`}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadExcel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Download Excel (.xls)
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-600 dark:text-zinc-400">
        {newCount} new account(s) (forced password change on first login) · {existingCount} existing user(s) added ·{' '}
        {alreadyCount} already member(s){failedCount > 0 ? ` · ${failedCount} failed` : ''}.
        Download the Excel file now and share each temporary password privately with the respective developer.
      </p>

      <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/70 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-md bg-white dark:bg-zinc-900">
        {flatRows.map((row) => (
          <div key={`${row.workspaceName}:${row.email}`} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-medium text-slate-800 dark:text-zinc-200 truncate">{row.email}</span>
                <span className="px-1 py-0.2 rounded font-mono text-[10px] border border-slate-200 dark:border-zinc-700 text-slate-500 shrink-0">
                  {row.role}
                </span>
                <span
                  className={`px-1 py-0.2 rounded font-mono text-[10px] shrink-0 ${
                    row.status === 'NEW_ACCOUNT'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : row.status === 'FAILED'
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  {row.status}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 truncate">
                {row.workspaceName}
                {row.error ? ` · ${row.error}` : ''}
              </div>
            </div>
            {row.temporaryPassword && (
              <button
                type="button"
                onClick={() => handleCopyPassword(row.email, row.temporaryPassword!)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-zinc-700 font-mono text-[10px] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
                title="Copy temporary password"
              >
                {copiedEmail === row.email ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    {row.temporaryPassword}
                  </>
                )}
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onDone}
          className="px-3.5 py-1.5 rounded-md bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium hover:opacity-90"
        >
          Done
        </button>
      </div>
    </div>
  );
}
