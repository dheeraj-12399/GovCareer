import crypto from 'node:crypto';
import {
  getDb,
  getIstDateString,
  getSetting,
  makeId,
  setSetting,
  upsertOpportunityRecord,
  writeAuditLog,
} from './db.ts';
import { broadcastEvent } from './events.ts';
import { dispatchMobileAlert } from './pushService.ts';

export interface LiveFeedDefinition {
  id: string;
  name: string;
  type: 'rss_indian_govt' | 'json_remotive' | 'json_jobicy';
  url: string;
  sector: 'government' | 'private' | 'psu';
  defaultCategory: string;
}

export const LIVE_REAL_FEEDS: LiveFeedDefinition[] = [
  {
    id: 'feed-freejobalert',
    name: 'FreeJobAlert (All-India Govt Jobs)',
    type: 'rss_indian_govt',
    url: 'https://www.freejobalert.com/feed/',
    sector: 'government',
    defaultCategory: 'Central Government',
  },
  {
    id: 'feed-govtjobsdiary',
    name: 'GovtJobsDiary (PSU, Defence & Central)',
    type: 'rss_indian_govt',
    url: 'https://govtjobsdiary.com/feed',
    sector: 'psu',
    defaultCategory: 'Central Government',
  },
  {
    id: 'feed-defence-agniveer',
    name: 'Indian Army, Agniveer, Navy & Air Force Monitor',
    type: 'rss_indian_govt',
    url: 'https://news.google.com/rss/search?q=%28%22Agniveer%22+OR+%22Indian+Army+recruitment%22+OR+%22Agniveervayu%22+OR+%22Indian+Navy+recruitment%22+OR+%22Coast+Guard+recruitment%22+OR+%22Territorial+Army%22%29+2026+OR+2027&hl=en-IN&gl=IN&ceid=IN:en',
    sector: 'government',
    defaultCategory: 'Indian Army & Agniveer',
  },
  {
    id: 'feed-capf-ssc-upsc',
    name: 'UPSC, SSC, RRB, IBPS & CAPF Monitor',
    type: 'rss_indian_govt',
    url: 'https://news.google.com/rss/search?q=%28%22SSC+recruitment%22+OR+%22UPSC+notification%22+OR+%22RRB+recruitment%22+OR+%22IBPS+recruitment%22+OR+%22CRPF+recruitment%22+OR+%22BSF+recruitment%22+OR+%22CISF+recruitment%22+OR+%22GATE+2027%22%29&hl=en-IN&gl=IN&ceid=IN:en',
    sector: 'government',
    defaultCategory: 'UPSC, SSC & State PSC',
  },
  {
    id: 'feed-remotive',
    name: 'Remotive (Live Tech & Remote Jobs)',
    type: 'json_remotive',
    url: 'https://remotive.com/api/remote-jobs?limit=25',
    sector: 'private',
    defaultCategory: 'IT & Software',
  },
  {
    id: 'feed-jobicy',
    name: 'Jobicy (Live Global Remote Jobs)',
    type: 'json_jobicy',
    url: 'https://jobicy.com/api/jobs?count=20',
    sector: 'private',
    defaultCategory: 'IT & Software',
  },
];

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Chandigarh', 'Puducherry',
];

function decodeHtml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#038;|&amp;/gi, '&')
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&#8217;|&#039;|&apos;/gi, "'")
    .replace(/&#8220;|&#8221;|&quot;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 127 ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDateToken(dayStr: string, monthStr: string, yearStr?: string): string {
  const day = dayStr.padStart(2, '0');
  const mon = MONTHS[monthStr.toLowerCase()];
  if (!mon) return '';
  let yr = yearStr || '';
  if (!yr) {
    const nowYear = new Date().getFullYear();
    const nowMon = new Date().getMonth() + 1;
    yr = Number(mon) < nowMon - 2 ? String(nowYear + 1) : String(nowYear);
  }
  const d = Number(day);
  if (d < 1 || d > 31) return '';
  return `${yr}-${mon}-${day}`;
}

