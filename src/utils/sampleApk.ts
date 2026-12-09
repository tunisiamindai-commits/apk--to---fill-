import JSZip from 'jszip';

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngIcon(): Uint8Array {
  const rawBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAR0lEQVR4nO3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIC7AcYoAAE0a/zLAAAAAElFTkSuQmCC';
  const bin = atob(rawBase64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function writeUleb128(buf: number[], value: number) {
  let v = value;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    buf.push(b);
  } while (v !== 0);
}

// Build a real binary DEX with string_ids, type_ids, proto_ids, field_ids, method_ids, class_defs, class_data_item, and Dalvik code_item
function buildRichSampleDex(secretKeyStr: string, ivStr: string, crcHex: string): Uint8Array {
  const strings = [
    '<init>',
    'AES/CBC/PKCS5Padding',
    ivStr,
    secretKeyStr,
    'Lcom/atlas/mapsdemo/MainActivity;',
    'Lcom/atlas/mapsdemo/MapCryptoHelper;',
    'Lcom/atlas/mapsdemo/MapViewerActivity;',
    'Ljava/lang/Object;',
    'Ljava/lang/String;',
    'Ljavax/crypto/Cipher;',
    'Ljavax/crypto/spec/IvParameterSpec;',
    'Ljavax/crypto/spec/SecretKeySpec;',
    'MainActivity.java',
    'MapCryptoHelper.java',
    'V',
    'XOR_0x5A_DECODE',
    'android.util.Base64',
    'assets/encrypted_map_regions.bin',
    'assets/levels/level_1.json',
    'assets/levels/level_2.json',
    'assets/map_markers_xor.dat',
    'decryptRegions',
    'getInstance',
    `CRC_${crcHex}`,
    'https://api.atlas-maps.example/v2/tiles',
    'loadMap',
    'parseTile',
    'secretKey',
  ].sort();

  const sIdx = (s: string) => strings.indexOf(s);

  const types = [
    'Lcom/atlas/mapsdemo/MainActivity;',
    'Lcom/atlas/mapsdemo/MapCryptoHelper;',
    'Lcom/atlas/mapsdemo/MapViewerActivity;',
    'Ljava/lang/Object;',
    'Ljava/lang/String;',
    'Ljavax/crypto/Cipher;',
    'V',
  ];
  const tIdx = (t: string) => types.indexOf(t);

  // Protos: 0 -> ()V, 1 -> ()Ljava/lang/String;, 2 -> (Ljava/lang/String;)Ljavax/crypto/Cipher;
  const protos = [
    { shorty: sIdx('V'), ret: tIdx('V'), params: [] as number[] },
    { shorty: sIdx('V'), ret: tIdx('Ljava/lang/String;'), params: [] as number[] },
  ];

  // Fields: 0 -> MapCryptoHelper.secretKey:String
  const fields = [
    { cls: tIdx('Lcom/atlas/mapsdemo/MapCryptoHelper;'), type: tIdx('Ljava/lang/String;'), name: sIdx('secretKey') },
  ];

  // Methods:
  // 0: Object.<init>()V
  // 1: MapCryptoHelper.<init>()V
  // 2: MapCryptoHelper.decryptRegions()Ljava/lang/String;
  // 3: MainActivity.<init>()V
  const methods = [
    { cls: tIdx('Ljava/lang/Object;'), proto: 0, name: sIdx('<init>') },
    { cls: tIdx('Lcom/atlas/mapsdemo/MapCryptoHelper;'), proto: 0, name: sIdx('<init>') },
    { cls: tIdx('Lcom/atlas/mapsdemo/MapCryptoHelper;'), proto: 1, name: sIdx('decryptRegions') },
    { cls: tIdx('Lcom/atlas/mapsdemo/MainActivity;'), proto: 0, name: sIdx('<init>') },
  ];

  const enc = new TextEncoder();
  const strDataChunks = strings.map((s) => {
    const u8 = enc.encode(s);
    const lenBuf: number[] = [];
    writeUleb128(lenBuf, s.length);
    const c = new Uint8Array(lenBuf.length + u8.length + 1);
    c.set(lenBuf, 0);
    c.set(u8, lenBuf.length);
    c[c.length - 1] = 0;
    return c;
  });

  // Build Dalvik code_item for MapCryptoHelper.decryptRegions():
  // const-string v0, "AES/CBC/PKCS5Padding" (0x1a)
  // const-string v1, secretKeyStr (0x1a)
  // const-string v2, ivStr (0x1a)
  // return-object v1 (0x11)
  const insns: number[] = [
    (0 << 8) | 0x1a, sIdx('AES/CBC/PKCS5Padding'),
    (1 << 8) | 0x1a, sIdx(secretKeyStr),
    (2 << 8) | 0x1a, sIdx(ivStr),
    (1 << 8) | 0x11,
  ];
  const buildCodeItem = (codeUnits: number[], regs = 3) => {
    const buf = new Uint8Array(16 + codeUnits.length * 2);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, regs, true); // registers_size
    dv.setUint16(2, 1, true);    // ins_size
    dv.setUint16(4, 0, true);    // outs_size
    dv.setUint32(12, codeUnits.length, true); // insns_size
    for (let i = 0; i < codeUnits.length; i += 1) {
      dv.setUint16(16 + i * 2, codeUnits[i], true);
    }
    return buf;
  };

  const codeDecryptRegions = buildCodeItem(insns, 3);
  const codeSimpleReturn = buildCodeItem([(0 << 8) | 0x0e], 1); // return-void

  // Layout offsets
  const headerSize = 112;
  const stringIdsOff = headerSize;
  const typeIdsOff = stringIdsOff + strings.length * 4;
  const protoIdsOff = typeIdsOff + types.length * 4;
  const fieldIdsOff = protoIdsOff + protos.length * 12;
  const methodIdsOff = fieldIdsOff + fields.length * 8;
  const classDefsOff = methodIdsOff + methods.length * 8;
  const classDefsCount = 2; // MapCryptoHelper & MainActivity
  let cursor = classDefsOff + classDefsCount * 32;

  // Place code items (4-byte aligned)
  const align4 = (n: number) => (n + 3) & ~3;
  cursor = align4(cursor);
  const codeDecryptOff = cursor; cursor += codeDecryptRegions.length;
  cursor = align4(cursor);
  const codeInitOff = cursor; cursor += codeSimpleReturn.length;

  // Build class_data_item for MapCryptoHelper (1 instance field, 1 direct method <init>, 1 virtual method decryptRegions)
  const buildClassData = (items: {
    hasField: boolean;
    directMethodIdx: number;
    directCodeOff: number;
    virtualMethodIdx?: number;
    virtualCodeOff?: number;
  }) => {
    const arr: number[] = [];
    writeUleb128(arr, 0); // static_fields_size
    writeUleb128(arr, items.hasField ? 1 : 0); // instance_fields_size
    writeUleb128(arr, 1); // direct_methods_size
    writeUleb128(arr, items.virtualMethodIdx !== undefined ? 1 : 0); // virtual_methods_size
    if (items.hasField) {
      writeUleb128(arr, 0); // field_idx_diff = 0
      writeUleb128(arr, 0x0002); // private
    }
    writeUleb128(arr, items.directMethodIdx);
    writeUleb128(arr, 0x10001); // public constructor
    writeUleb128(arr, items.directCodeOff);
    if (items.virtualMethodIdx !== undefined && items.virtualCodeOff !== undefined) {
      writeUleb128(arr, items.virtualMethodIdx);
      writeUleb128(arr, 0x0001); // public
      writeUleb128(arr, items.virtualCodeOff);
    }
    return new Uint8Array(arr);
  };

  const classDataCrypto = buildClassData({
    hasField: true,
    directMethodIdx: 1,
    directCodeOff: codeInitOff,
    virtualMethodIdx: 2,
    virtualCodeOff: codeDecryptOff,
  });
  const classDataMain = buildClassData({
    hasField: false,
    directMethodIdx: 3,
    directCodeOff: codeInitOff,
  });

  const classDataCryptoOff = cursor; cursor += classDataCrypto.length;
  const classDataMainOff = cursor; cursor += classDataMain.length;

  const stringDataStart = cursor;
  const totalStrBytes = strDataChunks.reduce((a, c) => a + c.length, 0);
  const fileSize = stringDataStart + totalStrBytes;

  const dex = new Uint8Array(fileSize);
  const view = new DataView(dex.buffer);

  dex.set([0x64, 0x65, 0x78, 0x0a, 0x30, 0x33, 0x35, 0x00], 0);
  view.setUint32(32, fileSize, true);
  view.setUint32(36, headerSize, true);
  view.setUint32(40, 0x12345678, true);
  view.setUint32(56, strings.length, true);
  view.setUint32(60, stringIdsOff, true);
  view.setUint32(64, types.length, true);
  view.setUint32(68, typeIdsOff, true);
  view.setUint32(72, protos.length, true);
  view.setUint32(76, protoIdsOff, true);
  view.setUint32(80, fields.length, true);
  view.setUint32(84, fieldIdsOff, true);
  view.setUint32(88, methods.length, true);
  view.setUint32(92, methodIdsOff, true);
  view.setUint32(96, classDefsCount, true);
  view.setUint32(100, classDefsOff, true);

  for (let i = 0; i < types.length; i += 1) {
    view.setUint32(typeIdsOff + i * 4, sIdx(types[i]), true);
  }
  for (let i = 0; i < protos.length; i += 1) {
    const off = protoIdsOff + i * 12;
    view.setUint32(off, protos[i].shorty, true);
    view.setUint32(off + 4, protos[i].ret, true);
    view.setUint32(off + 8, 0, true);
  }
  for (let i = 0; i < fields.length; i += 1) {
    const off = fieldIdsOff + i * 8;
    view.setUint16(off, fields[i].cls, true);
    view.setUint16(off + 2, fields[i].type, true);
    view.setUint32(off + 4, fields[i].name, true);
  }
  for (let i = 0; i < methods.length; i += 1) {
    const off = methodIdsOff + i * 8;
    view.setUint16(off, methods[i].cls, true);
    view.setUint16(off + 2, methods[i].proto, true);
    view.setUint32(off + 4, methods[i].name, true);
  }

  // ClassDef 0: MapCryptoHelper
  view.setUint32(classDefsOff, tIdx('Lcom/atlas/mapsdemo/MapCryptoHelper;'), true);
  view.setUint32(classDefsOff + 4, 0x0001, true);
  view.setUint32(classDefsOff + 8, tIdx('Ljava/lang/Object;'), true);
  view.setUint32(classDefsOff + 16, sIdx('MapCryptoHelper.java'), true);
  view.setUint32(classDefsOff + 24, classDataCryptoOff, true);

  // ClassDef 1: MainActivity
  const c1 = classDefsOff + 32;
  view.setUint32(c1, tIdx('Lcom/atlas/mapsdemo/MainActivity;'), true);
  view.setUint32(c1 + 4, 0x0001, true);
  view.setUint32(c1 + 8, tIdx('Ljava/lang/Object;'), true);
  view.setUint32(c1 + 16, sIdx('MainActivity.java'), true);
  view.setUint32(c1 + 24, classDataMainOff, true);

  dex.set(codeDecryptRegions, codeDecryptOff);
  dex.set(codeSimpleReturn, codeInitOff);
  dex.set(classDataCrypto, classDataCryptoOff);
  dex.set(classDataMain, classDataMainOff);

  let strCursor = stringDataStart;
  for (let i = 0; i < strings.length; i += 1) {
    view.setUint32(stringIdsOff + i * 4, strCursor, true);
    dex.set(strDataChunks[i], strCursor);
    strCursor += strDataChunks[i].length;
  }

  return dex;
}

