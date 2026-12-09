import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit2,
  KeyRound,
  Loader2,
  Replace,
  RotateCcw,
  Trash2,
  XCircle,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  Shield,
  Layers,
} from 'lucide-react';
import type {
  ApkEntry,
  DecryptionAttemptResult,
  DecryptionPlanResponse,
  DexStringItem,
  ParsedArscTable,
  ParsedManifest,
} from '../types/apk';
import { buildHexAndAsciiPreview, formatBytesArabic } from '../utils/fileAnalysis';
import { collectCryptoCluesForAi } from '../utils/dexParser';
import { runDecryptionAttempts } from '../utils/cryptoPipeline';
import { safeFetchJson } from '../utils/http';
import { ArscResourcesPanel } from './ArscResourcesPanel';
import { CodeSyntaxViewer } from './CodeSyntaxViewer';
import { HexEditor } from './HexEditor';

interface FileInspectorPanelProps {
  entry: ApkEntry | null;
  manifest: ParsedManifest | null;
  dexStrings: DexStringItem[];
  arscTable: ParsedArscTable | null;
  onOpenDexTab: () => void;
  onSaveBytes: (path: string, newBytes: Uint8Array) => void;
  onRevertFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onRenameFile: (oldPath: string, newPath: string) => void;
  onReplaceFile: (path: string, newBytes: Uint8Array) => void;
  onAddDecodedFile: (newPath: string, bytes: Uint8Array) => void;
}

const API_TO_ANDROID: Record<string, string> = {
  '21': 'Android 5.0 (Lollipop)',
  '22': 'Android 5.1',
  '23': 'Android 6.0 (Marshmallow)',
  '24': 'Android 7.0 (Nougat)',
  '25': 'Android 7.1',
  '26': 'Android 8.0 (Oreo)',
  '27': 'Android 8.1',
  '28': 'Android 9 (Pie)',
  '29': 'Android 10',
  '30': 'Android 11',
  '31': 'Android 12',
  '32': 'Android 12L',
  '33': 'Android 13',
  '34': 'Android 14',
  '35': 'Android 15',
};

