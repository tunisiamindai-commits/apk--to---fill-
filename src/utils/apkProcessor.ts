import JSZip from 'jszip';
import type {
  ApkEntry,
  ApkWorkspace,
  DexClassSummary,
  DexStringItem,
  ParsedArscTable,
  ParsedManifest,
} from '../types/apk';
import { decodeBinaryAxml, parseAndroidManifest } from './axmlParser';
import { parseResourcesArsc } from './arscParser';
import { extractDexClassesAndMethods } from './dexDisassembler';
import { extractDexStrings } from './dexParser';
import {
  calculateEntropy,
  detectMagicBytes,
  determineCategory,
  evaluateSuspiciousEncrypted,
  getEntropyLabelArabic,
} from './fileAnalysis';

export interface ProcessProgress {
  percent: number;
  stageArabic: string;
}

export function createEntryFromBytes(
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function processApkArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (progress: ProcessProgress) => void
): Promise<ApkWorkspace> {
  onProgress?.({ percent: 8, stageArabic: 'جاري قراءة أرشيف APK وفك الضغط...' });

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
  const dexMethods: import('../types/apk').DexMethodSummary[] = [];
  let dexFilesCount = 0;

  for (let i = 0; i < allKeys.length; i += 1) {
    const entryPath = allKeys[i];
    const zipObj = zip.files[entryPath];
    const data = await zipObj.async('uint8array');

    const entry = createEntryFromBytes(entryPath, data, data, false);
    entries[entryPath] = entry;

    if (entryPath === 'AndroidManifest.xml') {
      manifest = parseAndroidManifest(data);
    } else if (entryPath === 'resources.arsc') {
      onProgress?.({
        percent: 15 + Math.round(((i + 1) / allKeys.length) * 75),
        stageArabic: 'جاري فك جدول الموارد resources.arsc...',
      });
      arscTable = parseResourcesArsc(data);
    }

    if (/^classes\d*\.dex$/i.test(entryPath)) {
      dexFilesCount += 1;
      onProgress?.({
        percent: 15 + Math.round(((i + 1) / allKeys.length) * 75),
        stageArabic: `جاري تحليل الأصناف والنصوص في ${entryPath}...`,
      });
      const extracted = extractDexStrings(data, entryPath);
      for (const item of extracted) {
        dexStrings.push({
          ...item,
          id: dexStrings.length,
        });
      }
      const { classes, methods } = extractDexClassesAndMethods(data, entryPath);
      for (const cls of classes) dexClasses.push(cls);
      for (const m of methods) dexMethods.push(m);
    }

    if (i % 15 === 0) {
      const pct = 15 + Math.round(((i + 1) / allKeys.length) * 75);
      onProgress?.({
        percent: pct,
        stageArabic: `تحليل الملفات (${i + 1} من ${allKeys.length}): ${entry.name}`,
      });
      await yieldFrame();
    }
  }

  onProgress?.({ percent: 96, stageArabic: 'اكتمل الفحص، جاري تجهيز مساحة العمل...' });
  await yieldFrame();

  return {
    fileName,
    fileSize: buffer.byteLength,
    entries,
    manifest,
    dexStrings,
    dexClasses,
    dexMethods,
    dexFilesCount,
    arscTable,
  };
}

export async function exportWorkspaceAsArchive(
  entries: Record<string, ApkEntry>,
  selectedPaths?: string[],
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const zip = new JSZip();
  const pathsToInclude = selectedPaths && selectedPaths.length > 0 ? selectedPaths : Object.keys(entries);

  for (const p of pathsToInclude) {
    const entry = entries[p];
    if (!entry) continue;
    // resources.arsc & native libs typically work best stored or standard deflate
    const storeUncompressed = entry.path === 'resources.arsc' || /\.(so|png|jpg|jpeg|webp|ogg|mp3)$/i.test(entry.path);
    zip.file(entry.path, entry.data, {
      compression: storeUncompressed ? 'STORE' : 'DEFLATE',
      compressionOptions: storeUncompressed ? undefined : { level: 6 },
    });
  }

  return zip.generateAsync(
    { type: 'blob' },
    (meta) => {
      onProgress?.(Math.round(meta.percent));
    }
  );
}
