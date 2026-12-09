import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Compass,
  Download,
  ExternalLink,
  Grid,
  Image as ImageIcon,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import type {
  AiMapAnalysisReport,
  ApkWorkspace,
  MapCandidatePart,
  MapDiscoveryResult,
  ParsedTileGrid,
} from '../types/apk';
import { formatBytesArabic } from '../utils/fileAnalysis';
import { safeFetchJson } from '../utils/http';
import { discoverMapsInWorkspace, exportMapPartsZip } from '../utils/mapDiscovery';

interface MapDiscoveryPanelProps {
  workspace: ApkWorkspace;
  autoRunAiTrigger?: number;
  onOpenFile: (path: string) => void;
}

function getTileColor(id: number): string {
  if (id <= 0) return '#e2e8f0';
  const palette = [
    '#0f766e', // 1: teal/grass
    '#0284c7', // 2: water/sky
    '#64748b', // 3: wall/stone
    '#d97706', // 4: sand/path
    '#15803d', // 5: forest
    '#b91c1c', // 6: hazard/lava
    '#7c3aed', // 7: portal/special
    '#1e293b', // 8: deep rock
  ];
  if (id <= palette.length) return palette[id - 1];
  const hue = (id * 53) % 360;
  return `hsl(${hue} 58% 46%)`;
}

const GridCanvasPreview: React.FC<{
  grid: ParsedTileGrid;
  layerIdx: number;
}> = ({ grid, layerIdx }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);
  const layer = grid.layers[layerIdx] ?? grid.layers[0];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layer) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const maxCanvasW = 560;
    const maxCanvasH = 300;
    const cellSize = Math.max(
      3,
      Math.min(24, Math.floor(Math.min(maxCanvasW / grid.width, maxCanvasH / grid.height)))
    );

    canvas.width = grid.width * cellSize;
    canvas.height = grid.height * cellSize;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        const val = layer.data[y * grid.width + x] ?? 0;
        ctx.fillStyle = getTileColor(val);
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        if (cellSize >= 8) {
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
          ctx.lineWidth = 0.5;
          ctx.strokeRect(x * cellSize, y * cellSize, cellSize, cellSize);
        }
      }
    }
  }, [grid, layer]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !layer || canvas.width === 0 || canvas.height === 0) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    const col = Math.floor((px / canvas.width) * grid.width);
    const row = Math.floor((py / canvas.height) * grid.height);
    if (col >= 0 && col < grid.width && row >= 0 && row < grid.height) {
      const val = layer.data[row * grid.width + col] ?? 0;
      setHoverInfo(`الخلية (${col}, ${row}) = بلاطة #${val}`);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-center overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-3 dark:border-slate-800 dark:bg-slate-950">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="max-w-full cursor-crosshair rounded shadow-xs"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
        <span>
          الأبعاد: {grid.width} × {grid.height} · الطبقة: {layer?.name}
        </span>
        <span className="font-mono">{hoverInfo ?? 'حرّك المؤشر فوق الشبكة لمعرفة رقم البلاطة'}</span>
      </div>
    </div>
  );
};