// Build a real binary resources.arsc string pool chunk (UTF-8)
function buildArscStringPool(strings: string[]): Uint8Array {
  const enc = new TextEncoder();
  const encodedStrings: Uint8Array[] = [];
  for (const s of strings) {
    const u8 = enc.encode(s);
    const chunk = new Uint8Array(2 + u8.length + 1);
    chunk[0] = s.length & 0x7f;
    chunk[1] = u8.length & 0x7f;
    chunk.set(u8, 2);
    chunk[chunk.length - 1] = 0;
    encodedStrings.push(chunk);
  }
  const headerSize = 28;
  const offsetsSize = strings.length * 4;
  const stringsStart = headerSize + offsetsSize;
  const dataLen = encodedStrings.reduce((a, c) => a + c.length, 0);
  const paddedLen = (stringsStart + dataLen + 3) & ~3;

  const buf = new Uint8Array(paddedLen);
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, 0x0001, true); // RES_STRING_POOL_TYPE
  dv.setUint16(2, headerSize, true);
  dv.setUint32(4, paddedLen, true);
  dv.setUint32(8, strings.length, true);
  dv.setUint32(16, 1 << 8, true); // UTF8_FLAG
  dv.setUint32(20, stringsStart, true);

  let off = 0;
  for (let i = 0; i < strings.length; i += 1) {
    dv.setUint32(headerSize + i * 4, off, true);
    buf.set(encodedStrings[i], stringsStart + off);
    off += encodedStrings[i].length;
  }
  return buf;
}

