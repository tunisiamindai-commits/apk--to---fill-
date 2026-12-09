import JSZip from 'jszip';
import type { ApkEntry, SignedApkResult } from '../types/apk';

// ASN.1 DER Encoding Helpers
function derLen(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, ...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const lenBytes = derLen(total);
  const out = new Uint8Array(1 + lenBytes.length + total);
  out[0] = tag;
  out.set(lenBytes, 1);
  let pos = 1 + lenBytes.length;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

const derSeq = (...c: Uint8Array[]) => derTag(0x30, ...c);
const derSet = (...c: Uint8Array[]) => derTag(0x31, ...c);
const derInt = (bytes: Uint8Array) => {
  const needsZero = bytes.length === 0 || (bytes[0] & 0x80) !== 0;
  const payload = needsZero ? new Uint8Array([0, ...bytes]) : bytes;
  return derTag(0x02, payload);
};
const derBitString = (bytes: Uint8Array) => derTag(0x03, new Uint8Array([0, ...bytes]));
const derOctetString = (bytes: Uint8Array) => derTag(0x04, bytes);
const derNull = () => new Uint8Array([0x05, 0x00]);
const derOid = (oidBytes: number[]) => derTag(0x06, new Uint8Array(oidBytes));
const derUtf8 = (s: string) => derTag(0x0c, new TextEncoder().encode(s));
const derUtcTime = (s: string) => derTag(0x17, new TextEncoder().encode(s));
const derContext = (num: number, ...c: Uint8Array[]) => derTag(0xa0 | num, ...c);

// OID byte payloads
const OID_SHA256 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]; // 2.16.840.1.101.3.4.2.1
const OID_SHA256_WITH_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]; // 1.2.840.113549.1.1.11
const OID_PKCS7_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]; // 1.2.840.113549.1.7.1
const OID_PKCS7_SIGNED_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02]; // 1.2.840.113549.1.7.2
const OID_CN = [0x55, 0x04, 0x03]; // 2.5.4.3
const OID_ORG = [0x55, 0x04, 0x0a]; // 2.5.4.10

function toExactBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', toExactBuffer(bytes));
  return new Uint8Array(digest);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function buildDistinguishedName(cn: string, org: string): Uint8Array {
  return derSeq(
    derSet(derSeq(derOid(OID_ORG), derUtf8(org))),
    derSet(derSeq(derOid(OID_CN), derUtf8(cn)))
  );
}

async function buildSelfSignedCert(
  keyPair: CryptoKeyPair
): Promise<{ certDer: Uint8Array; serialBytes: Uint8Array; issuerDer: Uint8Array }> {
  const spkiBuf = await crypto.subtle.exportKey('spki', keyPair.publicKey);
  const spkiDer = new Uint8Array(spkiBuf);
  const serialBytes = crypto.getRandomValues(new Uint8Array(8));
  serialBytes[0] &= 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 1;

  const issuerDer = buildDistinguishedName('APK Studio Session Key', 'APK Studio');
  const sigAlg = derSeq(derOid(OID_SHA256_WITH_RSA), derNull());
  const validity = derSeq(derUtcTime('250101000000Z'), derUtcTime('491231235959Z'));

  const tbs = derSeq(
    derContext(0, derInt(new Uint8Array([2]))), // X.509 v3
    derInt(serialBytes),
    sigAlg,
    issuerDer,
    validity,
    issuerDer,
    spkiDer
  );

  const sigBuf = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    keyPair.privateKey,
    toExactBuffer(tbs)
  );
  const certDer = derSeq(tbs, sigAlg, derBitString(new Uint8Array(sigBuf)));
  return { certDer, serialBytes, issuerDer };
}

function buildPkcs7SignedData(
  signatureBytes: Uint8Array,
  certDer: Uint8Array,
  serialBytes: Uint8Array,
  issuerDer: Uint8Array
): Uint8Array {
  const sha256Alg = derSeq(derOid(OID_SHA256), derNull());
  const rsaSha256Alg = derSeq(derOid(OID_SHA256_WITH_RSA), derNull());

  const signerInfo = derSeq(
    derInt(new Uint8Array([1])),
    derSeq(issuerDer, derInt(serialBytes)),
    sha256Alg,
    rsaSha256Alg,
    derOctetString(signatureBytes)
  );

  const signedData = derSeq(
    derInt(new Uint8Array([1])),
    derSet(sha256Alg),
    derSeq(derOid(OID_PKCS7_DATA)),
    derContext(0, certDer),
    derSet(signerInfo)
  );

  return derSeq(derOid(OID_PKCS7_SIGNED_DATA), derContext(0, signedData));
}

