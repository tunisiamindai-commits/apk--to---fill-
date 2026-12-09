import type {
  DexClassDetail,
  DexClassSummary,
  DexFieldDetail,
  DexMethodDetail,
  DexMethodSummary,
} from '../types/apk';

const CRYPTO_DETECT_KEYWORDS = [
  'Cipher',
  'Base64',
  'SecretKey',
  'AES',
  'XOR',
  'IvParameterSpec',
  'MessageDigest',
  'Decrypt',
  'Encrypt',
  'RSA',
  'PBKDF2',
  'HMAC',
  'KeyStore',
];

function matchCryptoKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const kw of CRYPTO_DETECT_KEYWORDS) {
    if (lower.includes(kw.toLowerCase())) {
      hits.push(kw);
    }
  }
  return hits;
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

export function descriptorToJavaType(desc: string): string {
  if (!desc) return 'void';
  let arrDepth = 0;
  let i = 0;
  while (i < desc.length && desc[i] === '[') {
    arrDepth += 1;
    i += 1;
  }
  const base = desc.slice(i);
  let name: string;
  switch (base) {
    case 'V': name = 'void'; break;
    case 'Z': name = 'boolean'; break;
    case 'B': name = 'byte'; break;
    case 'S': name = 'short'; break;
    case 'C': name = 'char'; break;
    case 'I': name = 'int'; break;
    case 'J': name = 'long'; break;
    case 'F': name = 'float'; break;
    case 'D': name = 'double'; break;
    default:
      if (base.startsWith('L') && base.endsWith(';')) {
        name = base.slice(1, -1).replace(/\//g, '.');
      } else {
        name = base;
      }
  }
  return name + '[]'.repeat(arrDepth);
}

function formatAccessFlags(flags: number, isMethod = false): string {
  const parts: string[] = [];
  if (flags & 0x0001) parts.push('public');
  if (flags & 0x0002) parts.push('private');
  if (flags & 0x0004) parts.push('protected');
  if (flags & 0x0008) parts.push('static');
  if (flags & 0x0010) parts.push('final');
  if (flags & 0x0020 && isMethod) parts.push('synchronized');
  if (flags & 0x0200 && !isMethod) parts.push('interface');
  if (flags & 0x0400) parts.push('abstract');
  if (flags & 0x0100 && isMethod) parts.push('native');
  if (flags & 0x1000) parts.push('synthetic');
  if (flags & 0x4000 && !isMethod) parts.push('enum');
  return parts.join(' ');
}

interface DexTables {
  strings: string[];
  types: string[];
  protos: Array<{ returnType: string; params: string[] }>;
  fields: Array<{ className: string; typeName: string; name: string }>;
  methods: Array<{ className: string; returnType: string; params: string[]; name: string }>;
}

function readDexTables(bytes: Uint8Array, maxStrings = 90_000): DexTables | null {
  if (
    bytes.length < 112 ||
    bytes[0] !== 0x64 ||
    bytes[1] !== 0x65 ||
    bytes[2] !== 0x78 ||
    bytes[3] !== 0x0a
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const stringIdsSize = view.getUint32(56, true);
  const stringIdsOff = view.getUint32(60, true);
  const typeIdsSize = view.getUint32(64, true);
  const typeIdsOff = view.getUint32(68, true);
  const protoIdsSize = view.getUint32(72, true);
  const protoIdsOff = view.getUint32(76, true);
  const fieldIdsSize = view.getUint32(80, true);
  const fieldIdsOff = view.getUint32(84, true);
  const methodIdsSize = view.getUint32(88, true);
  const methodIdsOff = view.getUint32(92, true);

  const strings: string[] = [];
  if (stringIdsOff > 0 && stringIdsOff + stringIdsSize * 4 <= bytes.length) {
    const count = Math.min(stringIdsSize, maxStrings);
    for (let i = 0; i < count; i += 1) {
      const strDataOff = view.getUint32(stringIdsOff + i * 4, true);
      if (strDataOff >= bytes.length) {
        strings.push('');
        continue;
      }
      const { next } = readUleb128(bytes, strDataOff);
      let end = next;
      while (end < bytes.length && bytes[end] !== 0 && end - next < 2048) end += 1;
      strings.push(end > next ? decoder.decode(bytes.subarray(next, end)) : '');
    }
  }

  const types: string[] = [];
  if (typeIdsOff > 0 && typeIdsOff + typeIdsSize * 4 <= bytes.length) {
    for (let i = 0; i < typeIdsSize; i += 1) {
      const descIdx = view.getUint32(typeIdsOff + i * 4, true);
      types.push(strings[descIdx] ?? `type_${i}`);
    }
  }

  const protos: Array<{ returnType: string; params: string[] }> = [];
  if (protoIdsOff > 0 && protoIdsOff + protoIdsSize * 12 <= bytes.length) {
    for (let i = 0; i < protoIdsSize; i += 1) {
      const off = protoIdsOff + i * 12;
      const retIdx = view.getUint32(off + 4, true);
      const paramsOff = view.getUint32(off + 8, true);
      const returnType = descriptorToJavaType(types[retIdx] ?? 'V');
      const params: string[] = [];
      if (paramsOff > 0 && paramsOff + 4 <= bytes.length) {
        const pSize = view.getUint32(paramsOff, true);
        if (pSize < 256 && paramsOff + 4 + pSize * 2 <= bytes.length) {
          for (let p = 0; p < pSize; p += 1) {
            const pTypeIdx = view.getUint16(paramsOff + 4 + p * 2, true);
            params.push(descriptorToJavaType(types[pTypeIdx] ?? '?'));
          }
        }
      }
      protos.push({ returnType, params });
    }
  }

  const fields: Array<{ className: string; typeName: string; name: string }> = [];
  if (fieldIdsOff > 0 && fieldIdsOff + fieldIdsSize * 8 <= bytes.length) {
    for (let i = 0; i < fieldIdsSize; i += 1) {
      const off = fieldIdsOff + i * 8;
      const clsIdx = view.getUint16(off, true);
      const typeIdx = view.getUint16(off + 2, true);
      const nameIdx = view.getUint32(off + 4, true);
      fields.push({
        className: descriptorToJavaType(types[clsIdx] ?? '?'),
        typeName: descriptorToJavaType(types[typeIdx] ?? '?'),
        name: strings[nameIdx] ?? `field_${i}`,
      });
    }
  }

  const methods: Array<{ className: string; returnType: string; params: string[]; name: string }> = [];
  if (methodIdsOff > 0 && methodIdsOff + methodIdsSize * 8 <= bytes.length) {
    for (let i = 0; i < methodIdsSize; i += 1) {
      const off = methodIdsOff + i * 8;
      const clsIdx = view.getUint16(off, true);
      const protoIdx = view.getUint16(off + 2, true);
      const nameIdx = view.getUint32(off + 4, true);
      const proto = protos[protoIdx] ?? { returnType: 'void', params: [] };
      methods.push({
        className: descriptorToJavaType(types[clsIdx] ?? '?'),
        returnType: proto.returnType,
        params: proto.params,
        name: strings[nameIdx] ?? `method_${i}`,
      });
    }
  }

  return { strings, types, protos, fields, methods };
}

const DALVIK_OPCODES: Record<number, { name: string; units: number; ref?: 'string' | 'type' | 'field' | 'method' }> = {
  0x00: { name: 'nop', units: 1 },
  0x01: { name: 'move', units: 1 },
  0x02: { name: 'move/from16', units: 2 },
  0x03: { name: 'move/16', units: 3 },
  0x04: { name: 'move-wide', units: 1 },
  0x07: { name: 'move-object', units: 1 },
  0x08: { name: 'move-object/from16', units: 2 },
  0x0a: { name: 'move-result', units: 1 },
  0x0b: { name: 'move-result-wide', units: 1 },
  0x0c: { name: 'move-result-object', units: 1 },
  0x0d: { name: 'move-exception', units: 1 },
  0x0e: { name: 'return-void', units: 1 },
  0x0f: { name: 'return', units: 1 },
  0x10: { name: 'return-wide', units: 1 },
  0x11: { name: 'return-object', units: 1 },
  0x12: { name: 'const/4', units: 1 },
  0x13: { name: 'const/16', units: 2 },
  0x14: { name: 'const', units: 3 },
  0x15: { name: 'const/high16', units: 2 },
  0x16: { name: 'const-wide/16', units: 2 },
  0x17: { name: 'const-wide/32', units: 3 },
  0x18: { name: 'const-wide', units: 5 },
  0x19: { name: 'const-wide/high16', units: 2 },
  0x1a: { name: 'const-string', units: 2, ref: 'string' },
  0x1b: { name: 'const-string/jumbo', units: 3, ref: 'string' },
  0x1c: { name: 'const-class', units: 2, ref: 'type' },
  0x1d: { name: 'monitor-enter', units: 1 },
  0x1e: { name: 'monitor-exit', units: 1 },
  0x1f: { name: 'check-cast', units: 2, ref: 'type' },
  0x20: { name: 'instance-of', units: 2, ref: 'type' },
  0x21: { name: 'array-length', units: 1 },
  0x22: { name: 'new-instance', units: 2, ref: 'type' },
  0x23: { name: 'new-array', units: 2, ref: 'type' },
  0x24: { name: 'filled-new-array', units: 3, ref: 'type' },
  0x25: { name: 'filled-new-array/range', units: 3, ref: 'type' },
  0x26: { name: 'fill-array-data', units: 3 },
  0x27: { name: 'throw', units: 1 },
  0x28: { name: 'goto', units: 1 },
  0x29: { name: 'goto/16', units: 2 },
  0x2a: { name: 'goto/32', units: 3 },
  0x2b: { name: 'packed-switch', units: 3 },
  0x2c: { name: 'sparse-switch', units: 3 },
  0x32: { name: 'if-eq', units: 2 },
  0x33: { name: 'if-ne', units: 2 },
  0x34: { name: 'if-lt', units: 2 },
  0x35: { name: 'if-ge', units: 2 },
  0x36: { name: 'if-gt', units: 2 },
  0x37: { name: 'if-le', units: 2 },
  0x38: { name: 'if-eqz', units: 2 },
  0x39: { name: 'if-nez', units: 2 },
  0x3a: { name: 'if-ltz', units: 2 },
  0x3b: { name: 'if-gez', units: 2 },
  0x3c: { name: 'if-gtz', units: 2 },
  0x3d: { name: 'if-lez', units: 2 },
  0x52: { name: 'iget', units: 2, ref: 'field' },
  0x53: { name: 'iget-wide', units: 2, ref: 'field' },
  0x54: { name: 'iget-object', units: 2, ref: 'field' },
  0x55: { name: 'iget-boolean', units: 2, ref: 'field' },
  0x59: { name: 'iput', units: 2, ref: 'field' },
  0x5b: { name: 'iput-object', units: 2, ref: 'field' },
  0x60: { name: 'sget', units: 2, ref: 'field' },
  0x62: { name: 'sget-object', units: 2, ref: 'field' },
  0x67: { name: 'sput', units: 2, ref: 'field' },
  0x69: { name: 'sput-object', units: 2, ref: 'field' },
  0x6e: { name: 'invoke-virtual', units: 3, ref: 'method' },
  0x6f: { name: 'invoke-super', units: 3, ref: 'method' },
  0x70: { name: 'invoke-direct', units: 3, ref: 'method' },
  0x71: { name: 'invoke-static', units: 3, ref: 'method' },
  0x72: { name: 'invoke-interface', units: 3, ref: 'method' },
  0x74: { name: 'invoke-virtual/range', units: 3, ref: 'method' },
  0x76: { name: 'invoke-direct/range', units: 3, ref: 'method' },
  0x77: { name: 'invoke-static/range', units: 3, ref: 'method' },
  0x78: { name: 'invoke-interface/range', units: 3, ref: 'method' },
  0x90: { name: 'add-int', units: 2 },
  0x91: { name: 'sub-int', units: 2 },
  0x92: { name: 'mul-int', units: 2 },
  0x93: { name: 'div-int', units: 2 },
  0xb0: { name: 'add-int/2addr', units: 1 },
  0xd0: { name: 'add-int/lit16', units: 2 },
  0xd8: { name: 'add-int/lit8', units: 2 },
};

function scanCodeItemRefs(
  bytes: Uint8Array,
  codeOff: number,
  tables: DexTables
): { keywords: string[]; strings: string[] } {
  const kwSet = new Set<string>();
  const strSet = new Set<string>();
  if (codeOff <= 0 || codeOff + 16 > bytes.length) {
    return { keywords: [], strings: [] };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const insnsSize = view.getUint32(codeOff + 12, true);
  const insnsStart = codeOff + 16;
  const maxUnits = Math.min(insnsSize, 1500);
  let pc = 0;

  while (pc < maxUnits && insnsStart + pc * 2 + 2 <= bytes.length) {
    const unit0 = view.getUint16(insnsStart + pc * 2, true);
    const opcode = unit0 & 0xff;
    const spec = DALVIK_OPCODES[opcode];
    if (!spec) {
      pc += 1;
      continue;
    }

    const u1 =
      pc + 1 < maxUnits && insnsStart + (pc + 1) * 2 + 2 <= bytes.length
        ? view.getUint16(insnsStart + (pc + 1) * 2, true)
        : 0;
    const u2 =
      pc + 2 < maxUnits && insnsStart + (pc + 2) * 2 + 2 <= bytes.length
        ? view.getUint16(insnsStart + (pc + 2) * 2, true)
        : 0;

    if (opcode === 0x1a) {
      const s = tables.strings[u1];
      if (s) {
        strSet.add(s);
        for (const k of matchCryptoKeywords(s)) kwSet.add(k);
      }
    } else if (opcode === 0x1b) {
      const s = tables.strings[u1 | (u2 << 16)];
      if (s) {
        strSet.add(s);
        for (const k of matchCryptoKeywords(s)) kwSet.add(k);
      }
    } else if (spec.ref === 'method') {
      const m = tables.methods[u1];
      if (m) {
        const text = `${m.className}.${m.name}`;
        for (const k of matchCryptoKeywords(text)) kwSet.add(k);
      }
    } else if (spec.ref === 'type') {
      const t = tables.types[u1];
      if (t) {
        for (const k of matchCryptoKeywords(t)) kwSet.add(k);
      }
    } else if (spec.ref === 'field') {
      const f = tables.fields[u1];
      if (f) {
        for (const k of matchCryptoKeywords(`${f.className}.${f.name}:${f.typeName}`)) kwSet.add(k);
      }
    }

    pc += spec.units;
  }

  return { keywords: Array.from(kwSet), strings: Array.from(strSet) };
}

export function extractDexClassesAndMethods(
  bytes: Uint8Array,
  sourceFile: string
): { classes: DexClassSummary[]; methods: DexMethodSummary[] } {
  const tables = readDexTables(bytes);
  if (!tables) return { classes: [], methods: [] };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const classDefsSize = view.getUint32(96, true);
  const classDefsOff = view.getUint32(100, true);
  if (classDefsOff === 0 || classDefsOff + classDefsSize * 32 > bytes.length) {
    return { classes: [], methods: [] };
  }

  const classes: DexClassSummary[] = [];
  const allMethods: DexMethodSummary[] = [];
  const limit = Math.min(classDefsSize, 20_000);

  for (let i = 0; i < limit; i += 1) {
    const off = classDefsOff + i * 32;
    const classIdx = view.getUint32(off, true);
    const accessFlags = view.getUint32(off + 4, true);
    const superIdx = view.getUint32(off + 8, true);
    const sourceFileIdx = view.getUint32(off + 16, true);
    const classDataOff = view.getUint32(off + 24, true);

    const descriptor = tables.types[classIdx] ?? `Lunknown_${i};`;
    const javaName = descriptorToJavaType(descriptor);
    const lastDot = javaName.lastIndexOf('.');
    const packageName = lastDot > 0 ? javaName.slice(0, lastDot) : '(default)';
    const simpleName = lastDot > 0 ? javaName.slice(lastDot + 1) : javaName;
    const superclass =
      superIdx === 0xffffffff ? 'java.lang.Object' : descriptorToJavaType(tables.types[superIdx] ?? '');
    const sourceFileName = sourceFileIdx === 0xffffffff ? '—' : tables.strings[sourceFileIdx] ?? '—';

    const classKeywords = new Set<string>(matchCryptoKeywords(javaName));
    let methodsCount = 0;
    let fieldsCount = 0;

    if (classDataOff > 0 && classDataOff < bytes.length) {
      let pos = classDataOff;
      const sFields = readUleb128(bytes, pos); pos = sFields.next;
      const iFields = readUleb128(bytes, pos); pos = iFields.next;
      const dMethods = readUleb128(bytes, pos); pos = dMethods.next;
      const vMethods = readUleb128(bytes, pos); pos = vMethods.next;
      fieldsCount = sFields.value + iFields.value;
      methodsCount = dMethods.value + vMethods.value;

      const skipFields = (count: number) => {
        let fIdx = 0;
        for (let k = 0; k < Math.min(count, 2000) && pos < bytes.length; k += 1) {
          const diff = readUleb128(bytes, pos); pos = diff.next;
          const acc = readUleb128(bytes, pos); pos = acc.next;
          fIdx += diff.value;
          const f = tables.fields[fIdx];
          if (f) {
            for (const kw of matchCryptoKeywords(`${f.name} ${f.typeName}`)) classKeywords.add(kw);
          }
        }
      };

      const scanMethods = (count: number) => {
        let mIdx = 0;
        for (let k = 0; k < Math.min(count, 2000) && pos < bytes.length; k += 1) {
          const diff = readUleb128(bytes, pos); pos = diff.next;
          const acc = readUleb128(bytes, pos); pos = acc.next;
          const code = readUleb128(bytes, pos); pos = code.next;
          mIdx += diff.value;
          const m = tables.methods[mIdx];
          const methodKws = new Set<string>();
          if (m) {
            for (const kw of matchCryptoKeywords(`${m.name} ${m.returnType}`)) {
              classKeywords.add(kw);
              methodKws.add(kw);
            }
          }
          if (code.value > 0) {
            const refs = scanCodeItemRefs(bytes, code.value, tables);
            for (const kw of refs.keywords) {
              classKeywords.add(kw);
              methodKws.add(kw);
            }
          }
          if (m && allMethods.length < 40_000) {
            allMethods.push({
              id: `${sourceFile}:${i}:${mIdx}:${k}`,
              sourceFile,
              classId: i,
              className: javaName,
              methodName: m.name,
              signature: `${m.returnType} ${m.name}(${m.params.join(', ')})`,
              accessFlags: formatAccessFlags(acc.value, true),
              hasCryptoIndicators: methodKws.size > 0,
            });
          }
        }
      };

      skipFields(sFields.value);
      skipFields(iFields.value);
      scanMethods(dMethods.value);
      scanMethods(vMethods.value);
    }

    const keywordsArr = Array.from(classKeywords);
    classes.push({
      id: i,
      sourceFile,
      descriptor,
      javaName,
      packageName,
      simpleName,
      superclass,
      sourceFileName,
      accessFlagsText: formatAccessFlags(accessFlags, false) || 'class',
      classDataOff,
      hasCryptoIndicators: keywordsArr.length > 0,
      cryptoKeywords: keywordsArr,
      methodsCount,
      fieldsCount,
    });
  }

  return { classes, methods: allMethods };
}

function disassembleDalvikCode(
  bytes: Uint8Array,
  codeOff: number,
  tables: DexTables
): {
  registersSize: number;
  insSize: number;
  outsSize: number;
  instructions: string[];
  referencedStrings: string[];
  hasCryptoIndicators: boolean;
} {
  if (codeOff <= 0 || codeOff + 16 > bytes.length) {
    return {
      registersSize: 0,
      insSize: 0,
      outsSize: 0,
      instructions: [],
      referencedStrings: [],
      hasCryptoIndicators: false,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const registersSize = view.getUint16(codeOff, true);
  const insSize = view.getUint16(codeOff + 2, true);
  const outsSize = view.getUint16(codeOff + 4, true);
  const insnsSize = view.getUint32(codeOff + 12, true);
  const insnsStart = codeOff + 16;

  const instructions: string[] = [];
  const referencedStrings = new Set<string>();
  let hasCrypto = false;
  const maxUnits = Math.min(insnsSize, 2500);
  let pc = 0;

  while (pc < maxUnits && insnsStart + pc * 2 + 2 <= bytes.length) {
    const unit0 = view.getUint16(insnsStart + pc * 2, true);
    const opcode = unit0 & 0xff;
    const spec = DALVIK_OPCODES[opcode];

    if (!spec) {
      instructions.push(`0x${pc.toString(16).padStart(4, '0')}: op_0x${opcode.toString(16).padStart(2, '0')} (raw 0x${unit0.toString(16)})`);
      pc += 1;
      continue;
    }

    const vA = (unit0 >> 8) & 0xff;
    const u1 =
      pc + 1 < maxUnits && insnsStart + (pc + 1) * 2 + 2 <= bytes.length
        ? view.getUint16(insnsStart + (pc + 1) * 2, true)
        : 0;
    const u2 =
      pc + 2 < maxUnits && insnsStart + (pc + 2) * 2 + 2 <= bytes.length
        ? view.getUint16(insnsStart + (pc + 2) * 2, true)
        : 0;

    let detail = '';
    if (opcode === 0x12) {
      const reg = vA & 0x0f;
      let val = (vA >> 4) & 0x0f;
      if (val >= 8) val -= 16;
      detail = `v${reg}, #${val}`;
    } else if (opcode === 0x1a) {
      const str = tables.strings[u1] ?? `str@${u1}`;
      referencedStrings.add(str);
      if (matchCryptoKeywords(str).length > 0) hasCrypto = true;
      detail = `v${vA}, "${str.replace(/\n/g, '\\n').slice(0, 100)}"`;
    } else if (opcode === 0x1b) {
      const idx = u1 | (u2 << 16);
      const str = tables.strings[idx] ?? `str@${idx}`;
      referencedStrings.add(str);
      if (matchCryptoKeywords(str).length > 0) hasCrypto = true;
      detail = `v${vA}, "${str.replace(/\n/g, '\\n').slice(0, 100)}"`;
    } else if (spec.ref === 'type') {
      const t = descriptorToJavaType(tables.types[u1] ?? `type@${u1}`);
      if (matchCryptoKeywords(t).length > 0) hasCrypto = true;
      detail = `v${vA & 0x0f}, ${t}`;
    } else if (spec.ref === 'field') {
      const f = tables.fields[u1];
      if (f && matchCryptoKeywords(`${f.className}.${f.name}`).length > 0) hasCrypto = true;
      detail = f ? `v${vA & 0x0f}, ${f.className}->${f.name}:${f.typeName}` : `field@${u1}`;
    } else if (spec.ref === 'method') {
      const m = tables.methods[u1];
      if (m && matchCryptoKeywords(`${m.className}.${m.name}`).length > 0) hasCrypto = true;
      const regCount = (unit0 >> 12) & 0x0f;
      const regs: string[] = [];
      if (opcode >= 0x6e && opcode <= 0x72) {
        const nibs = [u2 & 0xf, (u2 >> 4) & 0xf, (u2 >> 8) & 0xf, (u2 >> 12) & 0xf, (unit0 >> 8) & 0xf];
        for (let r = 0; r < Math.min(regCount, 5); r += 1) regs.push(`v${nibs[r]}`);
      } else {
        regs.push(`v${u2}..v${u2 + Math.max(0, regCount - 1)}`);
      }
      detail = m
        ? `{${regs.join(', ')}}, ${m.className}->${m.name}(${m.params.join(', ')}):${m.returnType}`
        : `{${regs.join(', ')}}, method@${u1}`;
    } else if (opcode === 0x0f || opcode === 0x10 || opcode === 0x11) {
      detail = `v${vA}`;
    } else if (opcode >= 0x38 && opcode <= 0x3d) {
      const rel = u1 & 0x8000 ? u1 - 0x10000 : u1;
      detail = `v${vA}, -> 0x${(pc + rel).toString(16).padStart(4, '0')}`;
    } else if (spec.units === 2) {
      detail = `v${vA}, #0x${u1.toString(16)}`;
    }

    instructions.push(`0x${pc.toString(16).padStart(4, '0')}: ${spec.name}${detail ? ` ${detail}` : ''}`);
    pc += spec.units;
  }

  return {
    registersSize,
    insSize,
    outsSize,
    instructions,
    referencedStrings: Array.from(referencedStrings),
    hasCryptoIndicators: hasCrypto,
  };
}

export function disassembleDexClass(bytes: Uint8Array, summary: DexClassSummary): DexClassDetail | null {
  const tables = readDexTables(bytes);
  if (!tables) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const classDefsOff = view.getUint32(100, true);
  const defOff = classDefsOff + summary.id * 32;
  const interfacesOff = defOff + 12 < bytes.length ? view.getUint32(defOff + 12, true) : 0;

  const interfaces: string[] = [];
  if (interfacesOff > 0 && interfacesOff + 4 <= bytes.length) {
    const iCount = view.getUint32(interfacesOff, true);
    for (let i = 0; i < Math.min(iCount, 64) && interfacesOff + 4 + i * 2 + 2 <= bytes.length; i += 1) {
      const tIdx = view.getUint16(interfacesOff + 4 + i * 2, true);
      interfaces.push(descriptorToJavaType(tables.types[tIdx] ?? ''));
    }
  }

  const fields: DexFieldDetail[] = [];
  const methods: DexMethodDetail[] = [];
  const classStrings = new Set<string>();

  if (summary.classDataOff > 0 && summary.classDataOff < bytes.length) {
    let pos = summary.classDataOff;
    const sFields = readUleb128(bytes, pos); pos = sFields.next;
    const iFields = readUleb128(bytes, pos); pos = iFields.next;
    const dMethods = readUleb128(bytes, pos); pos = dMethods.next;
    const vMethods = readUleb128(bytes, pos); pos = vMethods.next;

    const readFields = (count: number, isStatic: boolean) => {
      let fieldIdx = 0;
      for (let i = 0; i < Math.min(count, 2000) && pos < bytes.length; i += 1) {
        const diff = readUleb128(bytes, pos); pos = diff.next;
        const acc = readUleb128(bytes, pos); pos = acc.next;
        fieldIdx += diff.value;
        const f = tables.fields[fieldIdx];
        if (f) {
          fields.push({
            name: f.name,
            type: f.typeName,
            accessFlags: formatAccessFlags(acc.value, false),
            isStatic,
          });
        }
      }
    };

    const readMethods = (count: number, isDirect: boolean) => {
      let methodIdx = 0;
      for (let i = 0; i < Math.min(count, 2000) && pos < bytes.length; i += 1) {
        const diff = readUleb128(bytes, pos); pos = diff.next;
        const acc = readUleb128(bytes, pos); pos = acc.next;
        const code = readUleb128(bytes, pos); pos = code.next;
        methodIdx += diff.value;
        const m = tables.methods[methodIdx];
        const codeInfo =
          code.value > 0
            ? disassembleDalvikCode(bytes, code.value, tables)
            : {
                registersSize: 0,
                insSize: 0,
                outsSize: 0,
                instructions: [],
                referencedStrings: [],
                hasCryptoIndicators: false,
              };

        for (const rs of codeInfo.referencedStrings) classStrings.add(rs);

        if (m) {
          methods.push({
            name: m.name,
            signature: `${m.returnType} ${m.name}(${m.params.join(', ')})`,
            returnType: m.returnType,
            params: m.params,
            accessFlags: formatAccessFlags(acc.value, true),
            isDirect,
            ...codeInfo,
          });
        }
      }
    };

    readFields(sFields.value, true);
    readFields(iFields.value, false);
    readMethods(dMethods.value, true);
    readMethods(vMethods.value, false);
  }

  // Also associate strings in DEX matching the class simple name or source file
  for (const s of tables.strings) {
    if (classStrings.size >= 150) break;
    if (s.includes(summary.simpleName) || (summary.sourceFileName !== '—' && s.includes(summary.sourceFileName))) {
      classStrings.add(s);
    }
  }

  const outlineLines: string[] = [];
  const ifaceClause = interfaces.length > 0 ? ` implements ${interfaces.join(', ')}` : '';
  const superClause =
    summary.superclass && summary.superclass !== 'java.lang.Object'
      ? ` extends ${summary.superclass}`
      : '';
  outlineLines.push(`${summary.accessFlagsText} class ${summary.javaName}${superClause}${ifaceClause} {`);
  for (const f of fields) {
    outlineLines.push(`  ${f.accessFlags ? `${f.accessFlags} ` : ''}${f.type} ${f.name};`);
  }
  if (fields.length > 0 && methods.length > 0) outlineLines.push('');
  for (const m of methods) {
    outlineLines.push(`  ${m.accessFlags ? `${m.accessFlags} ` : ''}${m.signature} { // ${m.instructions.length} Dalvik ops }`);
  }
  outlineLines.push('}');

  return {
    summary,
    interfaces,
    fields,
    methods,
    relatedStrings: Array.from(classStrings),
    javaOutline: outlineLines.join('\n'),
  };
}
