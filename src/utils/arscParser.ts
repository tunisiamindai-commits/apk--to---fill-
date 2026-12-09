import type { ParsedArscResource, ParsedArscTable } from '../types/apk';

const RES_TABLE_TYPE = 0x0002;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_TABLE_PACKAGE_TYPE = 0x0200;
const RES_TABLE_TYPE_TYPE = 0x0201;
const RES_TABLE_TYPE_SPEC_TYPE = 0x0202;

const UTF8_FLAG = 1 << 8;

function readUtf8Length(view: DataView, offset: number): { len: number; next: number } {
  const b1 = view.getUint8(offset);
  let pos = offset + 1;
  if ((b1 & 0x80) !== 0) {
    const b2 = view.getUint8(pos);
    pos += 1;
    return { len: ((b1 & 0x7f) << 8) | b2, next: pos };
  }
  return { len: b1, next: pos };
}

function readUtf16Length(view: DataView, offset: number): { len: number; next: number } {
  const u1 = view.getUint16(offset, true);
  let pos = offset + 2;
  if ((u1 & 0x8000) !== 0) {
    const u2 = view.getUint16(pos, true);
    pos += 2;
    return { len: ((u1 & 0x7fff) << 16) | u2, next: pos };
  }
  return { len: u1, next: pos };
}

function parseArscStringPool(bytes: Uint8Array, view: DataView, chunkOffset: number, chunkSize: number): string[] {
  if (chunkOffset + 28 > bytes.length) return [];
  const stringCount = view.getUint32(chunkOffset + 8, true);
  const flags = view.getUint32(chunkOffset + 16, true);
  const stringsStart = view.getUint32(chunkOffset + 20, true);
  const isUtf8 = (flags & UTF8_FLAG) !== 0;

  const offsetsBase = chunkOffset + 28;
  const stringsDataBase = chunkOffset + stringsStart;
  const result: string[] = [];
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });

  for (let i = 0; i < Math.min(stringCount, 120_000); i += 1) {
    const offPos = offsetsBase + i * 4;
    if (offPos + 4 > chunkOffset + chunkSize || offPos + 4 > bytes.length) break;
    const rel = view.getUint32(offPos, true);
    const abs = stringsDataBase + rel;
    if (abs >= bytes.length) {
      result.push('');
      continue;
    }

    if (isUtf8) {
      const cInfo = readUtf8Length(view, abs);
      if (cInfo.next >= bytes.length) {
        result.push('');
        continue;
      }
      const bInfo = readUtf8Length(view, cInfo.next);
      const end = Math.min(bInfo.next + bInfo.len, bytes.length);
      result.push(utf8Decoder.decode(bytes.subarray(bInfo.next, end)));
    } else {
      const cInfo = readUtf16Length(view, abs);
      const end = Math.min(cInfo.next + cInfo.len * 2, bytes.length);
      result.push(utf16Decoder.decode(bytes.subarray(cInfo.next, end)));
    }
  }
  return result;
}

function readConfigLabel(bytes: Uint8Array, view: DataView, configOff: number): string {
  const configSize = view.getUint32(configOff, true);
  if (configSize < 20 || configOff + 20 > bytes.length) return 'default';

  const parts: string[] = [];
  const lang0 = bytes[configOff + 12];
  const lang1 = bytes[configOff + 13];
  if (lang0 >= 0x61 && lang0 <= 0x7a && lang1 >= 0x61 && lang1 <= 0x7a) {
    parts.push(String.fromCharCode(lang0, lang1));
  }
  const country0 = bytes[configOff + 14];
  const country1 = bytes[configOff + 15];
  if (country0 >= 0x41 && country0 <= 0x5a && country1 >= 0x41 && country1 <= 0x5a) {
    parts.push(`r${String.fromCharCode(country0, country1)}`);
  }

  if (configSize >= 24 && configOff + 24 <= bytes.length) {
    const density = view.getUint16(configOff + 20, true);
    if (density === 160) parts.push('mdpi');
    else if (density === 240) parts.push('hdpi');
    else if (density === 320) parts.push('xhdpi');
    else if (density === 480) parts.push('xxhdpi');
    else if (density === 640) parts.push('xxxhdpi');
  }

  return parts.length > 0 ? parts.join('-') : 'default';
}

function formatArscValue(
  dataType: number,
  data: number,
  globalStrings: string[]
): { value: string; dataTypeLabel: string } {
  switch (dataType) {
    case 0x03:
      return { value: globalStrings[data] ?? '', dataTypeLabel: 'نص (String)' };
    case 0x01:
      return { value: `@0x${(data >>> 0).toString(16).padStart(8, '0')}`, dataTypeLabel: 'مرجع (Ref)' };
    case 0x10:
      return { value: String(data | 0), dataTypeLabel: 'رقم (Int)' };
    case 0x11:
      return { value: `0x${(data >>> 0).toString(16)}`, dataTypeLabel: 'ست عشري (Hex)' };
    case 0x12:
      return { value: data !== 0 ? 'true' : 'false', dataTypeLabel: 'منطقي (Bool)' };
    case 0x1c:
    case 0x1d:
    case 0x1e:
    case 0x1f:
      return { value: `#${(data >>> 0).toString(16).padStart(8, '0').toUpperCase()}`, dataTypeLabel: 'لون (Color)' };
    case 0x05:
      return { value: `dim(0x${(data >>> 0).toString(16)})`, dataTypeLabel: 'بُعد (Dimen)' };
    case 0x04: {
      const dv = new DataView(new ArrayBuffer(4));
      dv.setUint32(0, data, true);
      return { value: dv.getFloat32(0, true).toFixed(3), dataTypeLabel: 'عشري (Float)' };
    }
    default:
      return { value: `0x${(data >>> 0).toString(16)}`, dataTypeLabel: `نوع 0x${dataType.toString(16)}` };
  }
}

function escapeXmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function parseResourcesArsc(bytes: Uint8Array): ParsedArscTable | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rootType = view.getUint16(0, true);
  if (rootType !== RES_TABLE_TYPE) return null;

  const headerSize = view.getUint16(2, true);
  const packageNames: string[] = [];
  const resources: ParsedArscResource[] = [];
  const typeSet = new Set<string>();

  let globalStrings: string[] = [];
  let offset = headerSize;

  while (offset + 8 <= bytes.length) {
    const chunkType = view.getUint16(offset, true);
    const chunkHeaderSize = view.getUint16(offset + 2, true);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkSize < 8 || offset + chunkSize > bytes.length) break;

    if (chunkType === RES_STRING_POOL_TYPE) {
      globalStrings = parseArscStringPool(bytes, view, offset, chunkSize);
    } else if (chunkType === RES_TABLE_PACKAGE_TYPE) {
      const pkgId = view.getUint32(offset + 8, true);
      const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });
      const rawPkgName = utf16Decoder.decode(bytes.subarray(offset + 12, offset + 12 + 256));
      const pkgName = rawPkgName.split('\0')[0] || `pkg_${pkgId}`;
      packageNames.push(pkgName);

      let typeStrings: string[] = [];
      let keyStrings: string[] = [];
      let subOffset = offset + chunkHeaderSize;
      let poolIndex = 0;

      while (subOffset + 8 <= offset + chunkSize) {
        const subType = view.getUint16(subOffset, true);
        const subHeaderSize = view.getUint16(subOffset + 2, true);
        const subSize = view.getUint32(subOffset + 4, true);
        if (subSize < 8 || subOffset + subSize > offset + chunkSize) break;

        if (subType === RES_STRING_POOL_TYPE) {
          const pool = parseArscStringPool(bytes, view, subOffset, subSize);
          if (poolIndex === 0) typeStrings = pool;
          else if (poolIndex === 1) keyStrings = pool;
          poolIndex += 1;
        } else if (subType === RES_TABLE_TYPE_SPEC_TYPE) {
          // Type spec flags — skip
        } else if (subType === RES_TABLE_TYPE_TYPE) {
          const typeId = bytes[subOffset + 8];
          const entryCount = view.getUint32(subOffset + 12, true);
          const entriesStart = view.getUint32(subOffset + 16, true);
          const configLabel = readConfigLabel(bytes, view, subOffset + 20);
          const typeName = typeStrings[typeId - 1] ?? `type_${typeId}`;
          typeSet.add(typeName);

          const indexTableStart = subOffset + subHeaderSize;
          const entriesBase = subOffset + entriesStart;

          for (let eIdx = 0; eIdx < Math.min(entryCount, 20_000); eIdx += 1) {
            const idxOff = indexTableStart + eIdx * 4;
            if (idxOff + 4 > subOffset + subSize) break;
            const entryRelOff = view.getUint32(idxOff, true);
            if (entryRelOff === 0xffffffff) continue;

            const eOff = entriesBase + entryRelOff;
            if (eOff + 8 > subOffset + subSize) continue;
            const entrySize = view.getUint16(eOff, true);
            const entryFlags = view.getUint16(eOff + 2, true);
            const keyIdx = view.getUint32(eOff + 4, true);
            const keyName = keyStrings[keyIdx] ?? `res_${eIdx}`;

            if ((entryFlags & 0x0001) === 0 && eOff + entrySize + 8 <= subOffset + subSize) {
              const valOff = eOff + entrySize;
              const dataType = bytes[valOff + 3];
              const data = view.getInt32(valOff + 4, true);
              const { value, dataTypeLabel } = formatArscValue(dataType, data, globalStrings);
              const resId = ((pkgId & 0xff) << 24) | ((typeId & 0xff) << 16) | (eIdx & 0xffff);
              resources.push({
                idHex: `0x${(resId >>> 0).toString(16).padStart(8, '0')}`,
                packageName: pkgName,
                typeName,
                keyName,
                configLabel,
                value,
                dataTypeLabel,
              });
            } else {
              const resId = ((pkgId & 0xff) << 24) | ((typeId & 0xff) << 16) | (eIdx & 0xffff);
              resources.push({
                idHex: `0x${(resId >>> 0).toString(16).padStart(8, '0')}`,
                packageName: pkgName,
                typeName,
                keyName,
                configLabel,
                value: '(مورد مركب / Style / Bag)',
                dataTypeLabel: 'مركب (Complex)',
              });
            }

            if (resources.length >= 25_000) break;
          }
        }

        subOffset += subSize;
      }
    }

    offset += chunkSize;
  }

  const stringEntries = resources.filter((r) => r.typeName === 'string' && r.configLabel === 'default');
  const fallbackStrings = stringEntries.length > 0 ? stringEntries : resources.filter((r) => r.typeName === 'string');
  const xmlLines = ['<?xml version="1.0" encoding="utf-8"?>', '<resources>'];
  for (const s of fallbackStrings.slice(0, 2000)) {
    xmlLines.push(`  <string name="${escapeXmlText(s.keyName)}">${escapeXmlText(s.value)}</string>`);
  }
  xmlLines.push('</resources>');

  return {
    packageNames,
    totalEntries: resources.length,
    types: Array.from(typeSet).sort(),
    resources,
    stringsXmlPreview: xmlLines.join('\n'),
  };
}