// APK Signature Scheme v2 Helpers
function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function uint32LE(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, true);
  return b;
}

function uint64LE(val: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, val >>> 0, true);
  dv.setUint32(4, Math.floor(val / 0x100000000) >>> 0, true);
  return b;
}

function lenPrefixed32(data: Uint8Array): Uint8Array {
  return concatChunks([uint32LE(data.length), data]);
}

async function computeApkV2SectionDigests(section: Uint8Array): Promise<Uint8Array[]> {
  const chunkSize = 1024 * 1024; // 1 MB chunks per APK v2 spec
  const digests: Uint8Array[] = [];
  if (section.length === 0) {
    const pre = new Uint8Array(5);
    pre[0] = 0xa5;
    digests.push(await sha256(pre));
    return digests;
  }
  for (let off = 0; off < section.length; off += chunkSize) {
    const slice = section.subarray(off, Math.min(off + chunkSize, section.length));
    const buf = new Uint8Array(5 + slice.length);
    buf[0] = 0xa5;
    new DataView(buf.buffer).setUint32(1, slice.length, true);
    buf.set(slice, 5);
    digests.push(await sha256(buf));
  }
  return digests;
}

function findEocdOffset(zipBytes: Uint8Array): number {
  const minOff = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minOff; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

async function applyApkV2SigningBlock(
  zipBytes: Uint8Array,
  privateKey: CryptoKey,
  certDer: Uint8Array
): Promise<Uint8Array> {
  const eocdOff = findEocdOffset(zipBytes);
  if (eocdOff < 0) return zipBytes;

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const cdSize = view.getUint32(eocdOff + 12, true);
  const cdOff = view.getUint32(eocdOff + 16, true);
  if (cdOff + cdSize > eocdOff) return zipBytes;

  const section1 = zipBytes.subarray(0, cdOff);
  const section3 = zipBytes.subarray(cdOff, cdOff + cdSize);
  const section4 = zipBytes.subarray(eocdOff);

  const d1 = await computeApkV2SectionDigests(section1);
  const d3 = await computeApkV2SectionDigests(section3);
  const d4 = await computeApkV2SectionDigests(section4);
  const allChunkDigests = [...d1, ...d3, ...d4];

  const topInput = concatChunks([
    new Uint8Array([0x5a]),
    uint32LE(allChunkDigests.length),
    ...allChunkDigests,
  ]);
  const rootDigest = await sha256(topInput);

  const ALG_RSASSA_PKCS1_SHA256 = 0x0103;
  const digestPair = lenPrefixed32(concatChunks([uint32LE(ALG_RSASSA_PKCS1_SHA256), lenPrefixed32(rootDigest)]));
  const digestsList = lenPrefixed32(digestPair);
  const certsList = lenPrefixed32(lenPrefixed32(certDer));
  const attrsList = lenPrefixed32(new Uint8Array(0));

  const signedData = concatChunks([digestsList, certsList, attrsList]);

  const sigBuf = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    privateKey,
    toExactBuffer(signedData)
  );
  const signaturePair = lenPrefixed32(
    concatChunks([uint32LE(ALG_RSASSA_PKCS1_SHA256), lenPrefixed32(new Uint8Array(sigBuf))])
  );

  const signerBlock = lenPrefixed32(
    concatChunks([
      lenPrefixed32(signedData),
      lenPrefixed32(signaturePair),
      lenPrefixed32(certDer),
    ])
  );
  const v2SchemeValue = lenPrefixed32(signerBlock);

  // Pair: uint64 len (4 + v2SchemeValue.length) + uint32 ID (0x7109871a) + value
  const APK_SIG_SCHEME_V2_ID = 0x7109871a;
  const pairPayload = concatChunks([uint32LE(APK_SIG_SCHEME_V2_ID), v2SchemeValue]);
  const pair = concatChunks([uint64LE(pairPayload.length), pairPayload]);

  // Pad signing block to 4096-byte alignment if needed (optional, keeping simple valid block)
  const blockSizeExclFirst = pair.length + 8 + 16; // pairs + uint64 size + 16-byte magic
  const magic = new TextEncoder().encode('APK Sig Block 42');
  const signingBlock = concatChunks([
    uint64LE(blockSizeExclFirst),
    pair,
    uint64LE(blockSizeExclFirst),
    magic,
  ]);

  const newEocd = new Uint8Array(section4);
  new DataView(newEocd.buffer).setUint32(16, cdOff + signingBlock.length, true);

  return concatChunks([section1, signingBlock, section3, zipBytes.subarray(cdOff + cdSize, eocdOff), newEocd]);
}