function extractDates(text: string): { startDate: string; endDate: string } {
  let startDate = '';
  let endDate = '';

  const rangeMatch = text.match(
    /from\s+(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?\s+(?:to|till|until|-|–)\s+(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/i
  );
  if (rangeMatch) {
    const endYr = rangeMatch[6] || rangeMatch[3] || '';
    const startYr = rangeMatch[3] || endYr;
    startDate = parseDateToken(rangeMatch[1], rangeMatch[2], startYr);
    endDate = parseDateToken(rangeMatch[4], rangeMatch[5], endYr);
    return { startDate, endDate };
  }

  const endMatch = text.match(
    /(?:deadline(?:\s+is)?|last date(?:\s+is|\s+to apply)?|apply\s+before|closes?\s+on|till|until)\s*[:–-]?\s*(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s+(\d{4}))?/i
  );
  if (endMatch) {
    endDate = parseDateToken(endMatch[1], endMatch[2], endMatch[3]);
  }

  if (!endDate) {
    const numMatch = text.match(
      /(?:last date|deadline|apply before|closes?)\s*[:–-]?\s*(\d{2})[-/](\d{2})[-/](\d{4})/i
    );
    if (numMatch) {
      const dd = Number(numMatch[1]);
      const mm = Number(numMatch[2]);
      if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
        endDate = `${numMatch[3]}-${numMatch[2]}-${numMatch[1]}`;
      }
    }
  }
  return { startDate, endDate };
}

function detectNoticeType(text: string): 'new' | 'corrigendum' | 'extended' | 'postponed' | 'cancelled' {
  const t = text.toLowerCase();
  if (/\b(cancelled|canceled|withdrawn)\b/.test(t)) return 'cancelled';
  if (/\b(postponed|deferred|rescheduled)\b/.test(t)) return 'postponed';
  if (/\b(corrigendum|amendment|addendum|revised notice)\b/.test(t)) return 'corrigendum';
  if (/\b(last date extended|deadline extended|extended till|extension)\b/.test(t)) return 'extended';
  return 'new';
}

function extractOfficialUrl(text: string, fallbackUrl: string, category: string): { url: string; sourceIsOfficial: boolean } {
  const explicitGov = text.match(
    /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:gov\.in|nic\.in|ac\.in|edu\.in|res\.in|cdac\.in|org\.in))\b/gi
  );
  if (explicitGov) {
    const blocked = ['freejobalert.com', 'indgovtjobs.in', 'govtjobsdiary.com', 'blogger.com', 'google.com'];
    for (const candidate of explicitGov) {
      const cleaned = candidate.replace(/[.,;)]+$/, '').toLowerCase();
      if (blocked.some((b) => cleaned.includes(b))) continue;
      if (cleaned.length < 6) continue;
      const full = cleaned.startsWith('http') ? cleaned : `https://${cleaned}`;
      try {
        const u = new URL(full);
        if (/\.(gov\.in|nic\.in|ac\.in|edu\.in|res\.in|cdac\.in)$/i.test(u.hostname)) {
          return { url: u.toString(), sourceIsOfficial: true };
        }
      } catch {
        // continue
      }
    }
  }

  // Fallback mapping strictly to the verified parent official portal for Defence notices
  const t = text.toLowerCase();
  if (t.includes('joinindianarmy') || category === 'Indian Army & Agniveer') {
    if (/\b(territorial army)\b/.test(t)) return { url: 'https://www.jointerritorialarmy.gov.in/', sourceIsOfficial: true };
    if (/\b(agniveer|indian army|join indian army)\b/.test(t)) return { url: 'https://joinindianarmy.nic.in/', sourceIsOfficial: true };
  }
  if (category === 'Indian Navy') return { url: 'https://www.joinindiannavy.gov.in/', sourceIsOfficial: true };
  if (category === 'Air Force & Agniveervayu') {
    return {
      url: t.includes('afcat') ? 'https://afcat.cdac.in/AFCAT/' : 'https://agnipathvayu.cdac.in/',
      sourceIsOfficial: true,
    };
  }
  if (category === 'Indian Coast Guard') return { url: 'https://joinindiancoastguard.cdac.in/', sourceIsOfficial: true };

  return { url: fallbackUrl, sourceIsOfficial: false };
}

