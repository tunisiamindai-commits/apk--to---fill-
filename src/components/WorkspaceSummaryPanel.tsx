import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, FileWarning, Files, HardDrive, Lock, Package } from 'lucide-react';
import type { ApkWorkspace } from '../types/apk';
import { formatBytesArabic } from '../utils/fileAnalysis';

interface WorkspaceSummaryPanelProps {
  workspace: ApkWorkspace;
  onSelectFile: (path: string) => void;
}

export const WorkspaceSummaryPanel: React.FC<WorkspaceSummaryPanelProps> = ({
  workspace,
  onSelectFile,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const summary = useMemo(() => {
    const entries = Object.values(workspace.entries);
    const largest5 = [...entries].sort((a, b) => b.size - a.size).slice(0, 5);
    const highEntropy = entries
      .filter((e) => e.isSuspiciousEncrypted || e.entropy >= 7.0)
      .sort((a, b) => b.entropy - a.entropy)
      .slice(0, 8);

    return {
      totalFiles: entries.length,
      largest5,
      highEntropy,
    };
  }, [workspace.entries]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
            <span className="text-slate-500 dark:text-slate-400">الحزمة:</span>
            <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {workspace.manifest?.packageName || 'غير محدد'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 dark:text-slate-400">الإصدار:</span>
            <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {workspace.manifest?.versionName || '—'} ({workspace.manifest?.versionCode || '—'})
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Files className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500 dark:text-slate-400">الملفات:</span>
            <strong className="text-slate-900 dark:text-slate-100">{summary.totalFiles}</strong>
          </div>

          <div className="flex items-center gap-1.5">
            <HardDrive className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500 dark:text-slate-400">الحجم:</span>
            <strong className="text-slate-900 dark:text-slate-100">
              {formatBytesArabic(workspace.fileSize)}
            </strong>
          </div>

          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span className="text-slate-500 dark:text-slate-400">عالية الإنتروبيا:</span>
            <strong className="text-amber-700 dark:text-amber-400">{summary.highEntropy.length}</strong>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          <span>{collapsed ? 'عرض التفاصيل' : 'طي الملخص'}</span>
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      </div>

      {!collapsed && (
        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 px-4 py-3.5 md:grid-cols-2 dark:border-slate-800">
          {/* Top 5 Largest Files */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              أكبر 5 ملفات في الحزمة
            </h3>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
              {summary.largest5.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => onSelectFile(f.path)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/60"
                >
                  <span dir="ltr" className="min-w-0 truncate text-left font-mono text-slate-800 dark:text-slate-200">
                    {f.path}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-medium text-slate-500 tabular-nums dark:text-slate-400">
                    {formatBytesArabic(f.size)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* High Entropy / Possibly Encrypted or Compressed Files */}
          <div className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <FileWarning className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>ملفات ذات إنتروبيا عالية (مشفّرة أو مضغوطة محتملة)</span>
            </h3>
            {summary.highEntropy.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-950/40">
                لا توجد ملفات ذات إنتروبيا مرتفعة مشبوهة في هذه الحزمة.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
                {summary.highEntropy.slice(0, 5).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => onSelectFile(f.path)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/60"
                  >
                    <span dir="ltr" className="min-w-0 truncate text-left font-mono text-slate-800 dark:text-slate-200">
                      {f.path}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                      {f.entropy.toFixed(2)} / 8.00
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