function buildSampleResourcesArsc(): Uint8Array {
  const globalPool = buildArscStringPool([
    'خرائط أطلس التجريبية',
    'خريطة المدن التفاعلية',
    'https://api.atlas-maps.example/v2',
  ]);
  const typePool = buildArscStringPool(['string', 'color']);
  const keyPool = buildArscStringPool(['app_name', 'map_title', 'api_base_url', 'brand_primary']);

  // Build Type 1 (string): 3 entries
  const buildTypeChunk = (typeId: number, entries: Array<{ keyIdx: number; dataType: number; data: number }>) => {
    const headerSize = 20 + 28; // header + minimal 28-byte config
    const indexTableSize = entries.length * 4;
    const entriesStart = headerSize + indexTableSize;
    const entrySize = 16; // 8-byte ResTable_entry + 8-byte Res_value
    const totalSize = entriesStart + entries.length * entrySize;
    const buf = new Uint8Array(totalSize);
    const dv = new DataView(buf.buffer);

    dv.setUint16(0, 0x0201, true); // RES_TABLE_TYPE_TYPE
    dv.setUint16(2, headerSize, true);
    dv.setUint32(4, totalSize, true);
    buf[8] = typeId;
    dv.setUint32(12, entries.length, true);
    dv.setUint32(16, entriesStart, true);
    dv.setUint32(20, 28, true); // config size

    for (let i = 0; i < entries.length; i += 1) {
      dv.setUint32(headerSize + i * 4, i * entrySize, true);
      const eOff = entriesStart + i * entrySize;
      dv.setUint16(eOff, 8, true); // entry size
      dv.setUint16(eOff + 2, 0, true); // flags
      dv.setUint32(eOff + 4, entries[i].keyIdx, true);
      dv.setUint16(eOff + 8, 8, true); // Res_value size
      buf[eOff + 11] = entries[i].dataType;
      dv.setInt32(eOff + 12, entries[i].data, true);
    }
    return buf;
  };

  const stringTypeChunk = buildTypeChunk(1, [
    { keyIdx: 0, dataType: 0x03, data: 0 },
    { keyIdx: 1, dataType: 0x03, data: 1 },
    { keyIdx: 2, dataType: 0x03, data: 2 },
  ]);
  const colorTypeChunk = buildTypeChunk(2, [
    { keyIdx: 3, dataType: 0x1c, data: 0xff0d9488 | 0 },
  ]);

  const pkgHeaderSize = 288;
  const pkgPayloadLen = typePool.length + keyPool.length + stringTypeChunk.length + colorTypeChunk.length;
  const pkgTotalSize = pkgHeaderSize + pkgPayloadLen;
  const pkgBuf = new Uint8Array(pkgTotalSize);
  const pkgDv = new DataView(pkgBuf.buffer);
  pkgDv.setUint16(0, 0x0200, true); // RES_TABLE_PACKAGE_TYPE
  pkgDv.setUint16(2, pkgHeaderSize, true);
  pkgDv.setUint32(4, pkgTotalSize, true);
  pkgDv.setUint32(8, 0x7f, true); // package id 0x7f
  const pkgName = 'com.atlas.mapsdemo';
  for (let i = 0; i < pkgName.length; i += 1) {
    pkgDv.setUint16(12 + i * 2, pkgName.charCodeAt(i), true);
  }
  pkgDv.setUint32(268, pkgHeaderSize, true);
  pkgDv.setUint32(276, pkgHeaderSize + typePool.length, true);

  let p = pkgHeaderSize;
  pkgBuf.set(typePool, p); p += typePool.length;
  pkgBuf.set(keyPool, p); p += keyPool.length;
  pkgBuf.set(stringTypeChunk, p); p += stringTypeChunk.length;
  pkgBuf.set(colorTypeChunk, p);

  const tableHeaderSize = 12;
  const totalTableSize = tableHeaderSize + globalPool.length + pkgBuf.length;
  const tableBuf = new Uint8Array(totalTableSize);
  const tableDv = new DataView(tableBuf.buffer);
  tableDv.setUint16(0, 0x0002, true); // RES_TABLE_TYPE
  tableDv.setUint16(2, tableHeaderSize, true);
  tableDv.setUint32(4, totalTableSize, true);
  tableDv.setUint32(8, 1, true); // packageCount
  tableBuf.set(globalPool, tableHeaderSize);
  tableBuf.set(pkgBuf, tableHeaderSize + globalPool.length);

  return tableBuf;
}

