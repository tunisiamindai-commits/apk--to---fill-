import JSZip from 'jszip';
import type {
  ApkEntry,
  ApkWorkspace,
  DexClassSummary,
  DexMethodSummary,
  DexStringItem,
  ParsedArscTable,
  ParsedManifest,
} from '../types/apk';
import { decodeBinaryAxml, parseAndroidManifest } from '../utils/axmlParser';
import { parseResourcesArsc } from '../utils/arscParser';
import { extractDexClassesAndMethods } from '../utils/dexDisassembler';
import { extractDexStrings } from '../utils/dexParser';
import {
  calculateEntropy,
  detectMagicBytes,
  determineCategory,
  evaluateSuspiciousEncrypted,
  getEntropyLabelArabic,
} from '../utils/fileAnalysis';

const workerCtx = self as unknown as {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function createEntry(
  path: string,
  data: Uint8Array,
  originalData: Uint8Array | null,
  isNew = false
): ApkEntry {
  const name = path.split('/').pop() || path;
  const magic = detectMagicBytes(data, path);
  const category = determineCategory(magic, path);
  const entropy = calculateEntropy(data);
  const entropyLabelArabic = getEntropyLabelArabic(entropy);
  const isSuspiciousEncrypted = evaluateSuspiciousEncrypted(magic, entropy, path);

  let decodedXmlText: string | undefined;
  if (magic.formatId === 'axml') {
    decodedXmlText = decodeBinaryAxml(data) ?? undefined;
  }

  return {
    path,
    name,
    size: data.byteLength,
    originalSize: originalData ? originalData.byteLength : data.byteLength,
    data,
    originalData,
    isModified: originalData !== null && !bytesEqual(data, originalData),
    isNew,
    category,
    magic,
    entropy,
    entropyLabelArabic,
    isSuspiciousEncrypted,
    decodedXmlText,
  };
}

async function handleProcessApk(id: string, buffer: ArrayBuffer, fileName: string) {
  workerCtx.postMessage({ type: 'PROGRESS', id, percent: 8, stageArabic: 'جاري قراءة أرشيف APK داخل Web Worker...' });

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('الملف المرفق ليس أرشيف APK أو ZIP صالحاً، أو أن الملف تالف.');
  }

  const allKeys = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
  if (allKeys.length === 0) {
    throw new Error('الأرشيف فارغ ولا يحتوي على أي ملفات.');
  }

  const entries: Record<string, ApkEntry> = {};
  let manifest: ParsedManifest | null = null;
  let arscTable: ParsedArscTable | null = null;
  const dexStrings: DexStringItem[] = [];
  const dexClasses: DexClassSummary[] = [];
  const dexMethods: DexMethodSummary[] = [];
  let dexFilesCount = 0;

  for (let i = 0; i < allKeys.length; i += 1) {
    const entryPath = allKeys[i];
    const zipObj = zip.files[entryPath];
    const data = await zipObj.async('uint8array');

    const entry = createEntry(entryPath, data, data, false);
    entries[entryPath] = entry;

    if (entryPath === 'AndroidManifest.xml') {
      manifest = parseAndroidManifest(data);
    } else if (entryPath === 'resources.arsc') {
      workerCtx.postMessage({
        type: 'PROGRESS',
        id,
        percent: 15 + Math.round(((i + 1) / allKeys.length) * 75),
        stageArabic: 'جاري فك جدول الموارد resources.arsc...',
      });
      arscTable = parseResourcesArsc(data);
    }

    if (/^classes\d*\.dex$/i.test(entryPath)) {
      dexFilesCount += 1;
      workerCtx.postMessage({
        type: 'PROGRESS',
        id,
        percent: 15 + Math.round(((i + 1) / allKeys.length) * 75),
        stageArabic: `جاري تفكيك الأصناف والدوال والنصوص في ${entryPath}...`,
      });
      const extracted = extractDexStrings(data, entryPath);
      for (const item of extracted) {
        dexStrings.push({ ...item, id: dexStrings.length });
      }
      const { classes, methods } = extractDexClassesAndMethods(data, entryPath);
      for (const cls of classes) dexClasses.push(cls);
      for (const m of methods) dexMethods.push(m);
    }

    if (i % 12 === 0 || i === allKeys.length - 1) {
      const pct = 15 + Math.round(((i + 1) / allKeys.length) * 75);
      workerCtx.postMessage({
        type: 'PROGRESS',
        id,
        percent: pct,
        stageArabic: `تحليل الملفات (${i + 1} من ${allKeys.length}): ${entry.name}`,
      });
    }
  }

  const fileSize = buffer.byteLength;
  const workspace: ApkWorkspace = {
    fileName,
    fileSize,
    entries,
    manifest,
    dexStrings,
    dexClasses,
    dexMethods,
    dexFilesCount,
    arscTable,
  };

  const transferSet = new Set<ArrayBuffer>();
  for (const entry of Object.values(entries)) {
    const buf = entry.data.buffer;
    if (buf instanceof ArrayBuffer && buf.byteLength > 0 && entry.data.byteOffset === 0 && entry.data.byteLength === buf.byteLength) {
      transferSet.add(buf);
    }
  }

  workerCtx.postMessage(
    { type: 'PROCESS_APK_DONE', id, workspace },
    Array.from(transferSet)
  );
}