function extractVacancies(text: string): string {
  const m = text.match(/\b(\d{1,6})\s*(?:\+\s*)?(?:vacanc(?:y|ies)|posts?|openings?|seats?)\b/i);
  if (m) return m[1];
  const m2 = text.match(/\bfor\s+(\d{1,6})\s+[A-Z]/);
  if (m2) return m2[1];
  return '';
}

function extractOrganisation(title: string, desc: string, fallbackCat: string): string {
  const descMatch = desc.match(/^([^.]{3,95}?)\s+(?:has published|has invited|has released|invites applications|announced)/i);
  if (descMatch) return descMatch[1].trim().slice(0, 120);
  const titleMatch = title.match(/^([^–:|]{3,80}?)\s+(?:Recruitment|Notification|Vacancy|Jobs|Walk-?in|Apprentice)/i);
  if (titleMatch) return titleMatch[1].trim().slice(0, 120);
  return fallbackCat;
}

function detectSectorAndCategory(
  text: string,
  fallbackSector: 'government' | 'psu' | 'private'
): {
  sector: 'government' | 'psu' | 'private' | 'academic' | 'research';
  category: string;
  subCategory: string;
} {
  const t = text.toLowerCase();

  // Granular Defence & Agniveer detection FIRST!
  if (/\b(agniveervayu|agniveer vayu|air force|iaf|afcat)\b/.test(t)) {
    const sub = t.includes('agniveer') ? 'Agniveervayu' : t.includes('afcat') ? 'AFCAT' : 'Indian Air Force';
    return { sector: 'government', category: 'Air Force & Agniveervayu', subCategory: sub };
  }
  if (/\b(indian navy|joinindiannavy|navy agniveer|ssr|navy mr|sailor)\b/.test(t)) {
    const sub = t.includes('agniveer') ? 'Navy Agniveer SSR/MR' : 'Indian Navy';
    return { sector: 'government', category: 'Indian Navy', subCategory: sub };
  }
  if (/\b(coast guard|navik|yantrik|joinindiancoastguard)\b/.test(t)) {
    return { sector: 'government', category: 'Indian Coast Guard', subCategory: t.includes('navik') ? 'Navik' : t.includes('yantrik') ? 'Yantrik' : 'Coast Guard' };
  }
  if (/\b(territorial army)\b/.test(t)) {
    return { sector: 'government', category: 'Indian Army & Agniveer', subCategory: 'Territorial Army' };
  }
  if (/\b(indian army|army agniveer|agniveer gd|agniveer tech|agniveer clerk|store keeper|agniveer tradesmen|joinindianarmy|agnipath)\b/.test(t)) {
    let sub = 'Indian Army';
    if (/\b(gd|general duty)\b/.test(t)) sub = 'Agniveer GD';
    else if (/\b(technical|tech)\b/.test(t)) sub = 'Agniveer Technical';
    else if (/\b(clerk|store keeper|skt)\b/.test(t)) sub = 'Agniveer Clerk / SKT';
    else if (/\b(tradesmen|tradesman)\b/.test(t)) sub = 'Agniveer Tradesmen';
    else if (/\bagniveer\b/.test(t)) sub = 'Agniveer';
    return { sector: 'government', category: 'Indian Army & Agniveer', subCategory: sub };
  }
  if (/\b(capf|crpf|bsf|cisf|itbp|ssb|assam rifles|police|constable|sub.?inspector|si recruitment|nda|cds|drdo)\b/.test(t)) {
    const sub = t.includes('crpf') ? 'CRPF' : t.includes('bsf') ? 'BSF' : t.includes('cisf') ? 'CISF' : t.includes('itbp') ? 'ITBP' : t.includes('drdo') ? 'DRDO' : 'CAPF & Police';
    return { sector: 'government', category: 'CAPF & Police', subCategory: sub };
  }

  if (/\b(gate 202\d|gate exam|entrance exam|neet|jee|cuet|cat 202\d|ugc net)\b/.test(t)) {
    return { sector: 'academic', category: 'GATE & Entrance Exams', subCategory: 'Entrance Exam' };
  }
  if (/\b(railway|rrb|rrc|indian railways|metro)\b/.test(t)) return { sector: 'government', category: 'Railways & RRB', subCategory: 'Railways' };
  if (/\b(ibps|sbi|rbi|bank|nabard|lic|insurance)\b/.test(t)) return { sector: 'psu', category: 'Banking & Insurance', subCategory: 'Banking' };
  if (/\b(apprentice|nats|naps|iti)\b/.test(t)) return { sector: 'government', category: 'Apprenticeships (NATS/NAPS)', subCategory: 'Apprentice' };
  if (/\b(internship|intern\b)\b/.test(t)) return { sector: 'private', category: 'Internships', subCategory: 'Internship' };
  if (/\b(jrf|srf|fellowship|research|phd|scientist)\b/.test(t)) return { sector: 'research', category: 'Research, JRF, SRF & PhD', subCategory: 'Research' };
  if (/\b(professor|faculty|lecturer|teacher|registrar|university|college|school|iit|nit|aiims)\b/.test(t)) return { sector: 'academic', category: 'Teaching & Faculty', subCategory: 'Academic' };
  if (/\b(medical|doctor|nurse|ayush|hospital|pharmacist|health|mbbs)\b/.test(t)) return { sector: 'government', category: 'Healthcare & Education', subCategory: 'Healthcare' };
  if (/\b(nhpc|ntpc|bhel|ongc|iocl|gail|sail|bpcl|hpcl|bel|hal|psu|powergrid|coal india)\b/.test(t)) return { sector: 'psu', category: 'PSUs & Public Sector', subCategory: 'PSU' };
  if (/\b(upsc|ssc|psc|high court|court|collector|district|zilla parishad|municipal|corporation)\b/.test(t)) return { sector: 'government', category: 'UPSC, SSC & State PSC', subCategory: 'Civil / PSC' };
  return { sector: fallbackSector, category: fallbackSector === 'psu' ? 'PSUs & Public Sector' : 'Central Government', subCategory: '' };
}

