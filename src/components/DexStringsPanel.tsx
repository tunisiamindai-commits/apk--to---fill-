import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Search,
  Cpu,
  Code2,
  ListTree,
  Lock,
  FunctionSquare,
} from 'lucide-react';
import type {
  ApkEntry,
  DexClassDetail,
  DexClassSummary,
  DexMethodSummary,
  DexStringItem,
} from '../types/apk';
import { disassembleDexClass } from '../utils/dexDisassembler';

interface DexStringsPanelProps {
  dexStrings: DexStringItem[];
  dexClasses: DexClassSummary[];
  dexMethods: DexMethodSummary[];
  dexFilesCount: number;
  entries: Record<string, ApkEntry>;
}

const PAGE_SIZE = 100;

export const DexStringsPanel: React.FC<DexStringsPanelProps> = ({
  dexStrings,
  dexClasses,
  dexMethods,
  dexFilesCount,
  entries,
}) => {
  const [subTab, setSubTab] = useState<'classes' | 'methods' | 'strings'>(
    dexClasses.length > 0 ? 'classes' : 'strings'
  );
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | DexStringItem['category']>('all');
  const [page, setPage] = useState(0);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Class Disassembly state
  const [classQuery, setClassQuery] = useState('');
  const [onlyCryptoClasses, setOnlyCryptoClasses] = useState(false);
  const [classPage, setClassPage] = useState(0);
  const [selectedClass, setSelectedClass] = useState<DexClassSummary | null>(
    () => dexClasses[0] ?? null
  );

  // Methods tab state
  const [methodQuery, setMethodQuery] = useState('');
  const [onlyCryptoMethods, setOnlyCryptoMethods] = useState(false);
  const [methodPage, setMethodPage] = useState(0);

  const cryptoClassesCount = useMemo(
    () => dexClasses.filter((c) => c.hasCryptoIndicators).length,
    [dexClasses]
  );

  const selectedClassDetail: DexClassDetail | null = useMemo(() => {
    if (!selectedClass) return null;
    const dexEntry = entries[selectedClass.sourceFile];
    if (!dexEntry) return null;
    return disassembleDexClass(dexEntry.data, selectedClass);
  }, [selectedClass, entries]);

  const filteredClasses = useMemo(() => {
    const q = classQuery.trim().toLowerCase();
    return dexClasses.filter((c) => {
      if (onlyCryptoClasses && !c.hasCryptoIndicators) return false;
      if (!q) return true;
      return (
        c.javaName.toLowerCase().includes(q) ||
        c.superclass.toLowerCase().includes(q) ||
        c.sourceFileName.toLowerCase().includes(q) ||
        c.cryptoKeywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [dexClasses, classQuery, onlyCryptoClasses]);

  const totalClassPages = Math.max(1, Math.ceil(filteredClasses.length / 60));
  const safeClassPage = Math.min(classPage, totalClassPages - 1);
  const pageClasses = filteredClasses.slice(safeClassPage * 60, (safeClassPage + 1) * 60);

  const filteredMethods = useMemo(() => {
    const q = methodQuery.trim().toLowerCase();
    return dexMethods.filter((m) => {
      if (onlyCryptoMethods && !m.hasCryptoIndicators) return false;
      if (!q) return true;
      return (
        m.methodName.toLowerCase().includes(q) ||
        m.className.toLowerCase().includes(q) ||
        m.signature.toLowerCase().includes(q)
      );
    });
  }, [dexMethods, methodQuery, onlyCryptoMethods]);

  const totalMethodPages = Math.max(1, Math.ceil(filteredMethods.length / PAGE_SIZE));
  const safeMethodPage = Math.min(methodPage, totalMethodPages - 1);
  const pageMethods = filteredMethods.slice(safeMethodPage * PAGE_SIZE, (safeMethodPage + 1) * PAGE_SIZE);

  const counts = useMemo(() => {
    const map = { all: dexStrings.length, crypto: 0, url: 0, class: 0, general: 0 };
    for (const s of dexStrings) map[s.category] += 1;
    return map;
  }, [dexStrings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dexStrings.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (q && !item.value.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dexStrings, query, category]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  if (dexFilesCount === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          لا توجد ملفات classes.dex داخل هذه الحزمة.
        </p>
      </div>
    );
  }

  const tabs: Array<{ id: 'all' | DexStringItem['category']; label: string; count: number }> = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'crypto', label: 'التشفير والمفاتيح', count: counts.crypto },
    { id: 'url', label: 'الروابط وAPI', count: counts.url },
    { id: 'class', label: 'الأصناف البرمجية', count: counts.class },
    { id: 'general', label: 'نصوص عامة', count: counts.general },
  ];

  const handleCopy = async (id: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1200);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="space-y-4">
      {/* Subtab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
          <Cpu className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          <span className="font-semibold text-slate-900 dark:text-slate-100">محلل وتفكيك DEX</span>
          <span className="text-slate-400">·</span>
          <span>{dexClasses.length} صنف</span>
          <span className="text-slate-400">·</span>
          <span>{dexMethods.length} دالة</span>
          <span className="text-slate-400">·</span>
          <span>{dexStrings.length} نص</span>
          {cryptoClassesCount > 0 && (
            <>
              <span className="text-slate-400">·</span>
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {cryptoClassesCount} صنف يحتوي مؤشرات تشفير
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setSubTab('classes')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'classes'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>الأصناف ({dexClasses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('methods')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'methods'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <FunctionSquare className="h-3.5 w-3.5" />
            <span>الدوال ({dexMethods.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('strings')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'strings'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            <ListTree className="h-3.5 w-3.5" />
            <span>النصوص ({dexStrings.length})</span>
          </button>
        </div>
      </div>

      {subTab === 'classes' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Class List */}
          <div className="flex h-[600px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={classQuery}
                  onChange={(e) => {
                    setClassQuery(e.target.value);
                    setClassPage(0);
                  }}
                  placeholder="ابحث عن صنف (Class) أو Cipher/AES..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setOnlyCryptoClasses((v) => !v);
                  setClassPage(0);
                }}
                className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  onlyCryptoClasses
                    ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span>أصناف تحتوي تشفير/Cipher/Base64/AES فقط ({cryptoClassesCount})</span>
              </button>
            </div>

            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {pageClasses.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  لا توجد أصناف مطابقة للبحث.
                </div>
              ) : (
                pageClasses.map((cls) => {
                  const isActive =
                    selectedClass?.id === cls.id && selectedClass?.sourceFile === cls.sourceFile;
                  return (
                    <button
                      key={`${cls.sourceFile}:${cls.id}`}
                      type="button"
                      onClick={() => setSelectedClass(cls)}
                      className={`w-full px-3.5 py-2.5 text-right transition-colors ${
                        isActive
                          ? 'bg-teal-50 dark:bg-teal-950/40'
                          : cls.hasCryptoIndicators
                          ? 'bg-amber-50/40 hover:bg-amber-50 dark:bg-amber-950/10 dark:hover:bg-amber-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p dir="ltr" className="min-w-0 truncate text-left font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {cls.simpleName}
                        </p>
                        {cls.hasCryptoIndicators && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                            <Lock className="h-2.5 w-2.5" />
                            <span>تشفير</span>
                          </span>
                        )}
                      </div>
                      <p dir="ltr" className="mt-0.5 truncate text-left font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {cls.packageName} · {cls.methodsCount} دالة
                      </p>
                      {cls.cryptoKeywords.length > 0 && (
                        <p dir="ltr" className="mt-1 truncate text-left font-mono text-[10px] text-amber-700 dark:text-amber-400">
                          {cls.cryptoKeywords.join(' · ')}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
              <span>{filteredClasses.length} صنف</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safeClassPage === 0}
                  onClick={() => setClassPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  السابق
                </button>
                <span className="px-1 font-mono">
                  {safeClassPage + 1}/{totalClassPages}
                </span>
                <button
                  type="button"
                  disabled={safeClassPage >= totalClassPages - 1}
                  onClick={() => setClassPage((p) => Math.min(totalClassPages - 1, p + 1))}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  التالي
                </button>
              </div>
            </div>
          </div>

          {/* Disassembled Class & Related Strings & Dalvik Bytecode View */}
          <div className="flex h-[600px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
            {!selectedClassDetail ? (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-slate-400">
                اختر صنفاً لعرض دوالّه ونصوصه المرتبطة وتفكيك تعليمات Dalvik.
              </div>
            ) : (
              <div className="flex-1 space-y-4 overflow-y-auto p-4">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 dir="ltr" className="text-left font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {selectedClassDetail.summary.javaName}
                    </h3>
                    {selectedClassDetail.summary.hasCryptoIndicators && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                        <Lock className="h-3 w-3" />
                        <span>مؤشرات تشفير: {selectedClassDetail.summary.cryptoKeywords.join('، ')}</span>
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    الملف المصدري: <span className="font-mono">{selectedClassDetail.summary.sourceFileName}</span> · الحقول: {selectedClassDetail.fields.length} · الدوال: {selectedClassDetail.methods.length} · النصوص المرتبطة: {selectedClassDetail.relatedStrings.length}
                  </p>
                </div>

                {/* Related Strings inside this class */}
                <div>
                  <h4 className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    النصوص المرتبطة بالصنف ({selectedClassDetail.relatedStrings.length})
                  </h4>
                  {selectedClassDetail.relatedStrings.length === 0 ? (
                    <p className="text-xs text-slate-400">لا توجد نصوص ثابتة مستدعاة داخل دوال هذا الصنف.</p>
                  ) : (
                    <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                      <ul dir="ltr" className="space-y-1 text-left font-mono text-xs text-slate-800 dark:text-slate-200">
                        {selectedClassDetail.relatedStrings.map((str, i) => (
                          <li key={i} className="break-all border-b border-slate-100 pb-1 last:border-0 dark:border-slate-800">
                            &quot;{str}&quot;
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Java-style Class Outline */}
                <div>
                  <h4 className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    الهيكل البرمجي للصنف (Class Outline)
                  </h4>
                  <pre
                    dir="ltr"
                    className="max-h-48 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-left font-mono text-xs leading-6 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {selectedClassDetail.javaOutline}
                  </pre>
                </div>

                {/* Disassembled Methods */}
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    الدوال وتعليمات Dalvik Bytecode ({selectedClassDetail.methods.length})
                  </h4>
                  {selectedClassDetail.methods.length === 0 ? (
                    <p className="text-xs text-slate-400">لا توجد دوال معرفة في هذا الصنف.</p>
                  ) : (
                    selectedClassDetail.methods.map((m, idx) => (
                      <div
                        key={`${m.name}:${idx}`}
                        className={`overflow-hidden rounded-xl border ${
                          m.hasCryptoIndicators
                            ? 'border-amber-300 dark:border-amber-800'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 dark:bg-slate-950/60">
                          <span dir="ltr" className="font-mono text-xs font-semibold text-teal-800 dark:text-teal-300">
                            {m.accessFlags ? `${m.accessFlags} ` : ''}{m.signature}
                          </span>
                          <span dir="ltr" className="font-mono text-[11px] text-slate-500 tabular-nums">
                            regs={m.registersSize} · ins={m.insSize} · ops={m.instructions.length}
                          </span>
                        </div>
                        {m.instructions.length > 0 ? (
                          <pre
                            dir="ltr"
                            className="max-h-60 overflow-auto bg-white p-3 text-left font-mono text-xs leading-6 text-slate-800 dark:bg-slate-950 dark:text-slate-200"
                          >
                            {m.instructions.join('\n')}
                          </pre>
                        ) : (
                          <div className="bg-white px-3 py-2 text-xs text-slate-400 dark:bg-slate-950">
                            دالة مجردة أو أصلية (لا تحتوي على تعليمات Dalvik).
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : subTab === 'methods' ? (
        /* Methods Tab */
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={methodQuery}
                onChange={(e) => {
                  setMethodQuery(e.target.value);
                  setMethodPage(0);
                }}
                placeholder="ابحث عن دالة (Method) أو توقيعها أو اسم الصنف..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setOnlyCryptoMethods((v) => !v);
                setMethodPage(0);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                onlyCryptoMethods
                  ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>دوال التشفير فقط</span>
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">الدالة والتوقيع</th>
                    <th className="px-4 py-2.5 font-medium">الصنف (اضغط للفتح)</th>
                    <th className="w-28 px-4 py-2.5 font-medium">المصدر</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pageMethods.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-slate-400">
                        لا توجد دوال مطابقة للبحث.
                      </td>
                    </tr>
                  ) : (
                    pageMethods.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td dir="ltr" className="px-4 py-2 text-left font-mono text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            {m.hasCryptoIndicators && (
                              <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            )}
                            <span className="break-all">
                              {m.accessFlags ? `${m.accessFlags} ` : ''}
                              {m.signature}
                            </span>
                          </div>
                        </td>
                        <td dir="ltr" className="px-4 py-2 text-left font-mono">
                          <button
                            type="button"
                            onClick={() => {
                              const target = dexClasses.find(
                                (c) => c.id === m.classId && c.sourceFile === m.sourceFile
                              );
                              if (target) {
                                setSelectedClass(target);
                                setSubTab('classes');
                              }
                            }}
                            className="text-teal-700 hover:underline dark:text-teal-400"
                          >
                            {m.className}
                          </button>
                        </td>
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-[11px] text-slate-500">
                          {m.sourceFile}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
              <span>إجمالي المطابق: {filteredMethods.length} دالة</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeMethodPage === 0}
                  onClick={() => setMethodPage((p) => Math.max(0, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span>السابق</span>
                </button>
                <span className="px-2 font-mono">
                  {safeMethodPage + 1} / {totalMethodPages}
                </span>
                <button
                  type="button"
                  disabled={safeMethodPage >= totalMethodPages - 1}
                  onClick={() => setMethodPage((p) => Math.min(totalMethodPages - 1, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
                >
                  <span>التالي</span>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        /* Strings Table */
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
                placeholder="ابحث داخل نصوص classes.dex (مثل AES أو SecretKeySpec أو رابط)..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setCategory(t.id);
                    setPage(0);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                    category === t.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {t.label} ({t.count})
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                  <tr>
                    <th className="w-28 px-4 py-2.5 font-medium">المصدر</th>
                    <th className="w-28 px-4 py-2.5 font-medium">التصنيف</th>
                    <th className="px-4 py-2.5 font-medium">النص المستخرج</th>
                    <th className="w-16 px-4 py-2.5 font-medium text-center">نسخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                        لا توجد نصوص مطابقة للبحث.
                      </td>
                    </tr>
                  ) : (
                    pageItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td dir="ltr" className="px-4 py-2 text-right font-mono text-[11px] text-slate-500">
                          {item.sourceFile}
                        </td>
                        <td className="px-4 py-2 text-[11px]">
                          <span
                            className={
                              item.category === 'crypto'
                                ? 'font-semibold text-amber-700 dark:text-amber-300'
                                : item.category === 'url'
                                ? 'font-semibold text-teal-700 dark:text-teal-300'
                                : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {item.category === 'crypto'
                              ? 'تشفير/مفتاح'
                              : item.category === 'url'
                              ? 'رابط/API'
                              : item.category === 'class'
                              ? 'صنف برمجي'
                              : 'نص عام'}
                          </span>
                        </td>
                        <td dir="ltr" className="max-w-xl break-all px-4 py-2 text-left font-mono text-slate-900 dark:text-slate-100">
                          {item.value}
                        </td>
                        <td className="px-4 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.id, item.value)}
                            className="inline-flex rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            title="نسخ النص"
                          >
                            {copiedId === item.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
              <span>
                إجمالي المطابق: {filtered.length} نص (من {dexFilesCount} ملف DEX)
              </span>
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
