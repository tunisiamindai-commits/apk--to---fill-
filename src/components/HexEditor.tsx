import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw, Save, Search } from 'lucide-react';
import { formatBytesArabic } from '../utils/fileAnalysis';
import { searchLargeFileInChunks, type LargeFileMatch } from '../utils/workerClient';

interface HexEditorProps {
  data: Uint8Array;
  isModified: boolean;
  onSaveBytes: (newBytes: Uint8Array) => void;
  onRevert: () => void;
}

const BYTES_PER_PAGE = 512; // 32 rows of 16 bytes per page for crisp 60fps DOM
const LARGE_FILE_THRESHOLD = 1_048_576; // 1 MB
const CHUNK_STEP_BYTES = 102_400; // 100 KB

export const HexEditor: React.FC<HexEditorProps> = ({
  data,
  isModified,
  onSaveBytes,
  onRevert,
}) => {
  const [draft, setDraft] = useState<Uint8Array>(() => new Uint8Array(data));
  const [page, setPage] = useState(0);
  const [loadedBytesLimit, setLoadedBytesLimit] = useState<number>(() =>
    data.byteLength > LARGE_FILE_THRESHOLD ? CHUNK_STEP_BYTES : data.byteLength
  );
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [hexInput, setHexInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);
  const [isSearchingFull, setIsSearchingFull] = useState(false);
  const [searchProgress, setSearchProgress] = useState(0);
  const [workerMatches, setWorkerMatches] = useState<LargeFileMatch[] | null>(null);
  const [dirty, setDirty] = useState(false);

  React.useEffect(() => {
    setDraft(new Uint8Array(data));
    setPage(0);
    setLoadedBytesLimit(data.byteLength > LARGE_FILE_THRESHOLD ? CHUNK_STEP_BYTES : data.byteLength);
    setEditingIdx(null);
    setDirty(false);
    setSearchFeedback(null);
    setWorkerMatches(null);
    setSearchProgress(0);
    setIsSearchingFull(false);
  }, [data]);

  const isLargeFile = draft.length > LARGE_FILE_THRESHOLD;
  const visibleLimit = isLargeFile ? Math.min(draft.length, loadedBytesLimit) : draft.length;
  const loadedPercent = draft.length > 0 ? Math.min(100, Math.round((visibleLimit / draft.length) * 100)) : 100;

  const totalPages = Math.max(1, Math.ceil(visibleLimit / BYTES_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const startOffset = safePage * BYTES_PER_PAGE;
  const endOffset = Math.min(visibleLimit, startOffset + BYTES_PER_PAGE);

  const rows = useMemo(() => {
    const out: Array<{ offset: number; bytes: number[] }> = [];
    for (let off = startOffset; off < endOffset; off += 16) {
      const rowBytes: number[] = [];
      for (let j = 0; j < 16 && off + j < endOffset; j += 1) {
        rowBytes.push(draft[off + j]);
      }
      out.push({ offset: off, bytes: rowBytes });
    }
    return out;
  }, [draft, startOffset, endOffset]);

  const commitByteEdit = (absIdx: number, rawHex: string) => {
    const clean = rawHex.trim();
    if (/^[0-9a-fA-F]{1,2}$/.test(clean)) {
      const val = parseInt(clean, 16);
      const next = new Uint8Array(draft);
      next[absIdx] = val;
      setDraft(next);
      setDirty(true);
    }
    setEditingIdx(null);
  };

  const handleFullWorkerSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || isSearchingFull) return;

    setIsSearchingFull(true);
    setSearchProgress(0);
    setSearchFeedback(null);
    setWorkerMatches(null);

    try {
      const matches = await searchLargeFileInChunks(draft, q, false, (pct) => {
        setSearchProgress(pct);
      });
      setWorkerMatches(matches);
      if (matches.length > 0) {
        const firstOffset = matches[0].offset;
        if (firstOffset >= visibleLimit) {
          setLoadedBytesLimit(Math.min(draft.length, firstOffset + CHUNK_STEP_BYTES));
        }
        setPage(Math.floor(firstOffset / BYTES_PER_PAGE));
        setEditingIdx(firstOffset);
        setHexInput(draft[firstOffset].toString(16).padStart(2, '0').toUpperCase());
        setSearchFeedback(
          `تم العثور على ${matches.length} نتيجة عبر البحث المجزأ — أول تطابق عند 0x${firstOffset.toString(16).toUpperCase()}`
        );
      } else {
        setSearchFeedback('لم يتم العثور على هذا النمط داخل الملف.');
      }
    } finally {
      setIsSearchingFull(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
        <form onSubmit={(e) => void handleFullWorkerSearch(e)} className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute right-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث Hex أو ASCII..."
              className="w-44 rounded-lg border border-slate-200 bg-white py-1 pr-8 pl-2.5 text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={isSearchingFull}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            {isSearchingFull && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>ابحث داخل الملف كاملاً</span>
          </button>
        </form>

        <div className="flex items-center gap-2">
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
            disabled={!dirty}
            onClick={() => {
              onSaveBytes(draft);
              setDirty(false);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              dirty
                ? 'bg-teal-600 text-white hover:bg-teal-700'
                : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            <Save className="h-3.5 w-3.5" />
            <span>حفظ تعديلات Hex</span>
          </button>
        </div>
      </div>

      {/* Large File (> 1 MB) Progressive Loading Window */}
      {isLargeFile && (
        <div className="space-y-2 border-b border-amber-200 bg-amber-50/60 px-3 py-2 text-xs dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
            <div className="space-y-1">
              <span className="font-semibold text-amber-900 dark:text-amber-200">
                ملف كبير ({formatBytesArabic(draft.length)}) — النطاق المحمّل: {formatBytesArabic(visibleLimit)} ({loadedPercent}%)
              </span>
              <div className="h-1.5 w-52 overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-900/40">
                <div className="h-full bg-amber-600 transition-all" style={{ width: `${loadedPercent}%` }} />
              </div>
            </div>
            {visibleLimit < draft.length && (
              <button
                type="button"
                onClick={() => setLoadedBytesLimit((l) => Math.min(draft.length, l + CHUNK_STEP_BYTES))}
                className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
              >
                تحميل المزيد (+100 كيلوبايت)
              </button>
            )}
          </div>
        </div>
      )}

      {isSearchingFull && (
        <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] tabular-nums dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-1 flex justify-between text-slate-600 dark:text-slate-300">
            <span>جاري البحث المجزأ داخل Web Worker...</span>
            <span>{searchProgress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full bg-teal-600 transition-all" style={{ width: `${searchProgress}%` }} />
          </div>
        </div>
      )}

      {searchFeedback && (
        <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <div>{searchFeedback}</div>
          {workerMatches && workerMatches.length > 1 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {workerMatches.slice(0, 12).map((m, idx) => (
                <button
                  key={`${m.offset}:${idx}`}
                  type="button"
                  onClick={() => {
                    if (m.offset >= visibleLimit) {
                      setLoadedBytesLimit(Math.min(draft.length, m.offset + CHUNK_STEP_BYTES));
                    }
                    setPage(Math.floor(m.offset / BYTES_PER_PAGE));
                    setEditingIdx(m.offset);
                    setHexInput(draft[m.offset].toString(16).padStart(2, '0').toUpperCase());
                  }}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] text-teal-700 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-950 dark:text-teal-300"
                >
                  0x{m.offset.toString(16).toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Hex Table */}
      <div dir="ltr" className="min-h-[340px] flex-1 overflow-auto bg-white p-3 text-left font-mono text-xs dark:bg-slate-950">
        <div className="mb-1.5 border-b border-slate-100 pb-1 text-[11px] text-slate-400 dark:border-slate-800">
          Click any hex byte to edit · Offset / Hex (16 bytes) / ASCII
        </div>
        <table className="w-full border-collapse tabular-nums">
          <tbody>
            {rows.map((row) => (
              <tr key={row.offset} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                <td className="w-20 select-none pr-3 text-slate-400">
                  {row.offset.toString(16).padStart(8, '0').toUpperCase()}
                </td>
                <td className="pr-4">
                  <div className="flex flex-wrap gap-1.5">
                    {row.bytes.map((b, colIdx) => {
                      const absIdx = row.offset + colIdx;
                      const isEditing = editingIdx === absIdx;
                      if (isEditing) {
                        return (
                          <input
                            key={colIdx}
                            autoFocus
                            maxLength={2}
                            value={hexInput}
                            onChange={(e) => setHexInput(e.target.value.toUpperCase())}
                            onBlur={() => commitByteEdit(absIdx, hexInput)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitByteEdit(absIdx, hexInput);
                              if (e.key === 'Escape') setEditingIdx(null);
                            }}
                            className="w-6 rounded bg-teal-600 px-0.5 text-center text-white outline-none"
                          />
                        );
                      }
                      return (
                        <button
                          key={colIdx}
                          type="button"
                          onClick={() => {
                            setEditingIdx(absIdx);
                            setHexInput(b.toString(16).padStart(2, '0').toUpperCase());
                          }}
                          className={`rounded px-0.5 transition-colors hover:bg-teal-100 hover:text-teal-900 dark:hover:bg-teal-900/60 dark:hover:text-teal-200 ${
                            b === 0 ? 'text-slate-400 dark:text-slate-600' : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {b.toString(16).padStart(2, '0').toUpperCase()}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="border-l border-slate-100 pl-3 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  {row.bytes.map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
        <span>
          عرض البايتات {startOffset}–{endOffset} من أصل {draft.length}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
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
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800"
          >
            <span>التالي</span>
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
