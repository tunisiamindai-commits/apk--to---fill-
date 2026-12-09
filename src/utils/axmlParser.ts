import type { ManifestComponent, ManifestPermission, ParsedManifest } from '../types/apk';

const PERMISSION_DESCRIPTIONS_AR: Record<string, string> = {
  'android.permission.INTERNET': 'الاتصال بالإنترنت وإرسال/استقبال البيانات الشبكية',
  'android.permission.ACCESS_NETWORK_STATE': 'فحص حالة الاتصال بالشبكة (Wi-Fi / بيانات)',
  'android.permission.ACCESS_WIFI_STATE': 'معرفة حالة شبكة Wi-Fi ومعلوماتها',
  'android.permission.ACCESS_FINE_LOCATION': 'الوصول إلى الموقع الجغرافي الدقيق (GPS)',
  'android.permission.ACCESS_COARSE_LOCATION': 'الوصول إلى الموقع الجغرافي التقريبي',
  'android.permission.ACCESS_BACKGROUND_LOCATION': 'الوصول للموقع في الخلفية',
  'android.permission.CAMERA': 'استخدام الكاميرا لالتقاط الصور أو الفيديو',
  'android.permission.RECORD_AUDIO': 'تسجيل الصوت عبر الميكروفون',
  'android.permission.READ_EXTERNAL_STORAGE': 'قراءة الملفات من وحدة التخزين الخارجية',
  'android.permission.WRITE_EXTERNAL_STORAGE': 'الكتابة وتعديل الملفات في وحدة التخزين',
  'android.permission.MANAGE_EXTERNAL_STORAGE': 'إدارة جميع ملفات وحدة التخزين',
  'android.permission.READ_MEDIA_IMAGES': 'الوصول إلى الصور المخزنة على الجهاز',
  'android.permission.READ_MEDIA_VIDEO': 'الوصول إلى ملفات الفيديو المخزنة',
  'android.permission.READ_CONTACTS': 'قراءة جهات الاتصال',
  'android.permission.WRITE_CONTACTS': 'تعديل جهات الاتصال',
  'android.permission.READ_PHONE_STATE': 'قراءة حالة الهاتف ومعرّف الشبكة',
  'android.permission.CALL_PHONE': 'إجراء مكالمات هاتفية مباشرة',
  'android.permission.SEND_SMS': 'إرسال رسائل نصية SMS',
  'android.permission.RECEIVE_SMS': 'استقبال وقراءة الرسائل النصية',
  'android.permission.POST_NOTIFICATIONS': 'عرض الإشعارات للمستخدم',
  'android.permission.VIBRATE': 'تشغيل الاهتزاز',
  'android.permission.WAKE_LOCK': 'منع الجهاز من الدخول في وضع السكون',
  'android.permission.FOREGROUND_SERVICE': 'تشغيل خدمات في المقدمة باستمرار',
  'android.permission.RECEIVE_BOOT_COMPLETED': 'تشغيل التطبيق تلقائياً عند إقلاع الجهاز',
  'android.permission.BLUETOOTH': 'الاتصال بأجهزة البلوتوث',
  'android.permission.BLUETOOTH_CONNECT': 'الاقتران والاتصال بأجهزة البلوتوث الحديثة',
  'android.permission.NFC': 'استخدام تقنية الاتصال قريب المدى NFC',
  'android.permission.USE_BIOMETRIC': 'استخدام المصادقة الحيوية (البصمة/الوجه)',
  'android.permission.REQUEST_INSTALL_PACKAGES': 'طلب تثبيت حزم APK أخرى',
  'com.android.vending.BILLING': 'دعم عمليات الشراء داخل التطبيق عبر Google Play',
};

