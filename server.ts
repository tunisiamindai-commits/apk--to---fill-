import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const PORT = 3000;
const MAX_APK_PROXY_BYTES = 700 * 1024 * 1024; // 700 MB cap
const FETCH_TIMEOUT_MS = 50_000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxRetries = 2
) {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransient || attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function isPrivateOrBlockedIP(ip: string): boolean {
  const cleanIp = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (net.isIPv6(cleanIp)) {
    const lower = cleanIp.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local
    if (lower.startsWith('fe80:') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local
    }
    if (lower.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('صيغة الرابط غير صالحة.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط بروابط HTTP أو HTTPS.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('لا يُسمح بالاتصال بالعناوين المحلية أو الداخلية.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIP(hostname)) {
      throw new Error('عنوان IP غير مسموح به لأسباب أمنية.');
    }
    return parsed;
  }

  let resolved: { address: string; family: number }[];
  try {
    resolved = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('تعذر حل اسم النطاق (DNS) للرابط المدخل.');
  }

  if (!resolved.length || resolved.some((entry) => isPrivateOrBlockedIP(entry.address))) {
    throw new Error('النطاق يشير إلى عنوان شبكة خاص أو محظور.');
  }

  return parsed;
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  maxRedirects = 5,
  options?: { method?: 'GET' | 'HEAD'; headers?: Record<string, string> }
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  const method = options?.method ?? 'GET';

  for (let i = 0; i <= maxRedirects; i += 1) {
    const validated = await validatePublicHttpUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const resp = await fetch(validated.toString(), {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/vnd.android.package-archive, application/zip, application/octet-stream, */*',
          ...(options?.headers ?? {}),
        },
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          throw new Error('استجابة إعادة توجيه غير مكتملة من الخادم البعيد.');
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      return { response: resp, finalUrl: validated.toString() };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('تجاوز الرابط الحد الأقصى لعمليات إعادة التوجيه.');
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Probe APK metadata (final redirect URL, size, Range support) before chunked transfer
  app.post('/api/proxy-apk-meta', async (req: Request, res: Response) => {
    const urlInput = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!urlInput) {
      res.status(400).json({ error: 'يرجى إدخال رابط مباشر صالح لملف APK.' });
      return;
    }

    try {
      let { response, finalUrl } = await fetchWithSafeRedirects(urlInput, 5, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
      });

      if (response.status === 416 || response.status === 405 || response.status === 501) {
        await response.body?.cancel().catch(() => {});
        const headAttempt = await fetchWithSafeRedirects(urlInput, 5, { method: 'HEAD' });
        response = headAttempt.response;
        finalUrl = headAttempt.finalUrl;
      }

      await response.body?.cancel().catch(() => {});

      if (!response.ok && response.status !== 206) {
        res.status(502).json({
          error: `تعذر الوصول إلى الملف من الخادم البعيد (رمز الحالة: ${response.status}).`,
        });
        return;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        res.status(502).json({
          error: 'الرابط أعاد صفحة ويب HTML بدلاً من ملف APK ثنائي مباشر.',
        });
        return;
      }

      let totalBytes = 0;
      const contentRange = response.headers.get('content-range');
      if (contentRange) {
        const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
        if (match) totalBytes = Number(match[1]);
      }
      if (!totalBytes) {
        const len = Number(response.headers.get('content-length') || '0');
        if (Number.isFinite(len) && len > 0) totalBytes = len;
      }

      if (totalBytes > MAX_APK_PROXY_BYTES) {
        res.status(413).json({
          error: 'حجم الملف يتجاوز الحد الأقصى المسموح به عبر الوسيط (700 ميجابايت).',
        });
        return;
      }

      const acceptRangesHeader = (response.headers.get('accept-ranges') || '').toLowerCase();
      const acceptsRanges =
        (response.status === 206 || acceptRangesHeader.includes('bytes')) && totalBytes > 0;

      const urlObj = new URL(finalUrl);
      const rawName = decodeURIComponent(path.basename(urlObj.pathname) || 'remote-app.apk');
      const fileName = rawName.replace(/[^\w.\-\u0600-\u06FF]/g, '_') || 'remote-app.apk';

      res.json({
        finalUrl,
        fileName,
        totalBytes,
        acceptsRanges,
        contentType,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر فحص رابط الملف عبر الوسيط.';
      res.status(400).json({ error: msg });
    }
  });

  // Fetch a single bounded Range chunk (<= 10 MB) to avoid Cloud Run 32MB HTTP/1.1 proxy limits
  app.post('/api/proxy-apk-chunk', async (req: Request, res: Response) => {
    const urlInput = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const start = Number(req.body?.start);
    const end = Number(req.body?.end);

    if (!urlInput || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
      res.status(400).json({ error: 'بيانات نطاق الجزء غير صالحة.' });
      return;
    }

    const chunkLen = end - start + 1;
    if (chunkLen > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم الجزء المطلوب يتجاوز الحد المسموح به (10 ميجابايت).' });
      return;
    }

    try {
      const { response } = await fetchWithSafeRedirects(urlInput, 5, {
        method: 'GET',
        headers: { Range: `bytes=${start}-${end}` },
      });

      if (!response.ok && response.status !== 206) {
        await response.body?.cancel().catch(() => {});
        res.status(502).json({
          error: `فشل جلب جزء الملف (${start}-${end}) من الخادم البعيد (رمز ${response.status}).`,
        });
        return;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        await response.body?.cancel().catch(() => {});
        res.status(502).json({
          error: 'أعاد الخادم صفحة HTML بدلاً من بايتات ملف APK.',
        });
        return;
      }

      const buf = Buffer.from(await response.arrayBuffer());
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(buf.byteLength));
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنزيل جزء الملف عبر الوسيط.';
      res.status(502).json({ error: msg });
    }
  });

  // SSRF-hardened APK proxy endpoint
  app.post('/api/proxy-apk', async (req: Request, res: Response) => {
    const urlInput = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!urlInput.trim()) {
      res.status(400).json({ error: 'يرجى إدخال رابط مباشر صالح لملف APK.' });
      return;
    }

    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(urlInput);

      if (!response.ok) {
        res.status(502).json({
          error: `تعذر جلب الملف من الخادم البعيد (رمز الحالة: ${response.status}).`,
        });
        return;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        res.status(502).json({
          error: 'الرابط أعاد صفحة ويب HTML بدلاً من ملف APK ثنائي مباشر (قد يتطلب تحميل الملف يدوياً من الصفحة).',
        });
        return;
      }

      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > MAX_APK_PROXY_BYTES) {
          res.status(413).json({
            error: 'حجم الملف يتجاوز الحد الأقصى المسموح به عبر الوسيط (700 ميجابايت).',
          });
          return;
        }
      }

      const urlObj = new URL(finalUrl);
      const rawName = decodeURIComponent(path.basename(urlObj.pathname) || 'remote-app.apk');
      const safeName = rawName.replace(/[^\w.\-\u0600-\u06FF]/g, '_') || 'remote-app.apk';

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Original-Filename', encodeURIComponent(safeName));
      if (contentLengthHeader) {
        res.setHeader('Content-Length', contentLengthHeader);
      }

      if (!response.body) {
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.byteLength > MAX_APK_PROXY_BYTES) {
          res.status(413).json({ error: 'حجم الملف يتجاوز الحد الأقصى المسموح به.' });
          return;
        }
        res.send(buf);
        return;
      }

      const reader = response.body.getReader();
      let totalBytes = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_APK_PROXY_BYTES) {
              await reader.cancel();
              if (!res.headersSent) {
                res.status(413).json({ error: 'حجم الملف يتجاوز الحد الأقصى المسموح به.' });
              } else {
                res.end();
              }
              return;
            }
            const canContinue = res.write(Buffer.from(value));
            if (!canContinue) {
              await new Promise<void>((resolve) => res.once('drain', resolve));
            }
          }
        }
        res.end();
      } catch (streamErr) {
        console.error('Proxy stream error:', streamErr);
        if (!res.headersSent) {
          res.status(502).json({ error: 'انقطع الاتصال أثناء تنزيل الملف عبر الخادم الوسيط.' });
        } else {
          res.end();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء جلب الرابط.';
      res.status(400).json({ error: msg });
    }
  });

  // Real Multi-Source Game APK Search endpoint (Aptoide + F-Droid + GitHub Releases)
  app.post('/api/search-game-apk', async (req: Request, res: Response) => {
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!rawQuery || rawQuery.length < 2) {
      res.status(400).json({ error: 'يرجى كتابة اسم اللعبة أو التطبيق (حرفين على الأقل).' });
      return;
    }

    interface GameSearchItem {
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

    const fetchTextWithTimeout = async (url: string, timeoutMs = 9000, extraHeaders?: Record<string, string>): Promise<string | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            ...extraHeaders,
          },
        });
        if (!resp.ok) return null;
        return await resp.text();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const fetchJsonWithTimeout = async <T>(url: string, timeoutMs = 9000, extraHeaders?: Record<string, string>): Promise<T | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            'User-Agent': 'APK-Studio-Search/1.0',
            Accept: 'application/json',
            ...extraHeaders,
          },
        });
        if (!resp.ok) return null;
        return (await resp.json()) as T;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const headSizeWithTimeout = async (url: string, timeoutMs = 4500): Promise<number> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          method: 'HEAD',
          signal: controller.signal,
          headers: { 'User-Agent': 'APK-Studio-Search/1.0' },
        });
        if (!resp.ok) return 0;
        const len = Number(resp.headers.get('content-length') || '0');
        return Number.isFinite(len) && len > 0 ? len : 0;
      } catch {
        return 0;
      } finally {
        clearTimeout(timer);
      }
    };

    // Translate/normalize Arabic or colloquial game names via Gemini when needed
    const searchTerms: string[] = [rawQuery];
    const hasArabic = /[\u0600-\u06FF]/.test(rawQuery);
    if (hasArabic) {
      const ai = getGeminiClient();
      if (ai) {
        try {
          const normResp = await Promise.race([
            generateWithRetry(
              ai,
              {
                model: 'gemini-4-hydrogen',
                contents: `حوّل اسم اللعبة أو التطبيق التالي إلى الاسم الإنجليزي الرسمي الأشهر للبحث في متاجر أندرويد: "${rawQuery}"`,
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      englishTerms: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: ['englishTerms'],
                  },
                },
              },
              1
            ),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 8500)),
          ]);
          if (normResp && normResp.text) {
            const parsed = JSON.parse(normResp.text) as { englishTerms?: string[] };
            if (Array.isArray(parsed.englishTerms)) {
              for (const t of parsed.englishTerms) {
                const clean = String(t || '').trim();
                if (clean && !searchTerms.some((x) => x.toLowerCase() === clean.toLowerCase())) {
                  searchTerms.push(clean);
                }
              }
            }
          }
        } catch {
          // Non-fatal: fall through to local dictionary / raw query
        }
      }

      if (searchTerms.length === 1) {
        const arabicGameAliases: Array<[RegExp, string]> = [
          [/ماين\s*كرافت/, 'Minecraft'],
          [/صب\s*واي|ساب\s*واي/, 'Subway Surfers'],
          [/ببجي/, 'PUBG Mobile'],
          [/فري\s*فاير/, 'Free Fire'],
          [/روبلوكس/, 'Roblox'],
          [/كلاش/, 'Clash of Clans'],
          [/الطيور\s*الغاضبة|انجري\s*بيرد/, 'Angry Birds'],
          [/شطرنج/, 'Chess'],
          [/سباق|سيارات/, 'Racing'],
          [/مزرعة|زراعة/, 'Farm'],
        ];
        for (const [pattern, eng] of arabicGameAliases) {
          if (pattern.test(rawQuery)) {
            searchTerms.push(eng);
            break;
          }
        }
      }
    }

    const rawPrimary = searchTerms.find((t) => !/[\u0600-\u06FF]/.test(t)) || rawQuery;
    const primaryTerm: string = rawPrimary
      .replace(/[–—\-:|™®•()[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || rawPrimary;
    const sourcesChecked: string[] = [];
    const collected: GameSearchItem[] = [];

    const scoreMatch = (name: string, pkg: string, trust: boolean, downloads: number, sizeBytes: number, sourceBoost: number): number => {
      const needle: string = primaryTerm.toLowerCase();
      const nameClean = name.replace(/[–—\-:|™®•()[\]]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      const pkgL = pkg.toLowerCase();
      let score = sourceBoost;
      if (nameClean === needle) score += 75;
      else if (nameClean.startsWith(needle)) score += 52;
      else if (nameClean.includes(needle)) score += 36;
      else {
        const words: string[] = needle.split(/\s+/).filter((w: string) => w.length >= 2);
        const hits = words.filter((w: string) => nameClean.includes(w) || pkgL.includes(w)).length;
        score += words.length > 0 ? Math.round((hits / words.length) * 32) : 0;
      }
      if (pkgL.includes(needle.replace(/\s+/g, ''))) score += 18;
      if (trust) score += 12;
      if (downloads > 0) score += Math.min(20, Math.round(Math.log10(downloads + 1) * 2.5));
      if (sizeBytes > MAX_APK_PROXY_BYTES) score -= 15;
      return score;
    };

    // 1. Aptoide Store Search
    interface AptoideSearchApi {
      datalist?: {
        list?: Array<{
          id?: number;
          name?: string;
          package?: string;
          size?: number;
          icon?: string;
          obb?: unknown;
          developer?: { name?: string };
          file?: {
            vername?: string;
            vercode?: number;
            filesize?: number;
            path?: string;
            malware?: { rank?: string };
          };
          stats?: {
            downloads?: number;
            rating?: { avg?: number };
          };
        }>;
      };
    }

    const searchAptoide = async () => {
      sourcesChecked.push('Aptoide');
      const encoded = encodeURIComponent(primaryTerm);
      let data = await fetchJsonWithTimeout<AptoideSearchApi>(
        `https://ws75.aptoide.com/api/7/apps/search/query=${encoded}/trusted=true/limit=16`
      );
      let list = data?.datalist?.list ?? [];
      if (list.length < 4) {
        const broader = await fetchJsonWithTimeout<AptoideSearchApi>(
          `https://ws75.aptoide.com/api/7/apps/search/query=${encoded}/limit=14`
        );
        const broaderList = broader?.datalist?.list ?? [];
        const seenPkg = new Set(list.map((i) => i.package));
        for (const item of broaderList) {
          if (item.package && !seenPkg.has(item.package)) {
            list.push(item);
            seenPkg.add(item.package);
          }
        }
      }

      for (const appItem of list) {
        const apkUrl = appItem.file?.path;
        const pkg = appItem.package;
        const name = appItem.name;
        if (!apkUrl || !pkg || !name) continue;
        const sizeBytes = Number(appItem.file?.filesize || appItem.size || 0);
        const rank = String(appItem.file?.malware?.rank || 'UNKNOWN').toUpperCase();
        const isTrusted = rank === 'TRUSTED';
        const downloads = Number(appItem.stats?.downloads || 0);
        const ratingVal = typeof appItem.stats?.rating?.avg === 'number' && appItem.stats.rating.avg > 0 ? appItem.stats.rating.avg : null;

        collected.push({
          id: `aptoide:${pkg}:${appItem.id ?? ''}`,
          name,
          packageName: pkg,
          versionName: String(appItem.file?.vername || '1.0'),
          versionCode: Number(appItem.file?.vercode || 0),
          sizeBytes,
          iconUrl: appItem.icon || null,
          apkUrl,
          source: 'Aptoide',
          trustLabel: isTrusted ? 'موثوق (Aptoide Trusted)' : rank === 'WARNING' ? 'تنبيه فحص' : 'غير مصنّف',
          isTrusted,
          downloads,
          rating: ratingVal,
          developer: String(appItem.developer?.name || 'غير معروف'),
          summary: appItem.obb ? 'يتضمن بيانات OBB إضافية بجانب ملف APK' : 'ملف APK مباشر جاهز للتحليل',
          hasObb: Boolean(appItem.obb),
          withinProxyLimit: sizeBytes > 0 ? sizeBytes <= MAX_APK_PROXY_BYTES : true,
          relevanceScore: scoreMatch(name, pkg, isTrusted, downloads, sizeBytes, 10),
        });
      }
    };

    // 2. F-Droid Official Open-Source Search
    interface FDroidSearchApi {
      apps?: Array<{
        name?: string;
        summary?: string;
        icon?: string;
        url?: string;
      }>;
    }
    interface FDroidPkgApi {
      suggestedVersionCode?: number;
      packages?: Array<{ versionName?: string; versionCode?: number }>;
    }

    const searchFDroid = async () => {
      sourcesChecked.push('F-Droid');
      const data = await fetchJsonWithTimeout<FDroidSearchApi>(
        `https://search.f-droid.org/api/search_apps?q=${encodeURIComponent(primaryTerm)}`
      );
      const hits = (data?.apps ?? []).slice(0, 6);
      await Promise.all(
        hits.map(async (hit) => {
          const pkgMatch = hit.url?.match(/\/packages\/([^/?#]+)/);
          const pkg = pkgMatch?.[1];
          if (!pkg || !hit.name) return;
          const meta = await fetchJsonWithTimeout<FDroidPkgApi>(
            `https://f-droid.org/api/v1/packages/${encodeURIComponent(pkg)}`,
            6500
          );
          const latestPkg = meta?.packages?.[0];
          const verCode = Number(meta?.suggestedVersionCode || latestPkg?.versionCode || 0);
          if (!verCode) return;
          const apkUrl = `https://f-droid.org/repo/${pkg}_${verCode}.apk`;
          const sizeBytes = await headSizeWithTimeout(apkUrl);
          if (sizeBytes === 0) return;

          collected.push({
            id: `fdroid:${pkg}:${verCode}`,
            name: hit.name,
            packageName: pkg,
            versionName: String(latestPkg?.versionName || String(verCode)),
            versionCode: verCode,
            sizeBytes,
            iconUrl: hit.icon || null,
            apkUrl,
            source: 'F-Droid',
            trustLabel: 'رسمي موقّع (F-Droid)',
            isTrusted: true,
            downloads: 0,
            rating: null,
            developer: 'مفتوح المصدر (F-Droid)',
            summary: hit.summary || 'تطبيق/لعبة مفتوحة المصدر من مستودع F-Droid الرسمي',
            hasObb: false,
            withinProxyLimit: sizeBytes <= MAX_APK_PROXY_BYTES,
            relevanceScore: scoreMatch(hit.name, pkg, true, 100000, sizeBytes, 24),
          });
        })
      );
    };

    // 3. GitHub Releases API (open-source & indie Android games)
    interface GitHubSearchApi {
      items?: Array<{
        full_name?: string;
        name?: string;
        description?: string;
        stargazers_count?: number;
        owner?: { login?: string; avatar_url?: string };
      }>;
    }
    interface GitHubReleaseApi {
      tag_name?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        download_count?: number;
        browser_download_url?: string;
      }>;
    }

    const searchGitHub = async () => {
      sourcesChecked.push('GitHub Releases');
      const ghQuery = `${primaryTerm} android`;
      const repos = await fetchJsonWithTimeout<GitHubSearchApi>(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(ghQuery)}&sort=stars&per_page=4`,
        8000,
        { Accept: 'application/vnd.github+json' }
      );
      const items = (repos?.items ?? []).slice(0, 3);
      await Promise.all(
        items.map(async (repo) => {
          if (!repo.full_name) return;
          const release = await fetchJsonWithTimeout<GitHubReleaseApi>(
            `https://api.github.com/repos/${repo.full_name}/releases/latest`,
            7000,
            { Accept: 'application/vnd.github+json' }
          );
          const apkAsset = (release?.assets ?? []).find(
            (a) => a.name?.toLowerCase().endsWith('.apk') && Boolean(a.browser_download_url)
          );
          if (!apkAsset || !apkAsset.browser_download_url) return;
          const sizeBytes = Number(apkAsset.size || 0);
          const displayName = repo.name || repo.full_name;
          const pkgGuess = repo.full_name.replace('/', '.').toLowerCase();

          collected.push({
            id: `github:${repo.full_name}:${release?.tag_name || 'latest'}`,
            name: displayName,
            packageName: apkAsset.name || pkgGuess,
            versionName: String(release?.tag_name || 'latest').replace(/^v/i, ''),
            versionCode: 0,
            sizeBytes,
            iconUrl: repo.owner?.avatar_url || null,
            apkUrl: apkAsset.browser_download_url,
            source: 'GitHub',
            trustLabel: 'إصدار رسمي (GitHub)',
            isTrusted: true,
            downloads: Number(apkAsset.download_count || repo.stargazers_count || 0),
            rating: null,
            developer: String(repo.owner?.login || 'GitHub'),
            summary: String(repo.description || `ملف إصدار ${apkAsset.name}`),
            hasObb: false,
            withinProxyLimit: sizeBytes > 0 ? sizeBytes <= MAX_APK_PROXY_BYTES : true,
            relevanceScore: scoreMatch(displayName, pkgGuess, true, Number(apkAsset.download_count || 1000), sizeBytes, 18),
          });
        })
      );
    };

    // 4. APKVision Search (broad Android games catalog with direct CDN .apk links)
    const decodeHtmlEntities = (s: string): string =>
      s
        .replace(/&#8211;|&ndash;/g, '–')
        .replace(/&#8212;|&mdash;/g, '—')
        .replace(/&#038;|&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .trim();

    const searchApkVision = async () => {
      sourcesChecked.push('APKVision');
      const searchHtml = await fetchTextWithTimeout(
        `https://apkvision.org/?s=${encodeURIComponent(primaryTerm)}`,
        9000
      );
      if (!searchHtml) return;

      const pageMatches = [...searchHtml.matchAll(/https:\/\/apkvision\.org\/(?:games|app|ports)\/[a-z0-9\-/]+-\d+\//gi)].map(
        (m) => m[0]
      );
      const uniquePages = Array.from(new Set(pageMatches)).slice(0, 4);

      await Promise.all(
        uniquePages.map(async (pageUrl) => {
          const detailHtml = await fetchTextWithTimeout(pageUrl, 8500);
          if (!detailHtml) return;

          const titleRaw =
            detailHtml.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] ||
            detailHtml.match(/<h1[^>]*>([^<]+)<\/h1>/i)?.[1] ||
            '';
          const cleanTitle = decodeHtmlEntities(
            titleRaw.replace(/\s+(?:APK|MOD|Download).*$/i, '').trim()
          );
          if (!cleanTitle) return;

          const iconUrl =
            detailHtml.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] || null;
          const verMatch = detailHtml.match(/class="apk-version-number">([^<]+)<\/strong>/i)?.[1]?.trim() || '1.0';
          const editionMatch = detailHtml.match(/class="fdl-btn-edition">([^<]+)<\/span>/i)?.[1]?.trim() || '';

          const dlPageMatches = [
            ...detailHtml.matchAll(/href="(https:\/\/apkvision\.org\/(?:games|app|ports)\/[^"]+\/download\/[^"]+)"/gi),
          ].map((m) => m[1]);

          // Prefer non-MOD / original link first if multiple links exist
          const sortedDlPages = Array.from(new Set(dlPageMatches)).sort((a, b) => {
            const aMod = /mod/i.test(a) ? 1 : 0;
            const bMod = /mod/i.test(b) ? 1 : 0;
            return aMod - bMod;
          });

          const dlPageUrl = sortedDlPages[0];
          if (!dlPageUrl) return;

          const dlHtml = await fetchTextWithTimeout(dlPageUrl, 8500);
          if (!dlHtml) return;

          const directApkUrl = dlHtml.match(/https:\/\/dl\.apkvision\.org\/[^"'\s<>]+\.apk/i)?.[0];
          if (!directApkUrl) return;

          const isMod = /mod/i.test(directApkUrl) || /mod/i.test(editionMatch);
          const sizeBytes = await headSizeWithTimeout(directApkUrl, 5500);
          const fileSlug = directApkUrl.split('/').pop() || `${cleanTitle}.apk`;

          collected.push({
            id: `apkvision:${pageUrl}`,
            name: cleanTitle,
            packageName: fileSlug,
            versionName: verMatch.replace(/^v/i, ''),
            versionCode: 0,
            sizeBytes,
            iconUrl,
            apkUrl: directApkUrl,
            pageUrl,
            hasDirectApk: true,
            source: 'APKVision',
            trustLabel: isMod ? `نسخة معدّلة (${editionMatch || 'MOD'}) عبر APKVision` : 'ملف APK مباشر (APKVision)',
            isTrusted: !isMod,
            downloads: 0,
            rating: null,
            developer: 'APKVision Mirror',
            summary: isMod
              ? `ملف APK مباشر من APKVision (${editionMatch || 'MOD'})`
              : 'ملف APK مباشر من APKVision',
            hasObb: false,
            withinProxyLimit: sizeBytes > 0 ? sizeBytes <= MAX_APK_PROXY_BYTES : true,
            relevanceScore: scoreMatch(cleanTitle, fileSlug, !isMod, 50000, sizeBytes, 22),
          });
        })
      );
    };

    // 5. Google Play Store Identification + Aptoide getMeta cross-lookup
    const searchGooglePlay = async () => {
      sourcesChecked.push('Google Play');
      const gpHtml = await fetchTextWithTimeout(
        `https://play.google.com/store/search?q=${encodeURIComponent(primaryTerm)}&c=apps&hl=en`,
        8000
      );
      if (!gpHtml) return;

      const pkgMatches = [...gpHtml.matchAll(/href="\/store\/apps\/details\?id=([a-zA-Z0-9_.]+)"/g)].map(
        (m) => m[1]
      );
      const uniquePkgs = Array.from(new Set(pkgMatches)).slice(0, 3);

      await Promise.all(
        uniquePkgs.map(async (pkg, idx) => {
          const detailUrl = `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&hl=en`;
          const [detailHtml, aptoideMeta] = await Promise.all([
            fetchTextWithTimeout(detailUrl, 7500),
            fetchJsonWithTimeout<{
              info?: { status?: string };
              data?: {
                name?: string;
                package?: string;
                size?: number;
                icon?: string;
                obb?: unknown;
                developer?: { name?: string };
                file?: { vername?: string; vercode?: number; filesize?: number; path?: string; malware?: { rank?: string } };
                stats?: { downloads?: number; rating?: { avg?: number } };
              };
            }>(`https://ws75.aptoide.com/api/7/app/getMeta/package_name=${encodeURIComponent(pkg)}`, 6000),
          ]);

          if (aptoideMeta?.info?.status === 'OK' && aptoideMeta.data?.file?.path) {
            const d = aptoideMeta.data;
            const sizeBytes = Number(d.file?.filesize || d.size || 0);
            const isTrusted = String(d.file?.malware?.rank || '').toUpperCase() === 'TRUSTED';
            collected.push({
              id: `aptoide-gp:${pkg}`,
              name: d.name || pkg,
              packageName: pkg,
              versionName: String(d.file?.vername || '1.0'),
              versionCode: Number(d.file?.vercode || 0),
              sizeBytes,
              iconUrl: d.icon || null,
              apkUrl: d.file!.path!,
              hasDirectApk: true,
              source: 'Aptoide',
              trustLabel: isTrusted ? 'موثوق (مطابق لـ Google Play)' : 'ملف APK عبر Aptoide',
              isTrusted,
              downloads: Number(d.stats?.downloads || 0),
              rating: typeof d.stats?.rating?.avg === 'number' && d.stats.rating.avg > 0 ? d.stats.rating.avg : null,
              developer: String(d.developer?.name || 'غير معروف'),
              summary: 'تمت مطابقته عبر معرّف Google Play الرسمي',
              hasObb: Boolean(d.obb),
              withinProxyLimit: sizeBytes > 0 ? sizeBytes <= MAX_APK_PROXY_BYTES : true,
              relevanceScore: scoreMatch(d.name || pkg, pkg, isTrusted, Number(d.stats?.downloads || 10000), sizeBytes, 26),
            });
            return;
          }

          if (!detailHtml) return;
          const rawTitle = detailHtml.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '';
          const gpTitle = decodeHtmlEntities(rawTitle.replace(/\s*-\s*Apps on Google Play.*$/i, '').trim());
          if (!gpTitle) return;
          const gpIcon = detailHtml.match(/https:\/\/play-lh\.googleusercontent\.com\/[^"'\s<>]+/)?.[0] || null;
          const gpVer = detailHtml.match(/\[\["([0-9]+\.[0-9.]+)"\]\]/)?.[1] || 'متوفر على المتجر';

          collected.push({
            id: `googleplay:${pkg}`,
            name: gpTitle,
            packageName: pkg,
            versionName: gpVer,
            versionCode: 0,
            sizeBytes: 0,
            iconUrl: gpIcon,
            apkUrl: '',
            pageUrl: detailUrl,
            hasDirectApk: false,
            source: 'Google Play',
            trustLabel: 'المعرّف الرسمي على Google Play',
            isTrusted: true,
            downloads: 0,
            rating: null,
            developer: pkg.split('.')[1] || 'Google Play',
            summary: 'تم التعرف على اللعبة ومعرّف الحزمة الرسمي على Google Play (قد تتطلب تحميل ملف APK يدوياً أو من نتيجة APKVision المجاورة)',
            hasObb: false,
            withinProxyLimit: true,
            relevanceScore: scoreMatch(gpTitle, pkg, true, 50000, 0, idx === 0 ? 15 : 8),
          });
        })
      );
    };

    await Promise.allSettled([
      searchAptoide(),
      searchFDroid(),
      searchGitHub(),
      searchApkVision(),
      searchGooglePlay(),
    ]);

    // Deduplicate by apkUrl (for direct APKs) or id (for Google Play info cards) and sort by relevanceScore desc
    const seenKeys = new Set<string>();
    const deduped = collected.filter((item) => {
      const key = item.apkUrl ? `url:${item.apkUrl}` : `id:${item.id}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
    deduped.sort((a, b) => b.relevanceScore - a.relevanceScore);

    res.json({
      query: rawQuery,
      searchTerms,
      results: deduped.slice(0, 24),
      sourcesChecked,
      proxyLimitBytes: MAX_APK_PROXY_BYTES,
    });
  });

  // Arabic AI Assistant endpoint
  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'مفتاح Gemini API غير مهيأ على الخادم. يرجى إعداده في لوحة Secrets.',
      });
      return;
    }

    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'الرسالة فارغة.' });
      return;
    }

    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
    const context = req.body?.context ?? {};

    const systemInstruction = `أنت مساعد ذكي متخصص في تحليل وهندسة ملفات تطبيقات أندرويد (APK) باللغة العربية الفصحى الواضحة والعملية.
لديك سياق فعلي مستخرج من الحزمة المفتوحة حالياً في متصفح المستخدم، يشمل:
- فهرس AndroidManifest.xml المفكوك (الحزمة، الإصدار، SDK، الصلاحيات مع أوصافها، الأنشطة، الخدمات، المستقبلات، ومقتطف XML).
- فهرس جدول الموارد resources.arsc (أسماء المفاتيح والقيم النصية والأنواع).
- فهرس classes.dex (قائمة الأصناف، الأصناف والدوال المعلّمة بمؤشرات التشفير مثل Cipher وAES وBase64 وSecretKey وXOR، والنصوص المستخرجة).
- قائمة الملفات وأحجامها وصيغها (Magic Bytes) وقيم الإنتروبيا ونتائج البحث المحلي في المحتوى.

قواعد الاستجابة الصارمة:
1. أجب دائماً بالعربية بأسلوب تقني دقيق ومباشر مع الاستشهاد بالأدلة الفعلية من السياق (مثل قيم الإنتروبيا، البايتات السحرية Magic Bytes، أسماء الصلاحيات، أصناف ودوال DEX، قيم resources.arsc، والمسارات الدقيقة).
2. إذا سأل المستخدم عن ملفات معينة (مثل "أين الصور؟" أو "ابحث عن الخريطة")، اعتمد على قائمة الملفات ونتائج البحث المرفقة وضع المسارات المطابقة في مصفوفة referencedFiles لتظهر كروابط تفاعلية تفتح الملف فوراً.
3. إذا طلب المستخدم فتح ملف معين (مثل "افتح الملف كذا")، أضف إجراءً من نوع "open_file" مع المسار الدقيق path في مصفوفة actions.
4. إذا طلب المستخدم التعرف على الخريطة أو تجميع أجزاء الخريطة (مثل "تعرّف على الخريطة" أو "اجلب كل أجزاء الخريطة" أو "هل يوجد خريطة")، أضف إجراءً من نوع "discover_maps" في مصفوفة actions لفتح لوحة كشف الخرائط وتجميعها فوراً مع عرض الأجزاء المكتشفة.
5. إذا طلب المستخدم تعديل قيمة في ملف نصي/JSON/XML (مثل "عدّل القيمة كذا في الملف كذا")، تأكد من وجود نص الملف المطلوب في السياق، وأرجع إجراء "edit_file" يتضمن path و searchPattern (أو newContent الكامل إن كان ملفاً قصيراً) و replacement، واشرح التعديل للمستخدم. إذا لم يكن محتوى الملف الكامل متوفراً أو كان التعديل غامضاً، اطلب فتح الملف أولاً أو أضف إجراء "open_file" واشرح له ذلك.
6. لا تخترع أسماء ملفات أو قيماً غير موجودة في السياق المرفق.`;

    const promptPayload = JSON.stringify(
      {
        userMessage: message,
        recentHistory: history,
        apkContext: context,
      },
      null,
      2
    );

    try {
      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: promptPayload,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'الإجابة الكاملة باللغة العربية للمستخدم.',
              },
              referencedFiles: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'قائمة مسارات الملفات الدقيقة من الحزمة ليتم عرضها كروابط تفتح الملف.',
              },
              actions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: {
                      type: Type.STRING,
                      description: 'نوع الإجراء: open_file أو search أو edit_file أو discover_maps',
                    },
                    path: {
                      type: Type.STRING,
                      description: 'مسار الملف الدقيق داخل الحزمة.',
                    },
                    query: {
                      type: Type.STRING,
                      description: 'كلمة البحث إذا كان الإجراء search.',
                    },
                    searchPattern: {
                      type: Type.STRING,
                      description: 'النص القديم المراد استبداله عند edit_file.',
                    },
                    replacement: {
                      type: Type.STRING,
                      description: 'النص الجديد البديل عند edit_file.',
                    },
                    newContent: {
                      type: Type.STRING,
                      description: 'المحتوى الكامل الجديد للملف عند edit_file إذا لزم استبدال كامل الملف.',
                    },
                  },
                  required: ['type'],
                },
              },
            },
            required: ['reply', 'referencedFiles', 'actions'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      console.error('Gemini chat error:', err);
      const errMsg = err instanceof Error ? err.message : 'فشل الاتصال بنموذج الذكاء الاصطناعي.';
      res.status(502).json({ error: `تعذر إتمام الطلب عبر Gemini API: ${errMsg}` });
    }
  });

  // AI-Assisted Decryption / Decoding Plan endpoint
  app.post('/api/ai/decrypt-plan', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'مفتاح Gemini API غير مهيأ على الخادم. يرجى إعداده في لوحة Secrets.',
      });
      return;
    }

    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
    const fileSize = typeof req.body?.fileSize === 'number' ? req.body.fileSize : 0;
    const entropy = typeof req.body?.entropy === 'number' ? req.body.entropy : 0;
    const magicType = typeof req.body?.magicType === 'string' ? req.body.magicType : '';
    const hexPreview = typeof req.body?.hexPreview === 'string' ? req.body.hexPreview.slice(0, 12000) : '';
    const asciiPreview = typeof req.body?.asciiPreview === 'string' ? req.body.asciiPreview.slice(0, 3000) : '';
    const dexClues = Array.isArray(req.body?.dexClues) ? req.body.dexClues.slice(0, 120) : [];

    if (!fileName || !hexPreview) {
      res.status(400).json({ error: 'بيانات الملف غير مكتملة للتحليل.' });
      return;
    }

    const systemInstruction = `أنت خبير تحليل صيغ البيانات وفك الترميز والتشفير في تطبيقات أندرويد (APK).
يُرسل إليك:
- اسم الملف وحجمه وقيمة الإنتروبيا وكشف Magic Bytes
- أول 2 كيلوبايت من الملف بصيغة Hex و ASCII
- نصوص ودوال ذات صلة مستخرجة من ملفات classes.dex (مثل Cipher, SecretKeySpec, IvParameterSpec, XOR, Base64, AES, GZIP, Inflater, ومفاتيح محتملة).

مهمتك:
1. تحديد نوع التشفير أو الترميز أو الضغط المحتمل، وموقع المفتاح/IV المحتمل من نصوص DEX إن وجد، وشرح ذلك بالعربية خطوة بخطوة.
2. اقتراح ما يصل إلى 5 محاولات مرتبة حسب الاحتمال (attempts)، بحيث ينفذها المتصفح تلقائياً واحدة تلو الأخرى.
كل محاولة تحتوي على سلسلة خطوات (steps). العمليات المدعومة حرفياً في المتصفح هي فقط:
- "base64_decode": فك ترميز Base64 من النص أو البايتات
- "hex_decode": تحويل نص Hex إلى بايتات
- "xor": عملية XOR متكررة باستخدام keyUtf8 أو keyHex (أو بايت واحد مثل keyHex: "5a")
- "zlib_inflate": فك ضغط Zlib (pako.inflate)
- "zlib_inflate_raw": فك ضغط Deflate خام (pako.inflateRaw)
- "gzip_decompress": فك ضغط Gzip (pako.ungzip)
- "aes_cbc_decrypt": فك تشفير AES-CBC (يدعم PKCS7، يحتاج keyUtf8 أو keyHex بطول 16/24/32 بايت، و ivUtf8 أو ivHex بطول 16 بايت، أو إذا كان أول 16 بايت من البيانات هي IV يمكن وضع ivFromPrefix: true)
- "aes_ecb_decrypt": فك تشفير AES-ECB (يدعم PKCS7، يحتاج keyUtf8 أو keyHex بطول 16/24/32 بايت)
- "aes_gcm_decrypt": فك تشفير AES-GCM (يحتاج keyUtf8 أو keyHex، و ivUtf8 أو ivHex عادة 12 بايت، أو ivFromPrefix: true و ivLength: 12)
- "slice_offset": اقتطاع البايتات بدءاً من إزاحة offset (مثلاً لتخطي ترويسة مخصصة length اختياري)
- "reverse_bytes": عكس ترتيب البايتات

ملاحظات مهمة:
- رتب المحاولات من الأكثر ترجيحاً استناداً إلى أدلة classes.dex وترويسة البايتات (مثل 1f 8b -> gzip، 78 9c -> zlib، نص يقبل القسمة مع = -> base64، وجود مفتاح 16/32 حرفاً قرب SecretKeySpec -> AES، وجود سلسلة قصيرة -> XOR).
- إذا تضمنت نصوص DEX مفتاحاً أو IV محتملاً، استعمله حرفياً في keyUtf8 / ivUtf8!
- اجعل الشرح بالعربية واضحاً ومفصلاً.`;

    const promptContent = JSON.stringify(
      {
        fileName,
        fileSize,
        entropy,
        magicType,
        hexPreview,
        asciiPreview,
        dexClues,
      },
      null,
      2
    );

    try {
      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: promptContent,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              analysisArabic: {
                type: Type.STRING,
                description: 'تحليل شامل بالعربية لطبيعة الملف ونوع التشفير المحتمل ومصدر المفتاح.',
              },
              suspectedMethod: {
                type: Type.STRING,
                description: 'اسم التقنية المشتبه بها بالعربية مثل AES-128-CBC أو XOR + Zlib أو Base64 + Gzip.',
              },
              keyLocationClue: {
                type: Type.STRING,
                description: 'وصف مكان أو قيمة المفتاح المحتمل في classes.dex أو ترويسة الملف.',
              },
              attempts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    nameArabic: { type: Type.STRING },
                    explanationArabic: { type: Type.STRING },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          op: { type: Type.STRING },
                          keyUtf8: { type: Type.STRING },
                          keyHex: { type: Type.STRING },
                          ivUtf8: { type: Type.STRING },
                          ivHex: { type: Type.STRING },
                          ivFromPrefix: { type: Type.BOOLEAN },
                          ivLength: { type: Type.INTEGER },
                          offset: { type: Type.INTEGER },
                        },
                        required: ['op'],
                      },
                    },
                  },
                  required: ['nameArabic', 'explanationArabic', 'steps'],
                },
              },
            },
            required: ['analysisArabic', 'suspectedMethod', 'keyLocationClue', 'attempts'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      console.error('Gemini decrypt plan error:', err);
      const errMsg = err instanceof Error ? err.message : 'فشل توليد خطة فك التشفير عبر Gemini.';
      res.status(502).json({ error: `تعذر تحليل التشفير: ${errMsg}` });
    }
  });

  // AI Map Discovery & Assembly Analysis endpoint
  app.post('/api/ai/analyze-maps', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'مفتاح Gemini API غير مهيأ على الخادم. يرجى إعداده في لوحة Secrets.',
      });
      return;
    }

    const apkName = typeof req.body?.apkName === 'string' ? req.body.apkName : 'app.apk';
    const rawParts = Array.isArray(req.body?.parts) ? req.body.parts.slice(0, 25) : [];
    const dexClues = Array.isArray(req.body?.dexClues) ? req.body.dexClues.slice(0, 60) : [];

    const parts = rawParts.map((p: Record<string, unknown>) => ({
      path: String(p.path ?? ''),
      size: Number(p.size ?? 0),
      formatLabel: String(p.formatLabel ?? ''),
      engineGuess: String(p.engineGuess ?? ''),
      confidencePercent: Number(p.confidencePercent ?? 0),
      reasonsArabic: Array.isArray(p.reasonsArabic) ? p.reasonsArabic.slice(0, 5) : [],
      isEncryptedOrCompressed: Boolean(p.isEncryptedOrCompressed),
      entropy: Number(p.entropy ?? 0),
      samplePreview: String(p.samplePreview ?? '').slice(0, 1024),
    }));

    const systemInstruction = `أنت خبير هندسة عكسية وتحليل خرائط ومراحل الألعاب وتطبيقات الجغرافيا داخل حزم APK.
يُرسل إليك:
1) قائمة الأجزاء المرشّحة للخريطة مع عيّنة أول 1 كيلوبايت من كل جزء (نص أو Hex/ASCII)، ونسبة الثقة الأولية، وأسباب الاشتباه، وقيم الإنتروبيا.
2) مقاطع وأسماء الدوال والأصناف والمصفوفات المضمّنة ومسارات الموارد المكتشفة من شيفرة classes.dex (مثل loadMap, generateMap, buildLevel, parseTile, readChunk, أو مصفوفات/خوارزميات توليد إجرائية).

مهمتك إصدار تقرير فني دقيق بالعربية يجاوب بوضوح على:
- هل هذه الأجزاء تمثل خريطة فعلية داخل التطبيق أم لا؟ (isActualMap)
- ما نوع الخريطة؟ (مثل: خريطة بلاطات ثنائية الأبعاد Tiled، خريطة مناطق جغرافية/متجهات، مشهد لعبة Unity/Godot/Cocos، أو خريطة مولَّدة برمجياً).
- كيف تتجمع الأجزاء وكيف تُبنى الخريطة داخل التطبيق/اللعبة (هل من ملفات ثابتة، أو من الشيفرة، أو من الاثنين معاً)؟
- ما صيغة أو لغة كل جزء، وهل يوجد تشفير أو ضغط في أي جزء مع ذكر الدليل؟
- إن كانت الخريطة مولَّدة بالشيفرة (Procedural) فاشرح الخوارزمية بإيجاز، وإن لم تكن إجرائية فوضّح ذلك.
- أين تقع كل قطعة وما دورها الدقيق؟`;

    const promptPayload = JSON.stringify(
      {
        apkName,
        candidatePartsCount: parts.length,
        candidateParts: parts,
        dexMapClues: dexClues,
      },
      null,
      2
    );

    try {
      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: promptPayload,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isActualMap: { type: Type.BOOLEAN },
              mapTypeArabic: { type: Type.STRING },
              partsCountSummary: { type: Type.STRING },
              formatOrLanguage: { type: Type.STRING },
              encryptionOrCompression: { type: Type.STRING },
              assemblyExplanationArabic: { type: Type.STRING },
              proceduralAlgorithmArabic: { type: Type.STRING },
              partLocations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    roleArabic: { type: Type.STRING },
                    locationNote: { type: Type.STRING },
                  },
                  required: ['path', 'roleArabic', 'locationNote'],
                },
              },
              overallVerdictArabic: { type: Type.STRING },
            },
            required: [
              'isActualMap',
              'mapTypeArabic',
              'partsCountSummary',
              'formatOrLanguage',
              'encryptionOrCompression',
              'assemblyExplanationArabic',
              'proceduralAlgorithmArabic',
              'partLocations',
              'overallVerdictArabic',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      console.error('Gemini analyze-maps error:', err);
      const errMsg = err instanceof Error ? err.message : 'فشل تحليل الخرائط عبر Gemini.';
      res.status(502).json({ error: `تعذر تحليل الخرائط بالذكاء الاصطناعي: ${errMsg}` });
    }
  });

  // Ensure /api/* errors always return JSON instead of Express default HTML pages
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const msg = err instanceof Error ? err.message : 'حدث خطأ داخلي في الخادم.';
    res.status(status).json({ error: msg });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`APK Studio server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
