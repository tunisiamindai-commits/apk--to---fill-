import React, { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Edit3, Loader2, RotateCcw, Save, Search, Wand2 } from 'lucide-react';
import { formatBytesArabic } from '../utils/fileAnalysis';
import { searchLargeFileInChunks, type LargeFileMatch } from '../utils/workerClient';

const LARGE_FILE_THRESHOLD = 1_048_576; // 1 MB
const CHUNK_STEP_BYTES = 102_400; // 100 KB

interface CodeSyntaxViewerProps {
  fileName: string;
  initialText?: string;
  rawBytes?: Uint8Array;
  isModified: boolean;
  isDecodedAxml?: boolean;
  formatId: string;
  onSaveText: (newText: string) => void;
  onRevert: () => void;
}

interface Token {
  text: string;
  cls: string;
}

function tokenizeLine(line: string, isXml: boolean, isJson: boolean): Token[] {
  const tokens: Token[] = [];

  if (isJson) {
    const regex = /("(?:\\.|[^"\\])*")\s*(:)|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ text: line.slice(lastIndex, match.index), cls: 'text-slate-500 dark:text-slate-400' });
      }
      if (match[1]) {
        tokens.push({ text: match[1], cls: 'text-teal-700 dark:text-teal-300 font-medium' });
        tokens.push({ text: match[2], cls: 'text-slate-500 dark:text-slate-400' });
      } else if (match[3]) {
        tokens.push({ text: match[3], cls: 'text-emerald-700 dark:text-emerald-300' });
      } else if (match[4]) {
        tokens.push({ text: match[4], cls: 'text-amber-700 dark:text-amber-300 font-medium' });
      } else if (match[5]) {
        tokens.push({ text: match[5], cls: 'text-sky-700 dark:text-sky-300' });
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push({ text: line.slice(lastIndex), cls: 'text-slate-700 dark:text-slate-200' });
    }
    return tokens;
  }

  if (isXml) {
    const regex = /(<!--[\s\S]*?-->)|(<\/?[a-zA-Z0-9_.:-]+)|(\s[a-zA-Z0-9_.:-]+)(=)("[^"]*")|(\/?>)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ text: line.slice(lastIndex, match.index), cls: 'text-slate-800 dark:text-slate-200' });
      }
      if (match[1]) {
        tokens.push({ text: match[1], cls: 'text-slate-400 italic' });
      } else if (match[2]) {
        tokens.push({ text: match[2], cls: 'text-sky-700 dark:text-sky-300 font-medium' });
      } else if (match[3]) {
        tokens.push({ text: match[3], cls: 'text-amber-700 dark:text-amber-300' });
        tokens.push({ text: match[4], cls: 'text-slate-500 dark:text-slate-400' });
        tokens.push({ text: match[5], cls: 'text-emerald-700 dark:text-emerald-300' });
      } else if (match[6]) {
        tokens.push({ text: match[6], cls: 'text-sky-700 dark:text-sky-300 font-medium' });
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push({ text: line.slice(lastIndex), cls: 'text-slate-800 dark:text-slate-200' });
    }
    return tokens;
  }

  tokens.push({ text: line, cls: 'text-slate-800 dark:text-slate-200' });
  return tokens;
}

