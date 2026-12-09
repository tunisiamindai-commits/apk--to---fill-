import React, { useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  Gamepad2,
  Loader2,
  PackageCheck,
  Search,
  ShieldCheck,
  Star,
} from 'lucide-react';
import type { GameApkSearchResponse, GameApkSearchResult } from '../types/apk';
import { formatBytesArabic } from '../utils/fileAnalysis';
import { fetchApkViaProxyWithProgress, safeFetchJson, type ProxyDownloadProgress } from '../utils/http';

interface GameApkSearchPanelProps {
  busy: boolean;
  onApkFetched: (buffer: ArrayBuffer, fileName: string) => Promise<void>;
}

const QUICK_GAME_EXAMPLES = [
  'MA 4 – President Simulator',
  'Shattered Pixel Dungeon',
  'Mindustry',
  'Unciv',
  'Subway Surfers',
];

function formatDownloadsArabic(count: number): string {
  if (!count || count <= 0) return '';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)} مليون تحميل`;
  if (count >= 1_000) return `${Math.round(count / 1_000)} ألف تحميل`;
  return `${count} تحميل`;
}

export const GameApkSearchPanel: React.FC<GameApkSearchPanelProps> = ({ busy, onApkFetched }) => {
  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResponse, setSearchResponse] = useState<GameApkSearchResponse | null>(null);

  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [fetchingName, setFetchingName] = useState<string>('');
  const [downloadProgress, setDownloadProgress] = useState<ProxyDownloadProgress | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const runSearch = async (targetQuery: string) => {
    const clean = targetQuery.trim();
    if (clean.length < 2) {
      setSearchError('يرجى كتابة اسم اللعبة أو التطبيق (حرفين على الأقل).');
      return;
    }

    setSearchError(null);
    setFetchError(null);
    setIsSearching(true);
    try {
      const { ok, data, errorText } = await safeFetchJson<GameApkSearchResponse>('/api/search-game-apk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: clean }),
      });

      if (!ok || !data) {
        throw new Error(errorText || 'تعذر البحث عن ملفات APK حالياً.');
      }

      setSearchResponse(data);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'حدث خطأ أثناء البحث عن اللعبة.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handleFetchAndAnalyze = async (item: GameApkSearchResult) => {
    if (busy || fetchingId) return;
    setFetchError(null);
    setFetchingId(item.id);
    setFetchingName(item.name);
    setDownloadProgress({ receivedBytes: 0, totalBytes: item.sizeBytes, percent: 2 });

    try {
      const safeSlug = item.packageName.replace(/[^\w.-]/g, '_');
      const fallbackName = safeSlug.toLowerCase().endsWith('.apk') ? safeSlug : `${safeSlug}.apk`;
      const { buffer, fileName } = await fetchApkViaProxyWithProgress(
        item.apkUrl,
        fallbackName,
        (prog) => setDownloadProgress(prog)
      );

      await onApkFetched(buffer, fileName);
    } catch (err) {
      setFetchError(
        err instanceof Error
          ? `${item.name}: ${err.message}`
          : `تعذر جلب وتحليل ملف APK للعبة ${item.name}.`
      );
    } finally {
      setFetchingId(null);
      setDownloadProgress(null);
    }
  };

  const disableControls = busy || isSearching || Boolean(fetchingId);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
              <Gamepad2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                البحث عن ملفات APK للألعاب وجلبها وتحليلها
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                اكتب اسم اللعبة (بالعربية أو الإنجليزية) أو اسم الحزمة للبحث عنها في Google Play وAPKVision وF-Droid وAptoide وGitHub وجلبها وتحليلها تلقائياً.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_GAME_EXAMPLES.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={disableControls}
              onClick={() => {
                setQuery(sample);
                void runSearch(sample);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-teal-300 hover:bg-teal-50/60 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {sample}
            </button>
          ))}
        </div>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="مثال: Shattered Pixel Dungeon أو ماين كرافت أو Mindustry أو صب واي..."
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-4 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>

        <button
          type="submit"
          disabled={disableControls}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {isSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          <span>{isSearching ? 'جاري البحث...' : 'بحث عن APK اللعبة'}</span>
        </button>
      </form>

      {/* Live Proxy Download Progress for Selected Game */}
      {fetchingId && downloadProgress && (
        <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/50 p-3.5 dark:border-teal-900/60 dark:bg-teal-950/30">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-teal-950 dark:text-teal-100">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
              <span>
                جاري جلب ملف APK للعبة <strong>{fetchingName}</strong> عبر الوسيط...
              </span>
            </div>
            <span className="font-mono tabular-nums">
              {formatBytesArabic(downloadProgress.receivedBytes)}
              {downloadProgress.totalBytes > 0 ? ` / ${formatBytesArabic(downloadProgress.totalBytes)}` : ''}{' '}
              ({downloadProgress.percent}%)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-teal-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-150 dark:bg-teal-500"
              style={{ width: `${Math.max(4, downloadProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Search or Fetch Error */}
      {(searchError || fetchError) && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-xs text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>{fetchError || searchError}</span>
        </div>
      )}

      {/* Search Results */}
      {searchResponse && !isSearching && (
        <div className="mt-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>
              النتائج لـ <strong className="text-slate-900 dark:text-slate-100">&quot;{searchResponse.query}&quot;</strong>
              {searchResponse.searchTerms.length > 1 && (
                <span className="mr-1.5 text-[11px] text-slate-400">
                  (تم البحث أيضاً بـ: {searchResponse.searchTerms.slice(1).join('، ')})
                </span>
              )}
            </span>
            <span className="tabular-nums">
              تم العثور على <strong className="text-slate-900 dark:text-slate-100">{searchResponse.results.length}</strong> ملف APK
              من {searchResponse.sourcesChecked.join(' و ')}
            </span>
          </div>

          {searchResponse.results.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              لم يتم العثور على ملفات APK مطابقة لهذا الاسم. جرّب كتابة الاسم الإنجليزي الرسمي للعبة أو اسم الحزمة (مثل com.example.game).
            </div>
          ) : (
            <div className="grid max-h-[430px] grid-cols-1 gap-3 overflow-y-auto pl-1 md:grid-cols-2">
              {searchResponse.results.map((item) => {
                const isThisFetching = fetchingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/70 dark:hover:border-slate-700"
                  >
                    <div className="flex items-start gap-3">
                      {item.iconUrl ? (
                        <img
                          src={item.iconUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="h-12 w-12 shrink-0 rounded-xl border border-slate-200 bg-white object-cover dark:border-slate-700"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-900">
                          <Gamepad2 className="h-6 w-6" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {item.name}
                          </h3>
                          <span className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                            {item.source}
                          </span>
                        </div>

                        <div dir="ltr" className="truncate text-left font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {item.packageName}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                          <span>الإصدار {item.versionName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {item.sizeBytes > 0 ? formatBytesArabic(item.sizeBytes) : 'حجم غير معلن'}
                          </span>
                          {item.downloads > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatDownloadsArabic(item.downloads)}</span>
                            </>
                          )}
                          {item.rating !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                                <Star className="h-3 w-3 fill-current" />
                                <span>{item.rating.toFixed(1)}</span>
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              item.isTrusted
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.isTrusted ? (
                              <ShieldCheck className="h-3.5 w-3.5" />
                            ) : (
                              <PackageCheck className="h-3.5 w-3.5" />
                            )}
                            <span>{item.trustLabel}</span>
                          </span>

                          {item.hasObb && (
                            <span className="text-amber-700 dark:text-amber-400">
                              · يتطلب ملف OBB إضافي للعب الكامل
                            </span>
                          )}
                          {item.sizeBytes > 250 * 1024 * 1024 && item.withinProxyLimit && (
                            <span className="text-amber-700 dark:text-amber-400">
                              · ملف لعبة كبير؛ قد يستغرق الجلب والفك دقيقة
                            </span>
                          )}
                          {!item.withinProxyLimit && (
                            <span className="text-rose-700 dark:text-rose-400">
                              · يتجاوز حد الجلب المباشر (700 MB)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                      {item.hasDirectApk !== false && item.apkUrl ? (
                        <a
                          href={item.apkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>رابط APK مباشر</span>
                        </a>
                      ) : item.pageUrl ? (
                        <a
                          href={item.pageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>صفحة اللعبة على Google Play</span>
                        </a>
                      ) : (
                        <span />
                      )}

                      {item.hasDirectApk !== false && item.apkUrl ? (
                        <button
                          type="button"
                          disabled={disableControls || !item.withinProxyLimit}
                          onClick={() => void handleFetchAndAnalyze(item)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-40 dark:bg-teal-600 dark:hover:bg-teal-700 whitespace-nowrap shrink-0"
                        >
                          {isThisFetching ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {!item.withinProxyLimit
                              ? 'الحجم كبير جداً للوسيط'
                              : isThisFetching
                              ? 'جاري الجلب...'
                              : 'جلب وتحليل الآن'}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          معرّف رسمي (لا يوجد APK مجاني مباشر في المتجر)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