function detectQualifications(text: string): string[] {
  const quals: string[] = [];
  const t = text.toLowerCase();
  if (/\b(8th|viii)\b/.test(t)) quals.push('8th Standard');
  if (/\b(10th|sslc|matric)\b/.test(t)) quals.push('10th Standard');
  if (/\b(12th|hsc|intermediate|\+2)\b/.test(t)) quals.push('12th Standard - Other');
  if (/\biti\b/.test(t)) quals.push('ITI / Trade Certificate');
  if (/\bdiploma|polytechnic\b/.test(t)) quals.push('Diploma / Polytechnic');
  if (/\b(b\.?tech|b\.?e\.?|engineering)\b/.test(t)) quals.push('BTech / BE');
  if (/\b(mbbs|medical officer|ayush|bams|bhms)\b/.test(t)) quals.push('MBBS');
  if (/\b(nursing|gnm|staff nurse)\b/.test(t)) quals.push('Nursing (BSc / GNM)');
  if (/\b(m\.?sc|msc)\b/.test(t)) quals.push('MSc');
  if (/\b(b\.?sc|bsc)\b/.test(t)) quals.push('BSc');
  if (/\b(mba|pgdm)\b/.test(t)) quals.push('MBA');
  if (/\b(mca)\b/.test(t)) quals.push('MCA');
  if (/\b(m\.?tech|m\.?e\.?)\b/.test(t)) quals.push('MTech / ME');
  if (/\b(phd|ph\.d)\b/.test(t)) quals.push('PhD / Research');
  if (/\b(b\.?ed)\b/.test(t)) quals.push('BEd');
  if (/\b(b\.?com|bcom)\b/.test(t)) quals.push('BCom');
  if (/\b(m\.?com|mcom)\b/.test(t)) quals.push('MCom');
  if (/\b(b\.?pharm|bpharm)\b/.test(t)) quals.push('BPharm');
  if (quals.length === 0) quals.push('Any Graduate');
  return [...new Set(quals)].slice(0, 5);
}

