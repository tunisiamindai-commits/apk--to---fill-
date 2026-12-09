import { inflate, inflateRaw, ungzip } from 'pako';
import type {
  DecryptionAttemptPlan,
  DecryptionAttemptResult,
  DecryptionStep,
} from '../types/apk';
import { calculateEntropy, detectMagicBytes, isMostlyPrintableText } from './fileAnalysis';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function utf8ToBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function resolveKeyOrIv(utf8?: string, hex?: string): Uint8Array | null {
  if (hex && hex.replace(/[^0-9a-fA-F]/g, '').length >= 2) {
    return hexToBytes(hex);
  }
  if (utf8 !== undefined && utf8.length > 0) {
    return utf8ToBytes(utf8);
  }
  return null;
}

function toExactBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

function removePkcs7Padding(data: Uint8Array): Uint8Array {
  if (data.length === 0 || data.length % 16 !== 0) return data;
  const pad = data[data.length - 1];
  if (pad < 1 || pad > 16) return data;
  for (let i = data.length - pad; i < data.length; i += 1) {
    if (data[i] !== pad) return data;
  }
  return data.subarray(0, data.length - pad);
}

// Compact pure-TS AES-128/192/256 ECB Decryption (since Web Crypto omits ECB)
const AES_INV_SBOX = new Uint8Array([
  0x52, 0x09, 0x6a, 0xd5, 0x30, 0x36, 0xa5, 0x38, 0xbf, 0x40, 0xa3, 0x9e, 0x81, 0xf3, 0xd7, 0xfb,
  0x7c, 0xe3, 0x39, 0x82, 0x9b, 0x2f, 0xff, 0x87, 0x34, 0x8e, 0x43, 0x44, 0xc4, 0xde, 0xe9, 0xcb,
  0x54, 0x7b, 0x94, 0x32, 0xa6, 0xc2, 0x23, 0x3d, 0xee, 0x4c, 0x95, 0x0b, 0x42, 0xfa, 0xc3, 0x4e,
  0x08, 0x2e, 0xa1, 0x66, 0x28, 0xd9, 0x24, 0xb2, 0x76, 0x5b, 0xa2, 0x49, 0x6d, 0x8b, 0xd1, 0x25,
  0x72, 0xf8, 0xf6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xd4, 0xa4, 0x5c, 0xcc, 0x5d, 0x65, 0xb6, 0x92,
  0x6c, 0x70, 0x48, 0x50, 0xfd, 0xed, 0xb9, 0xda, 0x5e, 0x15, 0x46, 0x57, 0xa7, 0x8d, 0x9d, 0x84,
  0x90, 0xd8, 0xab, 0x00, 0x8c, 0xbc, 0xd3, 0x0a, 0xf7, 0xe4, 0x58, 0x05, 0xb8, 0xb3, 0x45, 0x06,
  0xd0, 0x2c, 0x1e, 0x8f, 0xca, 0x3f, 0x0f, 0x02, 0xc1, 0xaf, 0xbd, 0x03, 0x01, 0x13, 0x8a, 0x6b,
  0x3a, 0x91, 0x11, 0x41, 0x4f, 0x67, 0xdc, 0xea, 0x97, 0xf2, 0xcf, 0xce, 0xf0, 0xb4, 0xe6, 0x73,
  0x96, 0xac, 0x74, 0x22, 0xe7, 0xad, 0x35, 0x85, 0xe2, 0xf9, 0x37, 0xe8, 0x1c, 0x75, 0xdf, 0x6e,
  0x47, 0xf1, 0x1a, 0x71, 0x1d, 0x29, 0xc5, 0x89, 0x6f, 0xb7, 0x62, 0x0e, 0xaa, 0x18, 0xbe, 0x1b,
  0xfc, 0x56, 0x3e, 0x4b, 0xc6, 0xd2, 0x79, 0x20, 0x9a, 0xdb, 0xc0, 0xfe, 0x78, 0xcd, 0x5a, 0xf4,
  0x1f, 0xdd, 0xa8, 0x33, 0x88, 0x07, 0xc7, 0x31, 0xb1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xec, 0x5f,
  0x60, 0x51, 0x7f, 0xa9, 0x19, 0xb5, 0x4a, 0x0d, 0x2d, 0xe5, 0x7a, 0x9f, 0x93, 0xc9, 0x9c, 0xef,
  0xa0, 0xe0, 0x3b, 0x4d, 0xae, 0x2a, 0xf5, 0xb0, 0xc8, 0xeb, 0xbb, 0x3c, 0x83, 0x53, 0x99, 0x61,
  0x17, 0x2b, 0x04, 0x7e, 0xba, 0x77, 0xd6, 0x26, 0xe1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0c, 0x7d,
]);

