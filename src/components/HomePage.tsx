import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Bookmark,
  BookmarkCheck,
  Building2,
  Calendar,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { EDUCATION_LEVELS, OPPORTUNITY_CATEGORIES } from '../data/taxonomy.ts';
import type { AppRoute, Opportunity } from '../types/govcareer.ts';

interface HomePageProps {
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
  onSelectOpportunity: (opp: Opportunity) => void;
}

function getDeadlineBadge(endDate?: string): { text: string; tone: string } | null {
  if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const today = new Date(`${todayStr}T00:00:00+05:30`);
  const end = new Date(`${endDate}T00:00:00+05:30`);
  const diff = Math.round((end.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  if (diff < 0) return null;
  if (diff === 0) return { text: 'Closes Today', tone: 'bg-rose-50 text-rose-800 border-rose-200' };
  if (diff === 1) return { text: '1 Day Left', tone: 'bg-rose-50 text-rose-800 border-rose-200' };
  if (diff <= 7) return { text: `${diff} Days Left`, tone: 'bg-amber-50 text-amber-800 border-amber-200' };
  return { text: `Due ${endDate}`, tone: 'bg-slate-100 text-slate-700 border-slate-200' };
}

export const HomePage: React.FC<HomePageProps> = ({ onNavigate, onSelectOpportunity }) => {
  const {
    opportunities,
    examCalendar,
    savedOpportunities,
    user,
    toggleSave,
    refreshPublicData,
    lastLiveSyncAt,
  } = useAuth();

  const [keyword, setKeyword] = useState('');
  const [qualification, setQualification] = useState('');
  const [sectorTab, setSectorTab] = useState<'all' | 'defence' | 'govt' | 'private' | 'closing'>('all');
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');

  const DEFENCE_CATS = ['Indian Army & Agniveer', 'Indian Navy', 'Air Force & Agniveervayu', 'Indian Coast Guard', 'CAPF & Police'];

  const liveJobs = useMemo(
    () =>
      opportunities.filter(
        (o) => !o.isTestData && ['published', 'upcoming', 'closing_soon', 'postponed'].includes(o.status)
      ),
    [opportunities]
  );

  const defenceCount = useMemo(
    () => liveJobs.filter((o) => DEFENCE_CATS.includes(o.category)).length,
    [liveJobs]
  );
  const govtCount = useMemo(
    () => liveJobs.filter((o) => ['government', 'psu', 'academic', 'research'].includes(o.sector)).length,
    [liveJobs]
  );
  const privateCount = useMemo(() => liveJobs.filter((o) => o.sector === 'private').length, [liveJobs]);
  const closingCount = useMemo(() => liveJobs.filter((o) => o.status === 'closing_soon').length, [liveJobs]);

  const displayedJobs = useMemo(() => {
    let list = liveJobs;
    if (sectorTab === 'defence') {
      list = list.filter((o) => DEFENCE_CATS.includes(o.category));
    } else if (sectorTab === 'govt') {
      list = list.filter((o) => ['government', 'psu', 'academic', 'research'].includes(o.sector));
    } else if (sectorTab === 'private') {
      list = list.filter((o) => o.sector === 'private');
    } else if (sectorTab === 'closing') {
      list = list.filter((o) => o.status === 'closing_soon');
    }
    return list.slice(0, 12);
  }, [liveJobs, sectorTab]);

  const savedSet = new Set(savedOpportunities.map((s) => s.opportunityId));

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigate('explore', { q: keyword.trim(), qual: qualification });
  };

  const handleLiveRefresh = async () => {
    setSyncing(true);
    setSyncNote('');
    try {
      const resp = await fetch('/api/live-sync', { method: 'POST' });
      const data = (await resp.json()) as { summary?: string };
      setSyncNote(data.summary || 'Synced latest live jobs.');
      await refreshPublicData();
    } catch {
      setSyncNote('Could not refresh live feeds right now.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="bg-slate-50">
      {/* ── HERO: Clean Startup Search & Real Live Counts ─────────────────── */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-8">
          <div className="max-w-3xl space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Real-time live jobs · Expired vacancies auto-removed
            </div>

            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-[-0.035em] text-slate-950 leading-[1.08]">
              Every Live Job & Govt Notification. One Place.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
              Discover current Indian government, PSU, banking, railway, and private-sector openings synced automatically. Apply directly on official websites — finished jobs disappear automatically.
            </p>
          </div>

          <form
            onSubmit={handleSearch}
            className="max-w-4xl bg-white border border-slate-300 rounded-2xl p-2 shadow-[0_6px_24px_rgba(15,23,42,0.06)] grid grid-cols-1 sm:grid-cols-12 gap-2"
          >
            <div className="sm:col-span-6 flex items-center gap-2.5 px-3 py-2">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Search role, exam, PSU, company, state…"
                className="w-full text-sm text-slate-950 placeholder:text-slate-400 focus:outline-none bg-transparent"
              />
            </div>
            <div className="sm:col-span-4 border-t sm:border-t-0 sm:border-l border-slate-200 px-3 py-2 flex items-center">
              <select
                value={qualification}
                onChange={(e) => setQualification(e.target.value)}
                className="w-full text-sm text-slate-700 bg-transparent focus:outline-none cursor-pointer"
              >
                <option value="">All Qualifications</option>
                {EDUCATION_LEVELS.map((q) => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="sm:col-span-2 min-h-[44px] bg-slate-950 text-white text-sm font-semibold rounded-xl hover:bg-indigo-900 transition-colors cursor-pointer"
            >
              Search
            </button>
          </form>

          {/* Real Live Metrics from SQLite */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 max-w-4xl pt-2">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <div className="font-display text-2xl font-bold text-slate-950 tabular-nums">{liveJobs.length}</div>
              <div className="text-xs text-slate-600">Live Open Jobs</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <div className="font-display text-2xl font-bold text-indigo-900 tabular-nums">{govtCount}</div>
              <div className="text-xs text-slate-600">Govt, PSU & Academic</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <div className="font-display text-2xl font-bold text-sky-900 tabular-nums">{privateCount}</div>
              <div className="text-xs text-slate-600">Private & Remote</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <div className="font-display text-2xl font-bold text-amber-700 tabular-nums">{closingCount}</div>
              <div className="text-xs text-slate-600">Closing Soon</div>
            </div>
          </div>
        </div>
      </section>

      {/* ── LIVE JOBS FEED ────────────────────────────────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all' as const, label: `All Live (${liveJobs.length})` },
              { id: 'defence' as const, label: `Defence & Agniveer (${defenceCount})` },
              { id: 'govt' as const, label: `Govt & PSU (${govtCount})` },
              { id: 'private' as const, label: `Private & Remote (${privateCount})` },
              { id: 'closing' as const, label: `Closing Soon (${closingCount})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSectorTab(t.id)}
                className={`px-4 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer ${
                  sectorTab === t.id
                    ? 'bg-slate-950 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            {lastLiveSyncAt && <span>Updated {lastLiveSyncAt}</span>}
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleLiveRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-indigo-800 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync Live Feed'}
            </button>
          </div>
        </div>

        {syncNote && (
          <div className="px-4 py-2.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-950 font-medium">
            {syncNote}
          </div>
        )}

        {displayedJobs.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
            <p className="font-display text-lg font-semibold text-slate-900">
              {liveJobs.length === 0 ? 'Syncing live real-world jobs…' : 'No jobs in this filter right now.'}
            </p>
            <p className="text-sm text-slate-500">
              Click <strong>Sync Live Feed</strong> to fetch the latest government and private openings immediately.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedJobs.map((opp) => {
              const badge = getDeadlineBadge(opp.applicationEndDate);
              const isSaved = savedSet.has(opp.id);
              return (
                <article
                  key={opp.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-indigo-300 hover:shadow-md transition-all"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-semibold text-indigo-800 bg-indigo-50 px-2.5 py-0.5 rounded-full">
                          {opp.subCategory || opp.category}
                        </span>
                        {opp.noticeType && opp.noticeType !== 'new' && (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                            {opp.noticeType}
                          </span>
                        )}
                      </div>
                      {badge ? (
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${badge.tone}`}>
                          {badge.text}
                        </span>
                      ) : opp.isVerified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <ShieldCheck className="w-3.5 h-3.5" /> Official
                        </span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectOpportunity(opp)}
                      className="text-left block w-full group cursor-pointer"
                    >
                      <h3 className="font-display text-[16px] font-bold text-slate-950 leading-snug group-hover:text-indigo-800 transition-colors line-clamp-2">
                        {opp.title}
                      </h3>
                    </button>

                    <div className="space-y-1 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate font-medium text-slate-800">{opp.organisation}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {opp.locationText || opp.states?.join(', ') || 'All India'}
                          {opp.vacanciesText ? ` · ${opp.vacanciesText} posts` : ''}
                        </span>
                      </div>
                      {opp.salaryText && (
                        <div className="font-mono text-[11px] text-emerald-800 font-medium">{opp.salaryText}</div>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <a
                      href={opp.applicationUrl || opp.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-950 text-white rounded-lg hover:bg-indigo-900 transition-colors"
                    >
                      Apply Official <ExternalLink className="w-3 h-3" />
                    </a>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => (user ? void toggleSave(opp) : onNavigate('auth'))}
                        aria-label={isSaved ? 'Remove bookmark' : 'Save job'}
                        className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        {isSaved ? <BookmarkCheck className="w-4 h-4 text-indigo-800" /> : <Bookmark className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectOpportunity(opp)}
                        className="px-2.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 rounded-lg cursor-pointer"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-white border border-slate-300 text-slate-900 rounded-xl hover:border-indigo-700 hover:text-indigo-900 cursor-pointer"
          >
            Browse All {liveJobs.length} Live Opportunities <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* ── MOBILE ALERTS BANNER ──────────────────────────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 text-white rounded-3xl p-7 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
              <Bell className="w-4 h-4" /> Instant Phone Notifications
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Never miss a last date again.
            </h2>
            <p className="text-sm text-slate-300">
              Install GovCareer on Android or iPhone and receive push alerts when new government or tech jobs open or deadlines are closing soon.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('download-app')}
              className="px-5 py-3 text-sm font-semibold bg-sky-400 text-slate-950 rounded-xl hover:bg-sky-300 cursor-pointer"
            >
              Get Mobile Alerts
            </button>
            <button
              type="button"
              onClick={() => onNavigate('eligibility')}
              className="px-5 py-3 text-sm font-semibold bg-white/10 border border-white/20 text-white rounded-xl hover:bg-white/20 cursor-pointer"
            >
              Check Eligibility
            </button>
          </div>
        </div>
      </section>

      {/* ── BROWSE BY CATEGORY & UPCOMING EXAMS ──────────────────────────── */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="font-display text-2xl font-bold text-slate-950">Browse by Category</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {OPPORTUNITY_CATEGORIES.slice(0, 12).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onNavigate('explore', { cat: cat.label })}
                className="text-left bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs font-semibold text-slate-800 hover:border-indigo-400 hover:text-indigo-900 cursor-pointer transition-colors"
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold text-slate-950">Exam Calendar</h2>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              className="text-xs font-semibold text-indigo-800 hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {examCalendar.slice(0, 4).map((exam) => (
              <a
                key={exam.id}
                href={exam.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-950 truncate">{exam.examName}</div>
                  <div className="text-xs text-slate-500">{exam.conductingBody}</div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-mono text-indigo-800 shrink-0">
                  <Calendar className="w-3.5 h-3.5" /> {exam.expectedDate}
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
