import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { GoogleGenAI } from '@google/genai';
import {
  getDb,
  getIstDateString,
  getSetting,
  makeId,
  rowToOpportunity,
  rowToSource,
  setSetting,
  upsertOpportunityRecord,
  writeAuditLog,
} from './db.ts';
import { broadcastEvent } from './events.ts';
import { dispatchMobileAlert } from './pushService.ts';
import { isLiveSyncRunning, syncAllLiveFeeds } from './liveJobIngest.ts';

const MAX_FETCH_BYTES = 5 * 1024 * 1024;
const MAX_INFLATE_BYTES = 2 * 1024 * 1024;

let expiryTimer: NodeJS.Timeout | null = null;
let sourceTimer: NodeJS.Timeout | null = null;
let isExpiryRunning = false;
let isSourceSweepRunning = false;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim() ?? '';
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    return (
      norm === '::1' ||
      norm === '::' ||
      norm.startsWith('fc') ||
      norm.startsWith('fd') ||
      norm.startsWith('fe80') ||
      norm.startsWith('::ffff:127.') ||
      norm.startsWith('::ffff:10.') ||
      norm.startsWith('::ffff:192.168.') ||
      norm.startsWith('::ffff:169.254.')
    );
  }
  return false;
}

export async function isSafeExternalUrl(raw: string): Promise<URL | null> {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return null;
    }
    if (net.isIP(host)) return isBlockedIp(host) ? null : parsed;
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (!addresses.length) return null;
      for (const addr of addresses) {
        if (isBlockedIp(addr.address)) return null;
      }
    } catch {
      return parsed;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractTextFromHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, 22_000);
}

function extractTextFromPdfBuffer(buf: Buffer): string {
  const chunks: string[] = [];
  const rawLatin = buf.toString('latin1');
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streamsParsed = 0;

  const pullPdfStrings = (content: string) => {
    const parenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let pm: RegExpExecArray | null;
    while ((pm = parenRegex.exec(content)) !== null) {
      const cleaned = pm[1]
        .replace(/\\n/g, ' ')
        .replace(/\\r/g, ' ')
        .replace(/\\t/g, ' ')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
        .replace(/[^\x20-\x7E]/g, ' ')
        .trim();
      if (cleaned.length >= 2) chunks.push(cleaned);
    }
  };

  while ((match = streamRegex.exec(rawLatin)) !== null && streamsParsed < 40) {
    streamsParsed += 1;
    const rawStream = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(rawStream, { maxOutputLength: MAX_INFLATE_BYTES });
      pullPdfStrings(inflated.toString('latin1'));
    } catch {
      pullPdfStrings(match[1]);
    }
    if (chunks.join(' ').length > 20_000) break;
  }
  if (chunks.length === 0) pullPdfStrings(rawLatin.slice(0, 200_000));
  return chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, 22_000);
}

function discoverPdfLinksFromHtml(html: string, baseUrl: URL): Array<{ url: string; label: string }> {
  const results: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();
  const baseHost = baseUrl.hostname.toLowerCase().replace(/^www\./, '');
  const anchorRegex = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null && results.length < 25) {
    const rawHref = match[1].trim();
    if (!rawHref || rawHref.toLowerCase().startsWith('javascript:') || rawHref.toLowerCase().startsWith('mailto:')) continue;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
    if (!/\.pdf(\?.*)?$/i.test(resolved.pathname + resolved.search)) continue;
    const resolvedHost = resolved.hostname.toLowerCase().replace(/^www\./, '');
    if (resolvedHost !== baseHost && !resolvedHost.endsWith(`.${baseHost}`)) continue;
    const hrefStr = resolved.toString();
    if (seen.has(hrefStr)) continue;
    seen.add(hrefStr);
    const rawLabel = match[2]
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    const fallbackLabel = decodeURIComponent(resolved.pathname.split('/').pop() || 'Official PDF');
    results.push({ url: hrefStr.slice(0, 500), label: (rawLabel || fallbackLabel).slice(0, 140) });
  }
  return results;
}

// Lightweight RSS 2.0 / Atom XML feed parser for automatic job updates
interface FeedItem {
  title: string;
  link: string;
  summary: string;
  pubDate: string;
}

function stripCdataAndTags(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssOrAtomFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const itemRegex = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && items.length < 30) {
    const block = m[2];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkHrefMatch = block.match(/<link[^>]*href=["']([^"']+)["']/i);
    const linkTextMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch =
      block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) ||
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) ||
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const dateMatch =
      block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
      block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i);

    const title = titleMatch ? stripCdataAndTags(titleMatch[1]).slice(0, 220) : '';
    const link = (linkHrefMatch?.[1] || (linkTextMatch ? stripCdataAndTags(linkTextMatch[1]) : '')).trim();
    const summary = descMatch ? stripCdataAndTags(descMatch[1]).slice(0, 900) : '';
    const pubDate = dateMatch ? stripCdataAndTags(dateMatch[1]).slice(0, 60) : '';

    if (title && /^https?:\/\//i.test(link)) {
      items.push({ title, link, summary, pubDate });
    }
  }
  return items;
}

