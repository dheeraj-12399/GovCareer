import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import {
  createNotification,
  deleteOpportunity,
  extendOpportunityDeadline,
  listAllOpportunitiesForStaff,
  listLinkReportsForStaff,
  saveOpportunity,
  triggerExpirySweepNow,
  updateLinkReport,
} from '../lib/dataService.ts';
import { OPPORTUNITY_CATEGORIES } from '../data/taxonomy.ts';
import type { AppRoute, LinkReport, Opportunity, OpportunitySector } from '../types/govcareer.ts';

type Tab = 'overview' | 'jobs' | 'feeds' | 'alerts' | 'reports' | 'settings';

interface LiveFeedInfo {
  id: string;
  name: string;
  type: string;
  url: string;
  sector: string;
  defaultCategory: string;
}

interface AdminSettings {
  autoExpiryEnabled: boolean;
  expiryIntervalSeconds: number;
  autoSourceSyncEnabled: boolean;
  sourceSyncIntervalMinutes: number;
  closingSoonDays: number;
  telegramEnabled: boolean;
  telegramBotTokenSet: boolean;
  telegramChatId: string;
  scheduler?: {
    lastExpirySweepAt: string;
    lastExpiryCount: number;
    lastLiveFeedSyncAt: string;
    lastLiveFeedInserted: number;
    istToday: string;
  };
  push?: {
    activeSubscriptions: number;
    telegramConfigured: boolean;
  };
}

