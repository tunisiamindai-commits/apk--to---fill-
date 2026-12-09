import React, { useRef, useState } from 'react';
import { Bot, Compass, FileCode, Loader2, Send, Sparkles, User } from 'lucide-react';
import type { AiChatAction, AiChatMessage, ApkEntry, ApkWorkspace } from '../types/apk';
import { safeFetchJson } from '../utils/http';
import { discoverMapsInWorkspace } from '../utils/mapDiscovery';

interface AiAssistantPanelProps {
  workspace: ApkWorkspace;
  selectedEntry: ApkEntry | null;
  onOpenFile: (path: string) => void;
  onEditTextFile: (path: string, newContent: string) => void;
  onDiscoverMaps?: (autoAnalyze?: boolean) => void;
}

const SUGGESTIONS = [
  'تعرّف على الخريطة',
  'اجلب كل أجزاء الخريطة',
  'ابحث عن الصور',
  'هل يوجد ملف مشفّر؟',
  'لخّص التطبيق',
  'ما الصلاحيات؟',
];

function extractSearchTerms(query: string): Set<string> {
  const stopWords = new Set([
    'أين', 'ابحث', 'عن', 'في', 'هل', 'ما', 'هي', 'هو', 'هذا', 'ملف', 'ملفات',
    'افتح', 'عدّل', 'عدل', 'القيمة', 'إلى', 'من', 'و', 'بأي', 'صيغة', 'كُتب',
    'كتب', 'مشفّر', 'مشفر', 'لخّص', 'لخص', 'التطبيق', 'يوجد', 'الشيفرة', 'تعرّف',
    'تعرف', 'على', 'اجلب', 'كل', 'أجزاء', 'اجزاء', 'داخل',
  ]);
  const tokens = query
    .replace(/[؟?!.,:"'«»]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  const expanded = new Set(tokens);
  if (query.includes('صور') || query.includes('أيقون')) {
    expanded.add('png');
    expanded.add('jpg');
    expanded.add('webp');
    expanded.add('mipmap');
    expanded.add('drawable');
  }
  if (query.includes('خريط') || query.includes('خرائط') || query.includes('مواقع') || query.includes('مرحل') || query.includes('مستو')) {
    expanded.add('map');
    expanded.add('level');
    expanded.add('stage');
    expanded.add('world');
    expanded.add('tile');
    expanded.add('chunk');
    expanded.add('region');
    expanded.add('terrain');
    expanded.add('tmx');
    expanded.add('atlas');
    expanded.add('tscn');
    expanded.add('unity3d');
  }
  if (query.includes('تشفير') || query.includes('شيفرة') || query.includes('مشف')) {
    expanded.add('cipher');
    expanded.add('aes');
    expanded.add('base64');
    expanded.add('secretkey');
    expanded.add('xor');
    expanded.add('crypto');
  }
  if (query.includes('إعداد') || query.includes('تعد') || query.includes('كونفج')) {
    expanded.add('config');
    expanded.add('json');
    expanded.add('xml');
  }
  return expanded;
}

function buildLocalSearchContext(query: string, workspace: ApkWorkspace) {
  const expanded = extractSearchTerms(query);
  const allEntries = Object.values(workspace.entries);
  const contentMatches: Array<{ path: string; snippet: string }> = [];

  for (const entry of allEntries) {
    const pathLower = entry.path.toLowerCase();
    const nameMatched = Array.from(expanded).some((kw) => pathLower.includes(kw));

    if (entry.decodedXmlText) {
      const txtLower = entry.decodedXmlText.toLowerCase();
      if (nameMatched || Array.from(expanded).some((kw) => txtLower.includes(kw))) {
        contentMatches.push({ path: entry.path, snippet: entry.decodedXmlText.slice(0, 900) });
      }
    } else if (entry.magic.isLikelyText && entry.size <= 300_000) {
      const txt = new TextDecoder('utf-8', { fatal: false }).decode(entry.data);
      const txtLower = txt.toLowerCase();
      const hitKw = Array.from(expanded).find((kw) => txtLower.includes(kw));
      if (nameMatched || hitKw) {
        let snippet = txt.slice(0, 650);
        if (hitKw) {
          const idx = txtLower.indexOf(hitKw);
          if (idx > 150) {
            snippet = txt.slice(Math.max(0, idx - 120), idx + 450);
          }
        }
        contentMatches.push({ path: entry.path, snippet });
      }
    } else if (nameMatched) {
      contentMatches.push({
        path: entry.path,
        snippet: `[${entry.magic.labelArabic} · ${entry.size} bytes · entropy=${entry.entropy.toFixed(2)}]`,
      });
    }

    if (contentMatches.length >= 12) break;
  }

  return contentMatches;
}

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  workspace,
  selectedEntry,
  onOpenFile,
  onEditTextFile,
  onDiscoverMaps,
}) => {
  const [messages, setMessages] = useState<AiChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'مرحباً بك في المساعد الذكي لتحليل APK. لدي وصول لفهرس AndroidManifest، وجدول resources.arsc، وأصناف classes.dex، ومحرك كشف الخرائط وتجميعها. اختر أمراً سريعاً أو اسألني مباشرة.',
      timestamp: Date.now(),
    },
  ]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isSending) return;

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsSending(true);

    const isMapIntent =
      /خريط|خرائط|أجزاء الخريطة|اجلب كل أجزاء|تعرّف على الخريطة|تعرف على الخريطة/.test(trimmed);

    try {
      const allEntries = Object.values(workspace.entries);
      const fileSummaries = allEntries.slice(0, 240).map((e) => ({
        path: e.path,
        size: e.size,
        category: e.category,
        format: e.magic.labelArabic,
        entropy: e.entropy,
        suspiciousEncrypted: e.isSuspiciousEncrypted,
        modified: e.isModified,
      }));

      const terms = extractSearchTerms(trimmed);
      const contentMatches = buildLocalSearchContext(trimmed, workspace);
      const mapDiscovery = discoverMapsInWorkspace(workspace);

      const arscAll = workspace.arscTable?.resources ?? [];
      const arscMatched = arscAll
        .filter((r) => {
          const blob = `${r.keyName} ${r.value} ${r.typeName}`.toLowerCase();
          return Array.from(terms).some((t) => blob.includes(t));
        })
        .slice(0, 25);
      const arscSample = (arscMatched.length > 0 ? arscMatched : arscAll.slice(0, 25)).map((r) => ({
        id: r.idHex,
        type: r.typeName,
        key: r.keyName,
        value: r.value.slice(0, 120),
      }));

      const cryptoClasses = workspace.dexClasses
        .filter((c) => c.hasCryptoIndicators)
        .slice(0, 25)
        .map((c) => ({
          name: c.javaName,
          keywords: c.cryptoKeywords,
          methodsCount: c.methodsCount,
        }));

      const matchingClasses = workspace.dexClasses
        .filter((c) => {
          const hay = `${c.javaName} ${c.cryptoKeywords.join(' ')}`.toLowerCase();
          return Array.from(terms).some((t) => hay.includes(t));
        })
        .slice(0, 20)
        .map((c) => c.javaName);

      const cryptoMethods = workspace.dexMethods
        .filter((m) => m.hasCryptoIndicators)
        .slice(0, 25)
        .map((m) => `${m.className} -> ${m.signature}`);

      let selectedFileContext: { path: string; format: string; entropy: number; textContent?: string } | null = null;
      if (selectedEntry) {
        const readableText = selectedEntry.decodedXmlText
          ? selectedEntry.decodedXmlText.slice(0, 3000)
          : selectedEntry.magic.isLikelyText && selectedEntry.size <= 300_000
          ? new TextDecoder('utf-8', { fatal: false }).decode(selectedEntry.data).slice(0, 3000)
          : undefined;
        selectedFileContext = {
          path: selectedEntry.path,
          format: selectedEntry.magic.labelArabic,
          entropy: selectedEntry.entropy,
          textContent: readableText,
        };
      }

      const { ok, data, errorText } = await safeFetchJson<{
        reply?: string;
        referencedFiles?: string[];
        actions?: AiChatAction[];
      }>('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: messages.slice(-5).map((m) => ({ role: m.role, content: m.content.slice(0, 500) })),
          context: {
            apkName: workspace.fileName,
            apkSize: workspace.fileSize,
            totalFiles: allEntries.length,
            manifest: workspace.manifest
              ? {
                  packageName: workspace.manifest.packageName,
                  appLabel: workspace.manifest.appLabel,
                  versionName: workspace.manifest.versionName,
                  versionCode: workspace.manifest.versionCode,
                  minSdkVersion: workspace.manifest.minSdkVersion,
                  targetSdkVersion: workspace.manifest.targetSdkVersion,
                  permissions: workspace.manifest.permissions.map((p) => ({
                    name: p.name,
                    descriptionArabic: p.descriptionArabic,
                  })),
                  components: workspace.manifest.components.map((c) => `${c.type}:${c.name}`),
                  rawXmlExcerpt: workspace.manifest.rawXml.slice(0, 1500),
                }
              : null,
            arscIndex: workspace.arscTable
              ? {
                  totalResources: workspace.arscTable.totalEntries,
                  types: workspace.arscTable.types,
                  sampleResources: arscSample,
                }
              : null,
            dexIndex: {
              dexFilesCount: workspace.dexFilesCount,
              totalClasses: workspace.dexClasses.length,
              totalMethods: workspace.dexMethods.length,
              totalStrings: workspace.dexStrings.length,
              cryptoFlaggedClasses: cryptoClasses,
              cryptoFlaggedMethods: cryptoMethods,
              queryMatchedClasses: matchingClasses,
              cryptoAndUrlStrings: workspace.dexStrings
                .filter((d) => d.category === 'crypto' || d.category === 'url')
                .slice(0, 35)
                .map((d) => d.value),
            },
            mapDiscoverySummary: {
              candidatePartsCount: mapDiscovery.parts.length,
              parts: mapDiscovery.parts.slice(0, 20).map((p) => ({
                path: p.path,
                format: p.formatLabel,
                confidencePercent: p.confidencePercent,
                reasonsArabic: p.reasonsArabic,
                hasGridPreview: Boolean(p.parsedGrid),
                isEncryptedOrCompressed: p.isEncryptedOrCompressed,
              })),
              dexMapClues: mapDiscovery.dexClues.slice(0, 25).map((c) => `${c.kind}:${c.label} (${c.detail})`),
            },
            selectedFile: selectedFileContext,
            localSearchMatches: contentMatches,
            files: fileSummaries,
          },
        }),
      });

      if (!ok || !data) {
        // If user asked for map discovery and AI service returned a transient error, still show local map parts count & offer instant map panel!
        if (isMapIntent && mapDiscovery.parts.length > 0) {
          onDiscoverMaps?.(false);
          setMessages((prev) => [
            ...prev,
            {
              id: `a_${Date.now()}`,
              role: 'assistant',
              content: `تم رصد ${mapDiscovery.parts.length} جزء مرشح للخريطة و${mapDiscovery.dexClues.length} مؤشر في الشيفرة محلياً، وفُتحت لوحة كشف الخرائط وتجميعها. (ملاحظة الخادم: ${errorText || 'تعذر الاتصال بـ Gemini حالياً'}).`,
              referencedFiles: mapDiscovery.parts.slice(0, 8).map((p) => p.path),
              executedActions: ['تم فتح لوحة كشف الخرائط وتجميعها'],
              timestamp: Date.now(),
            },
          ]);
          return;
        }
        throw new Error(errorText || 'تعذر الحصول على رد من المساعد.');
      }

      const actions: AiChatAction[] = Array.isArray(data.actions) ? data.actions : [];
      const executedActions: string[] = [];
      let triggeredDiscoverMaps = false;

      for (const act of actions) {
        if (act.type === 'discover_maps') {
          triggeredDiscoverMaps = true;
          onDiscoverMaps?.(true);
          executedActions.push('تم فتح لوحة كشف الخرائط وتجميعها وتشغيل التحليل');
        } else if (act.type === 'open_file' && act.path && workspace.entries[act.path]) {
          onOpenFile(act.path);
          executedActions.push(`تم فتح الملف: ${act.path}`);
        } else if (act.type === 'edit_file' && act.path && workspace.entries[act.path]) {
          const targetEntry = workspace.entries[act.path];
          if (
            targetEntry.decodedXmlText ||
            targetEntry.magic.isLikelyText ||
            targetEntry.category === 'json' ||
            targetEntry.category === 'xml' ||
            targetEntry.category === 'text'
          ) {
            const currentText =
              targetEntry.decodedXmlText ??
              new TextDecoder('utf-8', { fatal: false }).decode(targetEntry.data);
            let updatedText: string | null = null;
            if (act.newContent !== undefined && act.newContent.length > 0 && !act.searchPattern) {
              updatedText = act.newContent;
            } else if (act.searchPattern && act.replacement !== undefined && currentText.includes(act.searchPattern)) {
              updatedText = currentText.replace(act.searchPattern, act.replacement);
            }
            if (updatedText !== null && updatedText !== currentText) {
              onEditTextFile(act.path, updatedText);
              onOpenFile(act.path);
              executedActions.push(`تم تعديل وحفظ الملف في الجلسة: ${act.path}`);
            }
          }
        }
      }

      // If explicit "تعرّف على الخريطة" or "اجلب كل أجزاء الخريطة" was clicked/typed and model didn't emit discover_maps, open it cleanly
      if (
        !triggeredDiscoverMaps &&
        /تعرّف على الخريطة|تعرف على الخريطة|اجلب كل أجزاء الخريطة/.test(trimmed)
      ) {
        onDiscoverMaps?.(true);
        executedActions.push('تم فتح لوحة كشف الخرائط وتجميعها');
      }

      const referencedFiles: string[] = Array.isArray(data.referencedFiles)
        ? data.referencedFiles.filter((p: string) => Boolean(workspace.entries[p]))
        : [];

      const botMsg: AiChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: data.reply || 'تمت معالجة طلبك.',
        referencedFiles,
        executedActions,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمساعد الذكي.',
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsSending(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            المساعد الذكي لتحليل APK
          </h3>
        </div>
        {onDiscoverMaps && (
          <button
            type="button"
            onClick={() => onDiscoverMaps(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300 whitespace-nowrap shrink-0"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>كشف الخرائط</span>
          </button>
        )}
      </div>

      {/* Quick Command Buttons */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/40">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={isSending}
            onClick={() => void sendMessage(s)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-teal-400 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-teal-700 whitespace-nowrap shrink-0"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-2.5 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
          >
            <div
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                msg.role === 'user'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
              }`}
            >
              {msg.role === 'user' ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
            </div>

            <div
              className={`max-w-[85%] space-y-2 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200'
              }`}
            >
              <p className="whitespace-pre-wrap">{msg.content}</p>

              {msg.executedActions && msg.executedActions.length > 0 && (
                <div className="space-y-1 border-t border-slate-200 pt-2 text-[11px] font-medium text-emerald-700 dark:border-slate-800 dark:text-emerald-300">
                  {msg.executedActions.map((a, i) => (
                    <div key={i}>✓ {a}</div>
                  ))}
                </div>
              )}

              {msg.referencedFiles && msg.referencedFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-slate-200 pt-2 dark:border-slate-800">
                  {msg.referencedFiles.map((filePath) => (
                    <button
                      key={filePath}
                      type="button"
                      onClick={() => onOpenFile(filePath)}
                      dir="ltr"
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2 py-1 font-mono text-[11px] font-medium text-teal-800 transition-colors hover:bg-teal-50 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950"
                    >
                      <FileCode className="h-3 w-3 shrink-0" />
                      <span>{filePath}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {isSending && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
            <span>جاري تحليل الحزمة وإعداد الإجابة...</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="flex items-center gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="اسأل عن الخريطة، الصلاحيات، ملف، أو التشفير..."
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white transition-colors hover:bg-teal-700 disabled:opacity-40"
          aria-label="إرسال"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};