// Standard android.R.attr resource IDs used by aapt2 when attribute string pool slots are empty
const ANDROID_ATTR_RES_NAMES: Record<number, string> = {
  0x01010000: 'theme',
  0x01010001: 'label',
  0x01010002: 'icon',
  0x01010003: 'name',
  0x01010004: 'manageSpaceActivity',
  0x01010005: 'allowClearUserData',
  0x01010006: 'permission',
  0x01010007: 'readPermission',
  0x01010008: 'writePermission',
  0x0101000e: 'enabled',
  0x0101000f: 'exported',
  0x01010010: 'process',
  0x01010011: 'taskAffinity',
  0x01010014: 'text',
  0x01010019: 'authorities',
  0x0101001a: 'syncable',
  0x0101001b: 'initOrder',
  0x0101001c: 'grantUriPermissions',
  0x0101001d: 'priority',
  0x0101001e: 'launchMode',
  0x0101001f: 'screenOrientation',
  0x01010020: 'configChanges',
  0x01010024: 'value',
  0x01010025: 'resource',
  0x010100d0: 'id',
  0x010100d4: 'background',
  0x010100d5: 'padding',
  0x010100f4: 'layout_width',
  0x010100f5: 'layout_height',
  0x010100c4: 'orientation',
  0x0101020c: 'minSdkVersion',
  0x0101021b: 'versionCode',
  0x0101021c: 'versionName',
  0x01010270: 'targetSdkVersion',
  0x01010271: 'maxSdkVersion',
  0x01010280: 'allowBackup',
  0x010102b7: 'compileSdkVersion',
  0x010102b8: 'compileSdkVersionCodename',
  0x010104ec: 'roundIcon',
  0x0101054e: 'usesCleartextTraffic',
  0x01010572: 'appComponentFactory',
};

export function describePermissionArabic(permName: string): string {
  if (PERMISSION_DESCRIPTIONS_AR[permName]) {
    return PERMISSION_DESCRIPTIONS_AR[permName];
  }
  const short = permName.split('.').pop() || permName;
  return `صلاحية مخصصة أو خاصة بالنظام (${short})`;
}

// Binary AXML Constants
const CHUNK_AXML_FILE = 0x00080003;
const CHUNK_STRING_POOL = 0x001c0001;
const CHUNK_RESOURCE_MAP = 0x00080180;
const CHUNK_START_NAMESPACE = 0x00100100;
const CHUNK_END_NAMESPACE = 0x00100101;
const CHUNK_START_ELEMENT = 0x00100102;
const CHUNK_END_ELEMENT = 0x00100103;
const CHUNK_CDATA = 0x00100104;

const UTF8_FLAG = 1 << 8;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

function parseStringPool(bytes: Uint8Array, view: DataView, chunkOffset: number, chunkSize: number): string[] {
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

  const limit = Math.min(stringCount, 100_000);
  for (let i = 0; i < limit; i += 1) {
    const offPos = offsetsBase + i * 4;
    if (offPos + 4 > chunkOffset + chunkSize || offPos + 4 > bytes.length) break;
    const strRelOffset = view.getUint32(offPos, true);
    const absPos = stringsDataBase + strRelOffset;
    if (absPos >= bytes.length) {
      result.push('');
      continue;
    }

    if (isUtf8) {
      const charInfo = readUtf8Length(view, absPos);
      if (charInfo.next >= bytes.length) {
        result.push('');
        continue;
      }
      const byteInfo = readUtf8Length(view, charInfo.next);
      const end = Math.min(byteInfo.next + byteInfo.len, bytes.length);
      result.push(utf8Decoder.decode(bytes.subarray(byteInfo.next, end)));
    } else {
      const charInfo = readUtf16Length(view, absPos);
      const end = Math.min(charInfo.next + charInfo.len * 2, bytes.length);
      result.push(utf16Decoder.decode(bytes.subarray(charInfo.next, end)));
    }
  }

  return result;
}

function formatTypedValue(type: number, data: number, strings: string[]): string {
  switch (type) {
    case 0x03: // STRING
      return strings[data] ?? '';
    case 0x10: // INT_DEC
      return String(data | 0);
    case 0x11: // INT_HEX
      return `0x${(data >>> 0).toString(16)}`;
    case 0x12: // INT_BOOLEAN
      return data !== 0 ? 'true' : 'false';
    case 0x01: // REFERENCE
      return `@0x${(data >>> 0).toString(16).padStart(8, '0')}`;
    case 0x04: {
      const buf = new ArrayBuffer(4);
      const dv = new DataView(buf);
      dv.setUint32(0, data, true);
      return dv.getFloat32(0, true).toFixed(2);
    }
    case 0x1c:
    case 0x1d:
    case 0x1e:
    case 0x1f:
      return `#${(data >>> 0).toString(16).padStart(8, '0').toUpperCase()}`;
    default:
      return `0x${(data >>> 0).toString(16)}`;
  }
}