export const AdminConsole: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, isStaff, isAdmin, refreshPublicData } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [jobs, setJobs] = useState<Opportunity[]>([]);
  const [feeds, setFeeds] = useState<LiveFeedInfo[]>([]);
  const [reports, setReports] = useState<LinkReport[]>([]);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [jobFilter, setJobFilter] = useState<'active' | 'expired' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Add Job Modal State
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOrg, setNewOrg] = useState('');
  const [newSector, setNewSector] = useState<OpportunitySector>('government');
  const [newCategory, setNewCategory] = useState('Central Government');
  const [newLocation, setNewLocation] = useState('All India');
  const [newEndDate, setNewEndDate] = useState('');
  const [newVacancies, setNewVacancies] = useState('');
  const [newSalary, setNewSalary] = useState('');
  const [newApplyUrl, setNewApplyUrl] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [extendDates, setExtendDates] = useState<Record<string, string>>({});

  // Broadcast Alert Form
  const [alertTitle, setAlertTitle] = useState('');
  const [alertBody, setAlertBody] = useState('');
  const [alertCategory, setAlertCategory] = useState('Central Government');
  const [telegramToken, setTelegramToken] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [allJobs, feedResp, repList, setResp] = await Promise.all([
        listAllOpportunitiesForStaff(),
        fetch('/api/live-feeds').then((r) => r.json()).catch(() => ({ feeds: [] })),
        listLinkReportsForStaff().catch(() => [] as LinkReport[]),
        isAdmin ? authFetch('/api/admin/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
      ]);
      setJobs(allJobs);
      setFeeds((feedResp as { feeds?: LiveFeedInfo[] }).feeds ?? []);
      setReports(repList);
      if (setResp) setSettings(setResp as AdminSettings);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not load admin data.');
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isStaff) void loadAll();
  }, [isStaff, loadAll]);

  if (!user || !isStaff) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <Shield className="w-8 h-8 text-indigo-800 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-950">Admin Access Required</h1>
        <p className="text-sm text-slate-600">
          Sign in with your administrator account to manage live jobs, auto-sync feeds, and mobile push alerts.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-semibold bg-slate-950 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const activeJobs = jobs.filter((j) => ['published', 'upcoming', 'closing_soon', 'postponed'].includes(j.status));
  const expiredJobs = jobs.filter((j) => ['expired', 'closed', 'cancelled'].includes(j.status));
  const openReports = reports.filter((r) => r.status === 'open');

  const filteredJobs = (jobFilter === 'active' ? activeJobs : jobFilter === 'expired' ? expiredJobs : jobs).filter(
    (j) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return `${j.title} ${j.organisation} ${j.category}`.toLowerCase().includes(q);
    }
  );

  const handleSyncLiveFeeds = async () => {
    setBusy(true);
    setStatusMsg('Fetching real-world jobs from live feeds…');
    try {
      const resp = await authFetch('/api/live-sync', {
        method: 'POST',
        body: JSON.stringify({ notifyNew: true }),
      });
      const data = (await resp.json()) as { summary?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Sync failed.');
      setStatusMsg(data.summary || 'Live sync completed.');
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSweepExpired = async () => {
    setBusy(true);
    try {
      const res = await triggerExpirySweepNow();
      setStatusMsg(res.summary);
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Expiry sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newApplyUrl.startsWith('http')) {
      setStatusMsg('Please enter a valid official apply URL starting with https://');
      return;
    }
    setBusy(true);
    try {
      await saveOpportunity(
        {
          id: `job-${Date.now().toString(36)}`,
          title: newTitle.trim(),
          organisation: newOrg.trim(),
          sector: newSector,
          category: newCategory,
          states: [newLocation.trim() || 'All India'],
          locationText: newLocation.trim() || 'All India',
          workMode: newSector === 'private' ? 'remote' : 'onsite',
          qualifications: ['Any Graduate'],
          vacanciesText: newVacancies.trim(),
          salaryText: newSalary.trim(),
          applicationEndDate: newEndDate.trim(),
          summary: newSummary.trim() || 'Verified listing added by administrator. Apply on the official portal.',
          sourceName: newOrg.trim(),
          sourceUrl: newApplyUrl.trim(),
          notificationUrl: newApplyUrl.trim(),
          applicationUrl: newApplyUrl.trim(),
          status: 'published',
          isVerified: true,
          isTestData: false,
          createdBy: user.uid,
        },
        true
      );
      setShowAdd(false);
      setNewTitle(''); setNewOrg(''); setNewEndDate(''); setNewVacancies('');
      setNewSalary(''); setNewApplyUrl(''); setNewSummary('');
      setStatusMsg('Job published live and mobile subscribers notified.');
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to create job.');
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createNotification({
        userId: 'ALL',
        title: alertTitle.trim(),
        message: alertBody.trim(),
        category: alertCategory,
      });
      setAlertTitle('');
      setAlertBody('');
      setStatusMsg('Alert broadcast sent to all web & mobile push subscribers!');
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Broadcast failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setBusy(true);
    try {
      const resp = await authFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...settings,
          telegramBotToken: telegramToken.trim() || undefined,
        }),
      });
      if (!resp.ok) throw new Error('Could not save settings.');
      setTelegramToken('');
      setStatusMsg('Automation schedule saved and restarted immediately.');
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Error saving settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtend = async (opp: Opportunity) => {
    const nextDate = extendDates[opp.id] || '2027-03-31';
    setBusy(true);
    try {
      await extendOpportunityDeadline(opp.id, nextDate);
      setStatusMsg(`Restored "${opp.title}" until ${nextDate}.`);
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Extend failed.');
    } finally {
      setBusy(false);
    }
  };

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'jobs', label: 'Jobs', count: activeJobs.length },
    { id: 'feeds', label: 'Live Feeds', count: feeds.length },
    { id: 'alerts', label: 'Mobile Alerts' },
    { id: 'reports', label: 'Reports', count: openReports.length || undefined },
    ...(isAdmin ? [{ id: 'settings' as Tab, label: 'Settings' }] : []),
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-semibold text-indigo-800 uppercase tracking-wider">Founder Console</p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">GovCareer Admin</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSyncLiveFeeds()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Sync Live Jobs Now
          </button>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-950 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Job
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-medium text-indigo-950 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clean Tab Strip */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-slate-950 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={`ml-1.5 font-mono ${tab === t.id ? 'text-sky-300' : 'text-slate-400'}`}>
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Live Active Jobs', value: activeJobs.length, sub: 'Shown to users now' },
              { label: 'Expired & Auto-Removed', value: expiredJobs.length, sub: 'Hidden from public site' },
              { label: 'Live Job Feeds', value: feeds.length, sub: `Sync every ${settings?.sourceSyncIntervalMinutes ?? 15}m` },
              { label: 'Mobile Push Devices', value: settings?.push?.activeSubscriptions ?? 0, sub: 'VAPID Web Push ready' },
            ].map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <div className="text-xs text-slate-500 font-medium">{card.label}</div>
                <div className="font-display text-3xl font-bold text-slate-950 tabular-nums">{card.value}</div>
                <div className="text-xs text-slate-500">{card.sub}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-950">
                <Clock className="w-4 h-4 text-emerald-700" />
                Automatic Deadline Cleanup
              </div>
              <p className="text-xs text-slate-600">
                Last live sync:{' '}
                <strong>
                  {settings?.scheduler?.lastLiveFeedSyncAt
                    ? new Date(settings.scheduler.lastLiveFeedSyncAt).toLocaleString('en-IN')
                    : 'Running automatically…'}
                </strong>{' '}
                · Last expiry sweep:{' '}
                <strong>
                  {settings?.scheduler?.lastExpirySweepAt
                    ? new Date(settings.scheduler.lastExpirySweepAt).toLocaleString('en-IN')
                    : 'Active'}
                </strong>
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSweepExpired()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 hover:bg-slate-50 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" /> Run Expiry Sweep Now
            </button>
          </div>
        </div>
      )}

      {/* JOBS */}
      {tab === 'jobs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 justify-between">
            <div className="flex gap-1.5">
              {(['active', 'expired', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setJobFilter(f)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize cursor-pointer ${
                    jobFilter === f ? 'bg-indigo-800 text-white' : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {f} ({f === 'active' ? activeJobs.length : f === 'expired' ? expiredJobs.length : jobs.length})
                </button>
              ))}
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, org, category…"
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white sm:w-64"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {filteredJobs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No jobs in this view.</div>
            ) : (
              filteredJobs.slice(0, 80).map((job) => (
                <div key={job.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                          job.status === 'expired'
                            ? 'bg-slate-200 text-slate-700'
                            : job.status === 'closing_soon'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {job.status.replace('_', ' ')}
                      </span>
                      <span className="text-xs text-slate-500">{job.category}</span>
                      {job.applicationEndDate && (
                        <span className="text-xs font-mono text-slate-600">Due: {job.applicationEndDate}</span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-950 truncate">{job.title}</div>
                    <div className="text-xs text-slate-500">{job.organisation}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {job.status === 'expired' && (
                      <>
                        <input
                          type="date"
                          value={extendDates[job.id] || '2027-03-31'}
                          onChange={(e) => setExtendDates((p) => ({ ...p, [job.id]: e.target.value }))}
                          className="px-2 py-1 text-xs border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          onClick={() => void handleExtend(job)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-700 text-white rounded cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                      </>
                    )}
                    {job.applicationUrl && (
                      <a
                        href={job.applicationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                      >
                        Link <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteOpportunity(job.id);
                          setStatusMsg(`Deleted: ${job.title}`);
                          await Promise.all([loadAll(), refreshPublicData()]);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* LIVE FEEDS */}
      {tab === 'feeds' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {feeds.map((f) => (
            <div key={f.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-sm text-slate-950">{f.name}</span>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 bg-slate-100 text-slate-600 rounded">
                    {f.sector}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-500 truncate">{f.url}</div>
              </div>
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-800 hover:underline shrink-0"
              >
                Inspect Feed <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ))}
        </div>
      )}

      {/* MOBILE ALERTS */}
      {tab === 'alerts' && (
        <form onSubmit={handleBroadcast} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-2xl">
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-indigo-800" />
            <h2 className="font-display text-lg font-bold text-slate-950">Send Mobile Push Broadcast</h2>
          </div>
          <p className="text-xs text-slate-600">
            Sends an instant lock-screen notification to all subscribed phones/browsers, saves in the Notifications tab, and pushes to Telegram if enabled.
          </p>
          <input
            required
            placeholder="Alert headline (e.g. SSC CGL 2027 Notification Out!)"
            value={alertTitle}
            onChange={(e) => setAlertTitle(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
          />
          <textarea
            required
            rows={3}
            placeholder="Short message with deadline and action..."
            value={alertBody}
            onChange={(e) => setAlertBody(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
          />
          <select
            value={alertCategory}
            onChange={(e) => setAlertCategory(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="Broadcast">All Subscribers (Broadcast)</option>
            {OPPORTUNITY_CATEGORIES.map((c) => (
              <option key={c.id} value={c.label}>
                {c.label}
              </option>
            ))}
          </select>
          <div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4" /> Send Push Notification Now
            </button>
          </div>
        </form>
      )}

      {/* REPORTS */}
      {tab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {reports.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No reported links yet.</div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Flag className="w-3.5 h-3.5 text-rose-600" />
                    <span className="font-semibold uppercase">{r.reason.replace('_', ' ')}</span> · {r.status}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{r.opportunityTitle}</div>
                  {r.details && <div className="text-xs text-slate-600">{r.details}</div>}
                </div>
                {r.status !== 'resolved' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await updateLinkReport(r.id, 'resolved', 'Reviewed by admin.');
                      await loadAll();
                    }}
                    className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg cursor-pointer shrink-0"
                  >
                    Mark Resolved
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* SETTINGS */}
      {tab === 'settings' && isAdmin && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-3xl">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Settings className="w-5 h-5 text-indigo-800" />
            <h2 className="font-display text-lg font-bold text-slate-950">Automation & Telegram Channel</h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <label className="flex items-center gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoExpiryEnabled}
                onChange={(e) => setSettings({ ...settings, autoExpiryEnabled: e.target.checked })}
              />
              <span>Auto-remove expired jobs</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSourceSyncEnabled}
                onChange={(e) => setSettings({ ...settings, autoSourceSyncEnabled: e.target.checked })}
              />
              <span>Auto-sync real-world job feeds</span>
            </label>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Feed sync interval (minutes)</label>
              <input
                type="number"
                min={5}
                max={1440}
                value={settings.sourceSyncIntervalMinutes}
                onChange={(e) => setSettings({ ...settings, sourceSyncIntervalMinutes: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Expiry sweep interval (seconds)</label>
              <input
                type="number"
                min={30}
                max={3600}
                value={settings.expiryIntervalSeconds}
                onChange={(e) => setSettings({ ...settings, expiryIntervalSeconds: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.telegramEnabled}
                onChange={(e) => setSettings({ ...settings, telegramEnabled: e.target.checked })}
              />
              Auto-post new jobs to Telegram Mobile Channel
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="password"
                placeholder={settings.telegramBotTokenSet ? 'Bot token saved (enter to update)' : 'Telegram Bot Token'}
                value={telegramToken}
                onChange={(e) => setTelegramToken(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Chat / Channel ID (e.g. @yourchannel)"
                value={settings.telegramChatId}
                onChange={(e) => setSettings({ ...settings, telegramChatId: e.target.value })}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold bg-slate-950 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
          >
            <Save className="w-4 h-4" /> Save & Restart Scheduler
          </button>
        </form>
      )}

      {/* ADD JOB MODAL */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateJob}
            className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-slate-950">Publish Verified Job</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <input required placeholder="Job title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required placeholder="Organisation (e.g. ISRO, TCS, SBI)" value={newOrg} onChange={(e) => setNewOrg(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <div className="grid sm:grid-cols-2 gap-3">
              <select value={newSector} onChange={(e) => setNewSector(e.target.value as OpportunitySector)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="government">Government</option>
                <option value="psu">PSU & Banking</option>
                <option value="private">Private & Tech</option>
                <option value="academic">Academic</option>
                <option value="research">Research</option>
              </select>
              <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                {OPPORTUNITY_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.label}>{c.label}</option>
                ))}
              </select>
              <input placeholder="Location (default: All India)" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="date" value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input placeholder="Vacancies (e.g. 120)" value={newVacancies} onChange={(e) => setNewVacancies(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input placeholder="Salary / Stipend" value={newSalary} onChange={(e) => setNewSalary(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <input required type="url" placeholder="Official Apply URL (https://...)" value={newApplyUrl} onChange={(e) => setNewApplyUrl(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <textarea rows={3} placeholder="Brief description & eligibility..." value={newSummary} onChange={(e) => setNewSummary(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">Cancel</button>
              <button type="submit" disabled={busy} className="px-5 py-2 text-xs font-semibold bg-indigo-800 text-white rounded-lg cursor-pointer">Publish Live & Alert Users</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