export async function runGeminiExtraction(rawText: string, sourceName: string, sourceUrl: string) {
  const ai = getGeminiClient();
  if (!ai) throw new Error('GEMINI_API_KEY is not configured.');
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a strict Indian career notification extraction engine for GovCareer. ' +
      'Extract ONLY facts explicitly stated in the provided text. NEVER invent vacancies, salaries, dates, URLs, ' +
      'organisations, or qualifications. If the text does NOT describe a concrete recruitment/admission/fellowship/internship notification, ' +
      'set summary to start with "NO_CONCRETE_VACANCY:".',
    input:
      `Source name hint: ${sourceName || 'Not provided'}\n` +
      `Source URL hint: ${sourceUrl || 'Not provided'}\n\n` +
      `OFFICIAL NOTIFICATION TEXT:\n${rawText.slice(0, 22_000)}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          organisation: { type: 'string' },
          department: { type: 'string' },
          sector: { type: 'string', enum: ['government', 'private', 'psu', 'academic', 'research'] },
          category: { type: 'string' },
          states: { type: 'array', items: { type: 'string' } },
          locationText: { type: 'string' },
          workMode: { type: 'string', enum: ['onsite', 'hybrid', 'remote', 'varies'] },
          qualifications: { type: 'array', items: { type: 'string' } },
          skills: { type: 'array', items: { type: 'string' } },
          salaryText: { type: 'string' },
          vacanciesText: { type: 'string' },
          applicationStartDate: { type: 'string' },
          applicationEndDate: { type: 'string' },
          examDate: { type: 'string' },
          applicationUrl: { type: 'string' },
          notificationUrl: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['title', 'organisation', 'sector', 'category', 'states', 'qualifications', 'summary'],
      },
    },
  });
  const jsonStr = interaction.output_text?.trim();
  if (!jsonStr) throw new Error('Gemini returned empty JSON.');
  return JSON.parse(jsonStr) as Record<string, unknown>;
}

// ── 1. Automatic Expiry & Lifecycle Sweeper ──────────────────────────────────
export interface ExpirySweepResult {
  ranAt: string;
  istToday: string;
  expiredIds: string[];
  closingSoonIds: string[];
  activatedIds: string[];
  summary: string;
}

export async function runExpirySweep(actor = 'system-scheduler'): Promise<ExpirySweepResult> {
  const ranAt = new Date().toISOString();
  const istToday = getIstDateString();
  if (isExpiryRunning) {
    return {
      ranAt,
      istToday,
      expiredIds: [],
      closingSoonIds: [],
      activatedIds: [],
      summary: 'Expiry sweep already running.',
    };
  }
  isExpiryRunning = true;

  const expiredIds: string[] = [];
  const closingSoonIds: string[] = [];
  const activatedIds: string[] = [];

  try {
    const db = getDb();
    const closingSoonDays = Math.max(1, Number(getSetting('closingSoonDays', '7')) || 7);
    const todayDate = new Date(`${istToday}T00:00:00+05:30`);
    const rows = db
      .prepare(
        `SELECT * FROM opportunities WHERE status IN ('published', 'upcoming', 'closing_soon', 'postponed')`
      )
      .all() as Array<Record<string, unknown>>;

    for (const row of rows) {
      const opp = rowToOpportunity(row);
      if (!opp) continue;
      const id = String(opp.id);
      const status = String(opp.status);
      const startStr = String(opp.applicationStartDate ?? '').trim();
      const endStr = String(opp.applicationEndDate ?? '').trim();

      // Auto-expire past-deadline jobs & remove them from public website immediately
      if (endStr && /^\d{4}-\d{2}-\d{2}$/.test(endStr) && endStr < istToday) {
        upsertOpportunityRecord(
          db,
          {
            id,
            status: 'expired',
            autoRemovedAt: ranAt,
            lastCheckedAt: ranAt,
          },
          actor
        );
        expiredIds.push(id);
        writeAuditLog({
          actorUid: actor,
          actorEmail: 'scheduler@govcareer.local',
          actorRole: 'SUPER_ADMIN',
          action: 'AUTO_EXPIRE',
          targetType: 'opportunity',
          targetId: id,
          summary: `Auto-removed "${String(opp.title)}" — deadline ${endStr} passed (IST today: ${istToday}).`,
        });
        continue;
      }

      // Auto-promote upcoming -> published when start date arrives
      if (status === 'upcoming' && startStr && /^\d{4}-\d{2}-\d{2}$/.test(startStr) && startStr <= istToday) {
        upsertOpportunityRecord(db, { id, status: 'published', lastCheckedAt: ranAt }, actor);
        activatedIds.push(id);
        if (!opp.isTestData) {
          void dispatchMobileAlert({
            title: `Now Open: ${String(opp.title).slice(0, 80)}`,
            body: `Applications are now open at ${String(opp.organisation)}${endStr ? ` until ${endStr}` : ''}.`,
            category: String(opp.category),
            opportunityId: id,
            officialUrl: String(opp.applicationUrl || opp.sourceUrl),
            states: Array.isArray(opp.states) ? (opp.states as string[]) : [],
          });
        }
      }

      // Auto-tag closing_soon when within configured window
      if (endStr && /^\d{4}-\d{2}-\d{2}$/.test(endStr)) {
        const endDate = new Date(`${endStr}T00:00:00+05:30`);
        const diffDays = Math.round((endDate.getTime() - todayDate.getTime()) / (24 * 60 * 60 * 1000));
        if (diffDays >= 0 && diffDays <= closingSoonDays && status === 'published') {
          upsertOpportunityRecord(db, { id, status: 'closing_soon', lastCheckedAt: ranAt }, actor);
          closingSoonIds.push(id);

          // Notify users who saved this job + matching mobile subscribers
          const savedUsers = db
            .prepare('SELECT userId FROM saved_opportunities WHERE opportunityId = ?')
            .all(id) as Array<{ userId: string }>;
          for (const su of savedUsers) {
            void dispatchMobileAlert({
              title: diffDays === 0 ? 'Closes Today!' : `Closing in ${diffDays} Day(s)`,
              body: `${String(opp.title)} (${String(opp.organisation)}) closes on ${endStr}. Apply on the official portal.`,
              category: String(opp.category),
              opportunityId: id,
              officialUrl: String(opp.applicationUrl || opp.sourceUrl),
              targetUserId: su.userId,
            });
          }
          if (!opp.isTestData && savedUsers.length === 0) {
            void dispatchMobileAlert({
              title: diffDays === 0 ? `Last Day: ${String(opp.title).slice(0, 70)}` : `Closing Soon: ${String(opp.title).slice(0, 70)}`,
              body: `Deadline ${endStr} (${diffDays === 0 ? 'today' : `${diffDays} days left`}) — ${String(opp.organisation)}.`,
              category: String(opp.category),
              opportunityId: id,
              officialUrl: String(opp.applicationUrl || opp.sourceUrl),
              states: Array.isArray(opp.states) ? (opp.states as string[]) : [],
            });
          }
        }
      }
    }

    setSetting('lastExpirySweepAt', ranAt);
    setSetting('lastExpiryCount', String(expiredIds.length));

    if (expiredIds.length > 0) {
      broadcastEvent('opportunity_expired', { expiredIds, count: expiredIds.length });
    }
    if (expiredIds.length > 0 || closingSoonIds.length > 0 || activatedIds.length > 0) {
      broadcastEvent('opportunities_changed', {
        reason: 'expiry_sweep',
        expiredCount: expiredIds.length,
        closingSoonCount: closingSoonIds.length,
        activatedCount: activatedIds.length,
      });
    }

    const summary =
      expiredIds.length === 0 && closingSoonIds.length === 0 && activatedIds.length === 0
        ? `Checked active jobs against ${istToday} (IST) — all deadlines current.`
        : `Sweep complete: ${expiredIds.length} expired & removed, ${closingSoonIds.length} closing soon, ${activatedIds.length} opened.`;

    broadcastEvent('scheduler_status', { lastExpirySweepAt: ranAt, summary });
    return { ranAt, istToday, expiredIds, closingSoonIds, activatedIds, summary };
  } finally {
    isExpiryRunning = false;
  }
}

// ── 2. Automated Official Source & RSS/JSON Feed Sync ────────────────────────
export interface SourceCheckOptions {
  sourceId: string;
  sourceName: string;
  websiteUrl: string;
  collectionMethod?: string;
  previousHash?: string;
  etag?: string;
  lastModified?: string;
  autoExtract?: boolean;
  triggerType?: 'scheduled' | 'manual' | 'retry';
  actorUid?: string;
}

export async function runSourceCheckAndUpdateDb(opts: SourceCheckOptions) {
  const startedAt = Date.now();
  const db = getDb();
  const target = await isSafeExternalUrl(opts.websiteUrl);
  const now = new Date().toISOString();

  if (!target) {
    return {
      ok: false,
      sourceId: opts.sourceId,
      sourceName: opts.sourceName,
      sourceUrl: opts.websiteUrl,
      status: 'failed' as const,
      httpStatus: 0,
      healthStatus: 'error' as const,
      bytesFetched: 0,
      contentType: '',
      contentHash: opts.previousHash ?? '',
      changed: false,
      discoveredPdfLinks: [],
      errorMessage: 'Blocked URL: only public http:// or https:// portals are allowed.',
      extractionNotice: 'Unsafe URL blocked.',
      durationMs: Date.now() - startedAt,
      checkedAt: now,
    };
  }

  const headers: Record<string, string> = {
    'User-Agent': 'GovCareer-Collector/3.0 (+https://govcareer.in; respectful monitor)',
    Accept: 'application/rss+xml,application/atom+xml,application/json,text/html,application/pdf,*/*;q=0.5',
  };
  if (opts.etag) headers['If-None-Match'] = opts.etag;
  if (opts.lastModified) headers['If-Modified-Since'] = opts.lastModified;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let resp: globalThis.Response;
  try {
    resp = await fetch(target.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers,
    });
  } catch (err) {
    clearTimeout(timer);
    const errMsg = err instanceof Error ? err.message : 'Network error or timeout';
    updateSourceAfterRun(opts.sourceId, {
      status: 'failed',
      httpStatus: 0,
      healthStatus: 'error',
      errorMessage: errMsg,
      bytesFetched: 0,
      contentType: '',
      contentHash: opts.previousHash ?? '',
      durationMs: Date.now() - startedAt,
      triggerType: opts.triggerType ?? 'manual',
      actorUid: opts.actorUid ?? 'system',
    });
    return {
      ok: false,
      sourceId: opts.sourceId,
      sourceName: opts.sourceName,
      sourceUrl: target.toString(),
      status: 'failed' as const,
      httpStatus: 0,
      healthStatus: 'error' as const,
      bytesFetched: 0,
      contentType: '',
      contentHash: opts.previousHash ?? '',
      changed: false,
      discoveredPdfLinks: [],
      errorMessage: errMsg,
      extractionNotice: errMsg,
      durationMs: Date.now() - startedAt,
      checkedAt: now,
    };
  }
  clearTimeout(timer);

  const httpStatus = resp.status;
  const contentType = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const respEtag = resp.headers.get('etag') ?? opts.etag ?? '';
  const respLastMod = resp.headers.get('last-modified') ?? opts.lastModified ?? '';

  if (httpStatus === 304) {
    updateSourceAfterRun(opts.sourceId, {
      status: 'unchanged',
      httpStatus: 304,
      healthStatus: 'healthy',
      etag: respEtag,
      lastModified: respLastMod,
      bytesFetched: 0,
      contentType,
      contentHash: opts.previousHash ?? '',
      durationMs: Date.now() - startedAt,
      triggerType: opts.triggerType ?? 'manual',
      actorUid: opts.actorUid ?? 'system',
    });
    return {
      ok: true,
      sourceId: opts.sourceId,
      sourceName: opts.sourceName,
      sourceUrl: target.toString(),
      status: 'unchanged' as const,
      httpStatus: 304,
      healthStatus: 'healthy' as const,
      bytesFetched: 0,
      contentType: contentType || 'text/html',
      contentHash: opts.previousHash ?? '',
      changed: false,
      notModified: true,
      discoveredPdfLinks: [],
      extractionNotice: 'HTTP 304 Not Modified — no portal updates.',
      durationMs: Date.now() - startedAt,
      checkedAt: now,
    };
  }

  if (httpStatus >= 400) {
    const health = httpStatus >= 500 ? 'error' : 'degraded';
    const msg = `Portal returned HTTP ${httpStatus}`;
    updateSourceAfterRun(opts.sourceId, {
      status: 'failed',
      httpStatus,
      healthStatus: health,
      errorMessage: msg,
      bytesFetched: 0,
      contentType,
      contentHash: opts.previousHash ?? '',
      durationMs: Date.now() - startedAt,
      triggerType: opts.triggerType ?? 'manual',
      actorUid: opts.actorUid ?? 'system',
    });
    return {
      ok: false,
      sourceId: opts.sourceId,
      sourceName: opts.sourceName,
      sourceUrl: target.toString(),
      status: 'failed' as const,
      httpStatus,
      healthStatus: health,
      bytesFetched: 0,
      contentType,
      contentHash: opts.previousHash ?? '',
      changed: false,
      discoveredPdfLinks: [],
      errorMessage: msg,
      extractionNotice: msg,
      durationMs: Date.now() - startedAt,
      checkedAt: now,
    };
  }

  const rawBuf = Buffer.from((await resp.arrayBuffer()).slice(0, MAX_FETCH_BYTES));
  const bytesFetched = rawBuf.length;
  const isPdf = contentType === 'application/pdf' || rawBuf.subarray(0, 4).toString('latin1') === '%PDF';
  const rawTextBody = isPdf ? '' : rawBuf.toString('utf8');
  const isXmlFeed =
    opts.collectionMethod === 'rss_feed' ||
    contentType.includes('xml') ||
    contentType.includes('rss') ||
    /<(rss|feed)\b/i.test(rawTextBody.slice(0, 600));
  const isJsonFeed = opts.collectionMethod === 'authorized_api' || contentType.includes('json');

  const extractedText = isPdf
    ? extractTextFromPdfBuffer(rawBuf)
    : isXmlFeed || isJsonFeed
    ? rawTextBody.slice(0, 22_000)
    : extractTextFromHtml(rawTextBody);

  const discoveredPdfLinks = isPdf || isXmlFeed || isJsonFeed ? [] : discoverPdfLinksFromHtml(rawTextBody, target);
  const contentHash = crypto
    .createHash('sha256')
    .update(extractedText || rawBuf)
    .digest('hex')
    .slice(0, 32);
  const changed = !opts.previousHash || contentHash !== opts.previousHash;

  let queuedCount = 0;
  let detectedDraftTitle = '';
  let extractionNotice = '';
  let extractedDraft: Record<string, unknown> | null = null;
  const autoPublish = getSetting('autoPublishVerifiedFeeds', 'false') === 'true';

  // Automatic RSS/Atom or authorized JSON feed ingestion directly into SQLite!
  if (changed && isXmlFeed) {
    const items = parseRssOrAtomFeed(rawTextBody);
    const srcRow = rowToSource(
      db.prepare('SELECT * FROM sources WHERE id = ?').get(opts.sourceId) as Record<string, unknown> | undefined
    );
    for (const item of items.slice(0, 10)) {
      const itemHash = crypto.createHash('sha256').update(`${item.title}|${item.link}`).digest('hex').slice(0, 24);
      const existing = db.prepare('SELECT id FROM opportunities WHERE checksum = ?').get(itemHash);
      if (existing) continue;
      const newStatus = autoPublish ? 'published' : 'pending_verification';
      const result = upsertOpportunityRecord(
        db,
        {
          id: `feed-${itemHash.slice(0, 16)}`,
          title: item.title,
          organisation: String(srcRow?.organisation ?? opts.sourceName),
          sector: 'government',
          category: String(srcRow?.category ?? 'Central Government'),
          states: [String(srcRow?.state ?? 'All India')],
          locationText: String(srcRow?.state ?? 'All India'),
          qualifications: ['Graduate / Check Official Notice'],
          summary: item.summary || 'Imported automatically from official RSS/Atom feed. Verify full eligibility on the official link.',
          sourceName: opts.sourceName,
          sourceUrl: target.toString(),
          notificationUrl: item.link,
          applicationUrl: item.link,
          checksum: itemHash,
          status: newStatus,
          isVerified: autoPublish,
          isTestData: false,
          lastCheckedAt: now,
        },
        'feed-sync'
      );
      if (result.isNew) {
        queuedCount += 1;
        detectedDraftTitle = detectedDraftTitle || item.title;
        if (autoPublish) {
          void dispatchMobileAlert({
            title: `New Job: ${item.title.slice(0, 80)}`,
            body: `${String(srcRow?.organisation ?? opts.sourceName)} — view details and apply on the official portal.`,
            category: String(srcRow?.category ?? 'Central Government'),
            opportunityId: String(result.record.id),
            officialUrl: item.link,
          });
        }
      }
    }
    if (queuedCount > 0) {
      broadcastEvent('opportunities_changed', { reason: 'feed_import', count: queuedCount });
      extractionNotice = `Imported ${queuedCount} new item(s) from RSS/Atom feed (${autoPublish ? 'published live' : 'queued for review'}).`;
    } else {
      extractionNotice = 'RSS/Atom feed fetched — no new items beyond existing database records.';
    }
  } else if (changed && isJsonFeed) {
    try {
      const jsonPayload = JSON.parse(rawTextBody);
      const list: Array<Record<string, unknown>> = Array.isArray(jsonPayload)
        ? jsonPayload
        : Array.isArray(jsonPayload.jobs)
        ? jsonPayload.jobs
        : Array.isArray(jsonPayload.opportunities)
        ? jsonPayload.opportunities
        : Array.isArray(jsonPayload.items)
        ? jsonPayload.items
        : [];
      const srcRow = rowToSource(
        db.prepare('SELECT * FROM sources WHERE id = ?').get(opts.sourceId) as Record<string, unknown> | undefined
      );
      for (const item of list.slice(0, 15)) {
        const title = String(item.title ?? '').trim();
        const url = String(item.applicationUrl ?? item.url ?? item.link ?? '').trim();
        if (!title || !/^https?:\/\//i.test(url)) continue;
        const org = String(item.organisation ?? srcRow?.organisation ?? opts.sourceName);
        const itemHash = crypto.createHash('sha256').update(`${org}|${title}|${url}`).digest('hex').slice(0, 24);
        const newStatus = autoPublish ? 'published' : 'pending_verification';
        const result = upsertOpportunityRecord(
          db,
          {
            id: `api-${itemHash.slice(0, 16)}`,
            title,
            organisation: org,
            sector: String(item.sector ?? 'government'),
            category: String(item.category ?? srcRow?.category ?? 'Central Government'),
            states: Array.isArray(item.states) ? item.states : [String(srcRow?.state ?? 'All India')],
            locationText: String(item.locationText ?? item.location ?? 'India'),
            qualifications: Array.isArray(item.qualifications) ? item.qualifications : [],
            salaryText: String(item.salaryText ?? item.salary ?? ''),
            vacanciesText: String(item.vacanciesText ?? item.vacancies ?? ''),
            applicationStartDate: String(item.applicationStartDate ?? item.startDate ?? ''),
            applicationEndDate: String(item.applicationEndDate ?? item.deadline ?? ''),
            summary: String(item.summary ?? item.description ?? ''),
            sourceName: opts.sourceName,
            sourceUrl: target.toString(),
            notificationUrl: String(item.notificationUrl ?? url),
            applicationUrl: url,
            checksum: itemHash,
            status: newStatus,
            isVerified: autoPublish,
            isTestData: false,
            lastCheckedAt: now,
          },
          'api-feed-sync'
        );
        if (result.isNew || result.changedFields.length > 0) {
          queuedCount += 1;
          detectedDraftTitle = detectedDraftTitle || title;
          if (autoPublish) {
            void dispatchMobileAlert({
              title: result.isNew ? `New Job: ${title.slice(0, 80)}` : `Updated: ${title.slice(0, 80)}`,
              body: `${org}${item.applicationEndDate ? ` · Last date: ${String(item.applicationEndDate)}` : ''}`,
              category: String(item.category ?? srcRow?.category ?? 'Central Government'),
              opportunityId: String(result.record.id),
              officialUrl: url,
            });
          }
        }
      }
      if (queuedCount > 0) {
        broadcastEvent('opportunities_changed', { reason: 'api_feed_import', count: queuedCount });
        extractionNotice = `Synced ${queuedCount} new/updated record(s) from authorized JSON feed.`;
      } else {
        extractionNotice = 'JSON feed checked — all records are already up to date.';
      }
    } catch {
      extractionNotice = 'Fetched JSON response, but structure was not a recognized jobs array.';
    }
  } else if (opts.autoExtract !== false && changed && extractedText.length >= 120 && isGeminiConfigured()) {
    try {
      const candidate = await runGeminiExtraction(extractedText, opts.sourceName, target.toString());
      const summary = String(candidate.summary ?? '');
      if (summary.startsWith('NO_CONCRETE_VACANCY:')) {
        extractionNotice = 'Portal updated, but no concrete vacancy notice detected in fetched text.';
      } else {
        extractedDraft = candidate;
        detectedDraftTitle = String(candidate.title ?? '').slice(0, 200);
        const draftHash = crypto.createHash('sha256').update(`${opts.sourceId}|${detectedDraftTitle}`).digest('hex').slice(0, 16);
        upsertOpportunityRecord(
          db,
          {
            id: `draft-${draftHash}`,
            title: String(candidate.title ?? 'Extracted Notice'),
            organisation: String(candidate.organisation ?? opts.sourceName),
            department: String(candidate.department ?? ''),
            sector: String(candidate.sector ?? 'government'),
            category: String(candidate.category ?? 'Central Government'),
            states: Array.isArray(candidate.states) ? candidate.states : ['All India'],
            locationText: String(candidate.locationText ?? ''),
            workMode: String(candidate.workMode ?? 'varies'),
            qualifications: Array.isArray(candidate.qualifications) ? candidate.qualifications : [],
            skills: Array.isArray(candidate.skills) ? candidate.skills : [],
            salaryText: String(candidate.salaryText ?? ''),
            vacanciesText: String(candidate.vacanciesText ?? ''),
            applicationStartDate: String(candidate.applicationStartDate ?? ''),
            applicationEndDate: String(candidate.applicationEndDate ?? ''),
            examDate: String(candidate.examDate ?? ''),
            summary,
            sourceName: opts.sourceName,
            sourceUrl: target.toString(),
            notificationUrl: String(candidate.notificationUrl || target.toString()),
            applicationUrl: String(candidate.applicationUrl || target.toString()),
            checksum: contentHash,
            status: 'pending_verification',
            isVerified: false,
            isTestData: false,
            lastCheckedAt: now,
          },
          'ai-collector'
        );
        queuedCount = 1;
        broadcastEvent('opportunities_changed', { reason: 'ai_draft_queued' });
        extractionNotice = `Extracted "${detectedDraftTitle}" and queued it in Verification Queue.`;
      }
    } catch (err) {
      extractionNotice = `Portal changed and hashed. Gemini extraction skipped: ${err instanceof Error ? err.message : 'error'}`;
    }
  } else if (changed && !isGeminiConfigured()) {
    extractionNotice = 'Portal content changed and SHA-256 updated. Add GEMINI_API_KEY (or switch source to RSS/JSON feed) for automatic job extraction.';
  } else {
    extractionNotice = 'No content change detected since last check.';
  }

  const runStatus = queuedCount > 0 ? 'draft_queued' : changed ? 'success' : 'unchanged';
  updateSourceAfterRun(opts.sourceId, {
    status: runStatus,
    httpStatus,
    healthStatus: 'healthy',
    etag: respEtag,
    lastModified: respLastMod,
    bytesFetched,
    contentType: isPdf ? 'application/pdf' : contentType || 'text/html',
    contentHash,
    detectedDraftTitle,
    durationMs: Date.now() - startedAt,
    triggerType: opts.triggerType ?? 'manual',
    actorUid: opts.actorUid ?? 'system',
  });

  return {
    ok: true,
    sourceId: opts.sourceId,
    sourceName: opts.sourceName,
    sourceUrl: target.toString(),
    status: runStatus,
    httpStatus,
    healthStatus: 'healthy' as const,
    bytesFetched,
    contentType: isPdf ? 'application/pdf' : contentType || 'text/html',
    contentHash,
    etag: respEtag,
    lastModified: respLastMod,
    changed,
    discoveredPdfLinks,
    extractedChars: extractedText.length,
    extractedPreview: extractedText.slice(0, 600),
    extractedDraft,
    queuedCount,
    extractionNotice,
    durationMs: Date.now() - startedAt,
    checkedAt: now,
  };
}

function updateSourceAfterRun(
  sourceId: string,
  info: {
    status: 'success' | 'unchanged' | 'failed' | 'draft_queued';
    httpStatus: number;
    healthStatus: 'healthy' | 'degraded' | 'error';
    etag?: string;
    lastModified?: string;
    bytesFetched: number;
    contentType: string;
    contentHash: string;
    detectedDraftTitle?: string;
    errorMessage?: string;
    durationMs: number;
    triggerType: 'scheduled' | 'manual' | 'retry';
    actorUid: string;
  }
) {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return;

  let history: Array<Record<string, unknown>> = [];
  try {
    history = JSON.parse(String(existing.checkHistory || '[]'));
  } catch {
    history = [];
  }
  history.unshift({
    checkedAt: now,
    httpStatus: info.httpStatus,
    healthStatus: info.healthStatus,
    error: info.errorMessage || '',
  });
  history = history.slice(0, 15);

  const intervalMin = Math.max(15, Number(existing.checkIntervalMinutes ?? 360));
  const nextScheduledAt = new Date(Date.now() + intervalMin * 60_000).toISOString();
  const consecutiveFailures = info.status === 'failed' ? Number(existing.consecutiveFailures ?? 0) + 1 : 0;

  db.prepare(
    `UPDATE sources SET
      healthStatus = ?, lastCheckedAt = ?, lastSuccessfulCollectionAt = ?,
      lastContentHash = ?, etag = ?, lastModified = ?, lastRunStatus = ?,
      consecutiveFailures = ?, nextScheduledAt = ?, lastHttpStatus = ?,
      lastError = ?, checkHistory = ?, updatedAt = ?
     WHERE id = ?`
  ).run(
    info.healthStatus,
    now,
    info.status === 'failed' ? String(existing.lastSuccessfulCollectionAt ?? '') : now,
    info.contentHash || String(existing.lastContentHash ?? ''),
    info.etag ?? String(existing.etag ?? ''),
    info.lastModified ?? String(existing.lastModified ?? ''),
    info.status,
    consecutiveFailures,
    nextScheduledAt,
    info.httpStatus,
    (info.errorMessage ?? '').slice(0, 300),
    JSON.stringify(history),
    now,
    sourceId
  );

  db.prepare(
    `INSERT INTO collection_runs (
      id, sourceId, sourceName, sourceUrl, triggerType, status, httpStatus,
      contentType, bytesFetched, contentHash, durationMs, retryCount,
      detectedDraftTitle, errorMessage, actorUid, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
  ).run(
    makeId('run'),
    sourceId,
    String(existing.name ?? sourceId),
    String(existing.websiteUrl ?? ''),
    info.triggerType,
    info.status,
    info.httpStatus,
    info.contentType.slice(0, 120),
    info.bytesFetched,
    info.contentHash.slice(0, 128),
    info.durationMs,
    (info.detectedDraftTitle ?? '').slice(0, 200),
    (info.errorMessage ?? '').slice(0, 400),
    info.actorUid,
    now
  );

  broadcastEvent('sources_changed', { sourceId, status: info.status, healthStatus: info.healthStatus });
}