export const CodeSyntaxViewer: React.FC<CodeSyntaxViewerProps> = ({
  fileName,
  initialText,
  rawBytes,
  isModified,
  isDecodedAxml = false,
  formatId,
  onSaveText,
  onRevert,
}) => {
  const totalBytes = rawBytes ? rawBytes.byteLength : new TextEncoder().encode(initialText ?? '').byteLength;
  const isLargeFile = totalBytes > LARGE_FILE_THRESHOLD;

  const [loadedBytesLimit, setLoadedBytesLimit] = useState<number>(() =>
    isLargeFile ? CHUNK_STEP_BYTES : totalBytes
  );
  const [mode, setMode] = useState<'preview' | 'edit'>(() => (isLargeFile ? 'preview' : 'edit'));
  const [savedNotice, setSavedNotice] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);

  // Chunked Web Worker search state for large files
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchingFull, setIsSearchingFull] = useState(false);
  const [searchProgress, setSearchProgress] = useState(0);
  const [searchResults, setSearchResults] = useState<LargeFileMatch[] | null>(null);

  useEffect(() => {
    const large = (rawBytes ? rawBytes.byteLength : new TextEncoder().encode(initialText ?? '').byteLength) > LARGE_FILE_THRESHOLD;
    setLoadedBytesLimit(large ? CHUNK_STEP_BYTES : totalBytes);
    setMode(large ? 'preview' : 'edit');
    setJsonError(null);
    setSearchQuery('');
    setSearchResults(null);
    setSearchProgress(0);
    setIsSearchingFull(false);
  }, [fileName, rawBytes, initialText, totalBytes]);

  const activeSliceText = useMemo(() => {
    if (initialText !== undefined && (!isLargeFile || !rawBytes)) {
      if (!isLargeFile) return initialText;
      return initialText.slice(0, loadedBytesLimit);
    }
    if (!rawBytes) return '';
    const slice = rawBytes.subarray(0, Math.min(rawBytes.byteLength, loadedBytesLimit));
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }, [initialText, rawBytes, isLargeFile, loadedBytesLimit]);

  const [draft, setDraft] = useState(activeSliceText);

  useEffect(() => {
    setDraft(activeSliceText);
  }, [activeSliceText]);

  const isPartialLoaded = isLargeFile && loadedBytesLimit < totalBytes;
  const loadedPercent = totalBytes > 0 ? Math.min(100, Math.round((Math.min(loadedBytesLimit, totalBytes) / totalBytes) * 100)) : 100;

  const isJson = formatId === 'json' || fileName.toLowerCase().endsWith('.json');
  const isXml = formatId === 'xml' || formatId === 'axml' || fileName.toLowerCase().endsWith('.xml');

  const lines = useMemo(() => {
    const split = draft.split('\n');
    return split.slice(0, 6000);
  }, [draft]);

  const isDirty = draft !== activeSliceText;

  const handleSave = () => {
    if (isPartialLoaded) return;
    setJsonError(null);
    if (isJson) {
      try {
        JSON.parse(draft);
      } catch (err) {
        setJsonError(err instanceof Error ? `صيغة JSON غير صالحة: ${err.message}` : 'صيغة JSON غير صالحة.');
        return;
      }
    }
    onSaveText(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(draft);
      setDraft(JSON.stringify(parsed, null, 2));
      setJsonError(null);
    } catch {
      setJsonError('تعذر تنسيق JSON لأن النص يحتوي على خطأ في الصيغة.');
    }
  };

  const handleFullChunkedSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || isSearchingFull) return;

    const bytesToSearch = rawBytes ?? new TextEncoder().encode(initialText ?? '');
    setIsSearchingFull(true);
    setSearchProgress(0);
    setSearchResults(null);

    try {
      const matches = await searchLargeFileInChunks(bytesToSearch, q, true, (pct) => {
        setSearchProgress(pct);
      });
      setSearchResults(matches);
    } finally {
      setIsSearchingFull(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'preview'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>معاينة ملونة</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'edit'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>تعديل النص</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isJson && mode === 'edit' && (
            <button
              type="button"
              onClick={handleFormatJson}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              <span>تنسيق JSON</span>
            </button>
          )}

          {isModified && (
            <button
              type="button"
              onClick={onRevert}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>تراجع للأصل</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={!isDirty || isPartialLoaded}
            title={isPartialLoaded ? 'يرجى تحميل كامل الملف أولاً لتفادي قص المحتوى المتبقي' : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              savedNotice
                ? 'bg-emerald-600 text-white'
                : isDirty && !isPartialLoaded
                ? 'bg-teal-600 text-white hover:bg-teal-700'
                : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            {savedNotice ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            <span>{savedNotice ? 'تم الحفظ في الجلسة' : 'حفظ التعديل'}</span>
          </button>
        </div>
      </div>

      {/* Decoded AXML Info Notice (Editable) */}
      {isDecodedAxml && (
        <div className="border-b border-sky-200 bg-sky-50/70 px-3 py-1.5 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
          تم فك ترميز هذا الملف تلقائياً من صيغة AXML الثنائية إلى XML نصي منسّق. يمكنك تعديله وحفظه وتنزيله بصيغة XML النصية.
        </div>
      )}

      {/* Large File (> 1 MB) Progressive Loading & Chunked Web Worker Search Bar */}
      {isLargeFile && (
        <div className="space-y-2 border-b border-amber-200 bg-amber-50/60 px-3 py-2.5 text-xs dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 tabular-nums">
              <span className="font-semibold text-amber-900 dark:text-amber-200">
                ملف كبير ({formatBytesArabic(totalBytes)}) — معروض أول {formatBytesArabic(Math.min(loadedBytesLimit, totalBytes))} ({loadedPercent}%)
              </span>
              <div className="h-1.5 w-52 overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-900/40">
                <div
                  className="h-full bg-amber-600 transition-all dark:bg-amber-400"
                  style={{ width: `${loadedPercent}%` }}
                />
              </div>
            </div>

            {isPartialLoaded && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLoadedBytesLimit((l) => Math.min(totalBytes, l + CHUNK_STEP_BYTES))}
                  className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
                >
                  تحميل المزيد (+100 كيلوبايت)
                </button>
                <button
                  type="button"
                  onClick={() => setLoadedBytesLimit(totalBytes)}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 whitespace-nowrap shrink-0"
                >
                  تحميل الكامل
                </button>
              </div>
            )}
          </div>

          <form onSubmit={(e) => void handleFullChunkedSearch(e)} className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute right-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث في كامل الملف على أجزاء (Web Worker)..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-8 pl-2.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={isSearchingFull || !searchQuery.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              {isSearchingFull && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>ابحث داخل الملف كاملاً</span>
            </button>
          </form>

          {isSearchingFull && (
            <div className="space-y-1 tabular-nums">
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span>جاري البحث في أجزاء الملف...</span>
                <span>{searchProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className="h-full bg-teal-600 transition-all" style={{ width: `${searchProgress}%` }} />
              </div>
            </div>
          )}

          {searchResults !== null && (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                نتائج البحث الكامل: {searchResults.length} تطابق
              </div>
              {searchResults.length === 0 ? (
                <p className="text-[11px] text-slate-400">لا توجد نتائج مطابقة داخل الملف.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {searchResults.slice(0, 30).map((m, idx) => (
                    <button
                      key={`${m.offset}:${idx}`}
                      type="button"
                      onClick={() => {
                        const targetEnd = Math.min(totalBytes, m.offset + CHUNK_STEP_BYTES);
                        if (targetEnd > loadedBytesLimit) {
                          setLoadedBytesLimit(targetEnd);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 py-1 text-left text-[11px] hover:bg-slate-50 dark:hover:bg-slate-900"
                    >
                      <span dir="ltr" className="truncate font-mono text-slate-700 dark:text-slate-300">
                        {m.snippet}
                      </span>
                      <span className="shrink-0 font-mono text-teal-700 dark:text-teal-400 tabular-nums">
                        @ 0x{m.offset.toString(16).toUpperCase()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {jsonError && (
        <div className="border-b border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
          {jsonError}
        </div>
      )}

      {/* Body */}
      {mode === 'edit' ? (
        <textarea
          dir="ltr"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="min-h-[380px] flex-1 resize-none bg-white p-4 text-left font-mono text-xs leading-6 text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
        />
      ) : (
        <div dir="ltr" className="min-h-[380px] flex-1 overflow-auto bg-white p-3 text-left font-mono text-xs leading-6 dark:bg-slate-950">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => {
                const toks = tokenizeLine(line, isXml, isJson);
                return (
                  <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                    <td className="w-11 select-none pr-3 text-right text-[11px] text-slate-400 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="whitespace-pre-wrap break-all">
                      {toks.map((t, ti) => (
                        <span key={ti} className={t.cls}>
                          {t.text}
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
