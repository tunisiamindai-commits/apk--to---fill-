import JSZip from 'jszip';
import type {
  ApkEntry,
  ApkWorkspace,
  DexMapClue,
  MapCandidatePart,
  MapDiscoveryResult,
  ParsedTileGrid,
} from '../types/apk';

const MAP_PATH_KEYWORDS = [
  'map',
  'level',
  'stage',
  'world',
  'tile',
  'tileset',
  'chunk',
  'region',
  'scene',
  'room',
  'grid',
  'terrain',
  'atlas',
  'dungeon',
  'arena',
  'minimap',
  'overworld',
  'zone',
  'sector',
  'board',
  'lvl',
];

const MAP_CONTENT_FIELDS = [
  '"width"',
  '"height"',
  '"layers"',
  '"tiles"',
  '"data"',
  '"tilewidth"',
  '"tileheight"',
  '"tilesets"',
  '"chunks"',
  '"grid"',
  '"terrain"',
  '"regions"',
  '<map',
  '<tileset',
  '<layer',
  'tilewidth=',
];

const DEX_MAP_NAME_PATTERNS = [
  /loadmap/i,
  /generatemap/i,
  /buildlevel/i,
  /parsetile/i,
  /readchunk/i,
  /loadlevel/i,
  /loadstage/i,
  /createworld/i,
  /buildworld/i,
  /rendertile/i,
  /gettile/i,
  /tilemap/i,
  /tileset/i,
  /mapdata/i,
  /leveldata/i,
  /maploader/i,
  /levelloader/i,
  /mapgenerator/i,
  /worldgenerator/i,
  /mapviewer/i,
  /mapcrypto/i,
  /decryptregions/i,
  /terrain/i,
  /perlin/i,
  /simplex/i,
  /dungeon/i,
  /maze/i,
  /chunkmanager/i,
];

function buildSamplePreview(entry: ApkEntry): string {
  const slice = entry.data.subarray(0, 1024);
  if (entry.decodedXmlText) {
    return entry.decodedXmlText.slice(0, 1024);
  }
  if (
    entry.magic.isLikelyText ||
    entry.category === 'json' ||
    entry.category === 'xml' ||
    entry.category === 'text' ||
    /\.(tmx|tsx|csv|txt|json|xml|atlas|tscn|tres|plist)$/i.test(entry.path)
  ) {
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }
  const hex = Array.from(slice.subarray(0, 256))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
  const ascii = Array.from(slice.subarray(0, 256))
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
    .join('');
  return `HEX (first 256B): ${hex}\nASCII: ${ascii}`;
}

