import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Code2, Copy, Check, Database, Search } from 'lucide-react';
import type { ParsedArscTable } from '../types/apk';

interface ArscResourcesPanelProps {
  arscTable: ParsedArscTable | null;
}

const PAGE_SIZE = 100;

export const ArscResourcesPanel: React.FC<ArscResourcesPanelProps> = ({ arscTable }) => {
  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'table' | 'strings_xml'>('table');
  const [page, setPage] = useState(0);
  const [copiedXml, setCopiedXml] = useState(false);

  const filtered = useMemo(() => {
    if (!arscTable) return [];
    const q = query.trim().toLowerCase();
    return arscTable.resources.filter((res) => {
      if (selectedType !== 'all' && res.typeName !== selectedType) return false;
      if (!q) return true;
      return (
        res.keyName.toLowerCase().includes(q) ||
        res.value.toLowerCase().includes(q) ||
        res.idHex.toLowerCase().includes(q)
      );
    });
  }, [arscTable, query, selectedType]);

  if (!arscTable) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          لا يوجد ملف resources.arsc قابل للفك داخل هذه الحزمة.
        </p>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(arscTable.stringsXmlPreview);
      setCopiedXml(true);
      setTimeout(() => setCopiedXml(false), 1500);
    } catch {
      // ignore clipboard failure
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              جدول الموارد (resources.arsc)
            </span>
            <span className="mx-2 text-slate-400">·</span>
            <span>{arscTable.totalEntries} مورد</span>
            <span className="mx-2 text-slate-400">·</span>
            <span dir="ltr" className="font-mono">
              {arscTable.packageNames.join(', ')}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'table'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            جدول الموارد
          </button>
          <button
            type="button"
            onClick={() => setViewMode('strings_xml')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'strings_xml'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>ملف strings.xml المستخرج</span>
          </button>
        </div>
      </div>

      {viewMode === 'strings_xml' ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              إعادة بناء النصوص بصيغة res/values/strings.xml
            </span>
            <button
              type="button"
              onClick={() => void handleCopyXml()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copiedXml ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedXml ? 'تم النسخ' : 'نسخ XML'}</span>
            </button>
          </div>
          <pre
            dir="ltr"
            className="max-h-[540px] overflow-auto p-4 text-left font-mono text-xs leading-6 text-slate-800 dark:text-slate-200"
          >
            {arscTable.stringsXmlPreview}
          </pre>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
                placeholder="ابحث باسم المورد أو القيمة أو المعرف 0x7f..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => {
                  setSelectedType('all');
                  setPage(0);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                  selectedType === 'all'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                الكل
              </button>
              {arscTable.types.slice(0, 12).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setSelectedType(t);
                    setPage(0);
                  }}
                  dir="ltr"
                  className={`rounded-lg px-2.5 py-1 font-mono text-xs font-medium whitespace-nowrap shrink-0 ${
                    selectedType === t
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">المعرّف</th>
                    <th className="px-4 py-2.5 font-medium">النوع</th>
                    <th className="px-4 py-2.5 font-medium">الاسم (Key)</th>
                    <th className="px-4 py-2.5 font-medium">التكوين</th>
                    <th className="px-4 py-2.5 font-medium">القيمة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        لا توجد موارد مطابقة للبحث.
                      </td>
                    </tr>
                  ) : (
                    pageItems.map((res, idx) => (
                      <tr key={`${res.idHex}-${res.configLabel}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                          {res.idHex}
                        </td>
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-[11px] font-medium text-teal-700 dark:text-teal-300">
                          {res.typeName}
                        </td>
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-slate-900 dark:text-slate-100">
                          {res.keyName}
                        </td>
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-[11px] text-slate-500">
                          {res.configLabel}
                        </td>
                        <td className="max-w-md break-all px-4 py-2 text-slate-800 dark:text-slate-200">
                          <div className="flex items-center gap-2">
                            {res.dataTypeLabel === 'لون (Color)' && /^#[0-9A-F]{8}$/i.test(res.value) && (
                              <span
                                className="inline-block h-3.5 w-3.5 shrink-0 rounded border border-slate-300"
                                style={{ backgroundColor: `#${res.value.slice(3)}${res.value.slice(1, 3)}` }}
                              />
                            )}
                            <span className="font-mono text-xs">{res.value}</span>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
              <span>إجمالي المطابق: {filtered.length} مورد</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span>السابق</span>
                </button>
                <span className="px-2 font-mono">
                  {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  <span>التالي</span>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