export async function runDueSourcesSweep(maxBatch = 6, triggerType: 'scheduled' | 'manual' = 'scheduled') {
  if (isSourceSweepRunning) {
    return { checked: 0, skipped: true, message: 'Source sync already in progress.' };
  }
  isSourceSweepRunning = true;
  try {
    const db = getDb();
    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT * FROM sources
         WHERE active = 1 AND autoCollectEnabled = 1
           AND (nextScheduledAt = '' OR nextScheduledAt <= ?)
         ORDER BY
           CASE collectionMethod WHEN 'rss_feed' THEN 0 WHEN 'authorized_api' THEN 1 ELSE 2 END,
           lastCheckedAt ASC
         LIMIT ?`
      )
      .all(nowIso, maxBatch) as Array<Record<string, unknown>>;

    const results = [];
    for (const row of rows) {
      const src = rowToSource(row);
      if (!src) continue;
      const res = await runSourceCheckAndUpdateDb({
        sourceId: String(src.id),
        sourceName: String(src.name),
        websiteUrl: String(src.websiteUrl),
        collectionMethod: String(src.collectionMethod),
        previousHash: String(src.lastContentHash ?? ''),
        etag: String(src.etag ?? ''),
        lastModified: String(src.lastModified ?? ''),
        autoExtract: true,
        triggerType,
        actorUid: 'system-scheduler',
      });
      results.push({ sourceId: src.id, status: res.status, httpStatus: res.httpStatus });
    }

    setSetting('lastSourceSyncAt', nowIso);
    broadcastEvent('scheduler_status', { lastSourceSyncAt: nowIso, sourcesChecked: results.length });
    return {
      checked: results.length,
      results,
      message: `Checked ${results.length} due official source(s).`,
    };
  } finally {
    isSourceSweepRunning = false;
  }
}

export function getSchedulerStatus() {
  return {
    autoExpiryEnabled: getSetting('autoExpiryEnabled', 'true') === 'true',
    expiryIntervalSeconds: Math.max(30, Number(getSetting('expiryIntervalSeconds', '60')) || 60),
    autoSourceSyncEnabled: getSetting('autoSourceSyncEnabled', 'true') === 'true',
    sourceSyncIntervalMinutes: Math.max(5, Number(getSetting('sourceSyncIntervalMinutes', '15')) || 15),
    closingSoonDays: Math.max(1, Number(getSetting('closingSoonDays', '7')) || 7),
    autoPublishVerifiedFeeds: getSetting('autoPublishVerifiedFeeds', 'false') === 'true',
    lastExpirySweepAt: getSetting('lastExpirySweepAt', ''),
    lastExpiryCount: Number(getSetting('lastExpiryCount', '0') || 0),
    lastSourceSyncAt: getSetting('lastSourceSyncAt', ''),
    lastLiveFeedSyncAt: getSetting('lastLiveFeedSyncAt', ''),
    lastLiveFeedInserted: Number(getSetting('lastLiveFeedInserted', '0') || 0),
    isExpiryRunning,
    isSourceSweepRunning,
    isLiveSyncRunning: isLiveSyncRunning(),
    geminiConfigured: isGeminiConfigured(),
    istToday: getIstDateString(),
  };
}

export function startScheduler(): void {
  stopScheduler();

  // Immediately expire finished jobs, then pull real-world live jobs right on startup!
  void (async () => {
    await runExpirySweep('system-boot').catch((err) => console.error('[Scheduler] Boot expiry error:', err));
    await syncAllLiveFeeds({ actor: 'system-boot' }).catch((err) =>
      console.error('[LiveSync] Boot sync error:', err)
    );
    await runExpirySweep('post-live-sync').catch(() => undefined);
  })();

  const expiryEnabled = getSetting('autoExpiryEnabled', 'true') === 'true';
  const expirySec = Math.max(30, Number(getSetting('expiryIntervalSeconds', '60')) || 60);
  if (expiryEnabled) {
    expiryTimer = setInterval(() => {
      void runExpirySweep('system-scheduler').catch((err) =>
        console.error('[Scheduler] Expiry sweep error:', err)
      );
    }, expirySec * 1000);
    expiryTimer.unref?.();
  }

  const syncEnabled = getSetting('autoSourceSyncEnabled', 'true') === 'true';
  const syncMin = Math.max(5, Number(getSetting('sourceSyncIntervalMinutes', '15')) || 15);
  if (syncEnabled) {
    sourceTimer = setInterval(() => {
      void (async () => {
        await syncAllLiveFeeds({ actor: 'system-scheduler', notifyNew: true }).catch((err) =>
          console.error('[LiveSync] Scheduled sync error:', err)
        );
        await runExpirySweep('post-live-sync').catch(() => undefined);
      })();
    }, syncMin * 60_000);
    sourceTimer.unref?.();
  }

  console.log(
    `[Scheduler] Active — auto-expiry every ${expirySec}s (${expiryEnabled ? 'ON' : 'OFF'}), live real-world job sync every ${syncMin}m (${syncEnabled ? 'ON' : 'OFF'}).`
  );
}

export function stopScheduler(): void {
  if (expiryTimer) {
    clearInterval(expiryTimer);
    expiryTimer = null;
  }
  if (sourceTimer) {
    clearInterval(sourceTimer);
    sourceTimer = null;
  }
}