function handleChunkedSearch(
  id: string,
  data: Uint8Array,
  query: string,
  isTextMode: boolean
) {
  const matches: Array<{ offset: number; snippet: string }> = [];
  const chunkSize = 512 * 1024; // 512 KB chunks
  const cleanHex = query.replace(/\s+/g, '');
  const isHexQuery = !isTextMode && /^[0-9a-fA-F]{2,}$/.test(cleanHex) && cleanHex.length % 2 === 0;

  let pattern: Uint8Array;
  if (isHexQuery) {
    pattern = new Uint8Array(cleanHex.length / 2);
    for (let i = 0; i < pattern.length; i += 1) {
      pattern[i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    pattern = new TextEncoder().encode(query.toLowerCase());
  }

  if (pattern.length === 0) {
    workerCtx.postMessage({ type: 'SEARCH_DONE', id, matches: [] });
    return;
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const overlap = Math.max(0, pattern.length - 1);

  for (let start = 0; start < data.length && matches.length < 200; start += chunkSize) {
    const end = Math.min(data.length, start + chunkSize + overlap);
    const slice = data.subarray(start, end);

    if (isHexQuery) {
      for (let i = 0; i <= slice.length - pattern.length && matches.length < 200; i += 1) {
        let hit = true;
        for (let j = 0; j < pattern.length; j += 1) {
          if (slice[i + j] !== pattern[j]) {
            hit = false;
            break;
          }
        }
        if (hit) {
          const absOff = start + i;
          const ctxStart = Math.max(0, absOff - 12);
          const ctxEnd = Math.min(data.length, absOff + pattern.length + 24);
          const snippet = Array.from(data.subarray(ctxStart, ctxEnd))
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
            .join('');
          matches.push({ offset: absOff, snippet });
        }
      }
    } else {
      const textChunk = decoder.decode(slice);
      const lower = textChunk.toLowerCase();
      const qLower = query.toLowerCase();
      let searchPos = 0;
      while (matches.length < 200) {
        const idx = lower.indexOf(qLower, searchPos);
        if (idx === -1) break;
        const approxByteOffset = start + new TextEncoder().encode(textChunk.slice(0, idx)).length;
        const snipStart = Math.max(0, idx - 35);
        const snipEnd = Math.min(textChunk.length, idx + qLower.length + 55);
        matches.push({
          offset: approxByteOffset,
          snippet: textChunk.slice(snipStart, snipEnd).replace(/\s+/g, ' '),
        });
        searchPos = idx + qLower.length;
      }
    }

    const percent = Math.min(100, Math.round((end / data.length) * 100));
    workerCtx.postMessage({ type: 'SEARCH_PROGRESS', id, percent });
  }

  workerCtx.postMessage({ type: 'SEARCH_DONE', id, matches });
}

workerCtx.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  try {
    if (msg.type === 'PROCESS_APK') {
      await handleProcessApk(msg.id, msg.buffer, msg.fileName);
    } else if (msg.type === 'SEARCH_FILE_CHUNKS') {
      handleChunkedSearch(msg.id, msg.data, msg.query, Boolean(msg.isTextMode));
    } else if (msg.type === 'CALC_ENTROPY') {
      const entropy = calculateEntropy(msg.data);
      const entropyLabelArabic = getEntropyLabelArabic(entropy);
      workerCtx.postMessage({ type: 'ENTROPY_DONE', id: msg.id, entropy, entropyLabelArabic });
    }
  } catch (err) {
    workerCtx.postMessage({
      type: 'ERROR',
      id: msg.id,
      error: err instanceof Error ? err.message : 'حدث خطأ أثناء المعالجة في Web Worker.',
    });
  }
};