const AES_SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function gmul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i += 1) {
    if ((bb & 1) !== 0) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi !== 0) aa ^= 0x1b;
    bb >>= 1;
  }
  return p;
}

function aesExpandKey(key: Uint8Array): Uint8Array {
  const nk = key.length / 4;
  const nr = nk + 6;
  const w = new Uint8Array((nr + 1) * 16);
  w.set(key);
  let bytesGenerated = key.length;
  let rconIter = 1;
  const temp = new Uint8Array(4);

  while (bytesGenerated < w.length) {
    temp.set(w.subarray(bytesGenerated - 4, bytesGenerated));
    if (bytesGenerated % key.length === 0) {
      const t = temp[0];
      temp[0] = AES_SBOX[temp[1]] ^ RCON[rconIter++];
      temp[1] = AES_SBOX[temp[2]];
      temp[2] = AES_SBOX[temp[3]];
      temp[3] = AES_SBOX[t];
    } else if (nk === 8 && bytesGenerated % key.length === 16) {
      for (let i = 0; i < 4; i += 1) temp[i] = AES_SBOX[temp[i]];
    }
    for (let i = 0; i < 4; i += 1) {
      w[bytesGenerated] = w[bytesGenerated - key.length] ^ temp[i];
      bytesGenerated += 1;
    }
  }
  return w;
}

function aesDecryptBlock(block: Uint8Array, roundKeys: Uint8Array, nr: number): Uint8Array {
  const state = new Uint8Array(block);
  const addRoundKey = (round: number) => {
    const off = round * 16;
    for (let i = 0; i < 16; i += 1) state[i] ^= roundKeys[off + i];
  };

  const invShiftRows = () => {
    let t = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t;
    t = state[2]; state[2] = state[10]; state[10] = t;
    t = state[6]; state[6] = state[14]; state[14] = t;
    t = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t;
  };

  const invSubBytes = () => {
    for (let i = 0; i < 16; i += 1) state[i] = AES_INV_SBOX[state[i]];
  };

  const invMixColumns = () => {
    for (let c = 0; c < 4; c += 1) {
      const i = c * 4;
      const a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
      state[i]     = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
      state[i + 1] = gmul(a0, 9)  ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
      state[i + 2] = gmul(a0, 13) ^ gmul(a1, 9)  ^ gmul(a2, 14) ^ gmul(a3, 11);
      state[i + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9)  ^ gmul(a3, 14);
    }
  };

  addRoundKey(nr);
  for (let r = nr - 1; r >= 1; r -= 1) {
    invShiftRows();
    invSubBytes();
    addRoundKey(r);
    invMixColumns();
  }
  invShiftRows();
  invSubBytes();
  addRoundKey(0);
  return state;
}

function decryptAesEcb(data: Uint8Array, key: Uint8Array): Uint8Array {
  if (![16, 24, 32].includes(key.length)) {
    throw new Error('طول مفتاح AES يجب أن يكون 16 أو 24 أو 32 بايت.');
  }
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error('حجم البيانات المشفرة لا يقبل القسمة على 16 بايت (كتلة AES).');
  }
  const roundKeys = aesExpandKey(key);
  const nr = key.length / 4 + 6;
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 16) {
    out.set(aesDecryptBlock(data.subarray(i, i + 16), roundKeys, nr), i);
  }
  return removePkcs7Padding(out);
}

