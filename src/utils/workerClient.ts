import type { ApkWorkspace } from '../types/apk';
import { processApkArrayBuffer, type ProcessProgress } from './apkProcessor';
import { calculateEntropy, getEntropyLabelArabic } from './fileAnalysis';

export interface LargeFileMatch {
  offset: number;
  snippet: string;
}

function createWorkerInstance(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../workers/apkWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

export async function processApkWithWorker(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (progress: ProcessProgress) => void
): Promise<ApkWorkspace> {
  const worker = createWorkerInstance();
  if (!worker) {
    return processApkArrayBuffer(buffer, fileName, onProgress);
  }

  const id = `apk_${Date.now()}_${Math.random()}`;
  return new Promise<ApkWorkspace>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'PROGRESS') {
        onProgress?.({ percent: msg.percent, stageArabic: msg.stageArabic });
      } else if (msg.type === 'PROCESS_APK_DONE') {
        worker.terminate();
        resolve(msg.workspace as ApkWorkspace);
      } else if (msg.type === 'ERROR') {
        worker.terminate();
        reject(new Error(msg.error || 'فشل تحليل ملف APK.'));
      }
    };
    worker.onerror = () => {
      worker.terminate();
      if (buffer.byteLength > 0) {
        processApkArrayBuffer(buffer, fileName, onProgress).then(resolve, reject);
      } else {
        reject(new Error('تعذر تهيئة Web Worker لمعالجة الحزمة الكبيرة.'));
      }
    };
    if (buffer.byteLength > 80 * 1024 * 1024) {
      worker.postMessage({ type: 'PROCESS_APK', id, buffer, fileName }, [buffer]);
    } else {
      worker.postMessage({ type: 'PROCESS_APK', id, buffer, fileName });
    }
  });
}

export async function searchLargeFileInChunks(
  data: Uint8Array,
  query: string,
  isTextMode: boolean,
  onProgress?: (percent: number) => void
): Promise<LargeFileMatch[]> {
  const worker = createWorkerInstance();
  if (!worker) {
    // Main-thread fallback
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const text = decoder.decode(data);
    const lower = text.toLowerCase();
    const qLower = query.toLowerCase();
    const out: LargeFileMatch[] = [];
    let pos = 0;
    while (out.length < 200) {
      const idx = lower.indexOf(qLower, pos);
      if (idx === -1) break;
      out.push({
        offset: idx,
        snippet: text.slice(Math.max(0, idx - 30), idx + qLower.length + 50).replace(/\s+/g, ' '),
      });
      pos = idx + qLower.length;
    }
    onProgress?.(100);
    return out;
  }

  const id = `search_${Date.now()}_${Math.random()}`;
  return new Promise<LargeFileMatch[]>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'SEARCH_PROGRESS') {
        onProgress?.(msg.percent);
      } else if (msg.type === 'SEARCH_DONE') {
        worker.terminate();
        resolve(msg.matches as LargeFileMatch[]);
      } else if (msg.type === 'ERROR') {
        worker.terminate();
        reject(new Error(msg.error));
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(err);
    };
    worker.postMessage({ type: 'SEARCH_FILE_CHUNKS', id, data, query, isTextMode });
  });
}

export async function computeEntropyWithWorker(
  data: Uint8Array
): Promise<{ entropy: number; entropyLabelArabic: string }> {
  const worker = createWorkerInstance();
  if (!worker) {
    const entropy = calculateEntropy(data);
    return { entropy, entropyLabelArabic: getEntropyLabelArabic(entropy) };
  }

  const id = `ent_${Date.now()}_${Math.random()}`;
  return new Promise((resolve) => {
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'ENTROPY_DONE') {
        worker.terminate();
        resolve({ entropy: msg.entropy, entropyLabelArabic: msg.entropyLabelArabic });
      }
    };
    worker.onerror = () => {
      worker.terminate();
      const entropy = calculateEntropy(data);
      resolve({ entropy, entropyLabelArabic: getEntropyLabelArabic(entropy) });
    };
    worker.postMessage({ type: 'CALC_ENTROPY', id, data });
  });
}
