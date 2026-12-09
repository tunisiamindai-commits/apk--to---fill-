import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Upload,
  Globe,
  FileArchive,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { formatBytesArabic } from '../utils/fileAnalysis';
import { fetchApkViaProxyWithProgress, type ProxyDownloadProgress } from '../utils/http';
import { GameApkSearchPanel } from './GameApkSearchPanel';

interface FileUploadZoneProps {
  onFileSelected: (buffer: ArrayBuffer, fileName: string) => Promise<void>;
  onLoadSample: () => Promise<void>;
  isProcessing: boolean;
  progressPercent: number;
  progressStage: string;
  errorMsg: string | null;
  successInfo: {
    fileName: string;
    fileSize: number;
    packageName: string;
  } | null;
  compact?: boolean;
}

export const FileUploadZone: React.FC<FileUploadZoneProps> = ({
  onFileSelected,
  onLoadSample,
  isProcessing,
  progressPercent,
  progressStage,
  errorMsg,
  successInfo,
  compact = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isFetchingProxy, setIsFetchingProxy] = useState(false);
  const [proxyProgress, setProxyProgress] = useState<ProxyDownloadProgress | null>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLocalError(null);
    const file = files[0];
    try {
      const buffer = await file.arrayBuffer();
      await onFileSelected(buffer, file.name);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'تعذر قراءة الملف المختار.');
    }
  };

  const handleFetchRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = remoteUrl.trim();
    if (!trimmed) {
      setLocalError('يرجى إدخال رابط مباشر لملف APK.');
      return;
    }

    setLocalError(null);
    setIsFetchingProxy(true);
    setProxyProgress({ receivedBytes: 0, totalBytes: 0, percent: 4 });
    try {
      const { buffer, fileName } = await fetchApkViaProxyWithProgress(
        trimmed,
        'remote-app.apk',
        (prog) => setProxyProgress(prog)
      );
      await onFileSelected(buffer, fileName);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'حدث خطأ أثناء جلب الملف عبر الخادم الوسيط.');
    } finally {
      setIsFetchingProxy(false);
      setProxyProgress(null);
    }
  };

  const displayError = localError || errorMsg;
  const busy = isProcessing || isFetchingProxy;

  return (
    <div className="w-full space-y-4">
      {successInfo && !busy && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-semibold">تم إرفاق الملف بنجاح ✅</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emerald-800 dark:text-emerald-200 tabular-nums">
            <span>
              الاسم: <strong className="font-mono">{successInfo.fileName}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              الحجم: <strong>{formatBytesArabic(successInfo.fileSize)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              اسم الحزمة: <strong className="font-mono">{successInfo.packageName}</strong>
            </span>
          </div>
        </div>
      )}

      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-sm text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div>
            <p className="font-semibold">تعذر إرفاق أو تحليل الملف</p>
            <p className="mt-0.5 text-xs leading-relaxed opacity-90">{displayError}</p>
          </div>
        </div>
      )}

      {busy && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 dark:border-teal-900/60 dark:bg-slate-900">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-slate-700 dark:text-slate-200">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
              <span>
                {isFetchingProxy
                  ? `جاري تنزيل ملف APK عبر الخادم الوسيط${
                      proxyProgress && proxyProgress.receivedBytes > 0
                        ? ` (${formatBytesArabic(proxyProgress.receivedBytes)}${
                            proxyProgress.totalBytes > 0
                              ? ` / ${formatBytesArabic(proxyProgress.totalBytes)}`
                              : ''
                          })`
                        : '...'
                    }`
                  : progressStage}
              </span>
            </div>
            <span className="font-mono tabular-nums text-teal-700 dark:text-teal-300">
              {isFetchingProxy ? `${proxyProgress?.percent ?? 4}%` : `${progressPercent}%`}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-200 dark:bg-teal-500"
              style={{
                width: `${
                  isFetchingProxy ? Math.max(4, proxyProgress?.percent ?? 20) : Math.max(4, progressPercent)
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {!compact && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
          {/* Drag & Drop + File Picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            className={`lg:col-span-7 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
              isDragging
                ? 'border-teal-500 bg-teal-50/60 dark:border-teal-400 dark:bg-teal-950/30'
                : 'border-slate-300 bg-white hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
            }`}
          >
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
              <FileArchive className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              اسحب وأفلت ملف APK هنا
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
              تتم معالجة الحزمة وفك ضغطها وتحليل النصوص والبيانات داخل متصفحك مباشرة دون رفع الملفات لخوادم خارجية.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".apk,.zip,.xapk,application/vnd.android.package-archive,application/zip"
              className="hidden"
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>اختيار ملف APK</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onLoadSample()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>تجربة حزمة نموذجية</span>
              </button>
            </div>
          </div>

          {/* Direct URL via Proxy */}
          <form
            onSubmit={(e) => void handleFetchRemote(e)}
            className="lg:col-span-5 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <div>
              <div className="mb-3 flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Globe className="h-4 w-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  جلب APK من رابط مباشر
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                أدخل رابطاً مباشراً لملف APK وسيقوم الخادم الوسيط بجلبه لتجاوز قيود CORS وإرساله للمتصفح لتحليله.
              </p>

              <div className="mt-4">
                <label htmlFor="apk-url-input" className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  الرابط المباشر للملف
                </label>
                <input
                  id="apk-url-input"
                  type="url"
                  dir="ltr"
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="https://example.com/app-release.apk"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
            >
              {isFetchingProxy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>جاري الجلب...</span>
                </>
              ) : (
                <>
                  <Globe className="h-4 w-4" />
                  <span>جلب الملف عبر الوسيط</span>
                </>
              )}
            </button>
          </form>
        </div>
      )}

      {!compact && (
        <div id="game-apk-search">
          <GameApkSearchPanel busy={busy} onApkFetched={onFileSelected} />
        </div>
      )}
    </div>
  );
};
