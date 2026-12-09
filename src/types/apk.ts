export type FileCategory = 'image' | 'text' | 'json' | 'xml' | 'binary';

export interface MagicDetectionResult {
  labelArabic: string;
  formatId: string;
  mimeType: string;
  category: FileCategory;
  isLikelyText: boolean;
  isLikelyCompressedOrEncrypted: boolean;
}

export interface ApkEntry {
  path: string;
  name: string;
  size: number;
  originalSize: number;
  data: Uint8Array;
  originalData: Uint8Array | null;
  isModified: boolean;
  isNew: boolean;
  category: FileCategory;
  magic: MagicDetectionResult;
  entropy: number;
  entropyLabelArabic: string;
  isSuspiciousEncrypted: boolean;
  decodedXmlText?: string;
}

export interface ManifestPermission {
  name: string;
  descriptionArabic: string;
}

export interface ManifestComponent {
  type: 'activity' | 'service' | 'receiver' | 'provider';
  name: string;
  exported?: string;
  label?: string;
  isLauncher?: boolean;
}

export interface ParsedManifest {
  packageName: string;
  versionName: string;
  versionCode: string;
  minSdkVersion: string;
  targetSdkVersion: string;
  appLabel: string;
  permissions: ManifestPermission[];
  components: ManifestComponent[];
  rawXml: string;
  isBinaryAxml: boolean;
}

export interface DexStringItem {
  id: number;
  value: string;
  sourceFile: string;
  category: 'crypto' | 'url' | 'class' | 'general';
}

export interface DexClassSummary {
  id: number;
  sourceFile: string;
  descriptor: string;
  javaName: string;
  packageName: string;
  simpleName: string;
  superclass: string;
  sourceFileName: string;
  accessFlagsText: string;
  classDataOff: number;
  hasCryptoIndicators: boolean;
  cryptoKeywords: string[];
  methodsCount: number;
  fieldsCount: number;
}

export interface DexMethodSummary {
  id: string;
  sourceFile: string;
  classId: number;
  className: string;
  methodName: string;
  signature: string;
  accessFlags: string;
  hasCryptoIndicators: boolean;
}

export interface DexFieldDetail {
  name: string;
  type: string;
  accessFlags: string;
  isStatic: boolean;
}

export interface DexMethodDetail {
  name: string;
  signature: string;
  returnType: string;
  params: string[];
  accessFlags: string;
  isDirect: boolean;
  registersSize: number;
  insSize: number;
  outsSize: number;
  instructions: string[];
  referencedStrings: string[];
  hasCryptoIndicators: boolean;
}

export interface DexClassDetail {
  summary: DexClassSummary;
  interfaces: string[];
  fields: DexFieldDetail[];
  methods: DexMethodDetail[];
  relatedStrings: string[];
  javaOutline: string;
}

export interface ParsedArscResource {
  idHex: string;
  packageName: string;
  typeName: string;
  keyName: string;
  configLabel: string;
  value: string;
  dataTypeLabel: string;
}

export interface ParsedArscTable {
  packageNames: string[];
  totalEntries: number;
  types: string[];
  resources: ParsedArscResource[];
  stringsXmlPreview: string;
}

export interface ApkWorkspace {
  fileName: string;
  fileSize: number;
  entries: Record<string, ApkEntry>;
  manifest: ParsedManifest | null;
  dexStrings: DexStringItem[];
  dexClasses: DexClassSummary[];
  dexMethods: DexMethodSummary[];
  dexFilesCount: number;
  arscTable: ParsedArscTable | null;
}

export interface DecryptionStep {
  op: string;
  keyUtf8?: string;
  keyHex?: string;
  ivUtf8?: string;
  ivHex?: string;
  ivFromPrefix?: boolean;
  ivLength?: number;
  offset?: number;
}

export interface DecryptionAttemptPlan {
  nameArabic: string;
  explanationArabic: string;
  steps: DecryptionStep[];
}

export interface DecryptionPlanResponse {
  analysisArabic: string;
  suspectedMethod: string;
  keyLocationClue: string;
  attempts: DecryptionAttemptPlan[];
}

export interface DecryptionAttemptResult {
  attemptIndex: number;
  nameArabic: string;
  explanationArabic: string;
  success: boolean;
  detectedType: string;
  entropyAfter: number;
  previewText?: string;
  outputBytes?: Uint8Array;
  errorMessage?: string;
}

export interface AiChatAction {
  type: 'open_file' | 'search' | 'edit_file' | string;
  path?: string;
  query?: string;
  searchPattern?: string;
  replacement?: string;
  newContent?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  referencedFiles?: string[];
  executedActions?: string[];
  timestamp: number;
}

export interface SignedApkResult {
  blob: Blob;
  certificateFingerprintSha256: string;
  subjectDn: string;
  v1Signed: boolean;
  v2Signed: boolean;
}

export interface ParsedTileGrid {
  width: number;
  height: number;
  sourceFormat: 'tiled_json' | 'tmx_xml' | 'csv_matrix' | 'ascii_grid';
  layers: Array<{
    name: string;
    data: number[];
  }>;
}

export interface MapCandidatePart {
  path: string;
  name: string;
  size: number;
  category: FileCategory;
  formatLabel: string;
  engineGuess: string;
  confidencePercent: number;
  reasonsArabic: string[];
  samplePreview: string;
  orderGroup: string;
  orderNumbers: number[];
  parsedGrid: ParsedTileGrid | null;
  isImagePreviewable: boolean;
  isEncryptedOrCompressed: boolean;
  entropy: number;
}

export interface DexMapClue {
  id: string;
  kind: 'method' | 'class' | 'embedded_array' | 'asset_ref';
  label: string;
  detail: string;
  sourceFile: string;
  linkedAssetPath?: string;
}

export interface MapDiscoveryResult {
  parts: MapCandidatePart[];
  dexClues: DexMapClue[];
  linkedAssetPaths: string[];
  totalBytes: number;
}

export interface AiMapPartLocation {
  path: string;
  roleArabic: string;
  locationNote: string;
}

export interface AiMapAnalysisReport {
  isActualMap: boolean;
  mapTypeArabic: string;
  partsCountSummary: string;
  formatOrLanguage: string;
  encryptionOrCompression: string;
  assemblyExplanationArabic: string;
  proceduralAlgorithmArabic: string;
  partLocations: AiMapPartLocation[];
  overallVerdictArabic: string;
}

export interface GameApkSearchResult {
  id: string;
  name: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  sizeBytes: number;
  iconUrl: string | null;
  apkUrl: string;
  pageUrl?: string;
  hasDirectApk?: boolean;
  source: 'Aptoide' | 'F-Droid' | 'GitHub' | 'APKVision' | 'Google Play';
  trustLabel: string;
  isTrusted: boolean;
  downloads: number;
  rating: number | null;
  developer: string;
  summary: string;
  hasObb: boolean;
  withinProxyLimit: boolean;
  relevanceScore: number;
}

export interface GameApkSearchResponse {
  query: string;
  searchTerms: string[];
  results: GameApkSearchResult[];
  sourcesChecked: string[];
  proxyLimitBytes: number;
}

