export async function safeFetchJson<T = unknown>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; errorText?: string }> {
  const resp = await fetch(input, init);
  const rawText = await resp.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    return {
      ok: resp.ok,
      status: resp.status,
      data: null,
      errorText: resp.ok ? undefined : `استجابة فارغة من الخادم (رمز ${resp.status}).`,
    };
  }

  // Detect HTML gateway/fallback pages before calling JSON.parse
  if (trimmed.startsWith('<!') || trimmed.startsWith('<html') || trimmed.startsWith('<HTML')) {
    return {
      ok: false,
      status: resp.status,
      data: null,
      errorText: `أعاد الخادم صفحة HTML بدلاً من JSON (رمز الحالة ${resp.status}). قد يكون الخادم قيد إعادة التشغيل أو أن حجم الطلب كبير جداً.`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string };
    return {
      ok: resp.ok,
      status: resp.status,
      data: parsed,
      errorText: !resp.ok ? parsed?.error || `خطأ من الخادم (رمز ${resp.status}).` : undefined,
    };
  } catch {
    return {
      ok: false,
      status: resp.status,
      data: null,
      errorText: `تعذر قراءة استجابة الخادم بصيغة JSON (رمز ${resp.status}).`,
    };
  }
}

export interface ProxyDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

interface ProxyApkMetaResponse {
  finalUrl: string;
  fileName: string;
  totalBytes: number;
  acceptsRanges: boolean;
  contentType: string;
}

const CHUNK_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB per request (safe under Cloud Run 32 MiB HTTP limit)

async function fetchSingleRangeChunk(
  url: string,
  start: number,
  end: number,
  maxRetries = 2
): Promise<Uint8Array> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const resp = await fetch('/api/proxy-apk-chunk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, start, end }),
      });

      if (!resp.ok) {
        let message = `تعذر جلب جزء الملف (رمز ${resp.status}).`;
        const errText = (await resp.text()).trim();
        if (errText && !errText.startsWith('<!') && !errText.startsWith('<html') && !errText.startsWith('<HTML')) {
          try {
            const errJson = JSON.parse(errText) as { error?: string };
            if (errJson?.error) message = errJson.error;
          } catch {
            // ignore non-JSON body
          }
        }
        throw new Error(message);
      }

      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('فشل تنزيل جزء من الملف.');
      if (attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError ?? new Error('تعذر إكمال جلب أجزاء الملف.');
}

export async function fetchApkViaProxyWithProgress(
  url: string,
  fallbackFileName: string,
  onProgress?: (p: ProxyDownloadProgress) => void
): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  // 1. Probe final URL, file size, and Range support first
  const metaCheck = await safeFetchJson<ProxyApkMetaResponse>('/api/proxy-apk-meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  if (!metaCheck.ok || !metaCheck.data) {
    throw new Error(metaCheck.errorText || `تعذر الوصول إلى الملف (رمز ${metaCheck.status}).`);
  }

  const meta = metaCheck.data;
  const resolvedName = meta.fileName || fallbackFileName;

  // 2. If server supports byte ranges and size is known, download reliably in 6 MB chunks
  if (meta.acceptsRanges && meta.totalBytes > 0) {
    const totalBytes = meta.totalBytes;
    const assembled = new Uint8Array(totalBytes);
    let receivedBytes = 0;

    onProgress?.({ receivedBytes: 0, totalBytes, percent: 1 });

    for (let start = 0; start < totalBytes; start += CHUNK_SIZE_BYTES) {
      const expectedEnd = Math.min(totalBytes - 1, start + CHUNK_SIZE_BYTES - 1);
      const chunkBytes = await fetchSingleRangeChunk(meta.finalUrl, start, expectedEnd);
      const expectedLen = expectedEnd - start + 1;

      if (chunkBytes.byteLength === 0) {
        throw new Error('استقبل المتصفح جزءاً فارغاً أثناء تنزيل الحزمة.');
      }

      const copyLen = Math.min(chunkBytes.byteLength, totalBytes - start);
      assembled.set(chunkBytes.subarray(0, copyLen), start);
      receivedBytes += copyLen;

      const percent = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
      onProgress?.({ receivedBytes, totalBytes, percent });

      // Check ZIP/APK signature immediately on first chunk so invalid files fail fast
      if (start === 0 && (assembled[0] !== 0x50 || assembled[1] !== 0x4b)) {
        throw new Error('الملف الذي تم جلبه ليس بصيغة APK/ZIP صالحة (قد يكون الرابط محمياً أو غير مباشر).');
      }

      // If upstream returned more bytes than requested (e.g. ignored Range header and sent whole file)
      if (chunkBytes.byteLength > expectedLen + 1024 && start === 0 && chunkBytes.byteLength === totalBytes) {
        receivedBytes = totalBytes;
        onProgress?.({ receivedBytes, totalBytes, percent: 100 });
        break;
      }
    }

    return { buffer: assembled.buffer, fileName: resolvedName };
  }

  // 3. Fallback single-stream fetch for small files or servers without Range support
  if (meta.totalBytes > 28 * 1024 * 1024) {
    throw new Error(
      'الخادم البعيد لا يدعم التنزيل المجزّأ (Range Requests) وحجم الملف يتجاوز حد البث المباشر (28 ميجابايت). يرجى تنزيله عبر "رابط APK مباشر" ثم رفعه من جهازك.'
    );
  }

  const resp = await fetch('/api/proxy-apk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: meta.finalUrl }),
  });

  if (!resp.ok) {
    let message = `تعذر جلب الملف (رمز ${resp.status}).`;
    const errText = (await resp.text()).trim();
    if (errText && !errText.startsWith('<!') && !errText.startsWith('<html') && !errText.startsWith('<HTML')) {
      try {
        const errJson = JSON.parse(errText) as { error?: string };
        if (errJson?.error) message = errJson.error;
      } catch {
        // ignore non-JSON body
      }
    }
    throw new Error(message);
  }

  const rawHeaderName = resp.headers.get('X-Original-Filename');
  const fileName = rawHeaderName ? decodeURIComponent(rawHeaderName) : resolvedName;
  const declaredTotal = Number(resp.headers.get('Content-Length') || meta.totalBytes || '0');
  const totalBytes = Number.isFinite(declaredTotal) && declaredTotal > 0 ? declaredTotal : 0;

  let finalBuffer: ArrayBuffer;

  if (!resp.body) {
    finalBuffer = await resp.arrayBuffer();
    onProgress?.({ receivedBytes: finalBuffer.byteLength, totalBytes: finalBuffer.byteLength, percent: 100 });
  } else {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedBytes += value.byteLength;
        const pct = totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 45;
        onProgress?.({ receivedBytes, totalBytes, percent: pct });
      }
    }

    const merged = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    finalBuffer = merged.buffer;
    onProgress?.({ receivedBytes, totalBytes: totalBytes || receivedBytes, percent: 100 });
  }

  // Verify ZIP/APK signature (PK\x03\x04 or PK\x05\x06)
  const head = new Uint8Array(finalBuffer, 0, Math.min(4, finalBuffer.byteLength));
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error('الملف الذي تم جلبه ليس بصيغة APK/ZIP صالحة (قد يكون الرابط محمياً أو غير مباشر).');
  }

  return { buffer: finalBuffer, fileName };
}