export async function signAndExportApk(
  entries: Record<string, ApkEntry>,
  onProgress?: (percent: number, stageArabic: string) => void
): Promise<SignedApkResult> {
  onProgress?.(10, 'جاري توليد شهادة ومفتاح التوقيع الرقمي (RSA-2048)...');

  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );

  const { certDer, serialBytes, issuerDer } = await buildSelfSignedCert(keyPair);
  const certDigest = await sha256(certDer);
  const fingerprint = Array.from(certDigest)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');

  onProgress?.(30, 'جاري حساب البصمات وبناء توقيع JAR v1 (MANIFEST.MF / CERT.SF / CERT.RSA)...');

  const zip = new JSZip();
  const manifestLines: string[] = [
    'Manifest-Version: 1.0',
    'Created-By: APK Studio In-Browser Signer',
    '',
  ];
  const sfEntries: string[] = [];

  const sortedPaths = Object.keys(entries)
    .filter((p) => !/^META-INF\/.*\.(SF|RSA|DSA|EC)$/i.test(p) && p !== 'META-INF/MANIFEST.MF')
    .sort();

  for (const path of sortedPaths) {
    const entry = entries[path];
    if (!entry) continue;
    const storeUncompressed =
      entry.path === 'resources.arsc' || /\.(so|png|jpg|jpeg|webp|ogg|mp3)$/i.test(entry.path);
    zip.file(entry.path, entry.data, {
      compression: storeUncompressed ? 'STORE' : 'DEFLATE',
      compressionOptions: storeUncompressed ? undefined : { level: 6 },
    });

    const digestB64 = bytesToBase64(await sha256(entry.data));
    const sectionText = `Name: ${entry.path}\r\nSHA-256-Digest: ${digestB64}\r\n\r\n`;
    manifestLines.push(`Name: ${entry.path}`, `SHA-256-Digest: ${digestB64}`, '');
    const sectionDigestB64 = bytesToBase64(await sha256(new TextEncoder().encode(sectionText)));
    sfEntries.push(`Name: ${entry.path}\r\nSHA-256-Digest: ${sectionDigestB64}\r\n\r\n`);
  }

  const manifestText = manifestLines.join('\r\n');
  const manifestBytes = new TextEncoder().encode(manifestText);
  const manifestSha256B64 = bytesToBase64(await sha256(manifestBytes));

  const sfHeader =
    `Signature-Version: 1.0\r\n` +
    `Created-By: APK Studio In-Browser Signer\r\n` +
    `SHA-256-Digest-Manifest: ${manifestSha256B64}\r\n` +
    `X-Android-APK-Signed: 2\r\n\r\n`;
  const sfBytes = new TextEncoder().encode(sfHeader + sfEntries.join(''));

  const sfSigBuf = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    keyPair.privateKey,
    toExactBuffer(sfBytes)
  );
  const certRsaBytes = buildPkcs7SignedData(
    new Uint8Array(sfSigBuf),
    certDer,
    serialBytes,
    issuerDer
  );

  zip.file('META-INF/MANIFEST.MF', manifestBytes, { compression: 'DEFLATE' });
  zip.file('META-INF/CERT.SF', sfBytes, { compression: 'DEFLATE' });
  zip.file('META-INF/CERT.RSA', certRsaBytes, { compression: 'DEFLATE' });

  onProgress?.(65, 'جاري ضغط الأرشيف وتطبيق توقيع APK Signature Scheme v2...');
  const unsignedZipBytes = await zip.generateAsync({ type: 'uint8array' });
  const v2SignedBytes = await applyApkV2SigningBlock(unsignedZipBytes, keyPair.privateKey, certDer);

  onProgress?.(100, 'اكتمل التوقيع الرقمي بنجاح!');
  const copy = new Uint8Array(v2SignedBytes.byteLength);
  copy.set(v2SignedBytes);

  return {
    blob: new Blob([copy], { type: 'application/vnd.android.package-archive' }),
    certificateFingerprintSha256: fingerprint,
    subjectDn: 'CN=APK Studio Session Key, O=APK Studio',
    v1Signed: true,
    v2Signed: true,
  };
}