function decodeBase64Bytes(input: Uint8Array): Uint8Array {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(input).replace(/\s+/g, '');
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function applyStep(bytes: Uint8Array, step: DecryptionStep): Promise<Uint8Array> {
  const op = step.op.toLowerCase();

  switch (op) {
    case 'base64_decode':
      return decodeBase64Bytes(bytes);

    case 'hex_decode': {
      const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const res = hexToBytes(txt);
      if (res.length === 0) throw new Error('النص لا يحتوي على أرقام ست عشرية صالحة.');
      return res;
    }

    case 'xor': {
      const key = resolveKeyOrIv(step.keyUtf8, step.keyHex);
      if (!key || key.length === 0) throw new Error('مفتاح XOR غير محدد.');
      const out = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 1) {
        out[i] = bytes[i] ^ key[i % key.length];
      }
      return out;
    }

    case 'zlib_inflate':
      return inflate(bytes);

    case 'zlib_inflate_raw':
      return inflateRaw(bytes);

    case 'gzip_decompress':
      return ungzip(bytes);

    case 'slice_offset': {
      const offset = Math.max(0, step.offset ?? 0);
      if (offset >= bytes.length) throw new Error('الإزاحة تتجاوز حجم الملف.');
      return bytes.subarray(offset);
    }

    case 'reverse_bytes': {
      const out = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 1) {
        out[i] = bytes[bytes.length - 1 - i];
      }
      return out;
    }

    case 'aes_cbc_decrypt': {
      const key = resolveKeyOrIv(step.keyUtf8, step.keyHex);
      if (!key || ![16, 24, 32].includes(key.length)) {
        throw new Error('مفتاح AES-CBC غير صالح أو بطول غير قياسي.');
      }
      let iv = resolveKeyOrIv(step.ivUtf8, step.ivHex);
      let cipherData = bytes;
      if ((!iv || iv.length !== 16) && step.ivFromPrefix) {
        if (bytes.length <= 16) throw new Error('البيانات أقصر من طول IV.');
        iv = bytes.subarray(0, 16);
        cipherData = bytes.subarray(16);
      }
      if (!iv) iv = new Uint8Array(16); // fallback zero IV if omitted
      if (iv.length !== 16) throw new Error('طول IV لـ AES-CBC يجب أن يكون 16 بايت.');

      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        toExactBuffer(key),
        { name: 'AES-CBC' },
        false,
        ['decrypt']
      );
      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-CBC', iv: toExactBuffer(iv) },
        cryptoKey,
        toExactBuffer(cipherData)
      );
      return new Uint8Array(decrypted);
    }

    case 'aes_ecb_decrypt': {
      const key = resolveKeyOrIv(step.keyUtf8, step.keyHex);
      if (!key) throw new Error('مفتاح AES-ECB غير محدد.');
      return decryptAesEcb(bytes, key);
    }

    case 'aes_gcm_decrypt': {
      const key = resolveKeyOrIv(step.keyUtf8, step.keyHex);
      if (!key || ![16, 24, 32].includes(key.length)) {
        throw new Error('مفتاح AES-GCM غير صالح.');
      }
      const ivLen = step.ivLength ?? 12;
      let iv = resolveKeyOrIv(step.ivUtf8, step.ivHex);
      let cipherData = bytes;
      if (!iv && step.ivFromPrefix) {
        if (bytes.length <= ivLen) throw new Error('البيانات أقصر من طول IV.');
        iv = bytes.subarray(0, ivLen);
        cipherData = bytes.subarray(ivLen);
      }
      if (!iv) throw new Error('متجه التهيئة IV مطلوب لـ AES-GCM.');

      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        toExactBuffer(key),
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );
      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toExactBuffer(iv) },
        cryptoKey,
        toExactBuffer(cipherData)
      );
      return new Uint8Array(decrypted);
    }

    default:
      throw new Error(`عملية غير مدعومة: ${step.op}`);
  }
}