interface AxmlElementNode {
  tag: string;
  attrs: Array<{ ns?: string; name: string; value: string; intValue?: number; boolValue?: boolean }>;
  children?: AxmlElementNode[];
}

function buildBinaryAxml(root: AxmlElementNode): Uint8Array {
  const androidNs = 'http://schemas.android.com/apk/res/android';
  const strings: string[] = [];
  const addStr = (s: string): number => {
    const idx = strings.indexOf(s);
    if (idx !== -1) return idx;
    strings.push(s);
    return strings.length - 1;
  };

  addStr('android');
  addStr(androidNs);

  const collectStrings = (node: AxmlElementNode) => {
    addStr(node.tag);
    for (const a of node.attrs) {
      addStr(a.name);
      if (a.intValue === undefined && a.boolValue === undefined) {
        addStr(a.value);
      }
    }
    for (const ch of node.children ?? []) collectStrings(ch);
  };
  collectStrings(root);

  const enc = new TextEncoder();
  const strChunks = strings.map((s) => {
    const u8 = enc.encode(s);
    const c = new Uint8Array(2 + u8.length + 1);
    c[0] = s.length & 0x7f;
    c[1] = u8.length & 0x7f;
    c.set(u8, 2);
    c[c.length - 1] = 0;
    return c;
  });
  const poolHeader = 28;
  const poolOffsets = strings.length * 4;
  const poolStart = poolHeader + poolOffsets;
  const poolDataLen = strChunks.reduce((a, c) => a + c.length, 0);
  const poolSize = (poolStart + poolDataLen + 3) & ~3;
  const poolBuf = new Uint8Array(poolSize);
  const poolDv = new DataView(poolBuf.buffer);
  poolDv.setUint16(0, 0x0001, true);
  poolDv.setUint16(2, 0x001c, true);
  poolDv.setUint32(4, poolSize, true);
  poolDv.setUint32(8, strings.length, true);
  poolDv.setUint32(16, 1 << 8, true);
  poolDv.setUint32(20, poolStart, true);

  let sOff = 0;
  for (let i = 0; i < strings.length; i += 1) {
    poolDv.setUint32(poolHeader + i * 4, sOff, true);
    poolBuf.set(strChunks[i], poolStart + sOff);
    sOff += strChunks[i].length;
  }

  const chunks: Uint8Array[] = [poolBuf];

  // Start namespace
  const nsStart = new Uint8Array(24);
  const nsDv = new DataView(nsStart.buffer);
  nsDv.setUint32(0, 0x00100100, true);
  nsDv.setUint32(4, 24, true);
  nsDv.setUint32(8, 1, true);
  nsDv.setInt32(12, -1, true);
  nsDv.setUint32(16, addStr('android'), true);
  nsDv.setUint32(20, addStr(androidNs), true);
  chunks.push(nsStart);

  let line = 2;
  const emitNode = (node: AxmlElementNode) => {
    line += 1;
    const attrCount = node.attrs.length;
    const elSize = 36 + attrCount * 20;
    const el = new Uint8Array(elSize);
    const dv = new DataView(el.buffer);
    dv.setUint32(0, 0x00100102, true);
    dv.setUint32(4, elSize, true);
    dv.setUint32(8, line, true);
    dv.setInt32(12, -1, true);
    dv.setInt32(16, -1, true);
    dv.setInt32(20, addStr(node.tag), true);
    dv.setUint16(24, 20, true);
    dv.setUint16(26, 20, true);
    dv.setUint16(28, attrCount, true);

    for (let i = 0; i < attrCount; i += 1) {
      const a = node.attrs[i];
      const off = 36 + i * 20;
      dv.setInt32(off, a.ns ? addStr(a.ns) : -1, true);
      dv.setInt32(off + 4, addStr(a.name), true);
      if (a.boolValue !== undefined) {
        dv.setInt32(off + 8, -1, true);
        dv.setUint16(off + 12, 8, true);
        el[off + 15] = 0x12;
        dv.setInt32(off + 16, a.boolValue ? -1 : 0, true);
      } else if (a.intValue !== undefined) {
        dv.setInt32(off + 8, -1, true);
        dv.setUint16(off + 12, 8, true);
        el[off + 15] = 0x10;
        dv.setInt32(off + 16, a.intValue, true);
      } else {
        const vIdx = addStr(a.value);
        dv.setInt32(off + 8, vIdx, true);
        dv.setUint16(off + 12, 8, true);
        el[off + 15] = 0x03;
        dv.setInt32(off + 16, vIdx, true);
      }
    }
    chunks.push(el);

    for (const ch of node.children ?? []) emitNode(ch);

    const endEl = new Uint8Array(24);
    const eDv = new DataView(endEl.buffer);
    eDv.setUint32(0, 0x00100103, true);
    eDv.setUint32(4, 24, true);
    eDv.setUint32(8, line, true);
    eDv.setInt32(12, -1, true);
    eDv.setInt32(16, -1, true);
    eDv.setInt32(20, addStr(node.tag), true);
    chunks.push(endEl);
  };
  emitNode(root);

  const nsEnd = new Uint8Array(24);
  const nseDv = new DataView(nsEnd.buffer);
  nseDv.setUint32(0, 0x00100101, true);
  nseDv.setUint32(4, 24, true);
  nseDv.setUint32(8, line + 1, true);
  nseDv.setInt32(12, -1, true);
  nseDv.setUint32(16, addStr('android'), true);
  nseDv.setUint32(20, addStr(androidNs), true);
  chunks.push(nsEnd);

  const totalBody = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(8 + totalBody);
  const hDv = new DataView(out.buffer);
  hDv.setUint32(0, 0x00080003, true);
  hDv.setUint32(4, out.length, true);
  let pos = 8;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export async function generateSampleApkBuffer(): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  const zip = new JSZip();
  const ns = 'http://schemas.android.com/apk/res/android';

  const manifestAxml = buildBinaryAxml({
    tag: 'manifest',
    attrs: [
      { name: 'package', value: 'com.atlas.mapsdemo' },
      { ns, name: 'versionCode', value: '24', intValue: 24 },
      { ns, name: 'versionName', value: '2.4.1' },
    ],
    children: [
      {
        tag: 'uses-sdk',
        attrs: [
          { ns, name: 'minSdkVersion', value: '24', intValue: 24 },
          { ns, name: 'targetSdkVersion', value: '34', intValue: 34 },
        ],
      },
      { tag: 'uses-permission', attrs: [{ ns, name: 'name', value: 'android.permission.INTERNET' }] },
      { tag: 'uses-permission', attrs: [{ ns, name: 'name', value: 'android.permission.ACCESS_FINE_LOCATION' }] },
      { tag: 'uses-permission', attrs: [{ ns, name: 'name', value: 'android.permission.ACCESS_NETWORK_STATE' }] },
      { tag: 'uses-permission', attrs: [{ ns, name: 'name', value: 'android.permission.WRITE_EXTERNAL_STORAGE' }] },
      {
        tag: 'application',
        attrs: [{ ns, name: 'label', value: 'Atlas Maps Demo' }],
        children: [
          {
            tag: 'activity',
            attrs: [
              { ns, name: 'name', value: 'com.atlas.mapsdemo.MainActivity' },
              { ns, name: 'exported', value: 'true', boolValue: true },
            ],
            children: [
              {
                tag: 'intent-filter',
                attrs: [],
                children: [
                  { tag: 'action', attrs: [{ ns, name: 'name', value: 'android.intent.action.MAIN' }] },
                  { tag: 'category', attrs: [{ ns, name: 'name', value: 'android.intent.category.LAUNCHER' }] },
                ],
              },
            ],
          },
          {
            tag: 'activity',
            attrs: [
              { ns, name: 'name', value: 'com.atlas.mapsdemo.MapViewerActivity' },
              { ns, name: 'exported', value: 'false', boolValue: false },
            ],
          },
          {
            tag: 'service',
            attrs: [
              { ns, name: 'name', value: 'com.atlas.mapsdemo.TileSyncService' },
              { ns, name: 'exported', value: 'false', boolValue: false },
            ],
          },
          {
            tag: 'receiver',
            attrs: [
              { ns, name: 'name', value: 'com.atlas.mapsdemo.OfflineSyncReceiver' },
              { ns, name: 'exported', value: 'false', boolValue: false },
            ],
          },
        ],
      },
    ],
  });

  zip.file('AndroidManifest.xml', manifestAxml);

  const layoutAxml = buildBinaryAxml({
    tag: 'LinearLayout',
    attrs: [
      { ns, name: 'layout_width', value: 'match_parent' },
      { ns, name: 'layout_height', value: 'match_parent' },
      { ns, name: 'orientation', value: 'vertical' },
    ],
    children: [
      {
        tag: 'TextView',
        attrs: [
          { ns, name: 'id', value: '@+id/mapTitle' },
          { ns, name: 'layout_width', value: 'wrap_content' },
          { ns, name: 'layout_height', value: 'wrap_content' },
          { ns, name: 'text', value: 'خريطة المدن التفاعلية' },
        ],
      },
    ],
  });
  zip.file('res/layout/activity_main.xml', layoutAxml);
  zip.file('res/mipmap-hdpi/ic_launcher.png', makePngIcon());
  zip.file('resources.arsc', buildSampleResourcesArsc());

  const stylesJson = JSON.stringify(
    {
      theme: 'atlas-light',
      zoomDefault: 12,
      center: { lat: 24.7136, lng: 46.6753, city: 'Riyadh' },
      layers: ['roads', 'landmarks', 'transit'],
      offlineEnabled: true,
    },
    null,
    2
  );
  zip.file('assets/map_styles.json', stylesJson);

  const secretKeyStr = 'AtlasMapSecretK1';
  const ivStr = 'AtlasIvVector123';
  const plainRegionsJson = JSON.stringify(
    {
      mapVersion: '2026.12',
      provider: 'Atlas Vector Engine',
      regions: [
        { id: 'ryd-01', nameAr: 'الرياض — الوسط', bounds: [24.6, 46.6, 24.85, 46.82] },
        { id: 'jed-02', nameAr: 'جدة — الواجهة البحرية', bounds: [21.4, 39.1, 21.65, 39.25] },
        { id: 'tun-03', nameAr: 'تونس — المدينة العتيقة', bounds: [36.78, 10.15, 36.84, 10.21] },
      ],
    },
    null,
    2
  );

  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretKeyStr),
    { name: 'AES-CBC' },
    false,
    ['encrypt']
  );
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: enc.encode(ivStr) },
    cryptoKey,
    enc.encode(plainRegionsJson)
  );
  zip.file('assets/encrypted_map_regions.bin', new Uint8Array(encryptedBuf));

  const markersJson = JSON.stringify({
    markers: [
      { title: 'برج المملكة', lat: 24.7114, lng: 46.6744 },
      { title: 'المتحف الوطني', lat: 24.6471, lng: 46.7107 },
    ],
  });
  const markersBytes = enc.encode(markersJson);
  const xorMarkers = new Uint8Array(markersBytes.length);
  for (let i = 0; i < markersBytes.length; i += 1) xorMarkers[i] = markersBytes[i] ^ 0x5a;
  zip.file('assets/map_markers_xor.dat', xorMarkers);
  zip.file('assets/tileset_terrain.png', makePngIcon());

  const level1Json = JSON.stringify(
    {
      width: 10,
      height: 8,
      tilewidth: 32,
      tileheight: 32,
      orientation: 'orthogonal',
      layers: [
        {
          name: 'terrain',
          width: 10,
          height: 8,
          data: [
            3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
            3, 1, 1, 1, 4, 4, 1, 1, 2, 3,
            3, 1, 5, 1, 4, 1, 1, 2, 2, 3,
            3, 1, 1, 1, 4, 1, 5, 2, 2, 3,
            3, 4, 4, 4, 4, 4, 1, 1, 1, 3,
            3, 1, 1, 5, 1, 4, 4, 1, 7, 3,
            3, 1, 1, 1, 1, 1, 1, 1, 1, 3,
            3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
          ],
        },
      ],
    },
    null,
    2
  );
  const level2Json = JSON.stringify(
    {
      width: 10,
      height: 8,
      tilewidth: 32,
      tileheight: 32,
      orientation: 'orthogonal',
      layers: [
        {
          name: 'dungeon_floor',
          width: 10,
          height: 8,
          data: [
            8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
            8, 4, 4, 6, 4, 4, 4, 6, 4, 8,
            8, 4, 8, 8, 4, 8, 4, 4, 4, 8,
            8, 4, 4, 4, 4, 8, 6, 6, 4, 8,
            8, 6, 4, 8, 4, 4, 4, 4, 4, 8,
            8, 4, 4, 8, 4, 6, 4, 8, 7, 8,
            8, 4, 4, 4, 4, 4, 4, 4, 4, 8,
            8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
          ],
        },
      ],
    },
    null,
    2
  );
  zip.file('assets/levels/level_1.json', level1Json);
  zip.file('assets/levels/level_2.json', level2Json);

  const dexBytes = buildRichSampleDex(
    secretKeyStr,
    ivStr,
    crc32(enc.encode(plainRegionsJson)).toString(16)
  );
  zip.file('classes.dex', dexBytes);

  const outBuf = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return { buffer: outBuf, fileName: 'atlas-maps-demo-v2.4.apk' };
}