export function tryParseMapGrid(text: string, filePath: string): ParsedTileGrid | null {
  const lower = filePath.toLowerCase();
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 2_500_000) return null;

  // 1) Tiled JSON or JSON grid
  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const obj = JSON.parse(trimmed) as unknown;

      // 2D matrix directly at root
      if (Array.isArray(obj) && obj.length >= 2 && Array.isArray(obj[0])) {
        const rows = obj as unknown[][];
        const height = rows.length;
        const width = rows[0].length;
        if (width >= 2 && width <= 512 && height <= 512) {
          const flat: number[] = [];
          for (let y = 0; y < height; y += 1) {
            const row = Array.isArray(rows[y]) ? rows[y] : [];
            for (let x = 0; x < width; x += 1) {
              const v = Number(row[x]);
              flat.push(Number.isFinite(v) ? v : 0);
            }
          }
          return {
            width,
            height,
            sourceFormat: 'tiled_json',
            layers: [{ name: 'الشبكة الرئيسية', data: flat }],
          };
        }
      }

      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const rec = obj as Record<string, unknown>;
        const mapW = typeof rec.width === 'number' ? rec.width : 0;
        const mapH = typeof rec.height === 'number' ? rec.height : 0;

        // Tiled layers
        if (Array.isArray(rec.layers)) {
          const parsedLayers: Array<{ name: string; data: number[] }> = [];
          let finalW = mapW;
          let finalH = mapH;

          for (const rawLayer of rec.layers) {
            if (!rawLayer || typeof rawLayer !== 'object') continue;
            const l = rawLayer as Record<string, unknown>;
            const lw = typeof l.width === 'number' ? l.width : finalW;
            const lh = typeof l.height === 'number' ? l.height : finalH;
            if (Array.isArray(l.data) && l.data.every((n) => typeof n === 'number')) {
              const dataNums = l.data as number[];
              if (lw > 0 && lh > 0) {
                finalW = lw;
                finalH = lh;
              } else if (finalW === 0 && dataNums.length >= 4) {
                const sq = Math.round(Math.sqrt(dataNums.length));
                if (sq * sq === dataNums.length) {
                  finalW = sq;
                  finalH = sq;
                }
              }
              parsedLayers.push({
                name: typeof l.name === 'string' ? l.name : `Layer ${parsedLayers.length + 1}`,
                data: dataNums,
              });
            }
          }

          if (parsedLayers.length > 0 && finalW > 0 && finalH > 0) {
            return {
              width: finalW,
              height: finalH,
              sourceFormat: 'tiled_json',
              layers: parsedLayers,
            };
          }
        }

        // Generic { width, height, tiles/data/grid }
        const gridCandidate = rec.tiles ?? rec.data ?? rec.grid ?? rec.map;
        if (Array.isArray(gridCandidate)) {
          if (Array.isArray(gridCandidate[0])) {
            const rows = gridCandidate as unknown[][];
            const h = rows.length;
            const w = rows[0].length;
            if (w >= 2 && h >= 2) {
              const flat: number[] = [];
              for (let y = 0; y < h; y += 1) {
                const row = Array.isArray(rows[y]) ? rows[y] : [];
                for (let x = 0; x < w; x += 1) {
                  const v = Number(row[x]);
                  flat.push(Number.isFinite(v) ? v : 0);
                }
              }
              return {
                width: w,
                height: h,
                sourceFormat: 'tiled_json',
                layers: [{ name: 'Grid', data: flat }],
              };
            }
          } else if (mapW > 0 && mapH > 0 && gridCandidate.every((n) => typeof n === 'number')) {
            return {
              width: mapW,
              height: mapH,
              sourceFormat: 'tiled_json',
              layers: [{ name: 'Grid', data: gridCandidate as number[] }],
            };
          }
        }
      }
    } catch {
      // fall through to XML/CSV/ASCII
    }
  }

  // 2) Tiled TMX XML
  if (lower.endsWith('.tmx') || trimmed.includes('<map')) {
    const mapAttrMatch = trimmed.match(/<map\b[^>]*width="(\d+)"[^>]*height="(\d+)"/i);
    const width = mapAttrMatch ? parseInt(mapAttrMatch[1], 10) : 0;
    const height = mapAttrMatch ? parseInt(mapAttrMatch[2], 10) : 0;
    const layerRegex = /<layer\b([^>]*)>[\s\S]*?<data\b([^>]*)>([\s\S]*?)<\/data>[\s\S]*?<\/layer>/gi;
    const layers: Array<{ name: string; data: number[] }> = [];
    let m: RegExpExecArray | null;
    while ((m = layerRegex.exec(trimmed)) !== null) {
      const lAttrs = m[1];
      const dAttrs = m[2];
      const body = m[3].trim();
      const nameMatch = lAttrs.match(/name="([^"]+)"/i);
      const lName = nameMatch ? nameMatch[1] : `Layer ${layers.length + 1}`;
      if (!dAttrs.includes('encoding') || dAttrs.includes('csv')) {
        const nums = body
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((s) => parseInt(s, 10))
          .filter((n) => Number.isFinite(n));
        if (nums.length >= 4) {
          layers.push({ name: lName, data: nums });
        }
      }
    }
    if (layers.length > 0 && width > 0 && height > 0) {
      return { width, height, sourceFormat: 'tmx_xml', layers };
    }
  }

  // 3) CSV / whitespace integer matrix (>= 4 lines, consistent >= 4 columns)
  const rawLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));

  if (rawLines.length >= 4 && rawLines.length <= 512) {
    const matrix: number[][] = [];
    let allNumeric = true;
    for (const line of rawLines) {
      const cells = line.split(/[,\s;]+/).filter(Boolean);
      if (cells.length < 4 || !cells.every((c) => /^-?\d+$/.test(c))) {
        allNumeric = false;
        break;
      }
      matrix.push(cells.map((c) => parseInt(c, 10)));
    }
    if (allNumeric && matrix.length >= 4) {
      const width = matrix[0].length;
      if (matrix.every((r) => r.length === width)) {
        return {
          width,
          height: matrix.length,
          sourceFormat: 'csv_matrix',
          layers: [{ name: 'CSV Matrix', data: matrix.flat() }],
        };
      }
    }
  }

  // 4) ASCII map grid (e.g. ####....####)
  if (rawLines.length >= 4 && rawLines.length <= 256) {
    const firstLen = rawLines[0].length;
    if (
      firstLen >= 5 &&
      firstLen <= 256 &&
      rawLines.every((l) => l.length === firstLen && /^[#.@~*+=0-9A-Za-z_\-\s]+$/.test(l))
    ) {
      const distinctChars = new Set(rawLines.join('').split(''));
      if (distinctChars.size >= 2 && distinctChars.size <= 16) {
        const charMap = new Map<string, number>();
        charMap.set('.', 0);
        charMap.set(' ', 0);
        let nextId = 1;
        const flat: number[] = [];
        for (const line of rawLines) {
          for (const ch of line) {
            if (!charMap.has(ch)) {
              charMap.set(ch, nextId);
              nextId += 1;
            }
            flat.push(charMap.get(ch) ?? 0);
          }
        }
        return {
          width: firstLen,
          height: rawLines.length,
          sourceFormat: 'ascii_grid',
          layers: [{ name: 'ASCII Map', data: flat }],
        };
      }
    }
  }

  return null;
}

function detectEngineAndFormat(
  entry: ApkEntry,
  sampleText: string
): { formatLabel: string; engineGuess: string } {
  const lower = entry.path.toLowerCase();
  if (lower.endsWith('.tmx')) return { formatLabel: 'Tiled Map (TMX)', engineGuess: 'Tiled / libGDX / Cocos' };
  if (lower.endsWith('.tsx')) return { formatLabel: 'Tiled Tileset (TSX)', engineGuess: 'Tiled' };
  if (lower.endsWith('.unity3d') || lower.endsWith('.assets') || lower.endsWith('.bundle') || lower.endsWith('.ress')) {
    return { formatLabel: 'حزمة مشاهد/أصول Unity', engineGuess: 'Unity Engine' };
  }
  if (lower.endsWith('.tscn') || lower.endsWith('.pck') || lower.endsWith('.tres') || lower.endsWith('.scn')) {
    return { formatLabel: 'مشهد/موارد Godot', engineGuess: 'Godot Engine' };
  }
  if (lower.endsWith('.atlas')) return { formatLabel: 'أطلس رسوميات (Atlas)', engineGuess: 'libGDX / Spine' };
  if (lower.endsWith('.ccbi') || lower.endsWith('.csb') || lower.endsWith('.plist')) {
    return { formatLabel: 'ملف مشهد/قائمة Cocos', engineGuess: 'Cocos2d-x' };
  }
  if (lower.endsWith('.json')) {
    if (sampleText.includes('"tiledversion"') || sampleText.includes('"tilewidth"')) {
      return { formatLabel: 'Tiled JSON', engineGuess: 'Tiled' };
    }
    return { formatLabel: 'JSON', engineGuess: 'تطبيق / محرك مخصص' };
  }
  if (lower.endsWith('.csv')) return { formatLabel: 'مصفوفة CSV', engineGuess: 'شبكة بلاطات / مستوى' };
  if (lower.endsWith('.xml')) return { formatLabel: 'XML', engineGuess: 'بيانات خريطة/إعداد' };
  if (entry.category === 'image') return { formatLabel: `صورة (${entry.magic.labelArabic})`, engineGuess: 'Tileset / Atlas / Minimap' };
  if (entry.category === 'binary') return { formatLabel: entry.magic.labelArabic || 'ملف ثنائي', engineGuess: 'بيانات ثنائية / مشفّرة' };
  return { formatLabel: entry.magic.labelArabic || 'نص', engineGuess: 'عام' };
}

function extractNaturalSortMeta(path: string): { orderGroup: string; orderNumbers: number[] } {
  const base = path.split('/').pop() || path;
  const nums: number[] = [];
  const matches = base.match(/\d+/g);
  if (matches) {
    for (const m of matches) nums.push(parseInt(m, 10));
  }
  const group = path.replace(/\d+/g, '#').toLowerCase();
  return { orderGroup: group, orderNumbers: nums };
}

function compareMapParts(a: MapCandidatePart, b: MapCandidatePart): number {
  if (a.orderGroup === b.orderGroup && a.orderNumbers.length > 0 && b.orderNumbers.length > 0) {
    const len = Math.min(a.orderNumbers.length, b.orderNumbers.length);
    for (let i = 0; i < len; i += 1) {
      if (a.orderNumbers[i] !== b.orderNumbers[i]) {
        return a.orderNumbers[i] - b.orderNumbers[i];
      }
    }
  }
  if (b.confidencePercent !== a.confidencePercent) {
    return b.confidencePercent - a.confidencePercent;
  }
  return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });
}