function detectStates(text: string): string[] {
  const found: string[] = [];
  for (const st of INDIAN_STATES) {
    const re = new RegExp(`\\b${st.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (re.test(text)) {
      found.push(st === 'Delhi' ? 'Delhi (NCT)' : st);
    }
  }
  return found.length > 0 ? found.slice(0, 3) : ['All India'];
}

function mapPrivateCategory(rawCat: string): string {
  const c = rawCat.toLowerCase();
  if (c.includes('software') || c.includes('dev') || c.includes('engineer')) return 'IT & Software';
  if (c.includes('data') || c.includes('ai') || c.includes('ml')) return 'AI, ML & Data Science';
  if (c.includes('devops') || c.includes('cloud') || c.includes('cyber') || c.includes('security')) return 'Cybersecurity & Cloud';
  if (c.includes('finance') || c.includes('hr') || c.includes('operations') || c.includes('marketing') || c.includes('sales') || c.includes('support')) {
    return 'Finance, HR & Operations';
  }
  return 'IT & Software';
}

function parseRssItems(xml: string): Array<{ title: string; link: string; desc: string; pubDate: string }> {
  const out: Array<{ title: string; link: string; desc: string; pubDate: string }> = [];
  const matches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const titleM = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkM = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descM = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    const pubM = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
    const title = titleM ? decodeHtml(titleM[1]) : '';
    const link = linkM ? decodeHtml(linkM[1]) : '';
    const desc = descM ? decodeHtml(descM[1]) : '';
    const pubDate = pubM ? decodeHtml(pubM[1]) : '';
    if (title && /^https?:\/\//i.test(link)) {
      out.push({ title, link, desc, pubDate });
    }
    if (out.length >= 25) break;
  }
  return out;
}

export interface LiveSyncResult {
  ranAt: string;
  feedsChecked: number;
  feedsSucceeded: number;
  inserted: number;
  updated: number;
  skippedExpired: number;
  errors: string[];
  summary: string;
}

let liveSyncRunning = false;

export async function syncAllLiveFeeds(options?: {
  notifyNew?: boolean;
  actor?: string;
}): Promise<LiveSyncResult> {
  const ranAt = new Date().toISOString();
  if (liveSyncRunning) {
    return {
      ranAt,
      feedsChecked: 0,
      feedsSucceeded: 0,
      inserted: 0,
      updated: 0,
      skippedExpired: 0,
      errors: [],
      summary: 'Live job sync is already running.',
    };
  }
  liveSyncRunning = true;
  const db = getDb();
  const istToday = getIstDateString();
  const isFirstSync = !getSetting('lastLiveFeedSyncAt', '');
  const notifyNew = options?.notifyNew ?? !isFirstSync;
  const actor = options?.actor ?? 'live-feed-sync';

  let feedsChecked = 0;
  let feedsSucceeded = 0;
  let inserted = 0;
  let updated = 0;
  let skippedExpired = 0;
  const errors: string[] = [];
  const newlyAddedTitles: Array<{ id: string; title: string; org: string; cat: string; subCat: string; url: string; states: string[]; noticeType: string }> = [];

  try {
    for (const feed of LIVE_REAL_FEEDS) {
      feedsChecked += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const resp = await fetch(feed.url, {
          headers: {
            'User-Agent': 'GovCareer/2.0 (Live Job Aggregator)',
            Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*',
          },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!resp.ok) {
          errors.push(`${feed.name}: HTTP ${resp.status}`);
          continue;
        }
        feedsSucceeded += 1;

        if (feed.type === 'rss_indian_govt') {
          const xml = await resp.text();
          const items = parseRssItems(xml);

          for (const item of items) {
            if (/^top \d+|^latest \d+/i.test(item.title)) continue;
            const combined = `${item.title} ${item.desc}`;
            const { startDate, endDate } = extractDates(combined);
            const noticeType = detectNoticeType(combined);

            // Skip past-deadline items unless it's a cancellation/postponement update
            if (endDate && endDate < istToday && noticeType === 'new') {
              skippedExpired += 1;
              continue;
            }

            const { sector, category, subCategory } = detectSectorAndCategory(combined, feed.sector);
            const org = extractOrganisation(item.title, item.desc, category);
            const vacanciesText = extractVacancies(combined);
            const { url: applyUrl, sourceIsOfficial } = extractOfficialUrl(combined, item.link, category);
            const qualifications = detectQualifications(combined);
            const states = detectStates(combined);

            const status =
              noticeType === 'cancelled'
                ? 'cancelled'
                : noticeType === 'postponed'
                ? 'postponed'
                : startDate && startDate > istToday
                ? 'upcoming'
                : 'published';

            const checksum = crypto
              .createHash('sha256')
              .update(item.link)
              .digest('hex')
              .slice(0, 24);
            const id = `live-${checksum.slice(0, 16)}`;

            const res = upsertOpportunityRecord(
              db,
              {
                id,
                title: item.title.slice(0, 220),
                organisation: org,
                sector,
                category,
                states,
                locationText: states.join(', '),
                workMode: 'onsite',
                qualifications,
                skills: subCategory ? [subCategory] : [],
                vacanciesText,
                applicationStartDate: startDate,
                applicationEndDate: endDate,
                summary: item.desc.slice(0, 900),
                sourceName: sourceIsOfficial ? `${feed.name.split(' ')[0]} · Official Portal` : feed.name,
                sourceUrl: item.link,
                notificationUrl: item.link,
                applicationUrl: applyUrl,
                checksum,
                status,
                isVerified: sourceIsOfficial,
                isTestData: false,
                lastCheckedAt: ranAt,
              },
              actor
            );

            // Store additive metadata columns safely
            db.prepare('UPDATE opportunities SET subCategory = ?, noticeType = ? WHERE id = ?').run(
              subCategory,
              noticeType,
              id
            );

            if (res.isNew) {
              inserted += 1;
              newlyAddedTitles.push({
                id,
                title: item.title,
                org,
                cat: category,
                subCat: subCategory,
                url: applyUrl,
                states,
                noticeType,
              });
            } else if (res.changedFields.length > 0) {
              updated += 1;
            }
          }
        } else if (feed.type === 'json_remotive') {
          const json = (await resp.json()) as { jobs?: Array<Record<string, unknown>> };
          const jobs = Array.isArray(json.jobs) ? json.jobs.slice(0, 18) : [];
          for (const j of jobs) {
            const title = String(j.title ?? '').trim();
            const company = String(j.company_name ?? '').trim();
            const url = String(j.url ?? '').trim();
            if (!title || !company || !/^https?:\/\//i.test(url)) continue;

            const loc = String(j.candidate_required_location ?? 'Remote / Worldwide').trim();
            const rawDesc = decodeHtml(String(j.description ?? '')).slice(0, 900);
            const cat = mapPrivateCategory(String(j.category ?? 'Software Development'));
            const tags = Array.isArray(j.tags) ? j.tags.map((t) => String(t)).slice(0, 6) : [];
            const salary = String(j.salary ?? '').trim();

            const checksum = crypto.createHash('sha256').update(`remotive|${j.id ?? url}`).digest('hex').slice(0, 24);
            const id = `rem-${checksum.slice(0, 16)}`;

            const res = upsertOpportunityRecord(
              db,
              {
                id,
                title: title.slice(0, 220),
                organisation: company.slice(0, 140),
                sector: 'private',
                category: cat,
                states: ['All India'],
                locationText: loc.slice(0, 120),
                workMode: 'remote',
                qualifications: ['Any Graduate', 'BTech / BE'],
                skills: tags,
                salaryText: salary.slice(0, 100),
                summary: rawDesc,
                sourceName: 'Remotive (Live Job API)',
                sourceUrl: url,
                notificationUrl: url,
                applicationUrl: url,
                checksum,
                status: 'published',
                isVerified: true,
                isTestData: false,
                lastCheckedAt: ranAt,
              },
              actor
            );

            if (res.isNew) {
              inserted += 1;
              newlyAddedTitles.push({ id, title, org: company, cat, subCat: '', url, states: ['All India'], noticeType: 'new' });
            } else if (res.changedFields.length > 0) {
              updated += 1;
            }
          }
        } else if (feed.type === 'json_jobicy') {
          const json = (await resp.json()) as { jobs?: Array<Record<string, unknown>> };
          const jobs = Array.isArray(json.jobs) ? json.jobs.slice(0, 15) : [];
          for (const j of jobs) {
            const title = String(j.jobTitle ?? '').trim();
            const company = String(j.companyName ?? '').trim();
            const url = String(j.url ?? '').trim();
            if (!title || !company || !/^https?:\/\//i.test(url)) continue;

            const loc = String(j.jobGeo ?? 'Remote').trim();
            const rawDesc = decodeHtml(String(j.jobExcerpt ?? j.jobDescription ?? '')).slice(0, 900);
            const cat = mapPrivateCategory(
              Array.isArray(j.jobIndustry) ? String(j.jobIndustry[0] ?? '') : String(j.jobIndustry ?? '')
            );
            const minSal = j.annualSalaryMin ? Number(j.annualSalaryMin) : 0;
            const maxSal = j.annualSalaryMax ? Number(j.annualSalaryMax) : 0;
            const cur = String(j.salaryCurrency ?? 'USD');
            const salaryText = minSal && maxSal ? `${cur} ${minSal.toLocaleString()} – ${maxSal.toLocaleString()}/yr` : '';

            const checksum = crypto.createHash('sha256').update(`jobicy|${j.id ?? url}`).digest('hex').slice(0, 24);
            const id = `jbc-${checksum.slice(0, 16)}`;

            const res = upsertOpportunityRecord(
              db,
              {
                id,
                title: title.slice(0, 220),
                organisation: company.slice(0, 140),
                sector: 'private',
                category: cat,
                states: ['All India'],
                locationText: loc.slice(0, 120),
                workMode: 'remote',
                qualifications: ['Any Graduate'],
                skills: [],
                salaryText,
                summary: rawDesc,
                sourceName: 'Jobicy (Live Job API)',
                sourceUrl: url,
                notificationUrl: url,
                applicationUrl: url,
                checksum,
                status: 'published',
                isVerified: true,
                isTestData: false,
                lastCheckedAt: ranAt,
              },
              actor
            );

            if (res.isNew) {
              inserted += 1;
              newlyAddedTitles.push({ id, title, org: company, cat, subCat: '', url, states: ['All India'], noticeType: 'new' });
            } else if (res.changedFields.length > 0) {
              updated += 1;
            }
          }
        }
      } catch (err) {
        clearTimeout(timer);
        errors.push(`${feed.name}: ${err instanceof Error ? err.message : 'fetch failed'}`);
      }
    }

    setSetting('lastLiveFeedSyncAt', ranAt);
    setSetting('lastLiveFeedInserted', String(inserted));

    writeAuditLog({
      actorUid: actor,
      actorEmail: 'sync@govcareer.local',
      actorRole: 'SUPER_ADMIN',
      action: 'LIVE_FEED_SYNC',
      targetType: 'feeds',
      targetId: 'all',
      summary: `Synced ${feedsSucceeded}/${feedsChecked} live feeds: ${inserted} new, ${updated} updated, ${skippedExpired} past-deadline skipped.`,
    });

    if (inserted > 0 || updated > 0) {
      broadcastEvent('opportunities_changed', { reason: 'live_feed_sync', inserted, updated });
    }

    // Priority mobile alerts for Indian Army / Agniveer + general new openings
    if (notifyNew && newlyAddedTitles.length > 0) {
      const defenceAlerts = newlyAddedTitles.filter((x) =>
        ['Indian Army & Agniveer', 'Indian Navy', 'Air Force & Agniveervayu', 'Indian Coast Guard'].includes(x.cat)
      );
      if (defenceAlerts.length > 0) {
        const d = defenceAlerts[0];
        void dispatchMobileAlert({
          title: `${d.subCat || d.cat}: ${d.title.slice(0, 62)}`,
          body: `${d.org} · Tap to view eligibility & official portal link.`,
          category: d.cat,
          opportunityId: d.id,
          officialUrl: d.url,
          states: d.states,
          topic: 'defence_agniveer',
        });
      }
      if (newlyAddedTitles.length <= 3) {
        for (const item of newlyAddedTitles) {
          void dispatchMobileAlert({
            title: item.noticeType !== 'new' ? `${item.noticeType.toUpperCase()}: ${item.title.slice(0, 64)}` : `New Job: ${item.title.slice(0, 72)}`,
            body: `${item.org} · Tap to view & apply on official site.`,
            category: item.cat,
            opportunityId: item.id,
            officialUrl: item.url,
            states: item.states,
          });
        }
      } else {
        const first = newlyAddedTitles[0];
        void dispatchMobileAlert({
          title: `${newlyAddedTitles.length} New Live Jobs Added`,
          body: `Latest: ${first.title.slice(0, 70)} (${first.org}) and ${newlyAddedTitles.length - 1} more openings.`,
          category: first.cat,
          opportunityId: first.id,
          officialUrl: first.url,
          states: first.states,
        });
      }
    }

    db.prepare(
      `INSERT INTO collection_runs (id, sourceId, sourceName, sourceUrl, triggerType, status, httpStatus, contentType, bytesFetched, contentHash, durationMs, retryCount, detectedDraftTitle, errorMessage, actorUid, createdAt)
       VALUES (?, 'live-feeds', 'Live Job Feeds Sync', 'multi-feed', 'scheduled', ?, 200, 'application/rss+json', ?, '', 0, 0, ?, ?, ?, ?)`
    ).run(
      makeId('run'),
      inserted > 0 ? 'success' : errors.length === feedsChecked ? 'failed' : 'unchanged',
      inserted + updated,
      newlyAddedTitles[0]?.title.slice(0, 180) ?? '',
      errors.join(' | ').slice(0, 380),
      actor,
      ranAt
    );

    const summary = `Synced ${feedsSucceeded}/${feedsChecked} live feeds · ${inserted} new live jobs · ${updated} updated · ${skippedExpired} expired skipped.`;
    broadcastEvent('scheduler_status', { lastLiveFeedSyncAt: ranAt, summary });
    return { ranAt, feedsChecked, feedsSucceeded, inserted, updated, skippedExpired, errors, summary };
  } finally {
    liveSyncRunning = false;
  }
}

export function isLiveSyncRunning(): boolean {
  return liveSyncRunning;
}