export function decodeBinaryAxml(bytes: Uint8Array): string | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== CHUNK_AXML_FILE) return null;

  let offset = 8;
  let strings: string[] = [];
  let resourceMap: number[] = [];
  const namespaces: Record<string, string> = {};
  const lines: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  let indent = 0;

  while (offset + 8 <= bytes.length) {
    const chunkType = view.getUint32(offset, true);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkSize < 8 || offset + chunkSize > bytes.length) break;

    if (chunkType === CHUNK_STRING_POOL) {
      strings = parseStringPool(bytes, view, offset, chunkSize);
    } else if (chunkType === CHUNK_RESOURCE_MAP) {
      const count = Math.floor((chunkSize - 8) / 4);
      resourceMap = [];
      for (let i = 0; i < count; i += 1) {
        resourceMap.push(view.getUint32(offset + 8 + i * 4, true));
      }
    } else if (chunkType === CHUNK_START_NAMESPACE) {
      if (offset + 24 <= bytes.length) {
        const prefixIdx = view.getUint32(offset + 16, true);
        const uriIdx = view.getUint32(offset + 20, true);
        const prefix = strings[prefixIdx] ?? 'android';
        const uri = strings[uriIdx] ?? '';
        if (uri) namespaces[uri] = prefix;
      }
    } else if (chunkType === CHUNK_START_ELEMENT) {
      if (offset + 36 <= bytes.length) {
        const nsIdx = view.getInt32(offset + 16, true);
        const nameIdx = view.getInt32(offset + 20, true);
        const attrStart = view.getUint16(offset + 24, true);
        const attrSize = view.getUint16(offset + 26, true);
        const attrCount = view.getUint16(offset + 28, true);

        const tagName = strings[nameIdx] || 'element';
        const nsUri = nsIdx >= 0 ? strings[nsIdx] : '';
        const nsPrefix = nsUri && namespaces[nsUri] ? `${namespaces[nsUri]}:` : '';
        const fullTag = `${nsPrefix}${tagName}`;

        const attrs: string[] = [];
        if (indent === 0) {
          for (const [uri, prefix] of Object.entries(namespaces)) {
            attrs.push(`xmlns:${prefix}="${escapeXml(uri)}"`);
          }
        }

        const attrTableOffset = offset + 16 + attrStart;
        const step = attrSize >= 20 ? attrSize : 20;

        for (let i = 0; i < attrCount; i += 1) {
          const aOff = attrTableOffset + i * step;
          if (aOff + 20 > offset + chunkSize) break;
          const aNsIdx = view.getInt32(aOff, true);
          const aNameIdx = view.getInt32(aOff + 4, true);
          const rawValIdx = view.getInt32(aOff + 8, true);
          const valueType = view.getUint8(aOff + 15);
          const valueData = view.getInt32(aOff + 16, true);

          let aName = strings[aNameIdx] || '';
          if (!aName && aNameIdx >= 0 && aNameIdx < resourceMap.length) {
            const resId = resourceMap[aNameIdx];
            aName = ANDROID_ATTR_RES_NAMES[resId] || `attr_0x${resId.toString(16)}`;
          }
          if (!aName) aName = `attr_${i}`;

          const aNsUri = aNsIdx >= 0 ? strings[aNsIdx] : '';
          const aPrefix =
            aNsUri && namespaces[aNsUri]
              ? `${namespaces[aNsUri]}:`
              : aNsUri.includes('android')
              ? 'android:'
              : '';

          const formattedVal =
            rawValIdx >= 0 && strings[rawValIdx] !== undefined
              ? strings[rawValIdx]
              : formatTypedValue(valueType, valueData, strings);

          attrs.push(`${aPrefix}${aName}="${escapeXml(formattedVal)}"`);
        }

        const pad = '  '.repeat(indent);
        if (attrs.length > 0) {
          lines.push(`${pad}<${fullTag}\n${pad}    ${attrs.join(`\n${pad}    `)}>`);
        } else {
          lines.push(`${pad}<${fullTag}>`);
        }
        indent += 1;
      }
    } else if (chunkType === CHUNK_END_ELEMENT) {
      if (offset + 24 <= bytes.length) {
        indent = Math.max(0, indent - 1);
        const nsIdx = view.getInt32(offset + 16, true);
        const nameIdx = view.getInt32(offset + 20, true);
        const tagName = strings[nameIdx] || 'element';
        const nsUri = nsIdx >= 0 ? strings[nsIdx] : '';
        const nsPrefix = nsUri && namespaces[nsUri] ? `${namespaces[nsUri]}:` : '';
        const pad = '  '.repeat(indent);
        lines.push(`${pad}</${nsPrefix}${tagName}>`);
      }
    } else if (chunkType === CHUNK_CDATA) {
      if (offset + 20 <= bytes.length) {
        const dataIdx = view.getInt32(offset + 16, true);
        const txt = strings[dataIdx];
        if (txt) {
          lines.push(`${'  '.repeat(indent)}${escapeXml(txt)}`);
        }
      }
    }

    offset += chunkSize;
  }

  return lines.join('\n');
}