export function verifyDecodedPayload(
  bytes: Uint8Array,
  originalName: string
): { isReadable: boolean; detectedType: string; previewText?: string } {
  if (bytes.length === 0) {
    return { isReadable: false, detectedType: 'بيانات فارغة' };
  }

  const magic = detectMagicBytes(bytes, originalName.replace(/\.(bin|enc|dat)$/i, ''));
  if (['png', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(magic.formatId)) {
    return {
      isReadable: true,
      detectedType: magic.labelArabic,
    };
  }
  if (['zip', 'axml', 'dex', 'sqlite', 'pdf'].includes(magic.formatId)) {
    return {
      isReadable: true,
      detectedType: magic.labelArabic,
    };
  }

  const { isText, decodedPreview } = isMostlyPrintableText(bytes);
  if (isText && decodedPreview.trim().length > 0) {
    const trimmed = decodedPreview.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const fullText = new TextDecoder().decode(bytes);
        JSON.parse(fullText);
        return {
          isReadable: true,
          detectedType: 'بيانات JSON صالحة',
          previewText: fullText.slice(0, 4000),
        };
      } catch {
        // Might still be truncated or text
      }
    }
    if (trimmed.startsWith('<?xml') || trimmed.startsWith('<')) {
      return {
        isReadable: true,
        detectedType: 'مستند XML / نصي مقروء',
        previewText: new TextDecoder().decode(bytes.subarray(0, 4096)),
      };
    }

    const entropy = calculateEntropy(bytes);
    if (entropy < 6.3) {
      return {
        isReadable: true,
        detectedType: 'نص UTF-8 مقروء',
        previewText: new TextDecoder().decode(bytes.subarray(0, 4096)),
      };
    }
  }

  return {
    isReadable: false,
    detectedType: magic.labelArabic,
  };
}

export async function runDecryptionAttempts(
  inputBytes: Uint8Array,
  fileName: string,
  plannedAttempts: DecryptionAttemptPlan[]
): Promise<DecryptionAttemptResult[]> {
  const results: DecryptionAttemptResult[] = [];
  const maxAttempts = 5;

  // Supplement up to 5 attempts with safe generic decoders if Gemini returned fewer
  const queue: DecryptionAttemptPlan[] = [...plannedAttempts.slice(0, maxAttempts)];
  const fallbackPlans: DecryptionAttemptPlan[] = [
    {
      nameArabic: 'فك ضغط Gzip مباشر',
      explanationArabic: 'محاولة تلقائية لفك الضغط بصيغة Gzip إذا كان الملف مضغوطاً فقط.',
      steps: [{ op: 'gzip_decompress' }],
    },
    {
      nameArabic: 'فك ضغط Zlib مباشر',
      explanationArabic: 'محاولة تلقائية لفك الضغط بصيغة Zlib / Deflate.',
      steps: [{ op: 'zlib_inflate' }],
    },
    {
      nameArabic: 'فك Base64 ثم فك الضغط',
      explanationArabic: 'محاولة فك ترميز Base64 ثم فحص الضغط بـ Gzip.',
      steps: [{ op: 'base64_decode' }, { op: 'gzip_decompress' }],
    },
    {
      nameArabic: 'فحص XOR أحادي البايت الشائع',
      explanationArabic: 'تجربة مفتاح XOR متكرر أحادي البايت (0x5A) إذا كان التعمية بسيطة.',
      steps: [{ op: 'xor', keyHex: '5a' }],
    },
  ];

  for (const fb of fallbackPlans) {
    if (queue.length >= maxAttempts) break;
    if (!queue.some((q) => q.nameArabic === fb.nameArabic)) {
      queue.push(fb);
    }
  }

  for (let i = 0; i < Math.min(queue.length, maxAttempts); i += 1) {
    const attempt = queue[i];
    try {
      let current = inputBytes;
      for (const step of attempt.steps) {
        current = await applyStep(current, step);
      }

      const entropyAfter = calculateEntropy(current);
      const check = verifyDecodedPayload(current, fileName);

      results.push({
        attemptIndex: i + 1,
        nameArabic: attempt.nameArabic,
        explanationArabic: attempt.explanationArabic,
        success: check.isReadable,
        detectedType: check.detectedType,
        entropyAfter,
        previewText: check.previewText,
        outputBytes: check.isReadable ? current : undefined,
      });

      if (check.isReadable) {
        break; // Stop early once we produce verified readable output!
      }
    } catch (err) {
      results.push({
        attemptIndex: i + 1,
        nameArabic: attempt.nameArabic,
        explanationArabic: attempt.explanationArabic,
        success: false,
        detectedType: 'فشل التنفيذ',
        entropyAfter: calculateEntropy(inputBytes),
        errorMessage: err instanceof Error ? err.message : 'تعذر تنفيذ هذه الخوارزمية على البيانات.',
      });
    }
  }

  return results;
}