export const FileInspectorPanel: React.FC<FileInspectorPanelProps> = ({
  entry,
  manifest,
  dexStrings,
  arscTable,
  onOpenDexTab,
  onSaveBytes,
  onRevertFile,
  onDeleteFile,
  onRenameFile,
  onReplaceFile,
  onAddDecodedFile,
}) => {
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [viewMode, setViewMode] = useState<'auto' | 'hex'>('auto');
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [imageZoom, setImageZoom] = useState(1);

  // AI Decryption state
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [decryptPlan, setDecryptPlan] = useState<DecryptionPlanResponse | null>(null);
  const [attemptResults, setAttemptResults] = useState<DecryptionAttemptResult[]>([]);

  useEffect(() => {
    setViewMode('auto');
    setIsRenaming(false);
    setRenameDraft(entry?.path ?? '');
    setImageZoom(1);
    setDecryptError(null);
    setDecryptPlan(null);
    setAttemptResults([]);
  }, [entry?.path]);

  const imageUrl = useMemo(() => {
    if (!entry || entry.category !== 'image') return null;
    const copy = new Uint8Array(entry.data.byteLength);
    copy.set(entry.data);
    const blob = new Blob([copy], { type: entry.magic.mimeType || 'image/png' });
    return URL.createObjectURL(blob);
  }, [entry]);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const decodedSuccessResult = useMemo(
    () => attemptResults.find((r) => r.success && r.outputBytes),
    [attemptResults]
  );

  const decodedImageUrl = useMemo(() => {
    if (!decodedSuccessResult?.outputBytes) return null;
    const isImage = decodedSuccessResult.detectedType.includes('صورة') || decodedSuccessResult.detectedType.includes('SVG');
    if (!isImage) return null;
    const copy = new Uint8Array(decodedSuccessResult.outputBytes.byteLength);
    copy.set(decodedSuccessResult.outputBytes);
    const blob = new Blob([copy]);
    return URL.createObjectURL(blob);
  }, [decodedSuccessResult]);

  useEffect(() => {
    return () => {
      if (decodedImageUrl) URL.revokeObjectURL(decodedImageUrl);
    };
  }, [decodedImageUrl]);

  if (!entry) {
    return (
      <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          اختر ملفاً من الشجرة لاستعراضه وتحليله وتعديله
        </p>
        <p className="mt-1.5 max-w-md text-xs text-slate-500 dark:text-slate-400">
          يمكنك معاينة الصور وتحرير ملفات JSON وXML والنصوص مع تلوين الصيغة، أو تعديل البايتات عبر محرر Hex وفك تشفير الملفات المبهمة بالذكاء الاصطناعي.
        </p>
      </div>
    );
  }

  const handleDownloadSingle = () => {
    // Decoded AXML files download as readable UTF-8 XML text as requested
    if (entry.decodedXmlText) {
      const blob = new Blob([entry.decodedXmlText], { type: 'application/xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name.endsWith('.xml') ? entry.name : `${entry.name}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const copy = new Uint8Array(entry.data.byteLength);
    copy.set(entry.data);
    const blob = new Blob([copy], { type: entry.magic.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadDecoded = (bytes: Uint8Array) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `decoded_${entry.name}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAiDecrypt = async () => {
    setIsDecrypting(true);
    setDecryptError(null);
    setDecryptPlan(null);
    setAttemptResults([]);

    try {
      const { hexPreview, asciiPreview } = buildHexAndAsciiPreview(entry.data, 2048);
      const dexClues = collectCryptoCluesForAi(dexStrings, entry.path);

      const { ok, data, errorText } = await safeFetchJson<DecryptionPlanResponse>('/api/ai/decrypt-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: entry.path,
          fileSize: entry.size,
          entropy: entry.entropy,
          magicType: entry.magic.labelArabic,
          hexPreview,
          asciiPreview,
          dexClues,
        }),
      });

      if (!ok || !data) {
        throw new Error(errorText || 'فشل تحليل التشفير عبر الذكاء الاصطناعي.');
      }

      const plan = data;
      setDecryptPlan(plan);

      const results = await runDecryptionAttempts(entry.data, entry.name, plan.attempts || []);
      setAttemptResults(results);
    } catch (err) {
      setDecryptError(err instanceof Error ? err.message : 'حدث خطأ أثناء محاولة فك التشفير.');
    } finally {
      setIsDecrypting(false);
    }
  };

  const isTextEligible =
    Boolean(entry.decodedXmlText) ||
    entry.magic.isLikelyText ||
    entry.category === 'text' ||
    entry.category === 'json' ||
    entry.category === 'xml';

  // For files <= 1 MB we pass decoded string; for > 1 MB we pass rawBytes so CodeSyntaxViewer slices only 100 KB initially!
  const smallTextValue =
    entry.decodedXmlText
      ? entry.decodedXmlText
      : isTextEligible && entry.size <= 1_048_576
      ? new TextDecoder('utf-8', { fatal: false }).decode(entry.data)
      : undefined;

  const isManifestFile = entry.path === 'AndroidManifest.xml' && manifest !== null;
  const activities = manifest?.components.filter((c) => c.type === 'activity') ?? [];
  const services = manifest?.components.filter((c) => c.type === 'service') ?? [];
  const receivers = manifest?.components.filter((c) => c.type === 'receiver') ?? [];

  return (
    <div className="flex h-full flex-col gap-3">
      {/* File Metadata & Action Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = renameDraft.trim().replace(/^\/+/, '');
                  if (clean && clean !== entry.path) {
                    onRenameFile(entry.path, clean);
                  }
                  setIsRenaming(false);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  dir="ltr"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="w-full max-w-md rounded-lg border border-teal-500 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
                >
                  حفظ الاسم
                </button>
                <button
                  type="button"
                  onClick={() => setIsRenaming(false)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  إلغاء
                </button>
              </form>
            ) : (
              <h2 dir="ltr" className="truncate text-right font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                {entry.path}
              </h2>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{entry.magic.labelArabic}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytesArabic(entry.size)}</span>
              <span aria-hidden="true">·</span>
              <span>
                الإنتروبيا:{' '}
                <strong
                  className={
                    entry.entropy >= 7.0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-700 dark:text-slate-200'
                  }
                >
                  {entry.entropy.toFixed(2)} / 8.00
                </strong>{' '}
                ({entry.entropyLabelArabic})
              </span>
              {entry.isModified && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-teal-700 dark:text-teal-300">معدّل في الجلسة</span>
                </>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={replaceInputRef}
              type="file"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const buf = await file.arrayBuffer();
                  onReplaceFile(entry.path, new Uint8Array(buf));
                }
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={handleDownloadSingle}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{entry.decodedXmlText ? 'تنزيل XML' : 'تنزيل'}</span>
            </button>

            <button
              type="button"
              onClick={() => replaceInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Replace className="h-3.5 w-3.5" />
              <span>استبدال</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRenameDraft(entry.path);
                setIsRenaming(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>إعادة تسمية</span>
            </button>

            {entry.isModified && (
              <button
                type="button"
                onClick={() => onRevertFile(entry.path)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>تراجع</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onDeleteFile(entry.path)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>حذف</span>
            </button>
          </div>
        </div>

        {/* View switcher + AI Decryption trigger */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setViewMode('auto')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'auto'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              المعاينة والمحرر
            </button>
            <button
              type="button"
              onClick={() => setViewMode('hex')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'hex'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              محرر Hex الثنائي
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {entry.magic.formatId === 'dex' && (
              <button
                type="button"
                onClick={onOpenDexTab}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 whitespace-nowrap shrink-0"
              >
                <span>تفكيك الأصناف والدوال (Dalvik)</span>
              </button>
            )}

            {(entry.isSuspiciousEncrypted || entry.category === 'binary' || entry.magic.formatId === 'base64') && (
              <button
                type="button"
                disabled={isDecrypting}
                onClick={() => void handleAiDecrypt()}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  entry.isSuspiciousEncrypted
                    ? 'bg-amber-600 text-white hover:bg-amber-700'
                    : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                } disabled:opacity-50`}
              >
                {isDecrypting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>جاري التحليل وفك التشفير...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="h-4 w-4" />
                    <span>حاول فك التشفير بالذكاء الاصطناعي</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Arabic Summary Beside/Above AndroidManifest.xml Editor */}
      {isManifestFile && manifest && viewMode === 'auto' && (
        <div className="rounded-2xl border border-teal-200 bg-white p-4 dark:border-teal-900/60 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Shield className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <span>ملخص بيان التطبيق (AndroidManifest.xml)</span>
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {manifest.isBinaryAxml ? 'مصدر ثنائي AXML مفكوك تلقائياً' : 'مصدر XML نصي'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 tabular-nums">
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">اسم الحزمة</div>
              <div dir="ltr" className="mt-0.5 truncate text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                {manifest.packageName}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">رقم الإصدار</div>
              <div dir="ltr" className="mt-0.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                {manifest.versionName} (Code {manifest.versionCode})
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">أدنى إصدار أندرويد</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                API {manifest.minSdkVersion}{' '}
                {API_TO_ANDROID[manifest.minSdkVersion] ? `(${API_TO_ANDROID[manifest.minSdkVersion]})` : ''}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">الإصدار المستهدف</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                API {manifest.targetSdkVersion}
              </div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* Permissions */}
            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="mb-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                الصلاحيات ({manifest.permissions.length})
              </div>
              {manifest.permissions.length === 0 ? (
                <p className="text-[11px] text-slate-400">لا توجد صلاحيات.</p>
              ) : (
                <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px]">
                  {manifest.permissions.map((p) => (
                    <li key={p.name} className="flex flex-col border-b border-slate-100 pb-1 last:border-0 dark:border-slate-800">
                      <span dir="ltr" className="text-right font-mono font-medium text-slate-800 dark:text-slate-200">
                        {p.name}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">{p.descriptionArabic}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Activities, Services, Receivers */}
            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                <Layers className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                <span>
                  الأنشطة ({activities.length}) · الخدمات ({services.length}) · المستقبلات ({receivers.length})
                </span>
              </div>
              {manifest.components.length === 0 ? (
                <p className="text-[11px] text-slate-400">لا توجد مكونات مسجلة.</p>
              ) : (
                <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px]">
                  {manifest.components.map((c, idx) => (
                    <li
                      key={`${c.type}:${c.name}:${idx}`}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-0 dark:border-slate-800"
                    >
                      <span dir="ltr" className="truncate font-mono text-slate-800 dark:text-slate-200">
                        {c.name}
                      </span>
                      <span className="shrink-0 text-slate-500 dark:text-slate-400">
                        {c.type === 'activity'
                          ? 'نشاط'
                          : c.type === 'service'
                          ? 'خدمة'
                          : c.type === 'receiver'
                          ? 'مستقبل'
                          : 'مزود'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Suspicious encryption alert */}
      {entry.isSuspiciousEncrypted && !decryptPlan && !isDecrypting && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              يُظهر هذا الملف مؤشرات تشفير أو ترميز أو ضغط (إنتروبيا {entry.entropy.toFixed(2)} — {entry.magic.labelArabic}). يمكنك الضغط على زر فك التشفير بالذكاء الاصطناعي لتحليل أول 2 كيلوبايت ودوال classes.dex.
            </span>
          </div>
        </div>
      )}

      {/* AI Decryption Report Panel */}
      {(decryptError || decryptPlan) && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              تقرير فك التشفير بمساعدة الذكاء الاصطناعي
            </h3>
            {decryptPlan && (
              <span className="text-xs font-medium text-teal-700 dark:text-teal-300">
                التقنية المشتبه بها: {decryptPlan.suspectedMethod}
              </span>
            )}
          </div>

          {decryptError && (
            <p className="text-xs text-rose-700 dark:text-rose-300">{decryptError}</p>
          )}

          {decryptPlan && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                <p>{decryptPlan.analysisArabic}</p>
                {decryptPlan.keyLocationClue && (
                  <p className="mt-1.5 font-medium text-slate-900 dark:text-slate-100">
                    دليل المفتاح من classes.dex: {decryptPlan.keyLocationClue}
                  </p>
                )}
              </div>

              {/* Attempts Log (up to 5) */}
              <div className="space-y-2">
                {attemptResults.map((res) => (
                  <div
                    key={res.attemptIndex}
                    className={`rounded-xl border p-3 text-xs ${
                      res.success
                        ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/30'
                        : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold">
                        {res.success ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <span className="text-slate-900 dark:text-slate-100">
                          المحاولة {res.attemptIndex}: {res.nameArabic}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {res.success
                          ? `نجاح (${res.detectedType} · إنتروبيا ${res.entropyAfter.toFixed(2)})`
                          : res.errorMessage || `فشل (${res.detectedType})`}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-400">{res.explanationArabic}</p>
                  </div>
                ))}
              </div>

              {/* Decoded Result Showcase */}
              {decodedSuccessResult?.outputBytes && (
                <div className="space-y-2.5 rounded-xl border border-emerald-300 bg-white p-3 dark:border-emerald-800 dark:bg-slate-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      النتيجة المفكوكة ({decodedSuccessResult.detectedType} · {formatBytesArabic(decodedSuccessResult.outputBytes.byteLength)})
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadDecoded(decodedSuccessResult.outputBytes!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>تنزيل الناتج</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const ext = decodedSuccessResult.detectedType.includes('JSON')
                            ? '.decoded.json'
                            : decodedSuccessResult.detectedType.includes('XML')
                            ? '.decoded.xml'
                            : '.decoded.txt';
                          onAddDecodedFile(`${entry.path}${ext}`, decodedSuccessResult.outputBytes!);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <span>حفظ كملف داخل الحزمة</span>
                      </button>
                    </div>
                  </div>

                  {decodedImageUrl ? (
                    <div className="flex justify-center rounded-lg bg-slate-100 p-4 dark:bg-slate-900">
                      <img
                        src={decodedImageUrl}
                        alt="معاينة الصورة المفكوكة"
                        referrerPolicy="no-referrer"
                        className="max-h-64 rounded object-contain"
                      />
                    </div>
                  ) : (
                    <pre
                      dir="ltr"
                      className="max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-left font-mono text-xs text-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {decodedSuccessResult.previewText}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Content Viewer / Editor */}
      <div className="min-h-[400px] flex-1">
        {viewMode === 'hex' ? (
          <HexEditor
            data={entry.data}
            isModified={entry.isModified}
            onSaveBytes={(bytes) => onSaveBytes(entry.path, bytes)}
            onRevert={() => onRevertFile(entry.path)}
          />
        ) : entry.category === 'image' && imageUrl ? (
          <div className="flex h-full min-h-[400px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                معاينة الصورة ({entry.magic.labelArabic})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setImageZoom((z) => Math.max(0.25, z - 0.25))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  title="تصغير"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-12 text-center font-mono text-xs tabular-nums">
                  {Math.round(imageZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setImageZoom((z) => Math.min(4, z + 0.25))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  title="تكبير"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] p-8 dark:bg-[radial-gradient(#334155_1px,transparent_1px)]">
              <img
                src={imageUrl}
                alt={entry.name}
                referrerPolicy="no-referrer"
                style={{ transform: `scale(${imageZoom})` }}
                className="max-h-[340px] max-w-full rounded object-contain transition-transform"
              />
            </div>
          </div>
        ) : entry.magic.formatId === 'arsc' && arscTable ? (
          <ArscResourcesPanel arscTable={arscTable} />
        ) : isTextEligible ? (
          <CodeSyntaxViewer
            fileName={entry.path}
            initialText={smallTextValue}
            rawBytes={entry.decodedXmlText ? undefined : entry.data}
            isModified={entry.isModified}
            isDecodedAxml={Boolean(entry.decodedXmlText)}
            formatId={entry.magic.formatId}
            onSaveText={(newText) => {
              const encoded = new TextEncoder().encode(newText);
              onSaveBytes(entry.path, encoded);
            }}
            onRevert={() => onRevertFile(entry.path)}
          />
        ) : (
          <HexEditor
            data={entry.data}
            isModified={entry.isModified}
            onSaveBytes={(bytes) => onSaveBytes(entry.path, bytes)}
            onRevert={() => onRevertFile(entry.path)}
          />
        )}
      </div>
    </div>
  );
};
