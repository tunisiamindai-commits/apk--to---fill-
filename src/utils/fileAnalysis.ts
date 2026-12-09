import type { FileCategory, MagicDetectionResult } from '../types/apk';

export function formatBytesArabic(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} كيلوبايت`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} ميجابايت`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} جيجابايت`;
}

export function calculateEntropy(data: Uint8Array): number {
  if (data.length === 0) return 0;
  const sampleLimit = Math.min(data.length, 262_144); // sample first 256 KB for speed
  const counts = new Uint32Array(256);
  for (let i = 0; i < sampleLimit; i += 1) {
    counts[data[i]] += 1;
  }

  let entropy = 0;
  for (let i = 0; i < 256; i += 1) {
    const c = counts[i];
    if (c > 0) {
      const p = c / sampleLimit;
      entropy -= p * Math.log2(p);
    }
  }
  return Number(entropy.toFixed(3));
}

export function getEntropyLabelArabic(entropy: number): string {
  if (entropy >= 7.2) return 'مرتفعة جداً (مشفّر أو مضغوط)';
  if (entropy >= 6.4) return 'مرتفعة (بيانات مكثفة أو مرمّزة)';
  if (entropy >= 4.5) return 'متوسطة (كود أو نص منسق)';
  return 'منخفضة (نص واضح أو بيانات بسيطة)';
}

function startsWithBytes(data: Uint8Array, sig: number[], offset = 0): boolean {
  if (data.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (data[offset + i] !== sig[i]) return false;
  }
  return true;
}

function startsWithAscii(data: Uint8Array, text: string, offset = 0): boolean {
  if (data.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (data[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

export function isMostlyPrintableText(data: Uint8Array): { isText: boolean; decodedPreview: string } {
  if (data.length === 0) return { isText: true, decodedPreview: '' };
  const checkLen = Math.min(data.length, 8192);
  let nullCount = 0;
  for (let i = 0; i < checkLen; i += 1) {
    if (data[i] === 0) nullCount += 1;
  }
  if (nullCount > 2) return { isText: false, decodedPreview: '' };

  try {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const sample = decoder.decode(data.subarray(0, checkLen));
    let printable = 0;
    let total = 0;
    for (let i = 0; i < sample.length; i += 1) {
      const code = sample.charCodeAt(i);
      total += 1;
      if (
        code === 9 ||
        code === 10 ||
        code === 13 ||
        (code >= 32 && code <= 126) ||
        code >= 160
      ) {
        if (code !== 0xfffd) printable += 1;
      }
    }
    const ratio = total > 0 ? printable / total : 0;
    return { isText: ratio >= 0.9, decodedPreview: sample };
  } catch {
    return { isText: false, decodedPreview: '' };
  }
}

export function looksLikeBase64Text(text: string): boolean {
  const cleaned = text.replace(/\s+/g, '');
  if (cleaned.length < 24) return false;
  return /^[A-Za-z0-9+/=_-]+$/.test(cleaned) && cleaned.length % 4 === 0;
}

export function detectMagicBytes(data: Uint8Array, filePath: string): MagicDetectionResult {
  const lower = filePath.toLowerCase();

  // Images
  if (startsWithBytes(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return {
      labelArabic: 'صورة PNG',
      formatId: 'png',
      mimeType: 'image/png',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithBytes(data, [0xff, 0xd8, 0xff])) {
    return {
      labelArabic: 'صورة JPEG',
      formatId: 'jpeg',
      mimeType: 'image/jpeg',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithAscii(data, 'GIF87a') || startsWithAscii(data, 'GIF89a')) {
    return {
      labelArabic: 'صورة GIF',
      formatId: 'gif',
      mimeType: 'image/gif',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithAscii(data, 'RIFF') && startsWithAscii(data, 'WEBP', 8)) {
    return {
      labelArabic: 'صورة WebP',
      formatId: 'webp',
      mimeType: 'image/webp',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithBytes(data, [0x42, 0x4d])) {
    return {
      labelArabic: 'صورة BMP',
      formatId: 'bmp',
      mimeType: 'image/bmp',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithBytes(data, [0x00, 0x00, 0x01, 0x00])) {
    return {
      labelArabic: 'أيقونة ICO',
      formatId: 'ico',
      mimeType: 'image/x-icon',
      category: 'image',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Android Binary XML (AXML)
  if (startsWithBytes(data, [0x03, 0x00, 0x08, 0x00])) {
    return {
      labelArabic: 'ملف XML ثنائي لأندرويد (AXML)',
      formatId: 'axml',
      mimeType: 'application/xml',
      category: 'xml',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Android Resource Table
  if (startsWithBytes(data, [0x02, 0x00, 0x0c, 0x00])) {
    return {
      labelArabic: 'جدول موارد أندرويد (ARSC)',
      formatId: 'arsc',
      mimeType: 'application/octet-stream',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // DEX & ODEX
  if (startsWithAscii(data, 'dex\n') || startsWithAscii(data, 'dey\n')) {
    return {
      labelArabic: 'كود Dalvik التنفيذي (DEX)',
      formatId: 'dex',
      mimeType: 'application/octet-stream',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // ELF Shared Object
  if (startsWithBytes(data, [0x7f, 0x45, 0x4c, 0x46])) {
    return {
      labelArabic: 'مكتبة أصلية (ELF / .so)',
      formatId: 'elf',
      mimeType: 'application/octet-stream',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Archives / Compression
  if (startsWithBytes(data, [0x50, 0x4b, 0x03, 0x04]) || startsWithBytes(data, [0x50, 0x4b, 0x05, 0x06])) {
    return {
      labelArabic: 'أرشيف ZIP مضغوط',
      formatId: 'zip',
      mimeType: 'application/zip',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: true,
    };
  }
  if (startsWithBytes(data, [0x1f, 0x8b, 0x08])) {
    return {
      labelArabic: 'بيانات مضغوطة (GZIP)',
      formatId: 'gzip',
      mimeType: 'application/gzip',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: true,
    };
  }
  if (
    startsWithBytes(data, [0x78, 0x9c]) ||
    startsWithBytes(data, [0x78, 0xda]) ||
    startsWithBytes(data, [0x78, 0x01]) ||
    startsWithBytes(data, [0x78, 0x5e])
  ) {
    return {
      labelArabic: 'بيانات مضغوطة (Zlib)',
      formatId: 'zlib',
      mimeType: 'application/zlib',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: true,
    };
  }

  // SQLite
  if (startsWithAscii(data, 'SQLite format 3')) {
    return {
      labelArabic: 'قاعدة بيانات SQLite',
      formatId: 'sqlite',
      mimeType: 'application/x-sqlite3',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // PDF
  if (startsWithAscii(data, '%PDF-')) {
    return {
      labelArabic: 'مستند PDF',
      formatId: 'pdf',
      mimeType: 'application/pdf',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Audio / Video / Fonts
  if (startsWithAscii(data, 'OggS')) {
    return {
      labelArabic: 'ملف صوتي OGG',
      formatId: 'ogg',
      mimeType: 'audio/ogg',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithAscii(data, 'ID3') || startsWithBytes(data, [0xff, 0xfb])) {
    return {
      labelArabic: 'ملف صوتي MP3',
      formatId: 'mp3',
      mimeType: 'audio/mpeg',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }
  if (startsWithBytes(data, [0x00, 0x01, 0x00, 0x00]) || startsWithAscii(data, 'OTTO')) {
    return {
      labelArabic: 'ملف خط (TTF / OTF)',
      formatId: 'font',
      mimeType: 'font/ttf',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Text / JSON / XML / SVG inspection
  const { isText, decodedPreview } = isMostlyPrintableText(data);
  if (isText) {
    const trimmed = decodedPreview.trim();

    if (lower.endsWith('.svg') || (trimmed.startsWith('<svg') || (trimmed.startsWith('<?xml') && trimmed.includes('<svg')))) {
      return {
        labelArabic: 'رسم متجهي SVG',
        formatId: 'svg',
        mimeType: 'image/svg+xml',
        category: 'image',
        isLikelyText: true,
        isLikelyCompressedOrEncrypted: false,
      };
    }

    if (
      lower.endsWith('.json') ||
      lower.endsWith('.geojson') ||
      trimmed.startsWith('{') ||
      trimmed.startsWith('[')
    ) {
      if (data.length <= 2_000_000) {
        try {
          const fullText = new TextDecoder().decode(data);
          JSON.parse(fullText);
          return {
            labelArabic: 'بيانات JSON',
            formatId: 'json',
            mimeType: 'application/json',
            category: 'json',
            isLikelyText: true,
            isLikelyCompressedOrEncrypted: false,
          };
        } catch {
          if (lower.endsWith('.json')) {
            return {
              labelArabic: 'ملف JSON',
              formatId: 'json',
              mimeType: 'application/json',
              category: 'json',
              isLikelyText: true,
              isLikelyCompressedOrEncrypted: false,
            };
          }
        }
      }
    }

    if (lower.endsWith('.xml') || trimmed.startsWith('<?xml') || trimmed.startsWith('<manifest') || trimmed.startsWith('<resources')) {
      return {
        labelArabic: 'ملف XML نصي',
        formatId: 'xml',
        mimeType: 'application/xml',
        category: 'xml',
        isLikelyText: true,
        isLikelyCompressedOrEncrypted: false,
      };
    }

    if (looksLikeBase64Text(trimmed)) {
      return {
        labelArabic: 'نص مرمّز بصيغة Base64',
        formatId: 'base64',
        mimeType: 'text/plain',
        category: 'text',
        isLikelyText: true,
        isLikelyCompressedOrEncrypted: true,
      };
    }

    return {
      labelArabic: lower.endsWith('.properties')
        ? 'ملف خصائص (Properties)'
        : lower.endsWith('.js')
        ? 'ملف JavaScript'
        : lower.endsWith('.html') || lower.endsWith('.htm')
        ? 'صفحة HTML'
        : lower.endsWith('.css')
        ? 'ملف أنماط CSS'
        : lower.endsWith('.sf') || lower.endsWith('.mf')
        ? 'بيانات توقيع الحزمة (META-INF)'
        : 'ملف نصي (UTF-8)',
      formatId: 'text',
      mimeType: 'text/plain',
      category: 'text',
      isLikelyText: true,
      isLikelyCompressedOrEncrypted: false,
    };
  }

  // Fallback by extension for known binary/image formats with unusual headers
  if (/\.(png|jpg|jpeg|gif|webp|bmp)$/.test(lower)) {
    return {
      labelArabic: 'ملف صورة (ترويسة غير قياسية)',
      formatId: 'image_unknown',
      mimeType: 'application/octet-stream',
      category: 'binary',
      isLikelyText: false,
      isLikelyCompressedOrEncrypted: true,
    };
  }

  return {
    labelArabic: 'بيانات ثنائية غير معروفة الصيغة',
    formatId: 'unknown_binary',
    mimeType: 'application/octet-stream',
    category: 'binary',
    isLikelyText: false,
    isLikelyCompressedOrEncrypted: true,
  };
}

export function evaluateSuspiciousEncrypted(
  magic: MagicDetectionResult,
  entropy: number,
  filePath: string
): boolean {
  if (magic.formatId === 'base64' || magic.formatId === 'gzip' || magic.formatId === 'zlib') {
    return true;
  }
  const knownUnencryptedBinary = ['png', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'dex', 'elf', 'arsc', 'axml', 'ogg', 'mp3', 'font', 'pdf', 'sqlite', 'zip'];
  if (knownUnencryptedBinary.includes(magic.formatId)) {
    return false;
  }
  if (magic.formatId === 'unknown_binary' || magic.formatId === 'image_unknown') {
    return true;
  }
  if (entropy >= 6.8 && !magic.isLikelyText) {
    return true;
  }
  if (/\.(bin|enc|dat|sec|crypt|aes|raw)$/i.test(filePath) && entropy >= 5.5) {
    return true;
  }
  return false;
}

export function buildHexAndAsciiPreview(data: Uint8Array, maxBytes = 2048): { hexPreview: string; asciiPreview: string } {
  const limit = Math.min(data.length, maxBytes);
  const hexLines: string[] = [];
  const asciiChars: string[] = [];

  for (let i = 0; i < limit; i += 16) {
    const chunk = data.subarray(i, Math.min(i + 16, limit));
    const offsetStr = i.toString(16).padStart(4, '0');
    const hexParts: string[] = [];
    let asciiLine = '';
    for (let j = 0; j < chunk.length; j += 1) {
      const b = chunk[j];
      hexParts.push(b.toString(16).padStart(2, '0'));
      const ch = b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      asciiLine += ch;
      asciiChars.push(ch);
    }
    hexLines.push(`${offsetStr}: ${hexParts.join(' ').padEnd(47, ' ')}  |${asciiLine}|`);
  }

  return {
    hexPreview: hexLines.join('\n'),
    asciiPreview: asciiChars.join(''),
  };
}

export function determineCategory(magic: MagicDetectionResult, filePath: string): FileCategory {
  if (magic.category !== 'binary') return magic.category;
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.geojson')) return 'json';
  if (lower.endsWith('.xml')) return 'xml';
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/.test(lower) && magic.formatId !== 'unknown_binary') return 'image';
  return 'binary';
}