export const MapDiscoveryPanel: React.FC<MapDiscoveryPanelProps> = ({
  workspace,
  autoRunAiTrigger = 0,
  onOpenFile,
}) => {
  const [scanTick, setScanTick] = useState(0);
  const discovery: MapDiscoveryResult = useMemo(
    () => discoverMapsInWorkspace(workspace),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspace, scanTick]
  );

  const [selectedPartPath, setSelectedPartPath] = useState<string | null>(() => {
    const withGrid = discovery.parts.find((p) => p.parsedGrid !== null);
    const withImg = discovery.parts.find((p) => p.isImagePreviewable);
    return withGrid?.path ?? withImg?.path ?? discovery.parts[0]?.path ?? null;
  });

  const [layerIdx, setLayerIdx] = useState(0);
  const [isExportingZip, setIsExportingZip] = useState(false);

  // AI Map Analysis state
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiReport, setAiReport] = useState<AiMapAnalysisReport | null>(null);

  useEffect(() => {
    const withGrid = discovery.parts.find((p) => p.parsedGrid !== null);
    const withImg = discovery.parts.find((p) => p.isImagePreviewable);
    setSelectedPartPath(withGrid?.path ?? withImg?.path ?? discovery.parts[0]?.path ?? null);
    setLayerIdx(0);
    setAiReport(null);
    setAiError(null);
  }, [workspace.fileName]);

  const selectedPart: MapCandidatePart | null = useMemo(
    () => discovery.parts.find((p) => p.path === selectedPartPath) ?? discovery.parts[0] ?? null,
    [discovery.parts, selectedPartPath]
  );

  const selectedImageUrl = useMemo(() => {
    if (!selectedPart || !selectedPart.isImagePreviewable) return null;
    const entry = workspace.entries[selectedPart.path];
    if (!entry) return null;
    const copy = new Uint8Array(entry.data.byteLength);
    copy.set(entry.data);
    const blob = new Blob([copy], { type: entry.magic.mimeType || 'image/png' });
    return URL.createObjectURL(blob);
  }, [selectedPart, workspace.entries]);

  useEffect(() => {
    return () => {
      if (selectedImageUrl) URL.revokeObjectURL(selectedImageUrl);
    };
  }, [selectedImageUrl]);

  const handleRunAiAnalysis = async () => {
    if (isAnalyzingAi) return;
    setIsAnalyzingAi(true);
    setAiError(null);

    try {
      const payload = {
        apkName: workspace.fileName,
        parts: discovery.parts.slice(0, 25).map((p) => ({
          path: p.path,
          size: p.size,
          formatLabel: p.formatLabel,
          engineGuess: p.engineGuess,
          confidencePercent: p.confidencePercent,
          reasonsArabic: p.reasonsArabic,
          isEncryptedOrCompressed: p.isEncryptedOrCompressed,
          entropy: p.entropy,
          samplePreview: p.samplePreview.slice(0, 1024),
        })),
        dexClues: discovery.dexClues.slice(0, 50).map((c) => ({
          kind: c.kind,
          label: c.label,
          detail: c.detail,
          sourceFile: c.sourceFile,
          linkedAssetPath: c.linkedAssetPath,
        })),
      };

      const { ok, data, errorText } = await safeFetchJson<AiMapAnalysisReport>('/api/ai/analyze-maps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!ok || !data) {
        throw new Error(errorText || 'تعذر إتمام تحليل الخرائط بالذكاء الاصطناعي.');
      }

      setAiReport(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحليل الخريطة.');
    } finally {
      setIsAnalyzingAi(false);
    }
  };

  useEffect(() => {
    if (autoRunAiTrigger > 0 && !isAnalyzingAi && !aiReport) {
      void handleRunAiAnalysis();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunAiTrigger]);

  const handleDownloadMapZip = async () => {
    if (discovery.parts.length === 0 || isExportingZip) return;
    setIsExportingZip(true);
    try {
      const blob = await exportMapPartsZip(workspace.entries, discovery.parts);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const baseName = workspace.fileName.replace(/\.(apk|zip)$/i, '');
      a.download = `${baseName}_map_parts.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExportingZip(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              كشف الخرائط وتجميعها
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            أجزاء الخريطة المرشّحة: <strong className="text-slate-900 dark:text-slate-100">{discovery.parts.length}</strong> · الحجم الإجمالي:{' '}
            <strong className="text-slate-900 dark:text-slate-100">{formatBytesArabic(discovery.totalBytes)}</strong> · مؤشرات الشيفرة (DEX):{' '}
            <strong className="text-slate-900 dark:text-slate-100">{discovery.dexClues.length}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setScanTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>إعادة الفحص</span>
          </button>

          <button
            type="button"
            disabled={isAnalyzingAi}
            onClick={() => void handleRunAiAnalysis()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isAnalyzingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{isAnalyzingAi ? 'جاري التحليل بـ Gemini...' : 'تعرّف على الخريطة بالذكاء الاصطناعي'}</span>
          </button>

          <button
            type="button"
            disabled={discovery.parts.length === 0 || isExportingZip}
            onClick={() => void handleDownloadMapZip()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>تنزيل كل أجزاء الخريطة</span>
          </button>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left/Right List: "أجزاء الخريطة" + DEX Clues */}
        <div className="space-y-4 lg:col-span-5">
          {/* Discovered Map Parts */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                أجزاء الخريطة ({discovery.parts.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                مرتبة رقمياً حسب التسلسل والثقة
              </span>
            </div>

            {discovery.parts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                لم يتم العثور على ملفات مرشّحة للخريطة بالأسماء أو الصيغ القياسية. جرّب تشغيل التحليل بالذكاء الاصطناعي لفحص مؤشرات الشيفرة.
              </div>
            ) : (
              <div className="max-h-[380px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {discovery.parts.map((part) => {
                  const isActive = selectedPart?.path === part.path;
                  return (
                    <div
                      key={part.path}
                      className={`p-3 transition-colors ${
                        isActive ? 'bg-teal-50/80 dark:bg-teal-950/35' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPartPath(part.path);
                            setLayerIdx(0);
                          }}
                          className="min-w-0 flex-1 text-right"
                        >
                          <div dir="ltr" className="truncate text-left font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {part.path}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>{part.formatLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytesArabic(part.size)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                part.confidencePercent >= 75
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                  : 'font-semibold text-amber-700 dark:text-amber-400'
                              }
                            >
                              ثقة {part.confidencePercent}%
                            </span>
                            {part.isEncryptedOrCompressed && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400">
                                  <Lock className="h-3 w-3" />
                                  <span>مشفّر/مضغوط</span>
                                </span>
                              </>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onOpenFile(part.path)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                          title="فتح في المحرر"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>فتح</span>
                        </button>
                      </div>

                      <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                        {part.reasonsArabic.map((r, i) => (
                          <li key={i}>• {r}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* DEX Map Code Clues */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Code2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                <span>دلالات الخرائط في classes.dex ({discovery.dexClues.length})</span>
              </h3>
            </div>

            {discovery.dexClues.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400">
                لم يتم رصد دوال أو مصفوفات أو مراجع خرائط واضحة داخل classes.dex.
              </div>
            ) : (
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {discovery.dexClues.map((clue) => (
                  <div key={clue.id} className="px-4 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span dir="ltr" className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {clue.label}
                      </span>
                      <span className="shrink-0 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {clue.kind === 'asset_ref'
                          ? 'مرجع ملف'
                          : clue.kind === 'embedded_array'
                          ? 'مصفوفة مضمّنة'
                          : clue.kind === 'class'
                          ? 'صنف'
                          : 'دالة/نص'}
                      </span>
                    </div>
                    <p dir="ltr" className="mt-0.5 truncate text-left font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {clue.detail}
                    </p>
                    {clue.linkedAssetPath && (
                      <button
                        type="button"
                        onClick={() => onOpenFile(clue.linkedAssetPath!)}
                        className="mt-1 text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                      >
                        فتح الملف المرتبط: {clue.linkedAssetPath}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Preview + AI Report Column */}
        <div className="space-y-4 lg:col-span-7">
          {/* Interactive Map / Tileset Preview */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {selectedPart?.isImagePreviewable ? (
                  <ImageIcon className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                ) : (
                  <Grid className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                )}
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  معاينة الخريطة / الجزء المختار
                </h3>
              </div>

              {selectedPart && (
                <span dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedPart.path}
                </span>
              )}
            </div>

            {!selectedPart ? (
              <div className="py-10 text-center text-xs text-slate-400">
                لا يوجد جزء متاح للمعاينة حالياً.
              </div>
            ) : selectedPart.parsedGrid ? (
              <div className="space-y-3">
                {selectedPart.parsedGrid.layers.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400">الطبقة:</span>
                    {selectedPart.parsedGrid.layers.map((l, idx) => (
                      <button
                        key={`${l.name}:${idx}`}
                        type="button"
                        onClick={() => setLayerIdx(idx)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                          layerIdx === idx
                            ? 'bg-teal-600 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {l.name}
                      </button>
                    ))}
                  </div>
                )}
                <GridCanvasPreview grid={selectedPart.parsedGrid} layerIdx={layerIdx} />
              </div>
            ) : selectedPart.isImagePreviewable && selectedImageUrl ? (
              <div className="flex justify-center rounded-xl border border-slate-200 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] p-6 dark:border-slate-800 dark:bg-[radial-gradient(#334155_1px,transparent_1px)]">
                <img
                  src={selectedImageUrl}
                  alt={selectedPart.name}
                  referrerPolicy="no-referrer"
                  className="max-h-64 rounded object-contain"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedPart.isEncryptedOrCompressed
                    ? 'هذا الجزء مشفّر أو مضغوط (إنتروبيا عالية). يمكنك فتحه في المحرر واستخدام "فك التشفير بالذكاء الاصطناعي"، أو تشغيل تحليل الخريطة.'
                    : 'معاينة أول 1 كيلوبايت من بيانات الجزء:'}
                </p>
                <pre
                  dir="ltr"
                  className="max-h-56 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-left font-mono text-xs leading-6 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                >
                  {selectedPart.samplePreview}
                </pre>
              </div>
            )}
          </div>

          {/* AI Final Map Report */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>تقرير الذكاء الاصطناعي النهائي عن الخريطة</span>
              </h3>
              {aiReport && (
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                    aiReport.isActualMap
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{aiReport.isActualMap ? 'خريطة مؤكدة' : 'نتائج غير حاسمة'}</span>
                </span>
              )}
            </div>

            {aiError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}

            {isAnalyzingAi && (
              <div className="flex items-center gap-2.5 py-6 text-xs text-slate-600 dark:text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                <span>جاري إرسال عينات الأجزاء (أول 1 كيلوبايت) ومقاطع classes.dex إلى Gemini لتحليل آلية بناء الخريطة...</span>
              </div>
            )}

            {!isAnalyzingAi && !aiReport && !aiError && (
              <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                اضغط على زر <strong>&quot;تعرّف على الخريطة بالذكاء الاصطناعي&quot;</strong> لإصدار التقرير الكامل حول نوع الخريطة، صيغتها، طريقة تجميعها، وهل هي مشفّرة أو مولّدة برمجياً.
              </div>
            )}

            {aiReport && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">نوع الخريطة</div>
                    <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                      {aiReport.mapTypeArabic}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">عدد الأجزاء</div>
                    <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {aiReport.partsCountSummary}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">اللغة أو الصيغة</div>
                    <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                      {aiReport.formatOrLanguage}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">حالة التشفير أو الضغط</div>
                    <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                      {aiReport.encryptionOrCompression}
                    </div>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    كيف تُبنى الخريطة وتتجمع الأجزاء؟
                  </div>
                  <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                    {aiReport.assemblyExplanationArabic}
                  </p>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    التوليد البرمجي / الخوارزمية
                  </div>
                  <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                    {aiReport.proceduralAlgorithmArabic}
                  </p>
                </div>

                {aiReport.partLocations.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">موقع القطعة</th>
                          <th className="px-3 py-2 font-medium">الدور</th>
                          <th className="px-3 py-2 font-medium">ملاحظة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {aiReport.partLocations.map((loc, idx) => (
                          <tr key={`${loc.path}:${idx}`}>
                            <td dir="ltr" className="px-3 py-2 text-left font-mono">
                              {workspace.entries[loc.path] ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenFile(loc.path)}
                                  className="text-teal-700 hover:underline dark:text-teal-400"
                                >
                                  {loc.path}
                                </button>
                              ) : (
                                <span className="text-slate-800 dark:text-slate-200">{loc.path}</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{loc.roleArabic}</td>
                            <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{loc.locationNote}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="rounded-xl bg-teal-50/70 p-3 text-teal-950 dark:bg-teal-950/30 dark:text-teal-100">
                  <strong>الخلاصة: </strong>
                  {aiReport.overallVerdictArabic}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
