import type { DexStringItem } from '../types/apk';

const CRYPTO_KEYWORDS = [
  'cipher',
  'secretkey',
  'secretkeyspec',
  'ivparameterspec',
  'aes',
  'des',
  'rsa',
  'hmac',
  'sha-256',
  'sha256',
  'md5',
  'messagedigest',
  'base64',
  'xor',
  'encrypt',
  'decrypt',
  'pbkdf2',
  'keygenerator',
  'keystore',
  'gzipinputstream',
  'inflater',
  'zlib',
  'pkcs5',
  'pkcs7',
  'gcm',
  'cbc',
  'ecb',
];

function classifyDexString(str: string): DexStringItem['category'] {
  const lower = str.toLowerCase();
  if (CRYPTO_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'crypto';
  }
  if (/^https?:\/\//i.test(str) || lower.includes('api/') || lower.includes('.json') || lower.includes('wss://')) {
    return 'url';
  }
  if ((str.startsWith('L') && str.endsWith(';') && str.includes('/')) || /^(com|org|net|io|android|javax|java)\.[a-zA-Z0-9_.$]+$/.test(str)) {
    return 'class';
  }
  return 'general';
}

function readUleb128(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (let i = 0; i < 5 && pos < bytes.length; i += 1) {
    const b = bytes[pos];
    pos += 1;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result, next: pos };
}

export function extractDexStrings(bytes: Uint8Array, sourceFile: string, maxStrings = 40_000): DexStringItem[] {
  const items: DexStringItem[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const isDexHeader =
    bytes.length >= 112 &&
    bytes[0] === 0x64 && // d
    bytes[1] === 0x65 && // e
    bytes[2] === 0x78 && // x
    bytes[3] === 0x0a;   // \n

  if (isDexHeader) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stringIdsSize = view.getUint32(56, true);
    const stringIdsOff = view.getUint32(60, true);

    if (stringIdsOff > 0 && stringIdsOff + stringIdsSize * 4 <= bytes.length) {
      const count = Math.min(stringIdsSize, maxStrings);
      for (let i = 0; i < count; i += 1) {
        const strDataOff = view.getUint32(stringIdsOff + i * 4, true);
        if (strDataOff >= bytes.length) continue;

        const { next } = readUleb128(bytes, strDataOff);
        let end = next;
        while (end < bytes.length && bytes[end] !== 0 && end - next < 2048) {
          end += 1;
        }
        if (end > next) {
          const text = decoder.decode(bytes.subarray(next, end)).trim();
          if (text.length >= 2) {
            items.push({
              id: items.length,
              value: text,
              sourceFile,
              category: classifyDexString(text),
            });
          }
        }
      }
      if (items.length > 0) {
        return items;
      }
    }
  }

  // Fallback printable ASCII/UTF-8 scanner for non-standard DEX
  let start = -1;
  for (let i = 0; i < bytes.length && items.length < maxStrings; i += 1) {
    const b = bytes[i];
    const printable = b >= 32 && b <= 126;
    if (printable) {
      if (start === -1) start = i;
    } else {
      if (start !== -1 && i - start >= 4) {
        const text = decoder.decode(bytes.subarray(start, Math.min(i, start + 512)));
        items.push({
          id: items.length,
          value: text,
          sourceFile,
          category: classifyDexString(text),
        });
      }
      start = -1;
    }
  }

  return items;
}

export function collectCryptoCluesForAi(dexStrings: DexStringItem[], targetFileName: string): string[] {
  const clues: string[] = [];
  const seen = new Set<string>();
  const baseName = targetFileName.split('/').pop()?.replace(/\.[^.]+$/, '').toLowerCase() || '';

  const add = (val: string) => {
    if (!seen.has(val) && clues.length < 110) {
      seen.add(val);
      clues.push(val);
    }
  };

  // First pass: crypto strings and adjacent context strings
  for (let i = 0; i < dexStrings.length; i += 1) {
    const item = dexStrings[i];
    if (item.category === 'crypto') {
      add(item.value);
      // Include +/- 3 nearby strings because hardcoded keys/IVs in DEX often appear near Cipher/SecretKeySpec
      for (let k = Math.max(0, i - 3); k <= Math.min(dexStrings.length - 1, i + 3); k += 1) {
        const neighbor = dexStrings[k].value;
        if (neighbor.length >= 2 && neighbor.length <= 128) {
          add(neighbor);
        }
      }
    }
  }

  // Second pass: strings mentioning the target filename or short key-like strings (16, 24, 32 chars)
  for (const item of dexStrings) {
    const lower = item.value.toLowerCase();
    if (baseName && baseName.length >= 3 && lower.includes(baseName)) {
      add(item.value);
    } else if (/^[A-Za-z0-9_!@#$%^&*+=/-]{12,32}$/.test(item.value) && !item.value.includes('/')) {
      add(item.value);
    }
  }

  return clues;
}
