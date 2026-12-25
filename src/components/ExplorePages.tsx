import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Flag,
  HelpCircle,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  EDUCATION_LEVELS,
  INDIAN_STATES_AND_UTS,
  OPPORTUNITY_CATEGORIES,
  PREPARATION_RESOURCES,
} from '../data/taxonomy.ts';
import { evaluateEligibility } from '../lib/eligibilityEngine.ts';
import { submitLinkReport, upsertApplicationTrack } from '../lib/dataService.ts';
import type { AppRoute, Opportunity } from '../types/govcareer.ts';

interface ExploreProps {
  initialFilters?: Record<string, string>;
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
  onSelectOpportunity: (opp: Opportunity) => void;
}

export const ExplorePage: React.FC<ExploreProps> = ({
  initialFilters,
  onNavigate,
  onSelectOpportunity,
}) => {
  const { opportunities, savedOpportunities, user, toggleSave, profile } = useAuth();
  const [keyword, setKeyword] = useState(initialFilters?.q ?? '');
  const [sector, setSector] = useState(initialFilters?.sector ?? '');
  const [category, setCategory] = useState(initialFilters?.cat ?? '');
  const [qual, setQual] = useState(initialFilters?.qual ?? '');
  const [stateFilter, setStateFilter] = useState(initialFilters?.state ?? '');
  const [workMode, setWorkMode] = useState('');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return opportunities.filter((o) => {
      if (o.isTestData) return false;
      if (sector && o.sector !== sector) return false;
      if (category && o.category.toLowerCase() !== category.toLowerCase()) return false;
      if (workMode && o.workMode !== workMode) return false;
      if (qual && !(o.qualifications ?? []).some((item) => item.toLowerCase().includes(qual.toLowerCase()))) return false;
      if (stateFilter && stateFilter !== 'All India') {
        const list = o.states ?? [];
        if (!list.includes('All India') && !list.some((s) => s.toLowerCase() === stateFilter.toLowerCase())) {
          return false;
        }
      }
      if (q) {
        const hay = `${o.title} ${o.organisation} ${o.department ?? ''} ${o.category} ${(o.skills ?? []).join(' ')} ${(o.qualifications ?? []).join(' ')} ${o.locationText ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [opportunities, keyword, sector, category, qual, stateFilter, workMode]);

  const savedSet = new Set(savedOpportunities.map((s) => s.opportunityId));

  const resetFilters = () => {
    setKeyword('');
    setSector('');
    setCategory('');
    setQual('');
    setStateFilter('');
    setWorkMode('');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
            Explore Opportunities
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Search verified Indian government, PSU, private, GATE, internship, apprenticeship, and research records.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              viewMode === 'cards' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              viewMode === 'table' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Table
          </button>
        </div>
      </div>

      {/* Filters Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-lg lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Search title, org, skill, or exam..."
              className="w-full text-sm focus:outline-none"
            />
          </div>
          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            aria-label="Sector filter"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All sectors</option>
            <option value="government">Government</option>
            <option value="psu">PSU</option>
            <option value="private">Private</option>
            <option value="academic">Academic & Exams</option>
            <option value="research">Research</option>
          </select>
          <select
            value={qual}
            onChange={(e) => setQual(e.target.value)}
            aria-label="Qualification filter"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All qualifications</option>
            {EDUCATION_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            aria-label="State filter"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All States & UTs</option>
            {INDIAN_STATES_AND_UTS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Category filter"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50"
            >
              <option value="">All categories</option>
              {OPPORTUNITY_CATEGORIES.map((c) => (
                <option key={c.id} value={c.label}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value)}
              aria-label="Work mode filter"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50"
            >
              <option value="">Any work mode</option>
              <option value="onsite">On-site</option>
              <option value="hybrid">Hybrid</option>
              <option value="remote">Remote / WFH</option>
            </select>
          </div>
          <div className="flex items-center gap-4">
            <span className="font-mono tabular-nums text-slate-500">
              {filtered.length} result{filtered.length === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="text-indigo-800 font-medium hover:underline cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="font-display text-lg font-semibold text-slate-950">No matching published listings yet</h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            GovCareer never fills empty search results with invented vacancies. Adjust your filters, explore official portals directly under States & UTs, or check back after moderators verify new notifications.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Clear filters
            </button>
            <button
              type="button"
              onClick={() => onNavigate('states')}
              className="px-4 py-2 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
            >
              Open official portals
            </button>
          </div>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((opp) => {
            const elig = profile ? evaluateEligibility(profile, opp) : null;
            const isSaved = savedSet.has(opp.id);
            return (
              <div
                key={opp.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-indigo-300 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs text-slate-500">
                      {opp.category} · {opp.isVerified ? 'Official Source' : opp.status.replace('_', ' ')}
                    </div>
                    {user && (
                      <button
                        type="button"
                        aria-label={isSaved ? 'Remove bookmark' : 'Save opportunity'}
                        onClick={() => void toggleSave(opp)}
                        className="text-slate-400 hover:text-indigo-800 cursor-pointer"
                      >
                        {isSaved ? <BookmarkCheck className="w-4 h-4 text-indigo-800" /> : <Bookmark className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectOpportunity(opp)}
                    className="text-left font-display text-base font-semibold text-slate-950 hover:text-indigo-800 transition-colors leading-snug cursor-pointer"
                  >
                    {opp.title}
                  </button>
                  <p className="text-sm text-slate-600">{opp.organisation}</p>
                  <p className="text-xs text-slate-500">
                    {(opp.qualifications ?? []).slice(0, 3).join(', ') || 'See official notification'}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  {elig && (
                    <div className="text-xs font-medium text-slate-700">
                      Match:{' '}
                      <span
                        className={
                          elig.overallStatus === 'eligible'
                            ? 'text-emerald-700'
                            : elig.overallStatus === 'not_eligible'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }
                      >
                        {elig.overallStatus.replace('_', ' ')}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="truncate">{opp.locationText || 'All India'}</span>
                    <span className="font-mono tabular-nums shrink-0 ml-2">
                      {opp.applicationEndDate ? `Ends ${opp.applicationEndDate}` : 'Check portal'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Opportunity</th>
                  <th className="px-4 py-3 font-medium">Organisation</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium text-right">Last Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((opp) => (
                  <tr key={opp.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectOpportunity(opp)}
                        className="font-medium text-slate-950 hover:text-indigo-800 cursor-pointer text-left"
                      >
                        {opp.title}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{opp.organisation}</td>
                    <td className="px-4 py-3 text-slate-600">{opp.category}</td>
                    <td className="px-4 py-3 text-slate-600">{opp.locationText || 'All India'}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                      {opp.applicationEndDate || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden space-y-3">
            {filtered.map((opp) => (
              <button
                key={opp.id}
                type="button"
                onClick={() => onSelectOpportunity(opp)}
                className="w-full text-left bg-white border border-slate-200 rounded-xl p-4 space-y-1.5 cursor-pointer"
              >
                <div className="text-xs text-slate-500">{opp.category} · {opp.locationText || 'All India'}</div>
                <div className="font-semibold text-sm text-slate-950">{opp.title}</div>
                <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                  <span className="truncate">{opp.organisation}</span>
                  <span className="font-mono tabular-nums shrink-0 ml-2">{opp.applicationEndDate || '—'}</span>
                </div>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ── Opportunity Detail Page ──────────────────────────────────────────────────
interface OpportunityDetailProps {
  opportunity: Opportunity;
  onBack: () => void;
  onNavigate: (route: AppRoute) => void;
}

export const OpportunityDetailPage: React.FC<OpportunityDetailProps> = ({
  opportunity: opp,
  onBack,
  onNavigate,
}) => {
  const { user, profile, savedOpportunities, toggleSave, refreshUserData } = useAuth();
  const [trackingMessage, setTrackingMessage] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'broken_link' | 'wrong_portal' | 'expired_listing' | 'misleading_info' | 'duplicate'>('broken_link');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSent, setReportSent] = useState(false);

  const isSaved = savedOpportunities.some((s) => s.opportunityId === opp.id);
  const eligibility = evaluateEligibility(profile, opp);
  const canShowApplyButton = Boolean(
    (opp.applicationUrl && /^https?:\/\//i.test(opp.applicationUrl)) ||
      (opp.sourceUrl && /^https?:\/\//i.test(opp.sourceUrl))
  );

  const handleTrack = async (status: 'interested' | 'applied_externally') => {
    if (!user) {
      onNavigate('auth');
      return;
    }
    await upsertApplicationTrack(user.uid, {
      opportunityId: opp.id,
      opportunityTitle: opp.title,
      organisation: opp.organisation,
      applicationUrl: opp.applicationUrl,
      status,
      appliedDate: status === 'applied_externally' ? new Date().toISOString().slice(0, 10) : '',
      nextDeadline: opp.applicationEndDate ?? '',
    });
    await refreshUserData();
    setTrackingMessage(
      status === 'applied_externally'
        ? 'Recorded in your tracker as applied externally on the official portal.'
        : 'Added to your application tracker.'
    );
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onNavigate('auth');
      return;
    }
    await submitLinkReport({
      opportunityId: opp.id,
      opportunityTitle: opp.title,
      reportedUrl: opp.applicationUrl || opp.sourceUrl,
      reason: reportReason,
      details: reportDetails,
      reporterId: user.uid,
    });
    setReportSent(true);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-950 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to opportunities
      </button>

      {opp.status === 'cancelled' && (
        <div className="px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-900">
          <strong>CANCELLED:</strong> {opp.cancellationReason || 'This recruitment notice has been marked cancelled. Confirm on the official portal.'}
        </div>
      )}

      {opp.status === 'postponed' && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900">
          <strong>POSTPONED:</strong> {opp.postponedNote || 'Revised dates awaited. Monitor the official portal linked below.'}
        </div>
      )}

      {opp.status === 'expired' && (
        <div className="px-4 py-3 bg-slate-100 border border-slate-300 rounded-xl text-sm text-slate-800">
          <strong>EXPIRED / CLOSED:</strong> The application deadline for this notice has passed.
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 border-b border-slate-200 pb-6">
          <div className="space-y-2">
            <div className="text-xs text-slate-500">
              {opp.sector.toUpperCase()} · {opp.category} ·{' '}
              {opp.isVerified ? 'Official source' : 'Live feed'}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              {opp.title}
            </h1>
            <p className="text-base text-slate-700">
              {opp.organisation}
              {opp.department ? ` — ${opp.department}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            {canShowApplyButton ? (
              <a
                href={opp.applicationUrl || opp.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 transition-colors"
              >
                {opp.isVerified ? 'Apply on Official Site' : 'Open Official Notice'}
                <ExternalLink className="w-4 h-4" />
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => (user ? void toggleSave(opp) : onNavigate('auth'))}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              {isSaved ? <BookmarkCheck className="w-4 h-4 text-indigo-800" /> : <Bookmark className="w-4 h-4" />}
              {isSaved ? 'Saved' : 'Save'}
            </button>
            {(opp.applicationEndDate || opp.examDate) && (
              <a
                href={`/api/opportunities/${encodeURIComponent(opp.id)}/calendar.ics`}
                download
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                title="Download reminder for Google / Apple / Android Calendar"
              >
                <Calendar className="w-4 h-4 text-indigo-800" />
                Remind Me (.ics)
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                const shareUrl = `${window.location.origin}/?opportunity=${encodeURIComponent(opp.id)}`;
                navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                setTrackingMessage('Direct job link copied! Share it on WhatsApp or Telegram.');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Share
            </button>
          </div>
        </div>

        {/* Key Metadata Grid */}
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-5 text-sm">
          <div>
            <dt className="text-xs text-slate-500 mb-1">Location</dt>
            <dd className="font-medium text-slate-900">{opp.locationText || opp.states?.join(', ') || 'All India'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500 mb-1">Application End</dt>
            <dd className="font-mono font-medium text-slate-900 tabular-nums">{opp.applicationEndDate || 'Check portal'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500 mb-1">Vacancies</dt>
            <dd className="font-mono font-medium text-slate-900 tabular-nums">{opp.vacanciesText || 'See notification'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500 mb-1">Pay / Stipend</dt>
            <dd className="font-medium text-slate-900">{opp.salaryText || 'Not published'}</dd>
          </div>
        </dl>

        {opp.summary && (
          <div className="space-y-2 pt-2">
            <h2 className="font-display text-lg font-semibold text-slate-950">Summary</h2>
            <p className="text-sm text-slate-700 leading-relaxed">{opp.summary}</p>
          </div>
        )}

        {/* Source Verification Provenance */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-indigo-800" />
              Source Verification Provenance
            </span>
            <button
              type="button"
              onClick={() => setReportOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-rose-700 font-medium cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              Report incorrect link
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-2 pt-1">
            <div>Source name: <strong className="text-slate-900">{opp.sourceName}</strong></div>
            <div>Last checked: <span className="font-mono tabular-nums">{opp.lastCheckedAt || '—'}</span></div>
            <div className="truncate">
              Original notification:{' '}
              <a
                href={opp.notificationUrl || opp.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-700 hover:underline break-all"
              >
                {opp.notificationUrl || opp.sourceUrl}
              </a>
            </div>
            <div>Note: GovCareer does not accept direct applications on this website.</div>
          </div>
          {opp.sourceHistory && opp.sourceHistory.length > 0 && (
            <div className="pt-3 mt-2 border-t border-slate-200 space-y-1.5">
              <div className="font-semibold text-slate-800">Source & Verification History</div>
              <ul className="space-y-1">
                {opp.sourceHistory.slice(0, 6).map((h, i) => (
                  <li key={`${h.at}-${i}`} className="flex flex-wrap gap-x-2 text-[11px] text-slate-600">
                    <span className="font-mono tabular-nums text-slate-500">{h.at}</span>
                    <span className="font-medium text-slate-800">{h.action}</span>
                    {h.note && <span>— {h.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Report Incorrect Link Inline Form */}
        {reportOpen && (
          <div className="border border-slate-200 rounded-xl p-4 bg-white">
            {reportSent ? (
              <p className="text-sm text-emerald-700 font-medium">
                Report submitted to moderation queue. Thank you for helping keep links accurate.
              </p>
            ) : (
              <form onSubmit={handleReportSubmit} className="space-y-3">
                <div className="text-sm font-semibold text-slate-900">Report incorrect or broken link</div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <select
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="broken_link">Broken / 404 link</option>
                    <option value="wrong_portal">Wrong portal URL</option>
                    <option value="expired_listing">Opportunity expired or cancelled</option>
                    <option value="misleading_info">Incorrect date or details</option>
                    <option value="duplicate">Duplicate record</option>
                  </select>
                  <input
                    type="text"
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    placeholder="Optional details for moderators"
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer"
                  >
                    Submit report
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Deterministic Eligibility Pre-Check */}
        <div className="space-y-4 pt-2 border-t border-slate-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-slate-950">
              Deterministic Eligibility Evaluation
            </h2>
            <span
              className={`text-xs font-semibold ${
                eligibility.overallStatus === 'eligible'
                  ? 'text-emerald-700'
                  : eligibility.overallStatus === 'not_eligible'
                  ? 'text-rose-700'
                  : eligibility.overallStatus === 'future_eligibility'
                  ? 'text-sky-700'
                  : 'text-amber-700'
              }`}
            >
              Status: {eligibility.overallStatus.replace(/_/g, ' ').toUpperCase()}
            </span>
          </div>
          <p className="text-sm text-slate-600">{eligibility.summary}</p>
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {eligibility.checks.map((check) => (
              <li key={check.label} className="px-4 py-3 flex items-start gap-3 text-sm">
                {check.status === 'pass' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : check.status === 'fail' ? (
                  <XCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                ) : check.status === 'future' ? (
                  <AlertTriangle className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                ) : (
                  <HelpCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-medium text-slate-900">{check.label}</div>
                  <div className="text-xs text-slate-600">{check.detail}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">{eligibility.disclaimer}</p>
        </div>

        {/* Tracker Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleTrack('interested')}
              className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Track as Interested
            </button>
            <button
              type="button"
              onClick={() => void handleTrack('applied_externally')}
              className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              I Applied on Official Site
            </button>
          </div>
          {trackingMessage && <span className="text-xs text-emerald-700 font-medium">{trackingMessage}</span>}
        </div>
      </div>
    </div>
  );
};

// ── Qualifications Directory Page ────────────────────────────────────────────
export const QualificationsPage: React.FC<{
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
}> = ({ onNavigate }) => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
    <div className="space-y-2 border-b border-slate-200 pb-6">
      <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
        Jobs & Opportunities by Qualification
      </h1>
      <p className="text-sm text-slate-600 max-w-2xl">
        GovCareer supports every educational pathway in India — from 8th standard and ITI trades to commerce, medicine, teaching, engineering, and doctoral research.
      </p>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {EDUCATION_LEVELS.map((qual) => (
        <button
          key={qual}
          type="button"
          onClick={() => onNavigate('explore', { qual })}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-indigo-400 transition-colors cursor-pointer"
        >
          <div className="font-medium text-sm text-slate-950">{qual}</div>
          <div className="text-xs text-indigo-800 mt-1">Browse opportunities →</div>
        </button>
      ))}
    </div>
  </div>
);

// ── States & UTs Official Portals Page ───────────────────────────────────────
export const StatesPage: React.FC<{
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
}> = ({ onNavigate }) => {
  const { sources } = useAuth();
  const [regionFilter, setRegionFilter] = useState('');

  const filteredSources = sources.filter((s) =>
    !regionFilter || (s.state || 'All India').toLowerCase() === regionFilter.toLowerCase()
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="space-y-2 border-b border-slate-200 pb-6">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
          States, Union Territories & Official Portals
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          All 28 States, 8 Union Territories, and verified central recruitment portals in one structured registry.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setRegionFilter('')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
            !regionFilter ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          All portals
        </button>
        {['All India', 'Andhra Pradesh', 'Karnataka', 'Maharashtra', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh'].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setRegionFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
              regionFilter === st ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {st}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredSources.map((src) => (
          <div key={src.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs text-slate-500">
                {src.state || 'All India'} · {src.category}
              </div>
              <h2 className="font-display text-base font-semibold text-slate-950">{src.name}</h2>
              <p className="text-xs text-slate-600">{src.organisation}</p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('explore', { state: src.state || 'All India' })}
                className="text-slate-600 hover:text-slate-950 cursor-pointer"
              >
                Filter jobs
              </button>
              <a
                href={src.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-indigo-800 hover:underline"
              >
                Official portal
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="font-display text-lg font-semibold text-slate-950">All 28 States & 8 Union Territories</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
          {INDIAN_STATES_AND_UTS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onNavigate('explore', { state: st })}
              className="text-left px-3 py-2 rounded-lg bg-slate-50 text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 cursor-pointer truncate"
            >
              {st}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// ── Exam Calendar & GATE Page ────────────────────────────────────────────────
export const ExamsPage: React.FC = () => {
  const { examCalendar } = useAuth();
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="space-y-2 border-b border-slate-200 pb-6">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950 flex items-center gap-2.5">
          <Calendar className="w-7 h-7 text-indigo-800" />
          Exam & GATE Calendar
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          Reference annual examination cycles across UPSC, SSC, IBPS, GATE, and CUET. Always confirm exact notification and exam dates on the linked official portal.
        </p>
      </div>

      <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="px-5 py-3.5 font-medium">Examination</th>
              <th className="px-5 py-3.5 font-medium">Conducting Body</th>
              <th className="px-5 py-3.5 font-medium">Cycle / Stage</th>
              <th className="px-5 py-3.5 font-medium">Schedule Status</th>
              <th className="px-5 py-3.5 font-medium text-right">Official Portal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {examCalendar.map((ex) => (
              <tr key={ex.id} className="hover:bg-slate-50">
                <td className="px-5 py-4 font-medium text-slate-950">{ex.examName}</td>
                <td className="px-5 py-4 text-slate-600">{ex.conductingBody}</td>
                <td className="px-5 py-4 text-slate-600">{ex.stage || ex.category}</td>
                <td className="px-5 py-4 text-xs text-slate-600">
                  {ex.isConfirmed ? 'Confirmed' : ex.expectedDate}
                </td>
                <td className="px-5 py-4 text-right whitespace-nowrap">
                  <a
                    href={ex.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-800 font-medium hover:underline"
                  >
                    Visit
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="md:hidden space-y-3">
        {examCalendar.map((ex) => (
          <div key={ex.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="font-semibold text-sm text-slate-950">{ex.examName}</div>
            <div className="text-xs text-slate-600">{ex.conductingBody} · {ex.stage || ex.category}</div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <span className="text-slate-500">{ex.isConfirmed ? 'Confirmed' : ex.expectedDate}</span>
              <a
                href={ex.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-indigo-800 font-semibold hover:underline"
              >
                Official portal <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ── Standalone Deterministic Eligibility Checker Page ────────────────────────
export const EligibilityPage: React.FC<{
  onNavigate: (route: AppRoute) => void;
}> = ({ onNavigate }) => {
  const { opportunities, profile, user } = useAuth();
  const [selectedOppId, setSelectedOppId] = useState(opportunities[0]?.id ?? '');
  const selectedOpp = opportunities.find((o) => o.id === selectedOppId) ?? opportunities[0] ?? null;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="space-y-2 border-b border-slate-200 pb-6">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
          Deterministic Eligibility Checker
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          Rule-based evaluation of your saved education, stream, marks/CGPA, age, experience, skills, and exam scores against mandatory AND/OR opportunity conditions.
        </p>
      </div>

      {!user && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-sm text-slate-700">
            Sign in and save your education history to run personalised eligibility checks across every listing.
          </div>
          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="px-4 py-2 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 whitespace-nowrap cursor-pointer"
          >
            Sign in to check
          </button>
        </div>
      )}

      {opportunities.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <p className="text-sm text-slate-700 font-medium">No opportunities available in the catalog yet.</p>
          <p className="text-xs text-slate-500">
            Live jobs sync automatically every 15 minutes. Check back shortly or refresh the feed from the home page.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div>
            <label htmlFor="elig-opp" className="block text-sm font-medium text-slate-800 mb-2">
              Select an opportunity to evaluate
            </label>
            <select
              id="elig-opp"
              value={selectedOpp?.id ?? ''}
              onChange={(e) => setSelectedOppId(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {opportunities.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title} — {o.organisation}
                </option>
              ))}
            </select>
          </div>

          {selectedOpp && (() => {
            const res = evaluateEligibility(profile, selectedOpp);
            return (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs text-slate-500">Evaluation outcome</div>
                    <div className="font-display text-lg font-bold text-slate-950 capitalize">
                      {res.overallStatus.replace(/_/g, ' ')}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">{res.summary}</p>
                  </div>
                  {user && (
                    <button
                      type="button"
                      onClick={() => onNavigate('profile')}
                      className="text-xs font-medium text-indigo-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Edit profile
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {res.checks.map((c) => (
                    <div key={c.label} className="px-4 py-3 flex items-start gap-3 text-sm">
                      {c.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      ) : c.status === 'fail' ? (
                        <XCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                      ) : (
                        <HelpCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-medium text-slate-900">{c.label}</div>
                        <div className="text-xs text-slate-600">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-slate-500">{res.disclaimer}</p>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};

// ── Preparation Resources Page ───────────────────────────────────────────────
export const ResourcesPage: React.FC = () => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
    <div className="space-y-2 border-b border-slate-200 pb-6">
      <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
        Preparation Resources
      </h1>
      <p className="text-sm text-slate-600 max-w-2xl">
        Authentic, free official Indian learning platforms, previous question paper archives, and skill-development hubs.
      </p>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {PREPARATION_RESOURCES.map((res) => (
        <a
          key={res.id}
          href={res.url}
          target="_blank"
          rel="noopener noreferrer"
          className="bg-white border border-slate-200 rounded-xl p-6 hover:border-indigo-400 transition-colors flex flex-col justify-between gap-4"
        >
          <div className="space-y-2">
            <div className="text-xs text-slate-500">{res.category}</div>
            <h2 className="font-display text-base font-semibold text-slate-950">{res.title}</h2>
            <p className="text-xs text-slate-600 leading-relaxed">{res.description}</p>
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
            <span className="text-slate-500 truncate">{res.organisation}</span>
            <ExternalLink className="w-4 h-4 text-indigo-800 shrink-0" />
          </div>
        </a>
      ))}
    </div>
  </div>
);