export function discoverMapsInWorkspace(workspace: ApkWorkspace): MapDiscoveryResult {
  const entriesList = Object.values(workspace.entries);
  const allPathsLower = new Map<string, string>();
  for (const e of entriesList) {
    allPathsLower.set(e.path.toLowerCase(), e.path);
  }

  // 1) Scan classes.dex for methods, classes, embedded map arrays, and referenced asset paths
  const dexClues: DexMapClue[] = [];
  const linkedAssetPathsSet = new Set<string>();
  const seenClues = new Set<string>();

  for (const cls of workspace.dexClasses) {
    if (DEX_MAP_NAME_PATTERNS.some((rx) => rx.test(cls.javaName))) {
      const key = `cls:${cls.sourceFile}:${cls.javaName}`;
      if (!seenClues.has(key)) {
        seenClues.add(key);
        dexClues.push({
          id: key,
          kind: 'class',
          label: cls.simpleName,
          detail: `${cls.javaName} (${cls.methodsCount} دالة)`,
          sourceFile: cls.sourceFile,
        });
      }
    }
  }

  for (const m of workspace.dexMethods) {
    if (DEX_MAP_NAME_PATTERNS.some((rx) => rx.test(m.methodName) || rx.test(m.className))) {
      const key = `m:${m.sourceFile}:${m.className}:${m.signature}`;
      if (!seenClues.has(key)) {
        seenClues.add(key);
        dexClues.push({
          id: key,
          kind: 'method',
          label: `${m.className.split('.').pop()}.${m.methodName}()`,
          detail: m.signature,
          sourceFile: m.sourceFile,
        });
      }
    }
  }

  for (const s of workspace.dexStrings) {
    const val = s.value.trim();
    const lower = val.toLowerCase();

    // Asset file references inside DEX code
    if (
      val.length >= 4 &&
      val.length <= 220 &&
      (/\.(tmx|tsx|json|csv|xml|bin|dat|map|lvl|atlas|unity3d|assets|bundle|tscn|pck|png|jpg|webp)$/i.test(lower) ||
        lower.startsWith('assets/') ||
        lower.startsWith('maps/') ||
        lower.startsWith('levels/'))
    ) {
      let resolvedPath = allPathsLower.get(lower);
      if (!resolvedPath && !lower.startsWith('assets/')) {
        resolvedPath = allPathsLower.get(`assets/${lower}`);
      }
      if (!resolvedPath) {
        for (const [lp, orig] of allPathsLower.entries()) {
          if (lp.endsWith(`/${lower}`) || lp === lower) {
            resolvedPath = orig;
            break;
          }
        }
      }
      if (resolvedPath) {
        linkedAssetPathsSet.add(resolvedPath);
        const key = `ref:${s.sourceFile}:${resolvedPath}`;
        if (!seenClues.has(key)) {
          seenClues.add(key);
          dexClues.push({
            id: key,
            kind: 'asset_ref',
            label: val,
            detail: `مرجع شيفرة مرتبط بالملف ${resolvedPath}`,
            sourceFile: s.sourceFile,
            linkedAssetPath: resolvedPath,
          });
        }
      }
    }

    // Embedded numeric array or long repetitive grid string inside DEX
    const isEmbeddedNumericGrid =
      val.length >= 24 &&
      /^[\d,\s;|\-[\]]+$/.test(val) &&
      (val.match(/\d+/g)?.length ?? 0) >= 10;
    const isAsciiGridString =
      val.length >= 24 &&
      val.includes('\n') &&
      /^[#.@~*+=0-9\s\r\n]+$/.test(val);

    if (isEmbeddedNumericGrid || isAsciiGridString) {
      const key = `arr:${s.id}`;
      if (!seenClues.has(key)) {
        seenClues.add(key);
        dexClues.push({
          id: key,
          kind: 'embedded_array',
          label: 'مصفوفة/شبكة مضمّنة في الشيفرة',
          detail: val.slice(0, 140),
          sourceFile: s.sourceFile,
        });
      }
    } else if (
      DEX_MAP_NAME_PATTERNS.some((rx) => rx.test(val)) &&
      dexClues.length < 150
    ) {
      const key = `str:${val}`;
      if (!seenClues.has(key)) {
        seenClues.add(key);
        dexClues.push({
          id: key,
          kind: 'method',
          label: val.slice(0, 64),
          detail: `نص دال على خريطة في ${s.sourceFile}`,
          sourceFile: s.sourceFile,
        });
      }
    }
  }

  // 2) Scan all APK entries for map candidates
  const parts: MapCandidatePart[] = [];

  for (const entry of entriesList) {
    const lower = entry.path.toLowerCase();
    const baseName = entry.name.toLowerCase();

    // Skip APK metadata/signing/DEX itself from being listed as a map asset
    if (
      lower.startsWith('meta-inf/') ||
      lower === 'androidmanifest.xml' ||
      lower === 'resources.arsc' ||
      /^classes\d*\.dex$/i.test(lower)
    ) {
      continue;
    }

    let score = 0;
    const reasons: string[] = [];

    // Engine / dedicated map extensions
    if (/\.(tmx|tsx)$/i.test(lower)) {
      score += 75;
      reasons.push('امتداد خرائط Tiled القياسي (.tmx / .tsx)');
    } else if (/\.(unity3d|assets|bundle|ress)$/i.test(lower)) {
      score += 65;
      reasons.push('ملف حزمة مشاهد/أصول محرك Unity');
    } else if (/\.(tscn|pck|scn|tres)$/i.test(lower)) {
      score += 65;
      reasons.push('ملف مشهد/حزمة محرك Godot');
    } else if (/\.atlas$/i.test(lower)) {
      score += 60;
      reasons.push('ملف أطلس رسوميات (libGDX)');
    } else if (/\.(ccbi|csb)$/i.test(lower)) {
      score += 60;
      reasons.push('ملف مشهد محرك Cocos');
    } else if (/\.(map|lvl)$/i.test(lower)) {
      score += 70;
      reasons.push('امتداد مباشر لملف خريطة أو مستوى');
    }

    // Filename & path keywords
    const matchedPathKeywords = MAP_PATH_KEYWORDS.filter((kw) => lower.includes(kw));
    if (matchedPathKeywords.length > 0) {
      // Avoid matching generic res/drawable icons unless name specifically has tile/map/atlas/terrain/world/level
      const isGenericRes = lower.startsWith('res/') && !MAP_PATH_KEYWORDS.some((kw) => baseName.includes(kw));
      if (!isGenericRes) {
        const boost = matchedPathKeywords.some((kw) => baseName.includes(kw)) ? 45 : 30;
        score += boost;
        reasons.push(`اسم/مسار دال على الخرائط (${matchedPathKeywords.slice(0, 3).join('، ')})`);
      }
    }

    // Linked directly from classes.dex code
    if (linkedAssetPathsSet.has(entry.path)) {
      score += 35;
      reasons.push('مشار إليه مباشرة من شيفرة classes.dex');
    }

    // Inspect content for text/JSON/XML/CSV/TXT/decoded-AXML
    let sampleText = '';
    let parsedGrid: ParsedTileGrid | null = null;
    const isReadableFormat =
      entry.magic.isLikelyText ||
      entry.category === 'json' ||
      entry.category === 'xml' ||
      entry.category === 'text' ||
      /\.(tmx|tsx|csv|txt|json|xml|atlas|tscn|plist)$/i.test(lower);

    if (isReadableFormat && entry.size <= 3_000_000) {
      const slice = entry.data.subarray(0, Math.min(entry.size, 512_000));
      sampleText = entry.decodedXmlText ?? new TextDecoder('utf-8', { fatal: false }).decode(slice);
      const textLower = sampleText.toLowerCase();

      const matchedFields = MAP_CONTENT_FIELDS.filter((f) => textLower.includes(f));
      if (matchedFields.length >= 2) {
        score += Math.min(45, matchedFields.length * 12);
        reasons.push(
          `يحتوي حقول خرائط معروفة (${matchedFields
            .slice(0, 4)
            .map((f) => f.replace(/"/g, ''))
            .join('، ')})`
        );
      }

      parsedGrid = tryParseMapGrid(sampleText, entry.path);
      if (parsedGrid) {
        score += 50;
        reasons.push(
          `مصفوفة/شبكة خريطة مقروءة (${parsedGrid.width}×${parsedGrid.height}، ${parsedGrid.layers.length} طبقة)`
        );
      }
    }

    // Tileset / Atlas / Terrain image heuristics
    const isImage = entry.category === 'image';
    if (isImage) {
      const imageMapKeywords = ['tile', 'atlas', 'terrain', 'map', 'world', 'level', 'ground', 'sheet', 'stage', 'biome', 'region'];
      const hitImg = imageMapKeywords.filter((kw) => lower.includes(kw));
      if (hitImg.length > 0) {
        score += 40;
        reasons.push(`صورة أصول خريطة/Tileset (${hitImg.slice(0, 3).join('، ')})`);
      }
    }

    // Binary file inside assets with map keyword or high entropy
    if (
      score > 0 &&
      entry.isSuspiciousEncrypted &&
      !reasons.some((r) => r.includes('تشفير'))
    ) {
      reasons.push(`ملف مشفّر أو مضغوط محتمل (إنتروبيا ${entry.entropy.toFixed(2)})`);
    }

    if (score >= 30) {
      const { formatLabel, engineGuess } = detectEngineAndFormat(entry, sampleText);
      const sortMeta = extractNaturalSortMeta(entry.path);
      parts.push({
        path: entry.path,
        name: entry.name,
        size: entry.size,
        category: entry.category,
        formatLabel,
        engineGuess,
        confidencePercent: Math.min(99, score),
        reasonsArabic: reasons,
        samplePreview: buildSamplePreview(entry),
        orderGroup: sortMeta.orderGroup,
        orderNumbers: sortMeta.orderNumbers,
        parsedGrid,
        isImagePreviewable: isImage,
        isEncryptedOrCompressed: entry.isSuspiciousEncrypted || entry.entropy >= 7.0,
        entropy: entry.entropy,
      });
    }
  }

  parts.sort(compareMapParts);

  const totalBytes = parts.reduce((acc, p) => acc + p.size, 0);

  return {
    parts,
    dexClues: dexClues.slice(0, 120),
    linkedAssetPaths: Array.from(linkedAssetPathsSet),
    totalBytes,
  };
}

export async function exportMapPartsZip(
  entries: Record<string, ApkEntry>,
  parts: MapCandidatePart[]
): Promise<Blob> {
  const zip = new JSZip();
  const folder = zip.folder('map_parts');
  for (const part of parts) {
    const entry = entries[part.path];
    if (!entry || !folder) continue;
    folder.file(part.path, entry.data);
  }
  return zip.generateAsync({ type: 'blob' });
}