function getAttrValue(tagContent: string, attrName: string): string {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)(?:android:)?${escaped}\\s*=\\s*"([^"]*)"`, 'i');
  const match = tagContent.match(re);
  return match ? match[1] : '';
}

export function parseAndroidManifest(bytes: Uint8Array): ParsedManifest | null {
  const decoded = decodeBinaryAxml(bytes);
  const isBinaryAxml = decoded !== null;
  const rawXml = decoded ?? new TextDecoder('utf-8', { fatal: false }).decode(bytes);

  if (!rawXml || !rawXml.includes('<manifest')) {
    return null;
  }

  const manifestMatch = rawXml.match(/<manifest\b([^>]*)>/i);
  const manifestAttrs = manifestMatch ? manifestMatch[1] : '';
  const packageName = getAttrValue(manifestAttrs, 'package') || 'غير محدد';
  const versionName = getAttrValue(manifestAttrs, 'versionName') || '—';
  const versionCode = getAttrValue(manifestAttrs, 'versionCode') || '—';

  const sdkMatch = rawXml.match(/<uses-sdk\b([^>]*)>/i);
  const sdkAttrs = sdkMatch ? sdkMatch[1] : '';
  const minSdkVersion = getAttrValue(sdkAttrs, 'minSdkVersion') || '—';
  const targetSdkVersion = getAttrValue(sdkAttrs, 'targetSdkVersion') || '—';

  const appMatch = rawXml.match(/<application\b([^>]*)>/i);
  const appAttrs = appMatch ? appMatch[1] : '';
  const appLabel = getAttrValue(appAttrs, 'label') || packageName;

  const permSet = new Set<string>();
  const permissions: ManifestPermission[] = [];
  const permRegex = /<uses-permission(?:-sdk-23)?\b([^>]*)>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = permRegex.exec(rawXml)) !== null) {
    const name = getAttrValue(pMatch[1], 'name');
    if (name && !permSet.has(name)) {
      permSet.add(name);
      permissions.push({
        name,
        descriptionArabic: describePermissionArabic(name),
      });
    }
  }

  const components: ManifestComponent[] = [];
  const compTags: Array<'activity' | 'service' | 'receiver' | 'provider'> = [
    'activity',
    'service',
    'receiver',
    'provider',
  ];

  for (const tag of compTags) {
    const blockRe = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>|<${tag}\\b([^>]*)/>`, 'gi');
    let cMatch: RegExpExecArray | null;
    while ((cMatch = blockRe.exec(rawXml)) !== null) {
      const attrs = cMatch[1] || cMatch[3] || '';
      const inner = cMatch[2] || '';
      const name = getAttrValue(attrs, 'name');
      if (!name) continue;
      const exported = getAttrValue(attrs, 'exported') || undefined;
      const label = getAttrValue(attrs, 'label') || undefined;
      const isLauncher =
        tag === 'activity' &&
        (inner.includes('android.intent.action.MAIN') || inner.includes('android.intent.category.LAUNCHER'));

      components.push({
        type: tag,
        name,
        exported,
        label,
        isLauncher,
      });
    }
  }

  return {
    packageName,
    versionName,
    versionCode,
    minSdkVersion,
    targetSdkVersion,
    appLabel,
    permissions,
    components,
    rawXml,
    isBinaryAxml,
  };
}
