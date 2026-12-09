import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  FileArchive,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import type { ApkWorkspace } from './types/apk';
import { createEntryFromBytes, exportWorkspaceAsArchive } from './utils/apkProcessor';
import { parseAndroidManifest } from './utils/axmlParser';
import { signAndExportApk } from './utils/apkSigner';
import { formatBytesArabic } from './utils/fileAnalysis';
import { generateSampleApkBuffer } from './utils/sampleApk';
import { processApkWithWorker } from './utils/workerClient';
import { FileUploadZone } from './components/FileUploadZone';
import { FileTreePanel, type FilterType } from './components/FileTreePanel';
import { FileInspectorPanel } from './components/FileInspectorPanel';
import { ManifestPanel } from './components/ManifestPanel';
import { ArscResourcesPanel } from './components/ArscResourcesPanel';
import { DexStringsPanel } from './components/DexStringsPanel';
import { AiAssistantPanel } from './components/AiAssistantPanel';
import { WorkspaceSummaryPanel } from './components/WorkspaceSummaryPanel';
import { MapDiscoveryPanel } from './components/MapDiscoveryPanel';

type ActiveTab = 'files' | 'maps' | 'manifest' | 'arsc' | 'dex' | 'ai';

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [workspace, setWorkspace] = useState<ApkWorkspace | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<FilterType>('all');
  const [activeTab, setActiveTab] = useState<ActiveTab>('files');

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [mapAiTrigger, setMapAiTrigger] = useState(0);

  const quickFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const handleLoadApkBuffer = useCallback(async (buffer: ArrayBuffer, fileName: string) => {
    setErrorMsg(null);
    setExportNotice(null);
    setIsProcessing(true);
    setProgressPercent(5);
    setProgressStage('جاري تهيئة قراءة الملف...');

    try {
      const parsed = await processApkWithWorker(buffer, fileName, (prog) => {
        setProgressPercent(prog.percent);
        setProgressStage(prog.stageArabic);
      });

      setWorkspace(parsed);
      setCheckedPaths(new Set());
      setSearchQuery('');
      setFilterType('all');
      setActiveTab('files');
      setShowUploadModal(false);

      // Select AndroidManifest.xml or first interesting asset automatically
      const paths = Object.keys(parsed.entries);
      const preferred =
        paths.find((p) => p === 'AndroidManifest.xml') ||
        paths.find((p) => p.endsWith('.json')) ||
        paths[0] ||
        null;
      setSelectedPath(preferred);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحليل ملف APK.');
    } finally {
      setIsProcessing(false);
    }
  }, []);

  const handleLoadSample = useCallback(async () => {
    setErrorMsg(null);
    setIsProcessing(true);
    setProgressPercent(10);
    setProgressStage('جاري إنشاء الحزمة النموذجية...');
    try {
      const { buffer, fileName } = await generateSampleApkBuffer();
      await handleLoadApkBuffer(buffer, fileName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر توليد الحزمة النموذجية.');
      setIsProcessing(false);
    }
  }, [handleLoadApkBuffer]);

  const stats = useMemo(() => {
    if (!workspace) return { total: 0, modified: 0, suspicious: 0 };
    const list = Object.values(workspace.entries);
    return {
      total: list.length,
      modified: list.filter((e) => e.isModified || e.isNew).length,
      suspicious: list.filter((e) => e.isSuspiciousEncrypted).length,
    };
  }, [workspace]);

  const selectedEntry = workspace && selectedPath ? workspace.entries[selectedPath] ?? null : null;

  const updateEntryBytes = useCallback((path: string, newBytes: Uint8Array) => {
    setWorkspace((prev) => {
      if (!prev || !prev.entries[path]) return prev;
      const existing = prev.entries[path];
      const updated = createEntryFromBytes(path, newBytes, existing.originalData, existing.isNew);
      const nextManifest =
        path === 'AndroidManifest.xml' ? parseAndroidManifest(newBytes) ?? prev.manifest : prev.manifest;
      return {
        ...prev,
        manifest: nextManifest,
        entries: {
          ...prev.entries,
          [path]: updated,
        },
      };
    });
  }, []);

  const handleRevertFile = useCallback((path: string) => {
    setWorkspace((prev) => {
      if (!prev || !prev.entries[path]) return prev;
      const existing = prev.entries[path];
      if (!existing.originalData) return prev;
      const restored = createEntryFromBytes(path, existing.originalData, existing.originalData, false);
      const nextManifest =
        path === 'AndroidManifest.xml'
          ? parseAndroidManifest(existing.originalData) ?? prev.manifest
          : prev.manifest;
      return {
        ...prev,
        manifest: nextManifest,
        entries: {
          ...prev.entries,
          [path]: restored,
        },
      };
    });
  }, []);

  const handleRevertAll = useCallback(() => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      const nextEntries: typeof prev.entries = {};
      for (const [k, entry] of Object.entries(prev.entries)) {
        if (entry.isNew || !entry.originalData) continue;
        nextEntries[k] = createEntryFromBytes(k, entry.originalData, entry.originalData, false);
      }
      const origManifest = nextEntries['AndroidManifest.xml']?.data;
      return {
        ...prev,
        manifest: origManifest ? parseAndroidManifest(origManifest) ?? prev.manifest : prev.manifest,
        entries: nextEntries,
      };
    });
  }, []);

  const handleDeleteFile = useCallback(
    (path: string) => {
      setWorkspace((prev) => {
        if (!prev || !prev.entries[path]) return prev;
        const nextEntries = { ...prev.entries };
        delete nextEntries[path];
        return { ...prev, entries: nextEntries };
      });
      setCheckedPaths((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      if (selectedPath === path) {
        setSelectedPath(null);
      }
    },
    [selectedPath]
  );

  const handleRenameFile = useCallback(
    (oldPath: string, newPath: string) => {
      const cleanNew = newPath.trim().replace(/^\/+/, '');
      if (!cleanNew || cleanNew === oldPath) return;

      setWorkspace((prev) => {
        if (!prev || !prev.entries[oldPath] || prev.entries[cleanNew]) return prev;
        const oldEntry = prev.entries[oldPath];
        const nextEntries = { ...prev.entries };
        delete nextEntries[oldPath];
        const renamed = createEntryFromBytes(cleanNew, oldEntry.data, oldEntry.originalData, true);
        renamed.isModified = true;
        nextEntries[cleanNew] = renamed;
        return { ...prev, entries: nextEntries };
      });

      if (selectedPath === oldPath) {
        setSelectedPath(cleanNew);
      }
    },
    [selectedPath]
  );

  const handleAddOrCreateFile = useCallback((filePath: string, bytesOrText: Uint8Array | string) => {
    const clean = filePath.trim().replace(/^\/+/, '');
    if (!clean) return;
    const data =
      typeof bytesOrText === 'string' ? new TextEncoder().encode(bytesOrText) : bytesOrText;

    setWorkspace((prev) => {
      if (!prev) return prev;
      const existing = prev.entries[clean];
      const entry = createEntryFromBytes(clean, data, existing ? existing.originalData : null, !existing);
      if (existing) entry.isModified = true;
      return {
        ...prev,
        entries: {
          ...prev.entries,
          [clean]: entry,
        },
      };
    });
    setSelectedPath(clean);
    setActiveTab('files');
  }, []);

  const handleToggleCheck = useCallback((path: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const triggerDownloadBlob = (blob: Blob, downloadName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExport = async (mode: 'selected_zip' | 'all_zip' | 'signed_apk') => {
    if (!workspace || isExporting) return;
    setIsExporting(true);
    setExportNotice(null);

    try {
      const baseName = workspace.fileName.replace(/\.(apk|zip)$/i, '');
      if (mode === 'selected_zip') {
        const paths = Array.from(checkedPaths);
        const blob = await exportWorkspaceAsArchive(workspace.entries, paths);
        triggerDownloadBlob(blob, `${baseName}_selected.zip`);
        setExportNotice(`تم تصدير ${paths.length} ملف محدد بصيغة ZIP.`);
      } else if (mode === 'all_zip') {
        const blob = await exportWorkspaceAsArchive(workspace.entries);
        triggerDownloadBlob(blob, `${baseName}_extracted.zip`);
        setExportNotice('تم تصدير كامل محتويات الحزمة بصيغة ZIP.');
      } else {
        const signed = await signAndExportApk(workspace.entries, (pct, stage) => {
          setProgressPercent(pct);
          setProgressStage(stage);
        });
        triggerDownloadBlob(signed.blob, `${baseName}_signed.apk`);
        setExportNotice(
          `تم توقيع وتصدير الحزمة بصيغة APK بنجاح (v1 JAR + v2 APK Sig Block 42). بصمة الشهادة SHA-256: ${signed.certificateFingerprintSha256.slice(0, 47)}...`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء تجميع أو توقيع الحزمة.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <input
        ref={quickFileInputRef}
        type="file"
        accept=".apk,.zip,.xapk"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            const buf = await f.arrayBuffer();
            await handleLoadApkBuffer(buf, f.name);
          }
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: Single-line brand title */}
          <button
            type="button"
            onClick={() => {
              if (workspace) setActiveTab('files');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            محلل حزم APK
          </button>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            {workspace ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('files')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'files'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  الملفات والمحرر
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('maps')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'maps'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  كشف الخرائط
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('manifest')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'manifest'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  البيان والصلاحيات
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('arsc')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'arsc'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  الموارد ARSC
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('dex')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'dex'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  تفكيك DEX
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('ai')}
                  className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'ai'
                      ? 'border-b-2 border-teal-600 text-slate-900 dark:border-teal-400 dark:text-white'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  المساعد الذكي
                </button>
              </>
            ) : (
              <>
                <a href="#upload-section" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
                  رفع الحزمة
                </a>
                <a href="#game-apk-search" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
                  بحث ألعاب APK
                </a>
                <a href="#capabilities-section" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
                  القدرات التحليلية
                </a>
                <a href="#ai-decryption-info" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
                  فك التشفير الذكي
                </a>
              </>
            )}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            {workspace ? (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleExport('signed_apk')}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{isExporting ? 'جاري التوقيع...' : 'توقيع وتصدير APK'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => quickFileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>اختيار ملف APK</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {!workspace ? (
          /* Initial Upload / Landing View */
          <div className="space-y-10">
            <section id="upload-section" className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl space-y-2">
                  <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-4xl [text-wrap:balance]">
                    استعراض وتحليل وتعديل حزم APK داخل المتصفح
                  </h1>
                  <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                    أداة هندسية متكاملة لفك ضغط تطبيقات أندرويد، وقراءة ملف البيان والصلاحيات، واستخراج نصوص DEX، وتحرير الملفات النصية والثنائية، وفك التشفير بمساعدة الذكاء الاصطناعي.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                  <span>{darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                </button>
              </div>

              <FileUploadZone
                onFileSelected={handleLoadApkBuffer}
                onLoadSample={handleLoadSample}
                isProcessing={isProcessing}
                progressPercent={progressPercent}
                progressStage={progressStage}
                errorMsg={errorMsg}
                successInfo={null}
              />
            </section>

            {/* Clean 4-column feature summary */}
            <section
              id="capabilities-section"
              className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-8 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800"
            >
              <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  01. استخراج وتحليل تلقائي
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  فك ضغط الحزمة مباشرة في المتصفح مع كشف الصيغ عبر Magic Bytes وحساب إنتروبيا شانون وتفكيك AXML الثنائي.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  02. تحرير النصوص وHex
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  معاينة الصور وتلوين صيغ JSON وXML ومحرر ثنائي Hex مع حفظ التعديلات في الجلسة والتراجع والاستبدال والحذف.
                </p>
              </div>

              <div id="ai-decryption-info" className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  03. فك التشفير بالذكاء الاصطناعي
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  ربط البايتات الأولى ودوال classes.dex مع Gemini لاقتراح وتنفيذ حتى 5 محاولات فك تشفير AES وXOR وBase64 وZlib.
                </p>
              </div>

              <div id="security-privacy" className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  04. معالجة محلية وتصدير مرن
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  تتم معالجة الملفات في متصفحك، مع تنزيل ملف مفرد أو ملفات محددة أو تصدير الحزمة الكاملة بصيغة ZIP أو APK.
                </p>
              </div>
            </section>
          </div>
        ) : (
          /* Loaded Workspace View */
          <div className="space-y-4">
            {/* Success / Status + Workspace Toolbar */}
            <FileUploadZone
              compact
              onFileSelected={handleLoadApkBuffer}
              onLoadSample={handleLoadSample}
              isProcessing={isProcessing}
              progressPercent={progressPercent}
              progressStage={progressStage}
              errorMsg={errorMsg}
              successInfo={{
                fileName: workspace.fileName,
                fileSize: workspace.fileSize,
                packageName: workspace.manifest?.packageName || 'غير محدد',
              }}
            />

            {showUploadModal && (
              <div className="rounded-2xl border border-slate-200 bg-slate-100/70 p-4 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    فتح حزمة APK أخرى
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowUploadModal(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    إغلاق
                  </button>
                </div>
                <FileUploadZone
                  onFileSelected={handleLoadApkBuffer}
                  onLoadSample={handleLoadSample}
                  isProcessing={isProcessing}
                  progressPercent={progressPercent}
                  progressStage={progressStage}
                  errorMsg={null}
                  successInfo={null}
                />
              </div>
            )}

            {exportNotice && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/30 dark:text-teal-200">
                <span>{exportNotice}</span>
                <button
                  type="button"
                  onClick={() => setExportNotice(null)}
                  className="font-semibold hover:underline shrink-0"
                >
                  إخفاء
                </button>
              </div>
            )}

            {/* Post-upload Summary Dashboard */}
            <WorkspaceSummaryPanel
              workspace={workspace}
              onSelectFile={(p) => {
                setSelectedPath(p);
                setActiveTab('files');
              }}
            />

            {/* Workspace Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              {/* Mobile/Tablet View Switcher + Summary Stats */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex md:hidden items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
                  {(
                    [
                      ['files', 'الملفات'],
                      ['maps', 'الخرائط'],
                      ['manifest', 'البيان'],
                      ['arsc', 'ARSC'],
                      ['dex', 'DEX'],
                      ['ai', 'المساعد'],
                    ] as Array<[ActiveTab, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        activeTab === id
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <span>
                    الملفات: <strong className="text-slate-900 dark:text-slate-100">{stats.total}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    حجم الحزمة: <strong className="text-slate-900 dark:text-slate-100">{formatBytesArabic(workspace.fileSize)}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    عالية الإنتروبيا: <strong className="text-amber-700 dark:text-amber-400">{stats.suspicious}</strong>
                  </span>
                  {stats.modified > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-teal-700 dark:text-teal-300">
                        معدّلة: {stats.modified}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Workspace Global Actions */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('maps')}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'maps'
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>كشف الخرائط وتجميعها</span>
                </button>

                {stats.modified > 0 && (
                  <button
                    type="button"
                    onClick={handleRevertAll}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>تراجع عن كل التعديلات</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExport('all_zip')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  <span>تنزيل الكل ZIP</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowUploadModal((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>حزمة جديدة</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  aria-label="تبديل السمة"
                >
                  {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* Active Workspace Content */}
            {activeTab === 'files' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="h-[640px] lg:col-span-4 xl:col-span-3">
                  <FileTreePanel
                    entries={workspace.entries}
                    selectedPath={selectedPath}
                    checkedPaths={checkedPaths}
                    searchQuery={searchQuery}
                    filterType={filterType}
                    onSearchChange={setSearchQuery}
                    onFilterChange={setFilterType}
                    onSelectFile={(p) => setSelectedPath(p)}
                    onToggleCheck={handleToggleCheck}
                    onDownloadSelectedZip={() => void handleExport('selected_zip')}
                    onAddNewFile={(p, content) => handleAddOrCreateFile(p, content)}
                  />
                </div>

                <div className="min-h-[640px] lg:col-span-8 xl:col-span-6">
                  <FileInspectorPanel
                    entry={selectedEntry}
                    manifest={workspace.manifest}
                    dexStrings={workspace.dexStrings}
                    arscTable={workspace.arscTable}
                    onOpenDexTab={() => setActiveTab('dex')}
                    onSaveBytes={updateEntryBytes}
                    onRevertFile={handleRevertFile}
                    onDeleteFile={handleDeleteFile}
                    onRenameFile={handleRenameFile}
                    onReplaceFile={updateEntryBytes}
                    onAddDecodedFile={(newPath, bytes) => handleAddOrCreateFile(newPath, bytes)}
                  />
                </div>

                <div className="hidden h-[640px] xl:block xl:col-span-3">
                  <AiAssistantPanel
                    workspace={workspace}
                    selectedEntry={selectedEntry}
                    onOpenFile={(p) => {
                      setSelectedPath(p);
                      setActiveTab('files');
                    }}
                    onEditTextFile={(p, newText) => {
                      updateEntryBytes(p, new TextEncoder().encode(newText));
                    }}
                    onDiscoverMaps={(autoAnalyze) => {
                      setActiveTab('maps');
                      if (autoAnalyze) setMapAiTrigger((c) => c + 1);
                    }}
                  />
                </div>
              </div>
            )}

            {activeTab === 'maps' && (
              <MapDiscoveryPanel
                workspace={workspace}
                autoRunAiTrigger={mapAiTrigger}
                onOpenFile={(p) => {
                  setSelectedPath(p);
                  setActiveTab('files');
                }}
              />
            )}

            {activeTab === 'manifest' && <ManifestPanel manifest={workspace.manifest} />}

            {activeTab === 'arsc' && <ArscResourcesPanel arscTable={workspace.arscTable} />}

            {activeTab === 'dex' && (
              <DexStringsPanel
                dexStrings={workspace.dexStrings}
                dexClasses={workspace.dexClasses}
                dexMethods={workspace.dexMethods}
                dexFilesCount={workspace.dexFilesCount}
                entries={workspace.entries}
              />
            )}

            {activeTab === 'ai' && (
              <div className="h-[640px]">
                <AiAssistantPanel
                  workspace={workspace}
                  selectedEntry={selectedEntry}
                  onOpenFile={(p) => {
                    setSelectedPath(p);
                    setActiveTab('files');
                  }}
                  onEditTextFile={(p, newText) => {
                    updateEntryBytes(p, new TextEncoder().encode(newText));
                  }}
                  onDiscoverMaps={(autoAnalyze) => {
                    setActiveTab('maps');
                    if (autoAnalyze) setMapAiTrigger((c) => c + 1);
                  }}
                />
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
